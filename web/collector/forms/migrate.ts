import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { StageOptions, StageResult } from "@/collector/context";
import { pageScope, type SourceList } from "@/collector/registry";
import { countryName } from "@/lib/countries";
import { FORM_KIND_LABELS, FORM_KINDS, formFileSchema, type FormFile } from "@/lib/forms/schema";
import { decideScope, detectLanguages, fileWords, kindFromWords, languagesNamed } from "./describe";
import { addCopy, copyOf, groupCopies, sameFile } from "./duplicates";
import { FORMS_DIR, writeFormFile } from "./index";
import { readLayout } from "./layout";

export type MigrateOptions = StageOptions & {
  approved?: boolean;
};

export type MigrateDeps = {
  lists?: SourceList[];
  formsDir?: string;
  readText?: (pdfPath: string) => Promise<{ header: string[]; text: string } | null>;
};

async function textOfPdf(path: string) {
  if (!existsSync(path)) return null;
  try {
    const layout = await readLayout(new Uint8Array(readFileSync(path)));
    const lines = layout.pages.flatMap((page) => page.lines.map((line) => line.text));
    return { header: (layout.pages[0]?.lines ?? []).slice(0, 25).map((line) => line.text), text: lines.join("\n") };
  } catch {
    return null;
  }
}

const comparable = (url: string) => url.replace(/#.*$/, "").replace(/\/$/, "");

export async function runFormsMigrate(options: MigrateOptions, deps: MigrateDeps = {}): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const dir = deps.formsDir ?? FORMS_DIR;
  const candidates = join(dir, "candidates");
  const lists = deps.lists ?? (await import("@/collector/registry")).loadSourceLists();
  const policies = new Map(lists.map((list) => [list.id, list]));
  const readText = deps.readText ?? textOfPdf;
  if (!existsSync(candidates)) return { summary: ["There are no drafts to migrate."], problems };

  const files = new Map<string, FormFile>();
  const folderOf = new Map<string, string>();
  const isApproved = (id: string) => folderOf.get(id) === dir;
  const changed = new Set<string>();
  const outOfScope: string[] = [];
  const generic: string[] = [];
  let described = 0;

  const names = (folder: string) => readdirSync(folder).filter((entry) => entry.endsWith(".json")).sort().map((name) => ({ folder, name }));
  for (const { folder, name } of [...names(dir), ...names(candidates)]) {
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(readFileSync(join(folder, name), "utf8")) as Record<string, unknown>;
    } catch {
      problems.push(`${name}: not read (it is not JSON)`);
      continue;
    }
    const parsed = formFileSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push(`${name}: not a form file (${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message})`);
      continue;
    }
    let file = parsed.data;
    if (options.only.length && !options.only.includes(file.policyId)) continue;
    if (files.has(file.id)) continue;
    files.set(file.id, file);
    folderOf.set(file.id, folder);
    const writes = folder !== dir || Boolean(options.approved);

    const list = policies.get(file.policyId);
    const decided = file.scopeFrom === "reviewer";
    const needs = {
      kind: !decided && (options.force || raw.kind === undefined || raw.scopeFrom === undefined),
      scope: !decided && (options.force || raw.scopeFrom === undefined),
      languages: options.force || !file.languages.length,
      publisher: options.force || !file.publishedBy,
    };
    if (!needs.kind && !needs.scope && !needs.languages && !needs.publisher) continue;

    const read = needs.languages || needs.scope || needs.kind ? await readText(folder === dir ? join(dir, "files", `${file.id}.pdf`) : join(candidates, `${file.id}.pdf`)) : null;
    const listedPage = list?.pages.find((page) => comparable(page.url) === comparable(file.foundOn.url) || comparable(page.url) === comparable(file.sourceUrl));
    const notes = new Set(file.notes);

    if (needs.kind) for (const note of notes) if (note.startsWith(`${FORM_KIND_LABELS.long_stay}:`)) notes.delete(note);
    if (needs.scope) for (const note of notes) if (/^(?:Found on a page about|The form names|The model read)/.test(note)) notes.delete(note);
    if (needs.kind) {
      const reading = kindFromWords({ label: file.title, address: file.sourceUrl, header: read?.header });
      file = { ...file, kind: reading.kind };
      if (reading.kind === "long_stay") notes.add(`${FORM_KIND_LABELS.long_stay}: ${reading.why}. It was drafted before such forms were left out.`);
    }
    if (needs.scope) {
      if (!list) {
        problems.push(`${file.id}: no source list for ${file.policyId}, so its countries are not known`);
      } else {
        const scope = decideScope({
          policy: list,
          listed: pageScope(list, listedPage?.url ?? file.foundOn.url),
          header: [file.title, ...(read?.header.slice(0, 12) ?? [])].join("\n"),
          formText: read?.text ?? "",
          context: `${listedPage?.publisher ?? ""} ${file.foundOn.title}`,
        });
        file = { ...file, destinations: scope.destinations, generic: scope.generic, scopeFrom: scope.scopeFrom };
        for (const note of scope.notes) notes.add(note);
      }
    }
    if (needs.languages) {
      const found = [...new Set([...detectLanguages(read?.text ?? ""), ...languagesNamed(fileWords(file.sourceUrl), file.title)])].slice(0, 6);
      if (found.length) file = { ...file, languages: found };
    }
    if (needs.publisher) file = { ...file, publishedBy: listedPage?.publisher || file.issuer };
    file = { ...file, notes: [...notes] };
    files.set(file.id, file);
    if (writes && (JSON.stringify(file) !== JSON.stringify(parsed.data) || Object.keys(file).some((key) => file[key as keyof FormFile] !== undefined && !(key in raw)))) {
      changed.add(file.id);
      described += 1;
    }
  }

  for (const file of files.values()) {
    if (isApproved(file.id) && !options.approved) continue;
    if (file.kind === "long_stay") outOfScope.push(`${file.id} ("${file.title}")`);
    if (file.generic) generic.push(file.id);
  }

  const setAside: string[] = [];
  for (const { keep, copies } of groupCopies([...files.values()].filter((file) => !file.duplicateOf))) {
    if (!copies.length) continue;
    let kept = files.get(keep.id)!;
    const drafts = copies.filter(({ file }) => !isApproved(file.id));
    if (!drafts.length) continue;
    for (const { file, same } of drafts) {
      kept = addCopy(kept, copyOf(file, same, file.id));
      for (const copy of file.copies) kept = addCopy(kept, copy);
      files.set(file.id, { ...file, duplicateOf: keep.id, copies: [] });
      changed.add(file.id);
    }
    if (!isApproved(kept.id) || options.approved) {
      files.set(kept.id, kept);
      changed.add(kept.id);
    }
    setAside.push(
      `${keep.id}${isApproved(keep.id) ? " (approved)" : ""} is kept; set aside as its copies: ${drafts.map(({ file, same }) => `${file.id} (${same === "file" ? "the same file" : `another edition${file.languages.length ? `, ${file.languages.join("+")}` : ""}`})`).join(", ")}`,
    );
  }
  for (const file of [...files.values()]) {
    const kept = file.duplicateOf ? files.get(file.duplicateOf) : undefined;
    if (!kept || isApproved(file.id) || (isApproved(kept.id) && !options.approved)) continue;
    const named = addCopy(kept, copyOf(file, sameFile(kept, file) ? "file" : "form", file.id));
    if (named !== kept) {
      files.set(kept.id, named);
      changed.add(kept.id);
    }
  }
  for (const file of files.values()) {
    if (file.duplicateOf && !isApproved(file.id) && !files.has(file.duplicateOf)) {
      files.set(file.id, { ...file, duplicateOf: undefined });
      changed.add(file.id);
    }
  }

  const backup = join(candidates, "attempts", "before-migration");
  for (const id of changed) {
    const folder = folderOf.get(id)!;
    const original = join(folder, `${id}.json`);
    const copy = join(backup, isApproved(id) ? "approved" : "", `${id}.json`);
    if (!existsSync(copy) && existsSync(original)) {
      mkdirSync(join(copy, ".."), { recursive: true });
      copyFileSync(original, copy);
    }
    writeFormFile(folder, files.get(id)!);
  }

  const all = [...files.values()].filter((file) => !isApproved(file.id));
  const approved = [...files.values()].filter((file) => isApproved(file.id));
  const waiting = all.filter((file) => !file.duplicateOf);
  summary.push(`${all.length} draft(s) read, ${described} form(s) given what they lacked, ${changed.size} rewritten${changed.size ? ` (the earlier files are in ${backup})` : ""}.`);
  if (approved.length) {
    summary.push(
      options.approved
        ? `${approved.length} approved form(s) were given their countries and kind too: ${approved.map((file) => `${file.id} (${FORM_KIND_LABELS[file.kind].toLowerCase()})`).join(", ")}. Their fields and approval are as they were.`
        : `${approved.length} approved form(s) were left as they are. One written before forms had a kind is offered as "other": run this with --approved to give them their countries and kind.`,
    );
  }
  summary.push(`By kind: ${FORM_KINDS.map((kind) => `${FORM_KIND_LABELS[kind].toLowerCase()} ${waiting.filter((file) => file.kind === kind).length}`).join("; ")}. Set aside as copies: ${all.length - waiting.length}.`);
  const byPolicy = new Map<string, FormFile[]>();
  for (const file of waiting) byPolicy.set(file.policyId, [...(byPolicy.get(file.policyId) ?? []), file]);
  for (const [policyId, mine] of [...byPolicy].sort(([a], [b]) => a.localeCompare(b))) {
    const countries = [...new Set(mine.flatMap((file) => file.destinations))].map(countryName).join(", ");
    summary.push(`  ${policyId.padEnd(9)} ${mine.length} form(s)${countries ? ` for ${countries}` : ""}${mine.some((file) => file.generic) ? `, ${mine.filter((file) => file.generic).length} common to the policy` : ""}`);
  }
  if (outOfScope.length) {
    summary.push(`Not for a short visit (${outOfScope.length}), marked so in the review list. Delete them or approve them knowingly:`);
    summary.push(...outOfScope.map((line) => `  ${line}`));
  }
  if (setAside.length) {
    summary.push(`Copies of another form, set aside now (${all.length - waiting.length} are set aside in all). A set-aside draft can be kept as its own form in the review screen:`);
    summary.push(...setAside.map((line) => `  ${line}`));
  }
  if (generic.length) summary.push(`Common forms of a policy of several countries, no one country's own: ${generic.join(", ")}.`);
  return { summary, problems };
}
