import type { FormCopy, FormFile } from "@/lib/forms/schema";

const plain = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const titleKey = (title: string) => plain(title).replace(/\b(?:the|a|an|form|forms)\b/g, " ").replace(/\s+/g, " ").trim();

function labelWords(file: Pick<FormFile, "fields">) {
  const words = new Set<string>();
  for (const field of file.fields) {
    for (const word of plain(field.label).split(" ")) if (word.length > 2) words.add(word);
  }
  return words;
}

export function fieldSimilarity(a: Pick<FormFile, "fields">, b: Pick<FormFile, "fields">) {
  const left = labelWords(a);
  const right = labelWords(b);
  if (!left.size || !right.size) return 0;
  let both = 0;
  for (const word of left) if (right.has(word)) both += 1;
  return both / (left.size + right.size - both);
}

export const SAME_FORM_SIMILARITY = 0.4;

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const sameSet = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();

export const sameFile = (a: FormFile, b: FormFile) =>
  a.policyId === b.policyId &&
  (a.fileSha256 === b.fileSha256 || (a.sourceSha256 !== undefined && a.sourceSha256 === b.sourceSha256));

export const sameForm = (a: FormFile, b: FormFile) =>
  a.policyId === b.policyId &&
  a.kind === b.kind &&
  a.generic === b.generic &&
  sameSet(a.destinations, b.destinations) &&
  sameSet(a.servesResidents, b.servesResidents) &&
  hostOf(a.sourceUrl) === hostOf(b.sourceUrl) &&
  plain(a.publishedBy) === plain(b.publishedBy) &&
  titleKey(a.title) === titleKey(b.title) &&
  fieldSimilarity(a, b) >= SAME_FORM_SIMILARITY;

const newestYear = (file: FormFile) => Math.max(0, ...[...file.sourceUrl.matchAll(/(?<!\d)(20[12]\d)(?!\d)/g)].map((match) => Number(match[1])));

export function preferred(a: FormFile, b: FormFile) {
  return (
    Number(Boolean(b.reviewedAt)) - Number(Boolean(a.reviewedAt)) ||
    newestYear(b) - newestYear(a) ||
    Number(a.converted) - Number(b.converted) ||
    Number(b.languages.includes("en")) - Number(a.languages.includes("en")) ||
    a.languages.length - b.languages.length ||
    b.fields.length - a.fields.length ||
    a.id.localeCompare(b.id)
  );
}

export const copyOf = (file: FormFile, same: FormCopy["same"], draftId?: string): FormCopy => ({
  url: file.sourceUrl,
  foundOn: file.foundOn,
  same,
  languages: file.languages,
  ...(draftId ? { draftId } : {}),
});

export function addCopy(file: FormFile, copy: FormCopy): FormFile {
  if (copy.url === file.sourceUrl || file.copies.some((had) => had.url === copy.url)) return file;
  return { ...file, copies: [...file.copies, copy] };
}

export function groupCopies(files: readonly FormFile[]): { keep: FormFile; copies: { file: FormFile; same: FormCopy["same"] }[] }[] {
  let groups: FormFile[][] = [];
  for (const file of files) {
    const alike = groups.filter((members) => members.some((member) => sameFile(member, file) || sameForm(member, file)));
    groups = [...groups.filter((members) => !alike.includes(members)), [...alike.flat(), file]];
  }
  return groups.map((members) => {
    const [keep, ...rest] = [...members].sort(preferred);
    return { keep, copies: rest.map((file) => ({ file, same: sameFile(keep, file) ? ("file" as const) : ("form" as const) })) };
  });
}
