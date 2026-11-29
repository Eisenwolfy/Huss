import "server-only";
import type { FormGuide } from "@/lib/ai/schemas";
import { offerForms, type ListedForm, type OfferedForm } from "./offer";
import { destinationsOfPolicies } from "./policies";
import type { FormFile } from "./schema";
import { listForms, readForm } from "./store";

export type { ListedForm, OfferedForm } from "./offer";

export const formFileUrl = (id: string) => `/api/forms/${id}`;

export function toGuide(file: FormFile, draft = false): FormGuide {
  return {
    id: file.id,
    title: file.title,
    issuer: file.issuer,
    documentUrl: `${formFileUrl(file.id)}${draft ? "?draft=1" : ""}`,
    fields: file.fields,
    sources: file.sources,
  };
}

export async function getFormGuide(id: string): Promise<FormGuide | null> {
  const found = await readForm(id);
  return found?.state === "approved" && found.file.fields.length ? toGuide(found.file) : null;
}

export async function listFormGuides(policyIds?: readonly string[]): Promise<ListedForm[]> {
  const approved = (await listForms()).filter((form) => form.state === "approved" && (!policyIds || policyIds.includes(form.file.policyId)));
  return approved.map(({ file }) => ({ id: file.id, title: file.title, issuer: file.issuer, policyId: file.policyId }));
}

export async function listFormsFor(destinations: readonly string[], residence?: string): Promise<OfferedForm[]> {
  const approved = (await listForms()).filter((form) => form.state === "approved").map((form) => form.file);
  const policies = await destinationsOfPolicies(approved.map((file) => file.policyId));
  return offerForms(approved, destinations, (policyId) => policies.get(policyId) ?? [], residence);
}
