import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { StageOptions, StageResult } from "@/collector/context";
import { mapName, placesIn } from "@/collector/extract/names";
import { fileWords, kindFromWords } from "@/collector/forms/describe";
import { isFormLink } from "@/collector/forms/index";
import { VISA_WORDS } from "@/collector/missions";
import { CANDIDATES_DIR, DECLINED_DOCUMENTS, SOURCES_DIR, loadSourceLists, sourceListSchema, type SourceList, type SourceListPage } from "@/collector/registry";
import { countries as allCountries, countryName, isCountryCode } from "@/lib/countries";
import { slug } from "@/lib/forms/schema";

export type StoredPage = {
  policyId: string;
  title: string;
  url: string;
  publisher: string;
  official: boolean;
  text: string;
  destinations?: string[];
  residents?: string[];
};

export type DocumentLink = {
  policyId: string;
  url: string;
  label: string;
  labels: string[];
  heading: string;
  under: string;
  pageTitle: string;
  pageUrl: string;
  publisher: string;
  official: boolean;
  destinations: string[];
  residents: string[];
};

export type ProposedDocument = { keep: boolean; why: string; foundOn: string; page: SourceListPage };
export type DocumentsFile = { listId: string; proposedAt: string; documents: ProposedDocument[] };
export type Declined = Record<string, string[]>;

export const documentsFile = (listId: string, folder = CANDIDATES_DIR) => join(folder, `${listId}.documents.json`);

const LINK = /\[([^\]\n]{0,200})\]\((https?:\/\/[^)\s]+?\.(pdf|docx?|rtf|odt|xlsx?|ods)(?:[?#][^)\s]*)?)\)/gi;
const SHEET = /^(?:xlsx?|ods)$/i;
const bare = (url: string) => url.replace(/#.*$/, "").replace(/\/$/, "");

export function findDocumentLinks(pages: readonly StoredPage[]): DocumentLink[] {
  const found = new Map<string, DocumentLink & { scoped: boolean; forEveryone: boolean }>();
  for (const page of pages) {
    const scope = page.destinations ?? [];
    const homes = page.residents ?? [];
    const trail: string[] = [];
    for (const line of page.text.split("\n")) {
      const title = /^(#{1,6})\s+(.*)$/.exec(line);
      if (title) {
        trail.length = title[1].length - 1;
        trail[title[1].length - 1] = title[2].replace(/[\s:]+$/, "").trim();
      }
      const above = trail.filter(Boolean);
      for (const [, rawLabel, url, extension] of line.matchAll(LINK)) {
        const label = rawLabel.replace(/\s+/g, " ").trim();
        if (!SHEET.test(extension) && isFormLink(label, url)) continue;
        const key = `${page.policyId} ${bare(url)}`;
        const had = found.get(key);
        if (!had) {
          found.set(key, {
            policyId: page.policyId,
            url,
            label,
            labels: [label],
            heading: above.at(-1) ?? "",
            under: above.join(" > "),
            pageTitle: page.title,
            pageUrl: page.url,
            publisher: page.publisher,
            official: page.official,
            destinations: [...scope].sort(),
            residents: [...homes].sort(),
            scoped: scope.length > 0,
            forEveryone: homes.length === 0,
          });
          continue;
        }
        const forEveryone = had.forEveryone || homes.length === 0;
        const residents = forEveryone ? [] : [...new Set([...had.residents, ...homes])].sort();
        const destinations = !had.scoped || !scope.length ? [] : [...new Set([...had.destinations, ...scope])].sort();
        const labels = had.labels.includes(label) || !label ? had.labels : [...had.labels, label];
        found.set(key, { ...had, labels, destinations, residents, scoped: had.scoped && scope.length > 0, forEveryone });
      }
    }
  }
  return [...found.values()].map((link) => ({
    policyId: link.policyId,
    url: link.url,
    label: link.label,
    labels: link.labels,
    heading: link.heading,
    under: link.under,
    pageTitle: link.pageTitle,
    pageUrl: link.pageUrl,
    publisher: link.publisher,
    official: link.official,
    destinations: link.destinations,
    residents: link.residents,
  }));
}

const SIZE_NOTE = /[\s|,(–-]*\(?\b(?:pdf|docx?|xlsx?|rtf|odt|file|download)?[\s,/|]*\d+(?:[.,]\d+)?\s?(?:kb|mb|ko|mo|кб|мб)(?:\b|(?=\d))\)?/gi;
const KIND_NOTE = /\s*[([|]?\s*\.?\b(?:pdf|docx?|xlsx?|rtf|odt)\b\s*[)\]|]?\s*(?=$|[|,])/gi;
const WINDOW_NOTE = /\(?\s*(?:pdf\s*[-–,]\s*)?(?:opens? in (?:a )?)?new (?:window|tab)\s*\)?/gi;
const VAGUE = /^(?:https?:\/\/.*|(?:please )?(?:click|see|read|view|open) (?:here|more|this)\b.*|here|download(?: (?:file|here|pdf|document))?|more(?: information| info)?|link|file|document|image download|pdf|annex|attachment|\d+)$/i;

export function cleanLabel(label: string) {
  return label
    .replace(WINDOW_NOTE, " ")
    .replace(SIZE_NOTE, " ")
    .replace(KIND_NOTE, " ")
    .replace(/\s*\|\s*[A-Za-z]?\s*$/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s|:;,.(–-]+|[\s|:;,.(–-]+$/g, "")
    .trim();
}

function fileName(url: string) {
  const last = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
  }
  return decoded.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[-_.+]+/g, " ").replace(/\s+/g, " ").trim();
}

function pathWords(url: string) {
  const path = new URL(url).pathname;
  try {
    return decodeURIComponent(path).replace(/[-_.+/]+/g, " ");
  } catch {
    return path.replace(/[-_.+/]+/g, " ");
  }
}

export function titleFor(link: Pick<DocumentLink, "label" | "url" | "heading" | "pageTitle"> & { labels?: string[] }) {
  const label = cleanLabel(link.label);
  const name = fileName(link.url);
  const all = [...new Set((link.labels ?? []).map(cleanLabel).filter((each) => each && !VAGUE.test(each) && !/^\S*_\S*$/.test(each)))];
  if (all.length > 1) return `${link.pageTitle ? `${link.pageTitle}: ` : ""}${all.join(", ")}`.slice(0, 160);
  const onlyPlace = mapName(label).kind === "country";
  if (label.length >= 12 && !VAGUE.test(label) && !onlyPlace) return label.slice(0, 160);
  const from = link.heading || link.pageTitle;
  if (label && !VAGUE.test(label)) return (from ? `${from}: ${label}` : name ? `${label} (${name})` : label).slice(0, 160);
  return (name.split(" ").length >= 2 ? name : from ? `${from}: ${name || "document"}` : name || "Document").slice(0, 160);
}

const OTHER_SUBJECT: [RegExp, string][] = [
  [/\bholidays?\b|\bvoters?\b|\belections?\b|\btenders?\b|\bprocurement\b|\bvacanc(?:y|ies)\b|\brecruit\w*|\bcareers?\b|\bscholarships?\b|\bnewsletter\b|\bpress release\b|\bannual report\b|\bbrochure\b|\bmuseums?\b|\bmonuments?\b|\bchambers?\b/, "something other than visiting"],
  [/\blegali[sz]ation\b|\bapostille\b|\battestation\b|\bnotar\w*|\bpower of attorney\b|\bpolice clearance\b|\b(?:birth|marriage|death) (?:certificates?|registration)\b|\bcitizenship\b|\bdriv(?:ing|er)\b|\bpensions?\b|\bwelfare\b|\boverseas citizen\b|\boci\b|\bpassport (?:application|renewal|services?|fees?)\b/, "a service for the country's own citizens"],
  [/\bdata protection\b|\bprivacy\b|\bgdpr\b|\bdsgvo\b|\bdatenschutz\w*|\bcookies?\b|\baccessibility\b/, "data protection, not the rules for visiting"],
  [/\b(?:law|act|decree|ordinance|ley|loi|gesetz|verordnung)\b(?! enforcement)|\bofficial (?:gazette|journal)\b|\bregulation (?:ec|eu)\b|\bdirective\b|\bagreements?\b|\btreat(?:y|ies)\b|закон|постановлени|соглашени/, "a legal text: long, and the listed pages already say what it means for visitors"],
];
const NOT_SHORT = /\bstud(?:y|ies|ents?)\b|\blabou?r\b|\bemployment\b|\bjob ?seekers?\b|\bwork(?:ers?)?\b(?! (?:history|hours|days))|öğrenim|çalışma/;
const VISITING =
  /\bviz[aeu]\b|\bentry\b|\bexempt\w*|\bwaiver\b|\bfees?\b|\btariffs?\b|\bcheck ?lists?\b|\bsupporting documents?\b|\brequire\w*|\btransit\b|\binvitations?\b|\binsurance\b|\bconsular\b|\bborder\b|\barrival\b|\btourist\b|\btourism\b|\bvisitors?\b|\bshort[- ]stay\b|\bpermits?\b|\beta\b|\bimmigration\b/i;
const BY_PASSPORT = /\bnationals?\b|\bcitizens?\b|\bpassport holders?\b|\bnationalit(?:y|ies)\b/i;
const FILLER = /^(?:pdf|docx?|xlsx?|kb|mb|file|download|version|form|the|in|a|of|to|for|click|here|see|read|view|open|this|document|copy|language|translation|translated|text|full|\d+)$/;
const ENGLISH = /^(?:en|eng|english)$/;
const CODES_AT_END: Record<string, string> = Object.fromEntries(
  "pt fr de es ru ar zh cn:zh tr nl pl jp:ja ja ko kr:ko uk ua:uk ro bg el gr:el hu cs cz:cs sk sl hr sr lt lv et fi sv se:sv da dk:da fa he vi th"
    .split(" ")
    .map((entry) => [entry.split(":")[0], entry.split(":").at(-1)!]),
);

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const wordsOf = (text: string) => plain(text).split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
const NOT_LATIN = /[^\u0000-\u024f]/;
const VARIANT = /^(?:traditional|simplified|latin|cyrillic|brasil)$/;
const languageName = (code: string) => new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;

let languageNames: Map<string, string> | undefined;

function languages() {
  if (languageNames) return languageNames;
  const names = new Map<string, string>();
  const places = new Set(allCountries.map((country) => plain(country.name)));
  const add = (name: string | undefined, code: string) => {
    const word = plain(name ?? "");
    if (word === code || /\s/.test(word) || places.has(word)) return;
    if (word.length >= 4 || NOT_LATIN.test(word)) names.set(word, languageName(code));
  };
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (const first of letters) {
    for (const second of letters) {
      const code = first + second;
      if (languageName(code) === code) continue;
      add(languageName(code), code);
      try {
        add(new Intl.DisplayNames([code], { type: "language" }).of(code), code);
      } catch {
      }
    }
  }
  languageNames = names;
  return names;
}

function languageOf(word: string): string | undefined {
  const exact = languages().get(word);
  if (exact || !NOT_LATIN.test(word)) return exact;
  for (const [name, language] of languages()) {
    if (name.length >= 2 && NOT_LATIN.test(name) && word.includes(name)) return language;
  }
  return undefined;
}

export function otherLanguage(label: string, url: string): string | null {
  const name = wordsOf(fileName(url));
  const words = [...wordsOf(cleanLabel(label)), ...name];
  if (words.some((word) => ENGLISH.test(word))) return null;
  const found = [...new Set(words.flatMap((word) => languageOf(word) ?? []))];
  const other = new Set(words.filter((word) => !FILLER.test(word) && !VARIANT.test(word) && !languageOf(word) && !placesIn(word).size));
  if (found.length && other.size <= 1) return found.join(", ");
  const code = name.length > 1 ? CODES_AT_END[name.at(-1)!] : undefined;
  return code ? languageName(code) : null;
}

const namesLanguage = (text: string) => wordsOf(text).some((word) => !ENGLISH.test(word) && languageOf(word) !== undefined);

const GOVERNMENT = /(?:^|\.)(?:gov|gob|gouv|govt|go|gv|mil)(?:\.[a-z]{2})?$|(?:^|\.)(?:europa\.eu|admin\.ch|bund\.de)$/;
const FILE_HOST = /(?:^|\.)(?:ctfassets\.net|storyblok\.com|amazonaws\.com|cloudfront\.net|windows\.net|azureedge\.net|googleapis\.com|cloudinary\.com)$/;

function siteOf(url: string) {
  const parts = new URL(url).hostname.toLowerCase().replace(/^www\./, "").split(".");
  const shared = parts.length > 2 && /^(?:co|com|org|net|ne|or)$/.test(parts.at(-2) ?? "");
  return parts.slice(shared ? -3 : -2).join(".");
}

export type Judgement = { keep: boolean; why: string; servesResidents?: string[] };

export function judgeDocument(link: DocumentLink, list: Pick<SourceList, "destinations">): Judgement {
  const name = fileWords(link.url);
  const label = cleanLabel(link.label);
  const named = `${label} ${name}`;
  const lowered = named.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  const shortOnly = "and Huss covers short visits only";

  const kind = kindFromWords({ label, address: link.url });
  if (kind.kind === "long_stay") return { keep: false, why: `${kind.why}, ${shortOnly}` };
  const notShort = NOT_SHORT.exec(lowered);
  if (notShort) return { keep: false, why: `"${notShort[0].trim()}" in its name is about work or study, ${shortOnly}` };
  if (link.heading && kindFromWords({ label: link.heading }).kind === "long_stay") {
    return { keep: false, why: `it is under the heading "${link.heading.slice(0, 60)}", ${shortOnly}` };
  }
  const language = otherLanguage(link.label, link.url);
  if (language) return { keep: false, why: `a copy in another language (${language}): the English one is enough, if the page has it` };
  for (const [pattern, what] of OTHER_SUBJECT) {
    const hit = pattern.exec(lowered);
    if (hit) return { keep: false, why: `"${hit[0].trim()}" is about ${what}` };
  }
  const host = new URL(link.url).hostname.toLowerCase();
  if (siteOf(link.url) !== siteOf(link.pageUrl) && !GOVERNMENT.test(host) && !FILE_HOST.test(host)) {
    return { keep: false, why: `it is on another site (${host}): keep it only if that site is the authority's own` };
  }
  const places: [string, string][] = [
    [named, "its name"],
    [link.under, `the headings above it ("${link.under.slice(-70)}")`],
    [pathWords(link.url), "its address"],
  ];
  let why = "";
  for (const [words, where] of places) {
    const about = VISA_WORDS.exec(words) ?? VISITING.exec(words);
    if (about) {
      why = `"${about[0].trim()}" in ${where}`;
      break;
    }
  }
  if (!why) return { keep: false, why: "neither its name, the headings above it nor its address say it is about visiting" };

  if (link.residents.length) return { keep: true, why, servesResidents: link.residents };
  const abroad = (text: string) => [...placesIn(text)].filter((code) => isCountryCode(code) && !list.destinations.includes(code));
  const labels = link.labels.map(cleanLabel);
  const inLabels = [...new Set(labels.flatMap(abroad))].sort();
  const countries = inLabels.length ? inLabels : abroad(named);
  const tooMany = inLabels.length ? countries.length > 8 : countries.length !== 1;
  if (!countries.length || tooMany || BY_PASSPORT.test(`${labels.join(" ")} ${name}`) || labels.some(namesLanguage)) return { keep: true, why };
  const place = countries.map(countryName).join(", ");
  const oneCountry = link.destinations.length === 1 || list.destinations.length === 1;
  if (!oneCountry) {
    return { keep: true, why: `${why}. It names ${place}: if it is for people applying there, give it the one country it belongs to in \`destinations\` and \`servesResidents\`: ${JSON.stringify(countries)}` };
  }
  return { keep: true, why: `${why}. It names ${place}, so it is set to serve people living there: check that, or delete \`servesResidents\``, servesResidents: countries };
}

export function proposeDocuments(
  list: SourceList,
  links: readonly DocumentLink[],
  known: { stored: Iterable<string>; declined: Iterable<string> },
): ProposedDocument[] {
  const taken = new Set([...list.pages.map((page) => bare(page.url)), ...[...known.stored].map(bare), ...[...known.declined].map(bare)]);
  const ids = new Set(list.pages.map((page) => page.id));
  const proposed: ProposedDocument[] = [];
  for (const link of links) {
    if (link.policyId !== list.id || taken.has(bare(link.url))) continue;
    taken.add(bare(link.url));
    const { keep, why, servesResidents } = judgeDocument(link, list);
    const prefix = link.destinations.length === 1 && list.destinations.length > 1 ? `${link.destinations[0].toLowerCase()}-` : "";
    const base = `${prefix}doc-${slug(fileWords(link.url)).slice(0, 48) || "file"}`;
    let id = base;
    for (let n = 2; ids.has(id); n += 1) id = `${base}-${n}`;
    ids.add(id);
    proposed.push({
      keep,
      why,
      foundOn: link.pageUrl,
      page: {
        id,
        url: link.url,
        title: titleFor(link),
        publisher: link.publisher,
        official: link.official,
        follow: 0,
        ...(link.destinations.length ? { destinations: link.destinations } : {}),
        ...(servesResidents?.length ? { servesResidents } : {}),
      },
    });
  }
  return proposed.sort((a, b) => Number(b.keep) - Number(a.keep));
}

export function readDeclined(path = DECLINED_DOCUMENTS): Declined {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Declined;
}

function writeDeclined(declined: Declined, path: string) {
  const sorted = Object.fromEntries(
    Object.keys(declined)
      .sort()
      .map((id) => [id, [...new Set(declined[id])].sort()]),
  );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`);
}

export type DocumentsDeps = {
  lists?: SourceList[];
  pages?: StoredPage[];
  stored?: { policyId: string; url: string }[];
  candidatesDir?: string;
  sourcesDir?: string;
  declinedFile?: string;
  today?: string;
};

const reasonKind = (why: string) =>
  /short visits only/.test(why)
    ? "for a long stay"
    : /^a copy in another language/.test(why)
      ? "in another language"
      : /another site/.test(why)
        ? "on another site"
        : /^neither/.test(why)
          ? "not named for visiting"
          : "about something else";

export async function runDocuments(options: StageOptions, deps: DocumentsDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const folder = deps.candidatesDir ?? CANDIDATES_DIR;
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  const lists = (deps.lists ?? loadSourceLists()).filter((list) => !options.only.length || options.only.includes(list.id));
  for (const id of options.only) {
    if (!lists.some((list) => list.id === id)) problems.push(`${id}: there is no source list with this ID`);
  }

  let pages = deps.pages;
  let stored = deps.stored;
  if (!pages || !stored) {
    const { db } = await import("@/collector/context");
    const where = options.only.length ? { policyId: { in: options.only } } : {};
    pages ??= await db().sourcePage.findMany({
      where: { status: "ok", ...where },
      select: { policyId: true, title: true, url: true, publisher: true, official: true, text: true, destinations: true, residents: true },
      orderBy: [{ policyId: "asc" }, { id: "asc" }],
    });
    stored ??= await db().sourcePage.findMany({ where, select: { policyId: true, url: true } });
  }
  const declined = options.force ? {} : readDeclined(deps.declinedFile);
  const links = findDocumentLinks(pages);

  let total = 0;
  let suggested = 0;
  for (const list of lists) {
    const documents = proposeDocuments(list, links, {
      stored: stored.filter((page) => page.policyId === list.id).map((page) => page.url),
      declined: declined[list.id] ?? [],
    });
    const path = documentsFile(list.id, folder);
    if (!documents.length) {
      if (existsSync(path)) rmSync(path);
      continue;
    }
    mkdirSync(folder, { recursive: true });
    const file: DocumentsFile = { listId: list.id, proposedAt: today, documents };
    writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
    const kept = documents.filter((document) => document.keep).length;
    const reasons = new Map<string, number>();
    for (const document of documents) if (!document.keep) reasons.set(reasonKind(document.why), (reasons.get(reasonKind(document.why)) ?? 0) + 1);
    const left = [...reasons].sort((a, b) => b[1] - a[1]).map(([reason, count]) => `${count} ${reason}`);
    summary.push(
      `${list.id.padEnd(9)} ${String(documents.length).padStart(3)} linked document(s) not read: ${kept} suggested to keep` +
        (left.length ? `, ${documents.length - kept} not (${left.join(", ")})` : ""),
    );
    total += documents.length;
    suggested += kept;
    for (const document of documents) options.log(`${document.keep ? "keep" : "skip"}  ${list.id} ${document.page.title.slice(0, 70)} | ${document.page.url}`);
  }
  if (!total) {
    summary.push("Every document the stored pages link to is listed, read, left to the forms stage, or declined before.");
    return { summary, problems };
  }
  summary.push(
    "",
    `${total} document(s) in data/visa/candidates/<ID>.documents.json, ${suggested} of them with \`keep\` set to true. Nothing is read yet.`,
    "Open each file, set `keep` to true or false (and correct `title`, `destinations`, `servesResidents` where needed), then",
    "`npm run collect -- documents-accept --only <ID>` adds the kept ones to data/visa/sources/<ID>.json and records the rest in",
    "data/visa/declined-documents.json so they are not proposed again. After that: fetch and index as usual.",
  );
  return { summary, problems };
}

export async function runDocumentsAccept(options: StageOptions, deps: DocumentsDeps = {}): Promise<StageResult> {
  const sources = deps.sourcesDir ?? SOURCES_DIR;
  const folder = deps.candidatesDir ?? CANDIDATES_DIR;
  const declinedPath = deps.declinedFile ?? DECLINED_DOCUMENTS;
  const summary: string[] = [];
  const problems: string[] = [];
  const ids = options.only.length ? options.only : (deps.lists ?? loadSourceLists()).map((list) => list.id);
  const declined = readDeclined(declinedPath);
  let declinedNow = 0;

  for (const id of ids) {
    const proposed = documentsFile(id, folder);
    if (!existsSync(proposed)) {
      if (options.only.length) problems.push(`${id}: there is no candidates/${id}.documents.json to accept`);
      continue;
    }
    let documents: ProposedDocument[];
    try {
      documents = (JSON.parse(readFileSync(proposed, "utf8")) as DocumentsFile).documents;
    } catch (error) {
      problems.push(`${id}: candidates/${id}.documents.json is not valid JSON (${error instanceof Error ? error.message : String(error)}). Nothing was written`);
      continue;
    }
    const path = join(sources, `${id}.json`);
    const list = JSON.parse(readFileSync(path, "utf8")) as { pages: SourceListPage[] };
    const urls = new Set(list.pages.map((page) => bare(page.url)));
    const taken = new Set(list.pages.map((page) => page.id));
    let added = 0;
    for (const { page, foundOn } of documents.filter((document) => document.keep === true)) {
      if (urls.has(bare(page.url))) continue;
      let pageId = page.id;
      for (let n = 2; taken.has(pageId); n += 1) pageId = `${page.id}-${n}`;
      const from = list.pages.findIndex((entry) => bare(entry.url) === bare(foundOn));
      let after = from;
      while (after !== -1 && list.pages[after + 1]?.id.includes("doc-") && list.pages[after + 1].publisher === page.publisher) after += 1;
      list.pages.splice(after === -1 ? list.pages.length : after + 1, 0, { ...page, id: pageId });
      urls.add(bare(page.url));
      taken.add(pageId);
      added += 1;
    }
    const checked = sourceListSchema.safeParse(list);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      const at = typeof issue?.path[1] === "number" ? ` (${list.pages[issue.path[1]]?.url})` : "";
      problems.push(`${id}: the list with the documents added does not fit the schema: ${issue?.path.join(".")}${at}: ${issue?.message}. Nothing was written`);
      continue;
    }
    const refused = documents.filter((document) => document.keep !== true).map((document) => document.page.url);
    if (added) writeFileSync(path, `${JSON.stringify(list, null, 2)}\n`);
    if (refused.length) declined[id] = [...(declined[id] ?? []), ...refused];
    declinedNow += refused.length;
    rmSync(proposed);
    summary.push(
      `${id}: ${added} document(s) added to sources/${id}.json, ${refused.length} declined${added ? `. Next: \`npm run collect -- run --only ${id}\`` : ""}`,
    );
  }
  if (declinedNow) writeDeclined(declined, declinedPath);
  if (!summary.length && !problems.length) summary.push("No proposed documents to accept. `npm run collect -- documents` proposes them.");
  return { summary, problems };
}
