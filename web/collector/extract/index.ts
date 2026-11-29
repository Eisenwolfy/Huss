import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LanguageModel } from "ai";
import { countries, countryName } from "@/lib/countries";
import { checkPolicy } from "@/lib/visa/expand";
import { policyFileSchema, type CountryNotes, type PolicyFile, type PolicyGroup } from "@/lib/visa/schema";
import type { StageOptions, StageResult } from "../context";
import { CANDIDATES_DIR, POLICIES_DIR, loadSourceLists, pageResidents, type SourceList } from "../registry";
import { structureConditions, talksOfConditions } from "./conditions";
import { agreement, diffPolicies } from "./diff";
import { pageFactsSchema, readPage, type PageFacts } from "./facts";
import { mergeCountryNotes, mergeFacts, type PageInput } from "./merge";
import { RateLimitedError, createAsker } from "./model";
import { agreementLines, enrichReview, extractReview, stageOf, type EnrichedGroup } from "./review";

export type PageRow = {
  id: number;
  policyId: string;
  url: string;
  title: string;
  publisher: string;
  official: boolean;
  text: string;
  contentHash: string;
  extractedHash: string;
  fetchedAt: Date;
  facts: unknown;
  destinations?: string[];
  residents?: string[];
};

export type PageStore = {
  list(policyIds: string[]): Promise<PageRow[]>;
  save(id: number, facts: PageFacts, extractedHash: string): Promise<void>;
};

export type ExtractDeps = {
  model?: LanguageModel;
  modelName?: string;
  pages?: PageStore;
  sourceLists?: SourceList[];
  policiesDir?: string;
  candidatesDir?: string;
  today?: string;
  pieceChars?: number;
  pauseMs?: number;
  parallel?: number;
  sleep?: (ms: number) => Promise<void>;
};

const KNOWN = new Set(countries.map((country) => country.code));

async function setUp(options: StageOptions, deps: ExtractDeps) {
  let modelName = deps.modelName ?? "model";
  let model = deps.model;
  let pieceChars = deps.pieceChars;
  let pauseMs = deps.pauseMs;
  let maxOutputTokens: number | undefined;
  let parallel = options.parallel ?? deps.parallel;
  if (!model) {
    await import("dotenv/config");
    const { collectorModel, modelChoice, isConfigured, missingKey } = await import("@/lib/ai/providers");
    const choice = modelChoice("collect");
    if (!isConfigured(choice.provider)) throw new Error(`No model to read the pages with: ${missingKey(choice.provider, "COLLECT_PROVIDER")}.`);
    model = collectorModel(choice);
    modelName = `${choice.provider}/${choice.model}`;
    pieceChars ??= Number(process.env.COLLECT_PIECE_CHARS) || (choice.provider === "local" ? 3500 : 9000);
    if (choice.provider === "anthropic") maxOutputTokens = 16_000;
    pauseMs ??= process.env.COLLECT_PAUSE_MS
      ? Number(process.env.COLLECT_PAUSE_MS)
      : choice.provider === "openrouter" && choice.model.endsWith(":free")
        ? 3500
        : 0;
    parallel ??= Number(process.env.COLLECT_PARALLEL) || (choice.provider === "local" || pauseMs ? 1 : 4);
  }
  const asker = createAsker(model, { log: options.log, sleep: deps.sleep, pauseMs: pauseMs ?? 0, maxOutputTokens });
  return { asker, modelName, pieceChars: pieceChars ?? 9000, parallel: Math.max(1, Math.floor(parallel ?? 1)) };
}

async function inParallel<T>(items: readonly T[], workers: number, run: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(workers, queue.length)) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    }),
  );
}

const today = (deps: ExtractDeps) => deps.today ?? new Date().toISOString().slice(0, 10);
const writeJson = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function readPolicy(dir: string, id: string): { raw: Record<string, unknown>; policy: PolicyFile } | { error: string } {
  const path = join(dir, `${id}.json`);
  if (!existsSync(path)) return { error: "no such file" };
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { error: `not JSON (${messageOf(error)})` };
  }
  const parsed = policyFileSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      error: `does not match the schema: ${parsed.error.issues
        .slice(0, 6)
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")}`,
    };
  }
  return { raw, policy: parsed.data };
}

const policyIds = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -5))
        .sort()
    : [];

function selected(options: StageOptions, available: string[], problems: string[]) {
  for (const id of options.only) {
    if (!available.includes(id)) problems.push(`${id}: nothing to work on (no file with that ID)`);
  }
  const ids = options.only.length ? available.filter((id) => options.only.includes(id)) : available;
  return options.limit === undefined ? ids : ids.slice(0, options.limit);
}

function sameData(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameData(item, b[index]));
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => key in b && sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
    );
  }
  return a === b;
}

const STRUCTURED_KEYS = ["requires", "residentsOf", "entryBy"] as const;

export async function runEnrich(options: StageOptions, deps: ExtractDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const policiesDir = deps.policiesDir ?? POLICIES_DIR;
  const candidatesDir = deps.candidatesDir ?? CANDIDATES_DIR;
  const ids = selected(options, policyIds(policiesDir), problems);
  if (ids.length === 0) return { summary: ["No policy to enrich."], problems };

  const { asker, modelName } = await setUp(options, deps);
  mkdirSync(candidatesDir, { recursive: true });
  let stopped = false;
  let sentTotal = 0;
  let structuredTotal = 0;

  for (const id of ids) {
    if (stopped) {
      problems.push(`${id}: not done, the model stopped answering`);
      continue;
    }
    const read = readPolicy(policiesDir, id);
    if ("error" in read) {
      problems.push(`${id}: ${read.error}`);
      continue;
    }
    const rawGroups = read.raw.groups as Record<string, unknown>[];
    const results: EnrichedGroup[] = [];
    const notSent: PolicyGroup[] = [];

    for (const [index, group] of read.policy.groups.entries()) {
      if (!talksOfConditions(group)) {
        notSent.push(group);
        continue;
      }
      const has = STRUCTURED_KEYS.some((key) => group[key] !== undefined);
      if (has && !options.force) {
        results.push({ index, group, outcome: "skipped" });
        continue;
      }
      if (stopped) {
        results.push({ index, group, outcome: "failed", error: "the model stopped answering" });
        continue;
      }
      options.log(`${id}: group ${index + 1} "${group.label}"`);
      try {
        const result = await structureConditions(asker, group, `enrich ${id}#${index + 1}`, {
          mayRequire: group.needsOtherVisa,
          destinations: read.policy.destinations,
        });
        for (const key of STRUCTURED_KEYS) {
          delete rawGroups[index][key];
          if (result.structured[key]) rawGroups[index][key] = result.structured[key];
        }
        const outcome = Object.keys(result.structured).length ? "structured" : "nothing";
        results.push({ index, group, outcome, result });
      } catch (error) {
        if (error instanceof RateLimitedError) stopped = true;
        results.push({ index, group, outcome: "failed", error: messageOf(error).slice(0, 300) });
        problems.push(`${id}: group ${index + 1} "${group.label}" was not structured (${messageOf(error).slice(0, 160)})`);
      }
    }

    const sent = results.filter((entry) => entry.outcome !== "skipped");
    if (sent.length === 0) {
      summary.push(`${id}: no group needs structuring (${results.length} already have it), nothing written`);
      continue;
    }
    const candidate = policyFileSchema.safeParse(read.raw);
    if (!candidate.success) {
      problems.push(`${id}: the enriched policy does not match the schema, nothing written (${candidate.error.issues[0]?.message})`);
      continue;
    }
    writeJson(join(candidatesDir, `${id}.json`), read.raw);
    writeFileSync(
      join(candidatesDir, `${id}.review.md`),
      enrichReview({ policy: read.policy, model: modelName, today: today(deps), groups: results, notSent }),
    );
    const structured = results.filter((entry) => entry.outcome === "structured").length;
    sentTotal += sent.length;
    structuredTotal += structured;
    summary.push(
      `${id}: ${structured} of ${sent.length} groups structured, ${results.filter((entry) => entry.outcome === "failed").length} failed → candidates/${id}.json, ${id}.review.md`,
    );
  }
  summary.push(
    `Enrich: ${structuredTotal} of ${sentTotal} groups structured with ${modelName}; ${asker.stats.calls} model calls, ${asker.stats.retries} retries, ${asker.stats.textMode} asked in plain text.`,
  );
  return { summary, problems };
}

async function defaultStore(): Promise<PageStore> {
  const { db } = await import("../context");
  return {
    list: (policyIds) =>
      db().sourcePage.findMany({ where: { policyId: { in: policyIds }, status: "ok" }, orderBy: { id: "asc" } }),
    async save(id, facts, extractedHash) {
      await db().sourcePage.update({
        where: { id },
        data: { facts, extractedHash },
      });
    },
  };
}

const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

export function sourceIdFor(row: Pick<PageRow, "id" | "url">, list: SourceList) {
  const listed = list.pages.find((page) => sameUrl(page.url, row.url));
  if (listed) return listed.id;
  let host = "";
  try {
    host = new URL(row.url).host;
  } catch {
    return `page-${row.id}`;
  }
  const parent =
    list.pages.find((page) => page.follow > 0 && new URL(page.url).host === host) ??
    list.pages.find((page) => new URL(page.url).host === host);
  return parent ? `${parent.id}-p${row.id}` : `page-${row.id}`;
}

function storedFacts(value: unknown): PageFacts | null {
  const parsed = pageFactsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export async function runExtract(options: StageOptions, deps: ExtractDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const policiesDir = deps.policiesDir ?? POLICIES_DIR;
  const candidatesDir = deps.candidatesDir ?? CANDIDATES_DIR;
  const lists = (deps.sourceLists ?? loadSourceLists(options.only)).filter(
    (list) => !options.only.length || options.only.includes(list.id),
  );
  for (const id of options.only) {
    if (!lists.some((list) => list.id === id)) problems.push(`${id}: no source list in data/visa/sources`);
  }
  if (lists.length === 0) return { summary: ["No policy to extract."], problems };

  const store = deps.pages ?? (await defaultStore());
  const rows = await store.list(lists.map((list) => list.id));
  let tools: Awaited<ReturnType<typeof setUp>> | undefined;
  let rateLimited = false;
  let pagesRead = 0;
  mkdirSync(candidatesDir, { recursive: true });

  const pagesOf = (list: SourceList) => {
    const order = (row: PageRow) => {
      const index = list.pages.findIndex((page) => sameUrl(page.url, row.url));
      return index === -1 ? list.pages.length + row.id : index;
    };
    return (
      rows
        .filter((row) => row.policyId === list.id && row.text.trim())
        .filter((row) => pageResidents(list, row.url, row.residents ?? []).length === 0)
        .sort((a, b) => order(a) - order(b))
    );
  };
  const destinationOf = (list: SourceList) => (list.destinations.length === 1 ? countryName(list.destinations[0]) : list.name);

  type Due = { list: SourceList; row: PageRow; sourceId: string; stored: PageFacts | null };
  const due: Due[] = [];
  const fresh = new Map<number, PageFacts | null>();
  const unreadOf = new Map<string, string[]>();
  const leaveUnread = (entry: Due) => {
    unreadOf.set(entry.list.id, [...(unreadOf.get(entry.list.id) ?? []), entry.sourceId]);
    fresh.set(entry.row.id, options.force ? null : entry.stored);
  };
  for (const list of lists) {
    for (const row of pagesOf(list)) {
      const stored = storedFacts(row.facts);
      const stale = options.force || !stored || row.contentHash !== row.extractedHash || stored.pieces.some((piece) => piece.failed.length > 0);
      if (!stale) continue;
      const entry = { list, row, sourceId: sourceIdFor(row, list), stored };
      if (options.limit === undefined || due.length < options.limit) due.push(entry);
      else leaveUnread(entry);
    }
  }

  if (due.length) {
    tools = await setUp(options, deps);
    const { asker, pieceChars, modelName: readBy } = tools;
    if (tools.parallel > 1) options.log(`Reading ${due.length} page(s), ${Math.min(tools.parallel, due.length)} at a time.`);
    await inParallel(due, tools.parallel, async (entry) => {
      const { list, row, sourceId, stored } = entry;
      if (rateLimited) return leaveUnread(entry);
      pagesRead += 1;
      options.log(`${list.id}/${sourceId}: reading (${row.text.length} characters)`);
      const reading = await readPage(
        asker,
        { destination: destinationOf(list), destinations: list.destinations, title: row.title, label: `${list.id}/${sourceId}` },
        row.text,
        { pieceChars, model: readBy, previous: options.force ? null : stored, log: options.log },
      );
      fresh.set(row.id, reading.facts);
      await store.save(row.id, reading.facts, reading.complete ? row.contentHash : "");
      options.log(
        `${list.id}/${sourceId}: ${reading.pieces} piece(s), ${reading.asked} question(s) asked, ${reading.reused} reused${reading.complete ? "" : ", NOT complete"}`,
      );
      if (reading.rateLimited) {
        if (!rateLimited) problems.push(`${list.id}/${sourceId}: the model stopped answering; the rest is left for the next run`);
        rateLimited = true;
      }
    });
  }

  for (const list of lists) {
    const mine = pagesOf(list);
    if (mine.length === 0) {
      problems.push(`${list.id}: no fetched pages with status "ok"; run the fetch stage first`);
      continue;
    }
    const inputs: PageInput[] = [];
    const ofCountry = new Map<string, PageInput[]>();
    const unread = unreadOf.get(list.id) ?? [];
    let modelName = "";

    for (const row of mine) {
      const sourceId = sourceIdFor(row, list);
      const facts = fresh.has(row.id) ? fresh.get(row.id) : storedFacts(row.facts);
      if (!facts) continue;
      modelName ||= facts.model;
      const about = (row.destinations ?? []).filter((code) => list.destinations.includes(code));
      const into = about.length ? about.map((code) => ofCountry.get(code) ?? ofCountry.set(code, []).get(code)!) : [inputs];
      const page: PageInput = {
        sourceId,
        url: row.url,
        title: row.title || list.pages.find((page) => sameUrl(page.url, row.url))?.title || row.url,
        publisher: row.publisher || list.pages.find((page) => sameUrl(page.url, row.url))?.publisher || "",
        official: list.pages.find((page) => sameUrl(page.url, row.url))?.official ?? row.official,
        fetchedOn: row.fetchedAt.toISOString().slice(0, 10),
        facts,
        text: row.text,
      };
      for (const pages of into) pages.push(page);
    }

    if (inputs.length === 0) {
      problems.push(
        ofCountry.size
          ? `${list.id}: only pages about single countries have been read; the shared rules need a page about all of them`
          : `${list.id}: none of its ${mine.length} page(s) has been read yet`,
      );
      continue;
    }
    const current = readPolicy(policiesDir, list.id);
    const currentPolicy = "error" in current ? undefined : current.policy;
    const { policy, review } = mergeFacts({ list, pages: inputs, current: currentPolicy, today: today(deps) });

    const countryLines: string[] = [];
    const countries: Record<string, CountryNotes> = {};
    for (const code of [...ofCountry.keys()].sort()) {
      const own = mergeCountryNotes({ pages: ofCountry.get(code)!, today: today(deps) });
      countryLines.push(...countryReview(code, ofCountry.get(code)!, own, policy?.visa));
      if (!own.notes || !policy) continue;
      countries[code] = own.notes;
      for (const source of own.sources) {
        if (!policy.sources.some((other) => other.id === source.id)) policy.sources.push(source);
      }
    }
    if (policy && Object.keys(countries).length) policy.countries = countries;
    for (const sourceId of unread) review.notCovered.push(`page ${sourceId} has not been read yet (limit, or the model stopped answering): the candidate is built without it`);

    const blocking: string[] = [];
    let valid: PolicyFile | null = null;
    if (policy) {
      const parsed = policyFileSchema.safeParse(policy);
      if (parsed.success) {
        valid = parsed.data;
        blocking.push(...checkPolicy(valid, KNOWN));
      } else {
        blocking.push(...parsed.error.issues.slice(0, 8).map((issue) => `schema: ${issue.path.join(".")}: ${issue.message}`));
      }
    }
    const diff = valid ? diffPolicies(currentPolicy, valid) : undefined;
    const agreed = valid && currentPolicy ? agreement(currentPolicy, valid) : undefined;
    if (valid) writeJson(join(candidatesDir, `${list.id}.json`), valid);
    writeFileSync(
      join(candidatesDir, `${list.id}.review.md`),
      extractReview({
        policy: valid,
        current: currentPolicy,
        model: modelName || "model",
        today: today(deps),
        pages: inputs,
        review,
        diff,
        agreement: agreed,
        problems: blocking,
      }) + (countryLines.length ? `\n## By country\n\nWhat each country's own pages say, kept apart from the shared rules. \`npm run collect -- accept-countries --only ${list.id}\` takes only this part into the policy file.\n\n${countryLines.join("\n")}\n` : ""),
    );
    const failures = review.failed.length;
    if (!valid) problems.push(`${list.id}: no candidate written (${blocking[0] ?? "the pages gave nothing usable"}); see ${list.id}.review.md`);
    else {
      summary.push(
        `${list.id}: candidate with ${valid.groups.length} group(s) from ${valid.sources.length} of ${inputs.length + [...ofCountry.values()].flat().length} page(s)${ofCountry.size ? `, own notes for ${Object.keys(valid.countries ?? {}).length} of ${ofCountry.size} countries with pages of their own` : ""}; ${review.conflicts.length} conflict(s), ${review.unmapped.length} unmapped name(s), ${review.noEvidence.length} fact(s) without evidence, ${failures} failed piece(s)${agreed ? `; agrees with the current file for ${agreed.percent}% of passports` : ""} → candidates/${list.id}.json, ${list.id}.review.md`,
      );
    }
    if (blocking.length && valid) problems.push(`${list.id}: the candidate cannot be accepted as it is (${blocking[0]})`);
    if (failures) problems.push(`${list.id}: ${failures} piece(s) could not be read; they are listed in the review file`);
    if (unread.length) problems.push(`${list.id}: ${unread.length} page(s) not read this run`);
  }
  if (tools) {
    const { stats } = tools.asker;
    summary.push(
      `Extract: read ${pagesRead} page(s) with ${tools.modelName}; ${stats.calls} model calls, ${stats.failed} failed, ${stats.retries} retries, ${stats.textMode} asked in plain text.`,
    );
  } else {
    summary.push("Extract: no page needed reading; candidates were rebuilt from stored facts.");
  }
  return { summary, problems };
}

function countryReview(
  code: string,
  pages: PageInput[],
  own: ReturnType<typeof mergeCountryNotes>,
  shared: PolicyFile["visa"] | undefined,
): string[] {
  const lines = [`### ${countryName(code)} (${code})`, "", `From ${pages.map((page) => page.sourceId).join(", ")}.`, ""];
  const { notes, review } = own;
  if (!notes) {
    lines.push("- Its pages state nothing about the standard visa or where to apply: the shared rules stand.");
  } else {
    const visa = notes.visa ?? {};
    if (visa.feeKnown) lines.push(`- fee: ${visa.feeAmount} ${visa.feeCurrency}${shared?.feeKnown ? ` (shared: ${shared.feeAmount} ${shared.feeCurrency})` : ""}`);
    if (visa.processingDays) lines.push(`- processing: ${visa.processingDays} days${shared?.processingDays ? ` (shared: ${shared.processingDays})` : ""}. ${visa.processingNote ?? ""}`.trim());
    if (visa.applyAt) lines.push(`- applied for at: ${visa.applyAt}`);
    if (visa.applyUrl) lines.push(`- address: ${visa.applyUrl}`);
    if (visa.passportValidity) lines.push(`- passport: ${visa.passportValidity}`);
    if (visa.documents?.length) lines.push(`- documents (${visa.documents.length}): ${visa.documents.join("; ")}`);
    if (notes.applyFrom) {
      lines.push(`- where to apply from: ${notes.applyFrom.rule}${notes.applyFrom.note ? ` ("${notes.applyFrom.note}")` : ""}; ${notes.applyFrom.missions.length} mission(s) named`);
    }
  }
  for (const conflict of review.conflicts) lines.push(`- pages disagree: ${conflict}`);
  for (const item of review.noEvidence) lines.push(`- left out, no evidence on the page (${item.sourceId}): ${item.what}`);
  for (const item of review.unmapped.slice(0, 8)) lines.push(`- "${item.name}" (${item.reason}), ${item.sourceId}`);
  for (const failure of review.failed) lines.push(`- could not be read (${failure.sourceId}): ${failure.error}`);
  lines.push("");
  return lines;
}

export async function runAcceptCountries(options: StageOptions, deps: ExtractDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const policiesDir = deps.policiesDir ?? POLICIES_DIR;
  const candidatesDir = deps.candidatesDir ?? CANDIDATES_DIR;
  if (options.only.length === 0) {
    return { summary: [], problems: ["Name the policies whose country notes to accept. Nothing is accepted by default."] };
  }
  for (const id of options.only) {
    const candidate = readPolicy(candidatesDir, id);
    const current = readPolicy(policiesDir, id);
    if ("error" in candidate) {
      problems.push(`${id}: candidate refused, ${candidate.error}`);
      continue;
    }
    if ("error" in current) {
      problems.push(`${id}: there is no current policy to add country notes to (${current.error})`);
      continue;
    }
    const notes = candidate.policy.countries ?? {};
    if (Object.keys(notes).length === 0) {
      problems.push(`${id}: the candidate has no country notes`);
      continue;
    }
    const cited = new Set(
      Object.values(notes).flatMap((entry) => [...entry.sourceIds, ...(entry.applyFrom?.missions ?? []).flatMap((mission) => mission.sourceIds)]),
    );
    const sources = [...current.policy.sources];
    const clashes: string[] = [];
    for (const source of candidate.policy.sources.filter((entry) => cited.has(entry.id))) {
      const existing = sources.find((entry) => entry.id === source.id);
      if (!existing) sources.push(source);
      else if (existing.url !== source.url) clashes.push(source.id);
    }
    if (clashes.length) {
      problems.push(`${id}: refused, the source ID ${clashes.join(", ")} already names another page in the current policy`);
      continue;
    }
    const merged = { ...current.raw, sources, countries: notes };
    const parsed = policyFileSchema.safeParse(merged);
    const issues = parsed.success ? checkPolicy(parsed.data, KNOWN) : parsed.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    if (issues.length) {
      problems.push(`${id}: refused: ${issues.join("; ")}`);
      continue;
    }
    writeJson(join(policiesDir, `${id}.json`), merged);
    summary.push(
      `${id}: notes for ${Object.keys(notes).sort().join(", ")} accepted into policies/${id}.json; the shared rules were left as they were. Run npm run visa:check, then visa:import.`,
    );
  }
  return { summary, problems };
}

export async function runEval(options: StageOptions, deps: ExtractDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const policiesDir = deps.policiesDir ?? POLICIES_DIR;
  const candidatesDir = deps.candidatesDir ?? CANDIDATES_DIR;
  const ids = selected(options, policyIds(candidatesDir), problems);
  let same = 0;
  let total = 0;
  let easierSame = 0;
  let easierTotal = 0;

  for (const id of ids) {
    const reviewPath = join(candidatesDir, `${id}.review.md`);
    const stage = existsSync(reviewPath) ? stageOf(readFileSync(reviewPath, "utf8")) : undefined;
    if (stage !== "extract") {
      if (options.only.includes(id)) problems.push(`${id}: its candidate did not come from extraction (${stage ?? "unknown stage"}); run extract first`);
      continue;
    }
    const candidate = readPolicy(candidatesDir, id);
    const current = readPolicy(policiesDir, id);
    if ("error" in candidate) {
      problems.push(`${id}: candidate ${candidate.error}`);
      continue;
    }
    if ("error" in current) {
      problems.push(`${id}: current policy ${current.error}`);
      continue;
    }
    const result = agreement(current.policy, candidate.policy);
    options.log(`\n${id}`);
    for (const line of agreementLines(result)) options.log(line);
    for (const row of result.rows) {
      if (row.missing.length) options.log(`  ${row.requirement}, missing from candidate: ${row.missing.join(" ")}`);
      if (row.extra.length) options.log(`  ${row.requirement}, extra in candidate: ${row.extra.join(" ")}`);
    }
    same += result.same;
    total += result.total;
    easierSame += result.easierSame;
    easierTotal += result.easierTotal;
    summary.push(
      `${id}: ${result.percent}% of ${result.total} passports agree (${result.easierPercent}% of the ${result.easierTotal} with an easier route); ${result.rows
        .map((row) => `${row.requirement} ${row.match.length}/${row.missing.length}/${row.extra.length}`)
        .join(", ")} (match/missing/extra)`,
    );
  }
  if (total === 0) summary.push("No candidate from extraction to evaluate.");
  else {
    const share = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 100);
    summary.push(
      `Overall: ${share(same, total)}% of ${total} passport rules agree; ${share(easierSame, easierTotal)}% of the ${easierTotal} with an easier route.`,
    );
  }
  return { summary, problems };
}

export async function runAccept(options: StageOptions, deps: ExtractDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const policiesDir = deps.policiesDir ?? POLICIES_DIR;
  const candidatesDir = deps.candidatesDir ?? CANDIDATES_DIR;
  if (options.only.length === 0) {
    return { summary: [], problems: ["Name the policies to accept. Nothing is accepted by default."] };
  }
  for (const id of options.only) {
    const candidate = readPolicy(candidatesDir, id);
    if ("error" in candidate) {
      problems.push(`${id}: candidate refused, ${candidate.error}`);
      continue;
    }
    const issues = checkPolicy(candidate.policy, KNOWN);
    if (candidate.policy.id !== id) issues.push(`its id "${candidate.policy.id}" does not match the file name`);
    const current = readPolicy(policiesDir, id);
    if (!("error" in current)) {
      const before = [...current.policy.destinations].sort().join(" ");
      const after = [...candidate.policy.destinations].sort().join(" ");
      if (before !== after) issues.push(`it covers ${after}, the current policy covers ${before}`);
    }
    if (issues.length) {
      problems.push(`${id}: candidate refused: ${issues.join("; ")}`);
      continue;
    }
    if (!sameData(candidate.raw, candidate.policy)) {
      problems.push(`${id}: candidate refused: it has keys the schema does not know`);
      continue;
    }
    mkdirSync(policiesDir, { recursive: true });
    writeJson(join(policiesDir, `${id}.json`), candidate.raw);
    summary.push(`${id}: candidate accepted into policies/${id}.json. Run npm run visa:check, then visa:import.`);
  }
  return { summary, problems };
}
