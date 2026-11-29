import "server-only";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { formFileSchema, type FormFile } from "./schema";

const DIR = join(process.cwd(), "..", "data", "forms");
const DRAFTS = join(DIR, "candidates");
const FILES = join(DIR, "files");

export type StoredForm = { file: FormFile; state: "approved" | "draft" };

const ID = /^[a-z0-9-]+$/;

async function readAll(folder: string, state: StoredForm["state"]): Promise<StoredForm[]> {
  const names = await readdir(folder).catch(() => [] as string[]);
  const forms = await Promise.all(
    names
      .filter((name) => name.endsWith(".json"))
      .map(async (name) => {
        try {
          return formFileSchema.safeParse(JSON.parse(await readFile(join(folder, name), "utf8"))).data;
        } catch {
          return undefined;
        }
      }),
  );
  return forms.flatMap((file) => (file ? [{ file, state }] : []));
}

export async function listForms(): Promise<StoredForm[]> {
  const [approved, drafts] = await Promise.all([readAll(DIR, "approved"), readAll(DRAFTS, "draft")]);
  return [...approved, ...drafts].sort((a, b) => a.file.policyId.localeCompare(b.file.policyId) || a.file.title.localeCompare(b.file.title));
}

export async function readForm(id: string, state?: StoredForm["state"]): Promise<StoredForm | null> {
  if (!ID.test(id)) return null;
  for (const [folder, kind] of [[DIR, "approved"], [DRAFTS, "draft"]] as const) {
    if (state && state !== kind) continue;
    const raw = await readFile(join(folder, `${id}.json`), "utf8").catch(() => null);
    const file = raw ? formFileSchema.safeParse(JSON.parse(raw)).data : undefined;
    if (file) return { file, state: kind };
  }
  return null;
}

export async function readFormPdf(id: string, state: StoredForm["state"]): Promise<Uint8Array | null> {
  if (!ID.test(id)) return null;
  const path = state === "approved" ? join(FILES, `${id}.pdf`) : join(DRAFTS, `${id}.pdf`);
  return readFile(path).then((data) => new Uint8Array(data), () => null);
}

const write = (path: string, file: FormFile) => writeFile(path, `${JSON.stringify(formFileSchema.parse(file), null, 2)}\n`);

export async function saveDraft(file: FormFile) {
  await mkdir(DRAFTS, { recursive: true });
  await write(join(DRAFTS, `${file.id}.json`), file);
}

export async function approveDraft(file: FormFile, today: string) {
  await mkdir(FILES, { recursive: true });
  await copyFile(join(DRAFTS, `${file.id}.pdf`), join(FILES, `${file.id}.pdf`));
  await write(join(DIR, `${file.id}.json`), { ...file, reviewedAt: today });
  await rm(join(DRAFTS, `${file.id}.json`), { force: true });
  await rm(join(DRAFTS, `${file.id}.pdf`), { force: true });
}
