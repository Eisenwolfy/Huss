import { z } from "zod";
import { formFieldSchema, sourceSchema } from "@/lib/ai/schemas";

export const FORM_KINDS = ["short_stay_application", "invitation", "extension", "long_stay", "other"] as const;
export const formKindSchema = z.enum(FORM_KINDS);
export type FormKind = z.infer<typeof formKindSchema>;

export const FORM_KIND_LABELS: Record<FormKind, string> = {
  short_stay_application: "Short-stay visa application",
  invitation: "Invitation or sponsorship letter",
  extension: "Visa extension",
  long_stay: "Not for a short visit (work, study, residence)",
  other: "Other",
};

const countryCode = z.string().regex(/^[A-Z]{2}$/);
const languageCode = z.string().regex(/^[a-z]{2,3}$/);
const foundOnSchema = z.object({ title: z.string(), url: z.url() });

export const formCopySchema = z.object({
  url: z.url(),
  foundOn: foundOnSchema.optional(),
  same: z.enum(["file", "form"]),
  languages: z.array(languageCode).default([]),
  draftId: z.string().optional(),
});
export type FormCopy = z.infer<typeof formCopySchema>;

export const formFileSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  policyId: z.string(),
  title: z.string().min(1),
  issuer: z.string(),
  sourceUrl: z.url(),
  foundOn: foundOnSchema,
  fileSha256: z.string(),
  pages: z.number().int().min(1),
  fillable: z.boolean(),
  converted: z.boolean(),
  draftedBy: z.string(),
  draftedAt: z.iso.date(),
  reviewedAt: z.iso.date().optional(),
  fields: z.array(formFieldSchema),
  sources: z.array(sourceSchema),

  destinations: z.array(countryCode).default([]),
  generic: z.boolean().default(false),
  kind: formKindSchema.default("other"),
  servesResidents: z.array(countryCode).default([]),
  languages: z.array(languageCode).default([]),
  publishedBy: z.string().default(""),
  scopeFrom: z.enum(["source_list", "policy", "form_text", "none", "reviewer"]).optional(),
  forWhom: z.string().default(""),
  notes: z.array(z.string()).default([]),
  copies: z.array(formCopySchema).default([]),
  duplicateOf: z.string().regex(/^[a-z0-9-]+$/).optional(),
  sourceSha256: z.string().optional(),
});
export type FormFile = z.infer<typeof formFileSchema>;

export function formReach(
  file: Pick<FormFile, "destinations" | "generic">,
  policyDestinations: readonly string[],
): { destinations: string[]; generic: boolean } {
  if (file.destinations.length) return { destinations: [...file.destinations], generic: false };
  if (policyDestinations.length === 1) return { destinations: [...policyDestinations], generic: false };
  return { destinations: [...policyDestinations], generic: true };
}

export const slug = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
