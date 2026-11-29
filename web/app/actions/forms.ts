"use server";

import { requireUser } from "@/lib/auth/dal";
import type { FormGuide } from "@/lib/ai/schemas";
import { countryName } from "@/lib/countries";
import { policyDestinations } from "@/lib/forms/policies";
import { getFormGuide } from "@/lib/forms/registry";
import { formFileSchema, type FormFile } from "@/lib/forms/schema";
import { approveDraft, readForm, saveDraft } from "@/lib/forms/store";

export type FormReviewState = { saved?: "draft" | "approved"; error?: string };

const reviewing = () => process.env.NODE_ENV !== "production";

const sameSet = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();

async function accepted(input: unknown): Promise<{ file: FormFile; countries: string[]; releasedFrom?: string } | string> {
  await requireUser();
  if (!reviewing()) return "Forms are reviewed on a development machine, not here.";
  const parsed = formFileSchema.safeParse(input);
  if (!parsed.success) return `That cannot be saved: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`;
  const draft = await readForm(parsed.data.id, "draft");
  if (!draft) return "There is no draft with that ID.";
  const { title, issuer, fields, kind, languages, publishedBy } = parsed.data;
  const countries = await policyDestinations(draft.file.policyId);
  let generic = parsed.data.generic;
  let destinations = [...new Set(parsed.data.destinations)].sort();
  const outside = countries.length ? destinations.filter((code) => !countries.includes(code)) : [];
  if (outside.length) return `${outside.map(countryName).join(", ")} ${outside.length === 1 ? "is" : "are"} not covered by the policy ${draft.file.policyId}, which this form belongs to.`;
  if (countries.length === 1) [destinations, generic] = [[...countries], false];
  if (destinations.length) generic = false;
  const decided = generic !== draft.file.generic || !sameSet(destinations, draft.file.destinations) || kind !== draft.file.kind;
  const keptApart = Boolean(draft.file.duplicateOf) && parsed.data.duplicateOf === undefined;
  const file: FormFile = {
    ...draft.file,
    title,
    issuer,
    fields,
    kind,
    languages,
    publishedBy,
    destinations,
    generic,
    scopeFrom: decided ? "reviewer" : draft.file.scopeFrom,
    duplicateOf: keptApart ? undefined : draft.file.duplicateOf,
  };
  return { file, countries, releasedFrom: keptApart ? draft.file.duplicateOf : undefined };
}

async function forgetCopy(file: FormFile, keptOf: string | undefined) {
  const kept = keptOf ? await readForm(keptOf, "draft") : null;
  if (kept) await saveDraft({ ...kept.file, copies: kept.file.copies.filter((copy) => copy.draftId !== file.id && copy.url !== file.sourceUrl) });
}

export async function saveFormDraft(input: unknown): Promise<FormReviewState> {
  const result = await accepted(input);
  if (typeof result === "string") return { error: result };
  await forgetCopy(result.file, result.releasedFrom);
  await saveDraft(result.file);
  return { saved: "draft" };
}

export async function approveForm(input: unknown): Promise<FormReviewState> {
  const result = await accepted(input);
  if (typeof result === "string") return { error: result };
  const { file, countries } = result;
  if (file.fields.length === 0) return { error: "A form with no fields cannot be approved." };
  if (file.duplicateOf) return { error: `This draft is set aside as a copy of ${file.duplicateOf}. Keep it as a form of its own first, or approve that one.` };
  if (countries.length !== 1 && !file.destinations.length && !file.generic) {
    return { error: "Say which countries this form is for, or mark it as the policy's common form, before approving it." };
  }
  await forgetCopy(file, result.releasedFrom);
  await saveDraft(file);
  await approveDraft(file, new Date().toISOString().slice(0, 10));
  return { saved: "approved" };
}

export async function loadFormGuide(id: string): Promise<FormGuide | null> {
  await requireUser();
  return typeof id === "string" ? getFormGuide(id) : null;
}
