import { z } from "zod";
import { isCountryCode, isPassportCode } from "@/lib/countries";
import { ISSUER_GROUPS, entryMode, type EntryMode, type HeldDocumentRule } from "./schema";

export type HeldDocument = {
  issuer: string;
  kind: "visa" | "residence_permit";
  multipleEntry?: boolean;
  used?: boolean;
  validUntil?: string;
};

export type PassportDetails = {
  validUntil?: string;
};

export type TravellerProfile = {
  passports: string[];
  passportDetails?: Record<string, PassportDetails>;
  residence?: string;
  held?: HeldDocument[];
  entryBy?: EntryMode;
};

type IssuerGroup = (typeof ISSUER_GROUPS)[number];

export const ISSUER_GROUP_MEMBERS: Record<IssuerGroup, readonly string[]> = {
  schengen: "AT BE BG HR CZ DK EE FI FR DE GR HU IS IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE CH".split(" "),
  eu: "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" "),
  gcc: "BH KW OM QA SA AE".split(" "),
};

export function issuedBy(country: string, issuers: readonly string[]) {
  return issuers.some((issuer) =>
    issuer in ISSUER_GROUP_MEMBERS
      ? ISSUER_GROUP_MEMBERS[issuer as IssuerGroup].includes(country)
      : issuer === country,
  );
}

const isGroup = (issuer: string): issuer is IssuerGroup => issuer in ISSUER_GROUP_MEMBERS;

export const ISSUER_GROUP_NAME: Record<IssuerGroup, string> = {
  schengen: "Schengen area",
  eu: "EU country",
  gcc: "Gulf (GCC) country",
};

function issuerFits(documentIssuer: string, issuers: readonly string[]): "yes" | "no" | "maybe" {
  if (!isGroup(documentIssuer)) return issuedBy(documentIssuer, issuers) ? "yes" : "no";
  if (issuers.includes(documentIssuer)) return "yes";
  const members = ISSUER_GROUP_MEMBERS[documentIssuer];
  const named = members.filter((country) => issuedBy(country, issuers)).length;
  return named === members.length ? "yes" : named === 0 ? "no" : "maybe";
}

const issuerCode = z.string().refine((code) => isCountryCode(code) || isGroup(code));
export const heldDocumentInput = z.object({
  issuer: issuerCode,
  kind: z.enum(["visa", "residence_permit"]),
  multipleEntry: z.boolean().optional(),
  used: z.boolean().optional(),
  validUntil: z.iso.date().optional(),
});
export const MAX_PASSPORTS = 4;
export const MAX_HELD = 20;

export const documentKey = (document: Pick<HeldDocument, "issuer" | "kind">) => `${document.issuer}:${document.kind}`;
export const travellerProfileSchema = z.object({
  passports: z
    .array(z.string().refine(isPassportCode))
    .min(1)
    .max(MAX_PASSPORTS)
    .refine((codes) => new Set(codes).size === codes.length),
  passportDetails: z
    .record(z.string().refine(isPassportCode), z.object({ validUntil: z.iso.date().optional() }))
    .optional(),
  residence: z.string().refine(isCountryCode).optional(),
  held: z
    .array(heldDocumentInput)
    .max(MAX_HELD)
    .refine((documents) => new Set(documents.map(documentKey)).size === documents.length)
    .optional(),
  entryBy: entryMode.optional(),
});

export function readTravellerProfile(value: unknown): TravellerProfile | null {
  return travellerProfileSchema.safeParse(value).data ?? null;
}

export type ConditionCheck = {
  status: "met" | "unmet" | "unknown";
  missing: string[];
};

const daysBetween = (from: string, to: string) =>
  Math.floor((Date.parse(to) - Date.parse(from)) / 86_400_000);

function checkDocument(rule: HeldDocumentRule, document: HeldDocument, today: string): ConditionCheck {
  const fits = issuerFits(document.issuer, rule.issuers);
  if (fits === "no" || !rule.kinds.includes(document.kind)) {
    return { status: "unmet", missing: [] };
  }
  const missing: string[] = [];
  if (fits === "maybe") missing.push(`which country issued the ${document.kind === "visa" ? "visa" : "residence permit"}`);
  let unmet = false;
  if (document.validUntil) {
    const left = daysBetween(today, document.validUntil);
    if (left < (rule.minValidDays ?? 0)) unmet = true;
  } else if (rule.minValidDays) {
    missing.push(`whether it is valid for at least ${rule.minValidDays} more days`);
  }
  if (rule.multipleEntry && document.kind === "visa") {
    if (document.multipleEntry === false) unmet = true;
    else if (document.multipleEntry === undefined) missing.push("whether the visa is multiple-entry");
  }
  if (rule.usedBefore) {
    if (document.used === false) unmet = true;
    else if (document.used === undefined) missing.push("whether it has already been used to enter");
  }
  if (unmet) return { status: "unmet", missing: [] };
  return { status: missing.length ? "unknown" : "met", missing };
}

export function checkConditions(
  route: { requires?: HeldDocumentRule[]; residentsOf?: string[]; entryBy?: EntryMode[] },
  profile: TravellerProfile,
  today: string,
): ConditionCheck {
  const missing: string[] = [];

  if (route.entryBy?.length) {
    if (!profile.entryBy) missing.push(`whether they arrive by ${route.entryBy.join(" or ")}`);
    else if (!route.entryBy.includes(profile.entryBy)) return { status: "unmet", missing: [] };
  }

  if (route.residentsOf?.length) {
    if (!profile.residence) missing.push("which country they live in");
    else if (!issuedBy(profile.residence, route.residentsOf)) return { status: "unmet", missing: [] };
  }

  if (route.requires?.length) {
    if (profile.held === undefined) {
      missing.push("which visas or residence permits they hold");
    } else {
      const checks = route.requires.flatMap((rule) =>
        profile.held!.map((document) => checkDocument(rule, document, today)),
      );
      if (!checks.some((check) => check.status === "met")) {
        const open = checks.filter((check) => check.status === "unknown");
        if (open.length === 0) return { status: "unmet", missing: [] };
        missing.push(...open[0].missing);
      }
    }
  }

  return { status: missing.length ? "unknown" : "met", missing };
}

export function heldFor(destination: string, profile: TravellerProfile, today: string): HeldDocument | undefined {
  const schengen = ISSUER_GROUP_MEMBERS.schengen;
  return profile.held?.find((document) => {
    if (document.validUntil && document.validUntil < today) return false;
    if (document.kind === "visa" && document.multipleEntry === false && document.used === true) return false;
    if (document.issuer === destination) return true;
    return (
      schengen.includes(destination) &&
      (document.issuer === "schengen" || (document.kind === "visa" && schengen.includes(document.issuer)))
    );
  });
}

export type TravellerFacts = {
  passports?: { nationality: string; validUntil?: string }[];
  residence?: string;
  documents?: HeldDocument[];
  noLongerHeld?: Pick<HeldDocument, "issuer" | "kind">[];
  holdsNone?: boolean;
};

export function withFacts(profile: TravellerProfile, facts: TravellerFacts): TravellerProfile {
  const next: TravellerProfile = { ...profile, passports: [...profile.passports] };

  if (facts.passports?.length) {
    const details = { ...profile.passportDetails };
    for (const passport of facts.passports) {
      if (!next.passports.includes(passport.nationality) && next.passports.length < MAX_PASSPORTS) {
        next.passports.push(passport.nationality);
      }
      if (passport.validUntil && next.passports.includes(passport.nationality)) {
        details[passport.nationality] = { ...details[passport.nationality], validUntil: passport.validUntil };
      }
    }
    if (Object.keys(details).length) next.passportDetails = details;
  }

  if (facts.residence) next.residence = facts.residence;

  if (facts.holdsNone && !facts.documents?.length) next.held = [];
  if (facts.documents?.length || facts.noLongerHeld?.length) {
    const held = new Map((next.held ?? []).map((document) => [documentKey(document), document]));
    for (const gone of facts.noLongerHeld ?? []) held.delete(documentKey(gone));
    for (const document of facts.documents ?? []) {
      for (const group of ISSUER_GROUPS) {
        if (ISSUER_GROUP_MEMBERS[group].includes(document.issuer)) {
          const vague = held.get(documentKey({ issuer: group, kind: document.kind }));
          if (vague && group === "schengen") {
            held.delete(documentKey(vague));
            held.set(documentKey(document), { ...vague, ...document });
          }
        }
      }
      held.set(documentKey(document), { ...held.get(documentKey(document)), ...document });
    }
    next.held = [...held.values()].slice(0, MAX_HELD);
  }
  return next;
}

export const hasExpired = (document: Pick<HeldDocument, "validUntil">, today: string) =>
  Boolean(document.validUntil && document.validUntil < today);
