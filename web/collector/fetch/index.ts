import { createHash } from "node:crypto";
import type { StageOptions, StageResult } from "@/collector/context";
import { listedForms, loadSourceLists, readablePages, type SourceList } from "@/collector/registry";
import { pickFollowLinks } from "./links";
import { fetchPageWith, type FetchedPage } from "./page";
import type { PageStore, StoredPage } from "./store";
import { createHostGate, createTransports, type Transports } from "./transports";
import { createImageReader, type ImageReader } from "./vision";

export { htmlToText } from "./html";
export { isDocumentUrl, keepsLink, pickFollowLinks, type PageLink } from "./links";
export { ARCHIVE_NOTE, TEXT_LIMIT, fetchPageWith, type FetchedPage } from "./page";
export { pdfToText } from "./pdf";
export type { PageRow, PageStore, StoredPage } from "./store";
export type { Loaded, NotLoaded, Transport, Transports } from "./transports";

export const FRESH_FOR_MS = 20 * 60 * 60 * 1000;
export const HOSTS_IN_PARALLEL = 6;

let shared: Transports | undefined;

async function imageReader(): Promise<ImageReader | null> {
  const { isConfigured, collectorModel, missingKey, visionChoice } = await import("@/lib/ai/providers");
  const choice = visionChoice();
  if (!choice) return null;
  if (!isConfigured(choice.provider)) throw new Error(`No model to read images with: ${missingKey(choice.provider, "VISION_PROVIDER")}.`);
  const { db } = await import("@/collector/context");
  return createImageReader({
    model: collectorModel(choice),
    modelName: `${choice.provider}:${choice.model}`,
    cache: {
      async get(hash, model) {
        const row = await db().imageReading.findUnique({ where: { hash_model: { hash, model } }, select: { text: true } });
        return row ? row.text : undefined;
      },
      async set(hash, model, text) {
        await db().imageReading.upsert({ where: { hash_model: { hash, model } }, create: { hash, model, text }, update: { text, readAt: new Date() } });
      },
    },
  });
}

export async function fetchPage(url: string): Promise<FetchedPage> {
  shared ??= createTransports(createHostGate(), await imageReader());
  try {
    return await fetchPageWith(url, shared);
  } catch (error) {
    return {
      url,
      status: "failed",
      fetchedVia: "",
      httpStatus: null,
      error: `could not be read: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`,
      text: "",
      title: "",
      kind: "",
      links: [],
    };
  }
}

export function hashText(text: string) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export type FetchDependencies = {
  lists?: SourceList[];
  store?: PageStore;
  fetchPage?: (url: string) => Promise<FetchedPage>;
  now?: () => Date;
  hostsInParallel?: number;
  vision?: boolean;
};

type Task = {
  policyId: string;
  url: string;
  title: string;
  publisher: string;
  official: boolean;
  follow: number;
  destinations: string[];
  residents: string[];
  listed: string[];
};

const sameScope = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function storedTextDay(stored: StoredPage) {
  if (!stored.contentHash) return undefined;
  if (stored.fetchedVia === "archive") return stored.error.match(/^archive copy of (\d{4}-\d{2}-\d{2})/)?.[1];
  return (stored.status === "ok" ? stored.fetchedAt : stored.changedAt).toISOString().slice(0, 10);
}

function plural(number: number, one: string, many = `${one}s`) {
  return `${number} ${number === 1 ? one : many}`;
}

function count(counts: Record<string, number>, order: string[]) {
  return order.map((name) => `${counts[name] ?? 0} ${name}`).join(", ");
}

export async function runFetch(options: StageOptions, dependencies: FetchDependencies = {}): Promise<StageResult> {
  const now = dependencies.now ?? (() => new Date());
  const read = dependencies.fetchPage ?? fetchPage;
  const store = dependencies.store ?? (await import("./store")).databaseStore();
  const lists = (dependencies.lists ?? loadSourceLists()).filter(
    (list) => !options.only.length || options.only.includes(list.id),
  );
  const problems: string[] = [];
  for (const id of options.only) {
    if (!lists.some((list) => list.id === id)) problems.push(`${id}: there is no source list with this ID`);
  }

  let tasks: Task[] = lists.flatMap((list) => {
    const listed = list.pages.map((page) => page.url);
    return readablePages(list).map((page) => ({
      policyId: list.id,
      url: page.url,
      title: page.title,
      publisher: page.publisher,
      official: page.official,
      follow: page.follow,
      destinations: [...(page.destinations ?? [])].sort(),
      residents: [...(page.servesResidents ?? [])].sort(),
      listed,
    }));
  });
  const formFiles = lists.reduce((sum, list) => sum + listedForms(list).length, 0);
  const listedCount = tasks.length;
  let budget = options.limit ?? Infinity;
  tasks = tasks.slice(0, budget);
  budget -= tasks.length;

  const statuses: Record<string, number> = {};
  const ways: Record<string, number> = {};
  const outcome = { skipped: 0, added: 0, changed: 0, unchanged: 0, kept: 0, followed: 0, done: 0 };
  const fromArchive: string[] = [];
  const olderInArchive: string[] = [];
  const pictures = { read: 0, empty: 0, failed: 0, unread: 0, pages: 0 };
  const reading = new Map<string, Promise<FetchedPage>>();
  const readOnce = (url: string) => {
    let pending = reading.get(url);
    if (!pending) {
      pending = read(url);
      reading.set(url, pending);
    }
    return pending;
  };

  const vision = dependencies.vision ?? Boolean((await import("@/lib/ai/providers")).visionChoice());
  const picturesDue = (stored: StoredPage) => vision && stored.picturesWaiting !== 0;
  const fresh = (stored: StoredPage | null) =>
    !options.force &&
    stored?.status === "ok" &&
    !picturesDue(stored) &&
    now().getTime() - stored.fetchedAt.getTime() < FRESH_FOR_MS;

  const handle = async (task: Task): Promise<void> => {
    const stored = await store.find(task.policyId, task.url);
    if (fresh(stored)) {
      if (!sameScope(stored?.destinations ?? [], task.destinations) || !sameScope(stored?.residents ?? [], task.residents)) {
        await store.rescope(task.policyId, task.url, task.destinations, task.residents);
      }
      outcome.skipped++;
      options.log(`skip     ${task.policyId} ${task.url} (read less than 20 hours ago)`);
      return;
    }
    const page = await readOnce(task.url);

    if (task.follow > 0 && page.status === "ok") {
      for (const link of pickFollowLinks(page.links, task.url, task.follow, task.listed)) {
        if (budget <= 0) break;
        budget--;
        outcome.followed++;
        await handle({ ...task, url: link.url, title: link.text, follow: 0 });
      }
    }

    const have = stored ? storedTextDay(stored) : undefined;
    if (stored && have && page.status === "ok" && page.fetchedVia === "archive") {
      const fromSite = stored.fetchedVia !== "archive";
      const copy = page.capturedOn;
      if (!copy || copy < have || (fromSite && copy === have)) {
        const why = page.error.replace(/^archive copy[^;]*(?:; )?/, "");
        const error =
          `${fromSite ? "" : `archive copy of ${have}; `}not read today (${why}); ` +
          `the archive's copy of ${copy ?? "unknown date"} is older than the text kept`;
        await store.note(task.policyId, task.url, { httpStatus: page.httpStatus, error });
        statuses[stored.status] = (statuses[stored.status] ?? 0) + 1;
        if (stored.status === "ok") ways[stored.fetchedVia] = (ways[stored.fetchedVia] ?? 0) + 1;
        outcome.unchanged++;
        outcome.done++;
        olderInArchive.push(`${task.policyId} ${task.url} (text of ${have}, archive copy of ${copy ?? "unknown date"})`);
        problems.push(`${task.policyId} ${task.url}: not read today, the text of ${have} is kept. ${why}`);
        options.log(`kept     ${task.policyId} ${task.url} ${error}`);
        return;
      }
    }

    if (page.pictures && page.status === "ok") {
      const { read: readByModel, empty, failed, unread } = page.pictures;
      pictures.read += readByModel;
      pictures.empty += empty;
      pictures.failed += failed;
      pictures.unread += unread;
      if (readByModel + failed + unread > 0) pictures.pages++;
      if (failed) {
        const reasons = [...new Set(page.pictures.errors.map((error) => error.replace(/^.*?: /, "")))];
        problems.push(`${task.policyId} ${task.url}: ${plural(failed, "image")} not read by the vision model, to be tried again next run. ${reasons.join("; ")}`);
      }
    }

    const at = now();
    const hash = hashText(page.text);
    const hadText = Boolean(stored?.contentHash);
    let note = "";
    let error = page.error;
    let content: NonNullable<Parameters<PageStore["save"]>[0]["content"]> | undefined;
    if (page.status === "ok") {
      const changed = !stored || stored.contentHash !== hash;
      content = {
        fetchedVia: page.fetchedVia,
        text: page.text,
        contentHash: hash,
        changedAt: stored && !changed ? stored.changedAt : at,
        picturesWaiting: (page.pictures?.failed ?? 0) + (page.pictures?.unread ?? 0),
      };
      if (!hadText) outcome.added++;
      else if (changed) outcome.changed++;
      else outcome.unchanged++;
      note = `${page.text.length} characters, ${!hadText ? "new" : changed ? "changed" : "unchanged"}`;
      ways[page.fetchedVia] = (ways[page.fetchedVia] ?? 0) + 1;
      if (page.fetchedVia === "archive") {
        fromArchive.push(`${task.policyId} ${task.url} (copy of ${page.capturedOn ?? "unknown date"})`);
      }
    } else {
      if (hadText) {
        outcome.kept++;
        error = `${error}; the text of an earlier fetch is kept`;
      }
      note = error;
      problems.push(`${task.policyId} ${task.url}: ${page.status}. ${error}`);
    }
    statuses[page.status] = (statuses[page.status] ?? 0) + 1;

    try {
      await store.save({
        policyId: task.policyId,
        url: task.url,
        title: task.title || page.title,
        publisher: task.publisher,
        official: task.official,
        destinations: task.destinations,
        residents: task.residents,
        status: page.status,
        httpStatus: page.httpStatus,
        error,
        fetchedAt: at,
        content,
      });
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message.split("\n").pop() : String(failure);
      problems.push(`${task.policyId} ${task.url}: read but not saved. ${reason}`);
    }
    outcome.done++;
    options.log(
      `${page.status.padEnd(8)} ${task.policyId} ${task.url} ${page.fetchedVia ? `[${page.fetchedVia}] ` : ""}${note}`,
    );
  };

  const byHost = new Map<string, Task[]>();
  for (const task of tasks) {
    const host = hostOf(task.url);
    byHost.set(host, [...(byHost.get(host) ?? []), task]);
  }
  const hosts = [...byHost.values()].sort((a, b) => b.length - a.length);
  const workers = Math.max(1, Math.min(options.parallel ?? dependencies.hostsInParallel ?? HOSTS_IN_PARALLEL, hosts.length));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let pages = hosts.shift(); pages; pages = hosts.shift()) {
        for (const task of pages) await handle(task);
      }
    }),
  );

  const summary = [
    `${tasks.length} of ${plural(listedCount, "listed page")} in ${plural(lists.length, "list")}` +
      (outcome.followed ? `, and ${plural(outcome.followed, "page")} they link to` : "") +
      `: ${outcome.done} read, ${outcome.skipped} skipped because they were read less than 20 hours ago`,
    `Read: ${count(statuses, ["ok", "blocked", "failed", "empty"])}`,
    `Text obtained by: ${count(ways, ["http", "browser", "archive"])}`,
    `Text: ${outcome.added} new, ${outcome.changed} changed, ${outcome.unchanged} unchanged`,
  ];
  if (formFiles) {
    summary.push(`${plural(formFiles, "listed form file")} left to the forms stage (\`form: true\`): not read as ${formFiles === 1 ? "a page" : "pages"}`);
  }
  if (pictures.read || pictures.failed) {
    summary.push(
      `Images and scanned pages: ${pictures.read} read by the vision model, ${pictures.empty} had no text, ${pictures.failed} not read and to be tried again`,
    );
  }
  if (pictures.unread) {
    summary.push(
      `${plural(pictures.unread, "image")} on ${plural(pictures.pages, "page")} may hold text and ${pictures.unread === 1 ? "was" : "were"} not read: no vision model is set (VISION_PROVIDER)`,
    );
  }
  if (outcome.kept) {
    summary.push(`${plural(outcome.kept, "page")} could not be read and kept the text of an earlier fetch`);
  }
  if (olderInArchive.length) {
    summary.push(
      `${plural(olderInArchive.length, "page")} could not be read from the site and kept a text that is newer than the web archive's copy:`,
    );
    summary.push(...olderInArchive.sort().map((line) => `  ${line}`));
  }
  if (fromArchive.length) {
    summary.push(`${plural(fromArchive.length, "page")} read from the web archive, not from the live site:`);
    summary.push(...fromArchive.sort().map((line) => `  ${line}`));
  }
  return { summary, problems: problems.sort() };
}
