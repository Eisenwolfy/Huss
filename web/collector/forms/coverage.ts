import { join } from "node:path";
import type { StageOptions, StageResult } from "@/collector/context";
import { normalizeName } from "@/collector/extract/names";
import { pageScope, type SourceList } from "@/collector/registry";
import { countryName } from "@/lib/countries";
import { FORM_KIND_LABELS, formReach, type FormFile } from "@/lib/forms/schema";
import { kindFromWords } from "./describe";
import { FAILED_OUTCOMES, FORMS_DIR, allFormLinks, linksAnyFile, readAttempts, readFormFiles, type FormAttempt, type StoredPage } from "./index";

export const COVERAGE_STATUSES = [
  "approved",
  "approved_common",
  "draft",
  "draft_common",
  "to_draft",
  "unread",
  "online",
  "other_forms",
  "no_form_file",
  "no_file",
  "no_pages",
] as const;
export type CoverageStatus = (typeof COVERAGE_STATUSES)[number];

export const COVERAGE_LABELS: Record<CoverageStatus, string> = {
  approved: "approved application form",
  approved_common: "approved, but only the policy's common form",
  draft: "draft waiting for review",
  draft_common: "draft of the policy's common form only",
  to_draft: "form found, not looked at yet (run forms)",
  unread: "form listed or linked, could not be read",
  online: "applies online, no form file linked",
  other_forms: "other forms only, no application form",
  no_form_file: "files linked, none is a form",
  no_file: "no file linked at all",
  no_pages: "no pages stored",
};

export type CoverageRow = {
  destination: string;
  policyId: string;
  status: CoverageStatus;
  detail: string;
  online?: { quote: string; url: string };
};

const ONLINE = [
  /\be[- ]?visas?\b/i,
  /\belectronic (?:visas?|travel authori[sz]ations?)\b/i,
  /\b(?:apply|applied|applying|application|applications|submit|submitted|lodged?|obtained?)\b[^.\n]{0,60}\bonline\b/i,
  /\bonline\b[^.\n]{0,30}\b(?:visa|application|applications|portal|system|platform)\b/i,
  /\bvisa (?:application )?portal\b/i,
  /\bETA\b/,
];

const SITE_ENDINGS: Record<string, string[]> = { GB: ["uk"], US: ["gov", "us"] };

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};

export function onlineEvidence(
  pages: readonly (Pick<StoredPage, "url" | "text"> & { scoped?: boolean })[],
  destination: string,
): { quote: string; url: string } | undefined {
  const endings = [destination.toLowerCase(), ...(SITE_ENDINGS[destination] ?? [])];
  const ownSite = (url: string) => endings.some((ending) => hostOf(url).endsWith(`.${ending}`));
  const name = normalizeName(countryName(destination));
  const names = (value: string) => ` ${normalizeName(value)} `.includes(` ${name} `);
  const APPLYING = /\b(?:apply|applying|applied|application|applications|obtain|submit)\b/i;
  let best: { quote: string; url: string; score: number } | undefined;
  for (const page of pages) {
    const aboutIt = page.scoped || ownSite(page.url) || names(decodeURIComponent(page.url.replace(/^https?:\/\/[^/]+/, "")).replace(/[-_/+.]+/g, " "));
    for (const line of page.text.split("\n")) {
      if (!ONLINE.some((pattern) => pattern.test(line))) continue;
      const linked = [...line.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((match) => match[1]);
      if (!aboutIt && !linked.some(ownSite) && !names(line)) continue;
      const score = (APPLYING.test(line) ? 2 : 0) + (linked.length ? 1 : 0) + (line.length <= 300 ? 1 : 0);
      if (best && best.score >= score) continue;
      best = { quote: line.replace(/^[#>*\-\s|]+/, "").replace(/\s+/g, " ").trim().slice(0, 180), url: page.url, score };
    }
  }
  return best && { quote: best.quote, url: best.url };
}

export type CoverageInput = {
  lists: readonly SourceList[];
  pages: readonly StoredPage[];
  approved: readonly FormFile[];
  drafts: readonly FormFile[];
  attempts: readonly FormAttempt[];
};

export function coverage({ lists, pages, approved, drafts, attempts }: CoverageInput): CoverageRow[] {
  const rows: CoverageRow[] = [];
  const attempted = new Map(attempts.map((attempt) => [`${attempt.policyId} ${attempt.url}`, attempt]));
  for (const list of lists) {
    const mine = pages
      .filter((page) => page.policyId === list.id)
      .map((page) => ({ ...page, destinations: pageScope(list, page.url, page.destinations ?? []) }));
    const links = allFormLinks([list], mine);
    const formsOf = (files: readonly FormFile[]) => files.filter((file) => file.policyId === list.id && !file.duplicateOf);

    for (const destination of list.destinations) {
      const about = <T extends { destinations?: string[] }>(items: readonly T[]) =>
        items.filter((item) => !item.destinations?.length || item.destinations.includes(destination));
      const reaching = (files: readonly FormFile[]) =>
        formsOf(files)
          .map((file) => ({ file, reach: formReach(file, list.destinations) }))
          .filter(({ reach }) => reach.destinations.includes(destination));
      const isApplication = ({ file }: { file: FormFile }) => file.kind === "short_stay_application";
      const done = reaching(approved);
      const waiting = reaching(drafts);
      const others = [...done, ...waiting].filter((entry) => !isApplication(entry));
      const names = (entries: { file: FormFile }[]) => entries.map(({ file }) => file.id).join(", ");
      const withOthers = (detail: string) =>
        others.length ? `${detail}; also ${others.map(({ file }) => `${file.id} (${FORM_KIND_LABELS[file.kind].toLowerCase()})`).join(", ")}` : detail;

      const myPages = about(mine);
      const online = onlineEvidence(myPages.map((page) => ({ ...page, scoped: page.destinations.length > 0 })), destination);
      const row = (status: CoverageStatus, detail: string) => rows.push({ destination, policyId: list.id, status, detail: withOthers(detail), ...(online ? { online } : {}) });

      const ownApproved = done.filter((entry) => isApplication(entry) && !entry.reach.generic);
      const commonApproved = done.filter((entry) => isApplication(entry) && entry.reach.generic);
      const ownDraft = waiting.filter((entry) => isApplication(entry) && !entry.reach.generic);
      const commonDraft = waiting.filter((entry) => isApplication(entry) && entry.reach.generic);
      if (ownApproved.length) {
        row("approved", names(ownApproved));
        continue;
      }
      if (commonApproved.length) {
        row("approved_common", `${names(commonApproved)}${ownDraft.length ? `; its own form is a draft: ${names(ownDraft)}` : ""}`);
        continue;
      }
      if (ownDraft.length) {
        row("draft", names(ownDraft));
        continue;
      }
      if (commonDraft.length) {
        row("draft_common", names(commonDraft));
        continue;
      }

      const madeFrom = new Set([...formsOf(approved), ...formsOf(drafts), ...drafts.filter((file) => file.policyId === list.id)].flatMap((file) => [file.sourceUrl, ...file.copies.map((copy) => copy.url)]));
      const offered = about(links)
        .filter((link) => !madeFrom.has(link.url))
        .map((link) => ({ link, attempt: attempted.get(`${link.policyId} ${link.url}`), named: kindFromWords({ label: link.label, address: link.url }) }));
      const mayBeApplication = offered.filter(({ link, named }) => link.listed || !named.certain || named.kind === "short_stay_application");
      const fresh = mayBeApplication.filter(({ attempt }) => !attempt);
      const failed = mayBeApplication.filter(({ attempt }) => attempt && FAILED_OUTCOMES.includes(attempt.outcome));
      const leftOut = offered.filter(({ attempt, named }) => attempt?.outcome === "out_of_scope" || named.kind === "long_stay").length;
      const tail = leftOut ? `; ${leftOut} linked form(s) left out as not for a short visit` : "";
      if (fresh.length) {
        row("to_draft", `${fresh.length} file(s): ${fresh.slice(0, 3).map(({ link }) => link.url).join(", ")}${fresh.length > 3 ? ", …" : ""}${tail}`);
        continue;
      }
      if (failed.length) {
        row("unread", `${failed.slice(0, 3).map(({ link, attempt }) => `${link.url}: ${attempt!.detail}`).join("; ")}${failed.length > 3 ? "; …" : ""}${tail}`);
        continue;
      }
      if (!myPages.length) {
        row("no_pages", "nothing has been fetched for it");
        continue;
      }
      if (online) {
        row("online", `"${online.quote}" (${online.url})${tail}`);
        continue;
      }
      if (others.length) {
        row("other_forms", `no application form among them${tail}`);
        continue;
      }
      const anyFile = myPages.some((page) => linksAnyFile(page.text));
      row(anyFile ? "no_form_file" : "no_file", `${myPages.length} page(s) stored${tail}`);
    }
  }
  return rows;
}

export type CoverageDeps = Partial<Omit<CoverageInput, "approved" | "drafts" | "attempts">> & { formsDir?: string };

export async function runCoverage(options: StageOptions, deps: CoverageDeps = {}): Promise<StageResult> {
  const wanted = (policyId: string) => !options.only.length || options.only.includes(policyId);
  const lists = (deps.lists ?? (await import("@/collector/registry")).loadSourceLists()).filter((list) => wanted(list.id));
  let pages = deps.pages;
  if (!pages) {
    const { db } = await import("@/collector/context");
    pages = await db().sourcePage.findMany({
      where: { status: "ok", ...(options.only.length ? { policyId: { in: options.only } } : {}) },
      select: { policyId: true, title: true, url: true, publisher: true, text: true, destinations: true },
      orderBy: [{ policyId: "asc" }, { id: "asc" }],
    });
  }
  const dir = deps.formsDir ?? FORMS_DIR;
  const rows = coverage({ lists, pages, approved: readFormFiles(dir), drafts: readFormFiles(join(dir, "candidates")), attempts: readAttempts(dir) });

  const summary = [`${rows.length} destination(s) in ${lists.length} policy list(s). "Form" here is the visa application a visitor fills in.`];
  const width = Math.max(...COVERAGE_STATUSES.map((status) => COVERAGE_LABELS[status].length));
  for (const status of COVERAGE_STATUSES) {
    const mine = rows.filter((row) => row.status === status);
    summary.push(`  ${COVERAGE_LABELS[status].padEnd(width)} ${String(mine.length).padStart(3)}  ${mine.map((row) => row.destination).join(" ")}`.trimEnd());
  }
  const alsoOnline = rows.filter((row) => row.online && row.status !== "online");
  if (alsoOnline.length) summary.push(`Pages also speak of applying online for: ${alsoOnline.map((row) => row.destination).join(" ")}`);

  summary.push("");
  for (const status of COVERAGE_STATUSES) {
    const groups = new Map<string, CoverageRow[]>();
    for (const row of rows.filter((entry) => entry.status === status)) {
      const key = `${row.policyId}\n${row.detail}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    if (!groups.size) continue;
    summary.push(`${COVERAGE_LABELS[status]}:`);
    for (const group of groups.values()) {
      const codes = group.map((row) => row.destination);
      const who = codes.length === 1 && codes[0] === group[0].policyId ? codes[0] : `${group[0].policyId} (${codes.join(" ")})`;
      summary.push(`  ${who}: ${group[0].detail}`);
    }
  }
  const problems = rows.filter((row) => row.status === "unread").map((row) => `${row.destination}: ${row.detail}`);
  return { summary, problems: [...new Set(problems)] };
}
