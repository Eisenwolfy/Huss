import { z } from "zod";

export const requirementSchema = z.enum([
  "visa_free",
  "eta",
  "visa_on_arrival",
  "e_visa",
  "visa_required",
]);
export type VisaRequirement = z.infer<typeof requirementSchema>;

export const REQUIREMENT_ORDER: VisaRequirement[] = [
  "visa_free",
  "eta",
  "visa_on_arrival",
  "e_visa",
  "visa_required",
];

export const requirementLabel: Record<VisaRequirement, string> = {
  visa_free: "No visa needed",
  eta: "Online travel permit",
  visa_on_arrival: "Visa on arrival",
  e_visa: "Online visa",
  visa_required: "Visa needed in advance",
};

const countryCode = z.string().regex(/^[A-Z]{2}$/);

export const policySourceSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  publisher: z.string(),
  url: z.url(),
  excerpt: z.string(),
  official: z.boolean(),
});
export type PolicySource = z.infer<typeof policySourceSchema>;

export const standardVisaSchema = z.object({
  name: z.string(),
  feeAmount: z.number().min(0),
  feeCurrency: z.string(),
  feeUsd: z.number().min(0),
  feeKnown: z.boolean(),
  processingDays: z.number().min(0),
  processingNote: z.string(),
  maxStayDays: z.number().min(0),
  stayRule: z.string(),
  applyUrl: z.string(),
  applyAt: z.string(),
  documents: z.array(z.string()),
  passportValidity: z.string(),
});
export type StandardVisa = z.infer<typeof standardVisaSchema>;

export const ISSUER_GROUPS = ["schengen", "eu", "gcc"] as const;
const issuer = z.union([countryCode, z.enum(ISSUER_GROUPS)]);

export const heldDocumentRuleSchema = z.object({
  issuers: z.array(issuer).min(1),
  kinds: z.array(z.enum(["visa", "residence_permit"])).min(1),
  multipleEntry: z.boolean().optional(),
  usedBefore: z.boolean().optional(),
  minValidDays: z.number().min(0).optional(),
});
export type HeldDocumentRule = z.infer<typeof heldDocumentRuleSchema>;

export const entryMode = z.enum(["air", "land", "sea"]);
export type EntryMode = z.infer<typeof entryMode>;

export const ROUTE_LIMITS = ["area", "group", "transit", "age", "other"] as const;
export type RouteLimit = (typeof ROUTE_LIMITS)[number];

export const policyGroupSchema = z.object({
  requirement: requirementSchema.exclude(["visa_required"]),
  label: z.string(),
  nationalities: z.array(countryCode),
  maxStayDays: z.number().min(0),
  stayRule: z.string(),
  feeUsd: z.number().min(0),
  feeKnown: z.boolean(),
  processingDays: z.number().min(0),
  applyUrl: z.string(),
  needsOtherVisa: z.boolean(),
  requires: z.array(heldDocumentRuleSchema).optional(),
  residentsOf: z.array(issuer).optional(),
  everyone: z.boolean().optional(),
  entryBy: z.array(entryMode).optional(),
  limitedTo: z.enum(ROUTE_LIMITS).optional(),
  conditions: z.string(),
  sourceIds: z.array(z.string()),
});
export type PolicyGroup = z.infer<typeof policyGroupSchema>;

export const applyFromSchema = z.object({
  rule: z.enum(["residence", "anywhere", "unknown"]),
  note: z.string(),
  missions: z.array(
    z.object({
      residenceCountries: z.array(countryCode).min(1),
      name: z.string(),
      city: z.string(),
      url: z.string(),
      note: z.string(),
      sourceIds: z.array(z.string()),
    }),
  ),
});
export type ApplyFrom = z.infer<typeof applyFromSchema>;

export const countryNotesSchema = z.object({
  visa: standardVisaSchema
    .pick({
      feeAmount: true,
      feeCurrency: true,
      feeUsd: true,
      feeKnown: true,
      processingDays: true,
      processingNote: true,
      applyUrl: true,
      applyAt: true,
      documents: true,
      passportValidity: true,
    })
    .partial()
    .optional(),
  applyFrom: applyFromSchema.optional(),
  caveats: z.array(z.string()),
  sourceIds: z.array(z.string()).min(1),
  checkedAt: z.iso.date(),
});
export type CountryNotes = z.infer<typeof countryNotesSchema>;

export const policyFileSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9-]+$/),
  destinations: z.array(countryCode).min(1),
  checkedAt: z.iso.date(),
  name: z.string(),
  summary: z.string(),
  visa: standardVisaSchema,
  applyFrom: applyFromSchema.optional(),
  countries: z.record(countryCode, countryNotesSchema).optional(),
  groups: z.array(policyGroupSchema),
  sources: z.array(policySourceSchema).min(1),
  caveats: z.array(z.string()),
  confidence: z.enum(["high", "medium", "low"]),
});
export type PolicyFile = z.infer<typeof policyFileSchema>;

export function visaFor(policy: Pick<PolicyFile, "visa" | "countries">, destination: string): StandardVisa {
  return { ...policy.visa, ...policy.countries?.[destination]?.visa };
}
