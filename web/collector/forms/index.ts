import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StageOptions, StageResult } from "@/collector/context";
import type { Asker } from "@/collector/extract/model";
import { officeToPdf } from "@/collector/fetch/office";
import { listedForms, pageResidents, pageScope, type SourceList } from "@/collector/registry";
import { countryName } from "@/lib/countries";
import { FORM_KIND_LABELS, formFileSchema, slug, type FormFile, type FormKind } from "@/lib/forms/schema";
import { decideScope, detectLanguages, fileKind, fileWords, kindFromWords, languageCode, languagesNamed } from "./describe";
import { draftFields, headerOf, readAbout } from "./draft";
import { addCopy, sameForm } from "./duplicates";
import { readLayout } from "./layout";

export const FORMS_DIR = join(import.meta.dirname, "../../../data/forms");

export type FormLink = {
  policyId: string;
  url: string;
  label: string;
  pageTitle: string;
  pageUrl: string;
  publisher: string;
  destinations: string[];
  residents: string[];
  listed: boolean;
};

export type StoredPage = { policyId: string; title: string; url: string; publisher: string; text: string; destinations?: string[]; residents?: string[] };

const LINK = /\[([^\]\n]{0,160})\]\((https?:\/\/[^)\s]+?\.(?:pdf|docx?|rtf|odt)(?:[?#][^)\s]*)?)\)/gi;
const ANY_FILE = /\]\((https?:\/\/[^)\s]+?\.(?:pdf|docx?|rtf|odt|xlsx?)(?:[?#][^)\s]*)?)\)/gi;
const IS_FORM =
  /applic|\bform\b|\bforms\b|anketa|formular|questionnaire|declaration|undertaking|invitation|sponsor|\bborang\b|permohonan|formulaire|formul[aá]rio|solicitud|\bdemande\b|antrag(?:sformular)?\b|анкет|заявлени|бланк|申请表|申請書|신청서|ba[sş]vuru|wniosek|aanvraag/i;
const NOT_FORM = /\bguide\b|manual|\blist\b|\bfees?\b|tariff|notice|instructions?\b|handbook|report|statistics|law\b|regulation|decree|press|\bsample\b|specimen|guidelines?/i;

export const isFormLink = (label: string, url: string) => IS_FORM.test(`${label} ${fileWords(url)}`) && !NOT_FORM.test(label);

export function findFormLinks(pages: readonly StoredPage[]): FormLink[] {
  const found = new Map<string, FormLink & { scoped: boolean; forEveryone: boolean }>();
  for (const page of pages) {
    const scope = page.destinations ?? [];
    const homes = page.residents ?? [];
    for (const [, rawLabel, url] of page.text.matchAll(LINK)) {
      const label = rawLabel.replace(/\s+/g, " ").trim();
      if (!isFormLink(label, url)) continue;
      const key = `${page.policyId} ${url}`;
      const had = found.get(key);
      if (!had) {
        found.set(key, {
          policyId: page.policyId,
          url,
          label,
          pageTitle: page.title,
          pageUrl: page.url,
          publisher: page.publisher,
          destinations: [...scope].sort(),
          residents: [...homes].sort(),
          listed: false,
          scoped: scope.length > 0,
          forEveryone: homes.length === 0,
        });
        continue;
      }
      const forEveryone = had.forEveryone || homes.length === 0;
      const residents = forEveryone ? [] : [...new Set([...had.residents, ...homes])].sort();
      if (scope.length) {
        const destinations = [...new Set([...(had.scoped ? had.destinations : []), ...scope])].sort();
        found.set(key, {
          ...had,
          ...(had.scoped ? {} : { label, pageTitle: page.title, pageUrl: page.url, publisher: page.publisher }),
          destinations,
          residents,
          scoped: true,
          forEveryone,
        });
      } else {
        found.set(key, { ...had, residents, forEveryone });
      }
    }
  }
  return [...found.values()].map((link) => ({
    policyId: link.policyId,
    url: link.url,
    label: link.label,
    pageTitle: link.pageTitle,
    pageUrl: link.pageUrl,
    publisher: link.publisher,
    destinations: link.destinations,
    residents: link.residents,
    listed: link.listed,
  }));
}

export const linksAnyFile = (text: string) => text.search(ANY_FILE) !== -1;

export function listedFormLinks(lists: readonly SourceList[]): FormLink[] {
  return lists.flatMap((list) =>
    listedForms(list).map((entry) => ({
      policyId: list.id,
      url: entry.url,
      label: entry.title,
      pageTitle: `Listed by hand in data/visa/sources/${list.id}.json`,
      pageUrl: entry.url,
      publisher: entry.publisher,
      destinations: [...(entry.destinations ?? [])].sort(),
      residents: [...(entry.servesResidents ?? [])].sort(),
      listed: true,
    })),
  );
}

export function allFormLinks(lists: readonly SourceList[], pages: readonly StoredPage[]): FormLink[] {
  const byId = new Map(lists.map((list) => [list.id, list]));
  const scoped = pages.map((page) => ({
    ...page,
    destinations: pageScope(byId.get(page.policyId), page.url, page.destinations ?? []),
    residents: pageResidents(byId.get(page.policyId), page.url, page.residents ?? []),
  }));
  const listed = listedFormLinks(lists);
  const taken = new Set(listed.map((link) => `${link.policyId} ${link.url}`));
  return [...listed, ...findFormLinks(scoped).filter((link) => !taken.has(`${link.policyId} ${link.url}`))];
}

export const wordToPdf = officeToPdf;

export type FormAttempt = {
  policyId: string;
  url: string;
  label: string;
  destinations: string[];
  listed: boolean;
  outcome: "drafted" | "known" | "copy" | "out_of_scope" | "not_downloaded" | "not_a_file" | "not_converted" | "unreadable" | "scan" | "no_fields";
  detail: string;
  formId?: string;
  kind?: FormKind;
  at: string;
};
export const FAILED_OUTCOMES: readonly FormAttempt["outcome"][] = ["not_downloaded", "not_a_file", "not_converted", "unreadable", "scan", "no_fields"];

const attemptsPath = (dir: string) => join(dir, "candidates", "attempts", "log.json");

export function readAttempts(dir: string): FormAttempt[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(attemptsPath(dir), "utf8"));
    return Array.isArray(parsed) ? (parsed as FormAttempt[]) : [];
  } catch {
    return [];
  }
}

function writeAttempts(dir: string, attempts: readonly FormAttempt[]) {
  mkdirSync(join(dir, "candidates", "attempts"), { recursive: true });
  writeFileSync(attemptsPath(dir), `${JSON.stringify(attempts, null, 2)}\n`);
}

export function readFormFiles(folder: string): FormFile[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith(".json"))
    .flatMap((name) => {
      try {
        const parsed = formFileSchema.safeParse(JSON.parse(readFileSync(join(folder, name), "utf8")));
        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });
}

export const writeFormFile = (folder: string, file: FormFile) =>
  writeFileSync(join(folder, `${file.id}.json`), `${JSON.stringify(formFileSchema.parse(file), null, 2)}\n`);

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const sameSet = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();

export type FormsOptions = StageOptions & {
  allKinds?: boolean;
};

export type FormsDeps = {
  lists?: SourceList[];
  pages?: StoredPage[];
  asker?: Asker;
  modelName?: string;
  download?: (url: string) => Promise<Uint8Array | string>;
  convert?: typeof wordToPdf;
  formsDir?: string;
  today?: string;
};

export async function runForms(options: FormsOptions, deps: FormsDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const dir = deps.formsDir ?? FORMS_DIR;
  const candidates = join(dir, "candidates");
  mkdirSync(candidates, { recursive: true });
  const today = deps.today ?? new Date().toISOString().slice(0, 10);

  const wanted = (policyId: string) => !options.only.length || options.only.includes(policyId);
  const lists = (deps.lists ?? (await import("@/collector/registry")).loadSourceLists()).filter((list) => wanted(list.id));
  const policies = new Map(lists.map((list) => [list.id, list]));

  let pages = deps.pages;
  if (!pages) {
    const { db } = await import("@/collector/context");
    pages = await db().sourcePage.findMany({
      where: { status: "ok", ...(options.only.length ? { policyId: { in: options.only } } : {}) },
      select: { policyId: true, title: true, url: true, publisher: true, text: true, destinations: true, residents: true },
      orderBy: [{ policyId: "asc" }, { id: "asc" }],
    });
  }
  const links = allFormLinks(lists, pages).filter((link) => wanted(link.policyId));
  if (links.length === 0) return { summary: ["No form is listed for these policies or linked from their stored pages."], problems };

  let asker = deps.asker;
  let modelName = deps.modelName ?? "model";
  const fromArchive = new Map<string, string>();
  const download =
    deps.download ??
    (async (url: string) => {
      const { httpGet, archiveGet } = await import("@/collector/fetch/transports");
      const loaded = await httpGet(url);
      if (loaded.ok) return loaded.body;
      const archived = await archiveGet(url, (address) => httpGet(address));
      if (!archived.ok) return loaded.reason;
      fromArchive.set(url, archived.capturedOn ?? "");
      return archived.body;
    });

  const approved = readFormFiles(dir);
  const drafts = new Map(readFormFiles(candidates).map((file) => [file.id, file]));
  const ids = new Set([...approved.map((file) => file.id), ...drafts.keys()]);
  const known = () => [...approved.map((file) => ({ file, approved: true })), ...[...drafts.values()].map((file) => ({ file, approved: false }))];
  const saveDraft = (file: FormFile) => {
    drafts.set(file.id, file);
    writeFormFile(candidates, file);
  };

  const attempts = new Map(readAttempts(dir).map((attempt) => [`${attempt.policyId} ${attempt.url}`, attempt]));
  const outOfScope: string[] = [];
  let drafted = 0;
  let copies = 0;

  for (const link of links) {
    if (options.limit !== undefined && drafted >= options.limit) {
      summary.push(`Stopped at the limit: ${links.length - links.indexOf(link)} form(s) not looked at.`);
      break;
    }
    const where = `${link.policyId} "${link.label}" (${link.url})`;
    const record = (outcome: FormAttempt["outcome"], detail: string, extra: Partial<FormAttempt> = {}) =>
      attempts.set(`${link.policyId} ${link.url}`, {
        policyId: link.policyId,
        url: link.url,
        label: link.label,
        destinations: link.destinations,
        listed: link.listed,
        outcome,
        detail,
        at: today,
        ...extra,
      });
    const failed = (outcome: FormAttempt["outcome"], detail: string) => {
      problems.push(`${where}: ${detail}`);
      record(outcome, detail);
    };

    const list = policies.get(link.policyId);
    const policy = { id: link.policyId, destinations: list?.destinations ?? (/^[A-Z]{2}$/.test(link.policyId) ? [link.policyId] : []) };
    if (!policy.destinations.length) {
      failed("unreadable", `no source list says which countries ${link.policyId} covers`);
      continue;
    }
    const mine = known().filter(({ file }) => file.policyId === link.policyId);

    const done = mine.find(({ file, approved: isApproved }) => isApproved && file.sourceUrl === link.url);
    if (done && !options.force) {
      summary.push(`${done.file.id}: already approved, left alone`);
      record("known", "already approved", { formId: done.file.id, kind: done.file.kind });
      continue;
    }
    const copied = mine.find(({ file }) => file.copies.some((copy) => copy.url === link.url));
    if (copied && !options.force) {
      summary.push(`${copied.file.id}: ${link.url} is already recorded as another copy of it, left alone`);
      record("copy", `another copy of ${copied.file.id}`, { formId: copied.file.id, kind: copied.file.kind });
      continue;
    }

    const named = kindFromWords({ label: link.label, address: link.url });
    if (named.kind === "long_stay" && !options.allKinds && !link.listed) {
      outOfScope.push(`${where}: ${named.why}`);
      record("out_of_scope", named.why, { kind: "long_stay" });
      continue;
    }

    const body = await download(link.url);
    if (typeof body === "string") {
      failed("not_downloaded", `not downloaded (${body})`);
      continue;
    }
    const sourceSha = sha256(body);
    const before = mine.find(({ file, approved: isApproved }) => !isApproved && file.sourceUrl === link.url)?.file;
    if (before && !options.force) {
      const had = before.sourceSha256 ?? (before.converted ? sourceSha : before.fileSha256);
      if (had === sourceSha) {
        if (!before.sourceSha256) saveDraft({ ...before, sourceSha256: sourceSha });
        summary.push(`${before.id}: draft already made from this file, left alone`);
        record("known", "draft already made from this file", { formId: before.id, kind: before.kind });
        continue;
      }
    }

    const twin = mine.find(({ file }) => file.id !== before?.id && !file.duplicateOf && (file.sourceSha256 === sourceSha || file.fileSha256 === sourceSha));
    if (twin && !options.force) {
      copies += 1;
      const union = [...new Set([...twin.file.destinations, ...link.destinations])].sort();
      const widened = !twin.file.generic && twin.file.destinations.length > 0 && !sameSet(twin.file.destinations, union);
      const homes = twin.file.servesResidents.length === 0 || link.residents.length === 0 ? [] : [...new Set([...twin.file.servesResidents, ...link.residents])].sort();
      const shared = twin.file.servesResidents.length > 0 && !sameSet(twin.file.servesResidents, homes);
      const sharedWith = homes.length ? `people living in ${homes.map(countryName).join(", ")}` : "everyone, wherever they live";
      if (twin.approved) {
        summary.push(
          `${twin.file.id} (approved): the same file is also at ${link.url}` +
            (widened ? `, on a page about ${link.destinations.map(countryName).join(", ")}: add them to the approved form by hand if it is theirs too` : "") +
            (shared ? `; that page is for ${sharedWith}: change who the approved form serves by hand if that is right` : ""),
        );
      } else {
        const destinations = widened ? union : twin.file.destinations;
        saveDraft(
          addCopy(
            { ...twin.file, destinations, servesResidents: homes },
            { url: link.url, foundOn: { title: link.pageTitle || link.pageUrl, url: link.pageUrl }, same: "file", languages: twin.file.languages },
          ),
        );
        summary.push(
          `${twin.file.id}: the same file is also at ${link.url}, recorded as another copy${widened ? `, and the form is now for ${destinations.map(countryName).join(", ")} too` : ""}` +
            (shared ? `, and it now serves ${sharedWith}` : ""),
        );
      }
      record("copy", `the same file as ${twin.file.id}`, { formId: twin.file.id, kind: twin.file.kind });
      continue;
    }

    const type = fileKind(body, link.url) ?? /\.(pdf|docx?|rtf|odt)(?:[?#].*)?$/i.exec(link.url)?.[1].toLowerCase() ?? null;
    if (!type) {
      failed("not_a_file", "the address does not give a PDF or Word file (a web page, or a file of another kind)");
      continue;
    }
    const converted = type !== "pdf";
    const pdf = converted ? await (deps.convert ?? wordToPdf)(body, type) : body;
    if (!pdf) {
      failed("not_converted", "a Word file that could not be turned into a PDF (is LibreOffice installed?)");
      continue;
    }
    let layout;
    try {
      layout = await readLayout(pdf);
    } catch (error) {
      failed("unreadable", `the PDF could not be read (${error instanceof Error ? error.message.slice(0, 120) : String(error)})`);
      continue;
    }
    if (!layout.fillable && layout.pages.every((page) => page.lines.length < 3)) {
      failed("scan", "a scan with no text of its own, so there is nothing to place fields by");
      continue;
    }

    const header = headerOf(layout);
    const worded = kindFromWords({ label: link.label, address: link.url, header });
    if (worded.kind === "long_stay" && !options.allKinds && !link.listed) {
      outOfScope.push(`${where}: ${worded.why}`);
      record("out_of_scope", worded.why, { kind: "long_stay" });
      continue;
    }

    if (!asker) {
      await import("dotenv/config");
      const { collectorModel, modelChoice, isConfigured, missingKey } = await import("@/lib/ai/providers");
      const { createAsker } = await import("@/collector/extract/model");
      const choice = modelChoice("collect");
      if (!isConfigured(choice.provider)) throw new Error(`No model to draft the forms with: ${missingKey(choice.provider, "COLLECT_PROVIDER")}.`);
      asker = createAsker(collectorModel(choice), { log: options.log, maxOutputTokens: choice.provider === "anthropic" ? 16_000 : undefined });
      modelName = `${choice.provider}/${choice.model}`;
    }
    options.log(`${link.policyId} "${link.label}": ${layout.pageCount} page(s), ${layout.fillable ? "fillable" : "flat"}${converted ? ", from a Word file" : ""}`);
    const about = await readAbout(asker, layout, link);
    drafted += 1;
    const title = about.title || link.label;

    const titled = kindFromWords({ label: title });
    const read: FormKind = worded.kind !== "other" ? worded.kind : titled.kind !== "other" ? titled.kind : worded.certain || titled.certain ? "other" :  (about.kind ?? "other");
    const kind = before?.scopeFrom === "reviewer" ? before.kind : read;
    if (kind === "long_stay" && !options.allKinds && !link.listed) {
      const why = titled.kind === "long_stay" ? titled.why : `the model read "${title}" as a form for work, study or residence`;
      outOfScope.push(`${where}: ${why}`);
      record("out_of_scope", why, { kind });
      continue;
    }

    const formText = layout.pages.map((page) => page.lines.map((line) => line.text).join("\n")).join("\n");
    const scope = decideScope({
      policy,
      listed: link.destinations,
      header: header.slice(0, 12).join("\n"),
      formText,
      claimed: about.countries,
      context: `${link.publisher} ${link.listed ? "" : link.pageTitle}`,
    });
    const found = [...new Set([...detectLanguages(formText), ...languagesNamed(fileWords(link.url), link.label)])];
    const languages = (found.length ? found : about.languages.map(languageCode).filter((code): code is string => code !== null)).slice(0, 6);
    if (before?.scopeFrom === "reviewer") Object.assign(scope, { destinations: before.destinations, generic: before.generic, scopeFrom: "reviewer", notes: [] });
    const servesResidents = before?.scopeFrom === "reviewer" ? before.servesResidents : link.residents;
    const notes = [...scope.notes];
    if (servesResidents.length) {
      notes.push(
        `Found only on a page of the mission that serves people living in ${servesResidents.map(countryName).join(", ")}: it will be offered to them, before the country's general form, and to nobody else. Check that it is that mission's own edition.`,
      );
    }
    if (kind === "long_stay") notes.push(`${FORM_KIND_LABELS.long_stay}: drafted because it was asked for or listed by hand.`);
    if (fromArchive.has(link.url)) {
      const day = fromArchive.get(link.url);
      notes.push(`The site did not hand the file over, so this is the web archive's copy${day ? ` of ${day}` : ""}: check that it is the edition in use today.`);
    }

    const draft = await draftFields(asker, layout, options.log);
    if (draft.fields.length === 0) {
      failed("no_fields", `the model found no place to fill in${draft.notes.length ? ` (${draft.notes[0]})` : ""}`);
      continue;
    }

    const country = policy.destinations.length > 1 && scope.destinations.length === 1 ? `${link.policyId}-${scope.destinations[0]}` : link.policyId;
    const prefix = servesResidents.length === 1 ? `${country}-${servesResidents[0]}` : country;
    let id = before?.id ?? "";
    for (let n = 1; !id; n += 1) {
      const tried = `${prefix.toLowerCase()}-${slug(title) || "form"}${n > 1 ? `-${n}` : ""}`;
      if (!ids.has(tried)) id = tried;
    }
    const issuer = about.issuer || link.publisher;
    const file: FormFile = formFileSchema.parse({
      id,
      policyId: link.policyId,
      title,
      issuer,
      sourceUrl: link.url,
      foundOn: { title: link.pageTitle || link.pageUrl, url: link.pageUrl },
      fileSha256: sha256(pdf),
      sourceSha256: sourceSha,
      pages: layout.pageCount,
      fillable: layout.fillable,
      converted,
      draftedBy: modelName,
      draftedAt: today,
      fields: draft.fields,
      sources: [{ id: "form", title, publisher: issuer || undefined, url: link.url, checkedAt: today }],
      destinations: scope.destinations,
      generic: scope.generic,
      scopeFrom: scope.scopeFrom,
      servesResidents,
      kind,
      languages,
      publishedBy: link.publisher || about.mission || issuer,
      forWhom: before?.forWhom || about.forWhom || "",
      notes,
      copies: before?.copies ?? [],
    });

    const edition = mine.find(({ file: other }) => other.id !== before?.id && !other.duplicateOf && sameForm(other, file));
    if (edition && !options.force) {
      copies += 1;
      if (!edition.approved) {
        saveDraft(addCopy(edition.file, { url: link.url, foundOn: file.foundOn, same: "form", languages: file.languages }));
      }
      summary.push(
        `${edition.file.id}${edition.approved ? " (approved)" : ""}: ${link.url} is another edition of it (same title and fields${languages.length ? `, printed in ${languages.join(", ")}` : ""})` +
          (edition.approved ? "" : ", recorded as another copy"),
      );
      record("copy", `another edition of ${edition.file.id}`, { formId: edition.file.id, kind });
      continue;
    }

    ids.add(id);
    saveDraft(file);
    writeFileSync(join(candidates, `${id}.pdf`), pdf);
    const whose = scope.generic
      ? `the common form of ${link.policyId}, no country's own`
      : `for ${scope.destinations.map(countryName).join(", ")}${scope.scopeFrom === "form_text" ? " (named on the form)" : scope.scopeFrom === "source_list" ? " (from the source list)" : ""}`;
    summary.push(
      `${id}: ${FORM_KIND_LABELS[kind].toLowerCase()}, ${whose}${servesResidents.length ? `, the edition for people living in ${servesResidents.map(countryName).join(", ")}` : ""}; ${file.fields.length} field(s) on ${layout.pages.length} page(s)` +
        `${layout.fillable ? ", boxes from the file's own fields" : ", boxes placed by the text"} → forms/candidates/${id}.json`,
    );
    record("drafted", `${file.fields.length} fields`, { formId: id, kind });
    for (const note of draft.notes) problems.push(`${id}: ${note}`);
    for (const note of scope.notes.filter((line) => !scope.generic || !line.startsWith("Found on a page"))) problems.push(`${id}: ${note}`);
    if (layout.pageCount > layout.pages.length) problems.push(`${id}: only the first ${layout.pages.length} of ${layout.pageCount} pages were drafted`);
  }

  writeAttempts(dir, [...attempts.values()]);
  if (outOfScope.length) {
    summary.push(`Left out, not for a short visit (${outOfScope.length}). Draft them anyway with --all-kinds:`);
    summary.push(...outOfScope.map((line) => `  ${line}`));
  }
  if (copies) summary.push(`${copies} address(es) turned out to be a form that is already here, and were recorded as its copies.`);
  if (drafted) summary.push(`Read ${drafted} form(s) with ${modelName}. Check each draft at /forms/review before it is used.`);
  return { summary, problems };
}
