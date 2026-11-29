import "server-only";
import type { Source } from "@/lib/ai/schemas";
import { prisma } from "@/lib/prisma";
import { sourceKey, type ConditionalRoute } from "./expand";
import { heldFor, type TravellerProfile } from "./profile";
import {
  applyFromSchema,
  countryNotesSchema,
  policySourceSchema,
  standardVisaSchema,
  type CountryNotes,
  type VisaRequirement,
} from "./schema";
import { ease } from "./scores";
import { chooseRoute } from "./traveller";
import type { PolicyInfo, TravelData, TravelRule } from "./types";

const policySources = policySourceSchema.array();

type PolicyRow = {
  id: string;
  name: string;
  summary: string;
  checkedAt: Date;
  confidence: string;
  caveats: string[];
  visa: unknown;
  sources: unknown;
  applyFrom: unknown;
  countries?: unknown;
};

const countryNotes = countryNotesSchema.optional();

function notesFor(policy: PolicyRow, destination?: string): CountryNotes | undefined {
  if (!destination || !policy.countries || typeof policy.countries !== "object") return undefined;
  return countryNotes.safeParse((policy.countries as Record<string, unknown>)[destination]).data;
}

function toPolicyInfo(policy: PolicyRow, destination?: string): PolicyInfo {
  const visa = standardVisaSchema.safeParse(policy.visa);
  const own = notesFor(policy, destination);
  return {
    id: policy.id,
    name: policy.name,
    summary: policy.summary,
    checkedAt: own?.checkedAt ?? policy.checkedAt.toISOString().slice(0, 10),
    confidence: policy.confidence as PolicyInfo["confidence"],
    caveats: [...(own?.caveats ?? []), ...policy.caveats],
    documents: own?.visa?.documents ?? (visa.success ? visa.data.documents : []),
    passportValidity: own?.visa?.passportValidity ?? (visa.success ? visa.data.passportValidity : ""),
    applyFrom: own?.applyFrom ?? applyFromSchema.safeParse(policy.applyFrom).data ?? null,
    processingNote: own?.visa?.processingNote ?? (visa.success ? visa.data.processingNote : ""),
    applyAt: own?.visa?.applyAt ?? (visa.success ? visa.data.applyAt : ""),
    ownPages: Boolean(own),
  };
}

function toSources(policy: PolicyRow): Source[] {
  const parsed = policySources.safeParse(policy.sources);
  if (!parsed.success) return [];
  return parsed.data.map((source) => ({
    id: sourceKey(policy.id, source.id),
    title: source.title,
    publisher: source.publisher,
    url: source.url,
    excerpt: source.excerpt,
    checkedAt: policy.checkedAt.toISOString().slice(0, 10),
  }));
}

type RuleRow = {
  destination: string;
  requirement: string;
  label: string;
  maxStayDays: number;
  stayRule: string;
  feeUsd: number;
  feeKnown: boolean;
  processingDays: number;
  applyUrl: string;
  conditions: string;
  shortcut: string;
  alternatives: unknown;
  sourceIds: string[];
  policyId: string;
};

function toTravelRule(rule: RuleRow, documents: number): TravelRule {
  const requirement = rule.requirement as VisaRequirement;
  const { feeKnown, ...fields } = rule;
  const feeUsd = feeKnown ? rule.feeUsd : null;
  const scored = ease({ requirement, feeUsd, processingDays: rule.processingDays, maxStayDays: rule.maxStayDays, documents });
  return {
    ...fields,
    alternatives: Array.isArray(rule.alternatives) ? (rule.alternatives as ConditionalRoute[]) : [],
    requirement,
    feeUsd,
    easeScore: scored.score,
    easeReasons: scored.reasons,
    documents,
  };
}

const documentCount = (policy: PolicyRow, destination: string) => toPolicyInfo(policy, destination).documents.length;

const ruleFields = {
  destination: true,
  requirement: true,
  label: true,
  maxStayDays: true,
  stayRule: true,
  feeUsd: true,
  feeKnown: true,
  processingDays: true,
  applyUrl: true,
  conditions: true,
  shortcut: true,
  alternatives: true,
  sourceIds: true,
  policyId: true,
} as const;

export async function getCoveredDestinations() {
  const policies = await prisma.visaPolicy.findMany({ select: { destinations: true } });
  return [...new Set(policies.flatMap((policy) => policy.destinations))].sort();
}

export async function getTravelData(passports: string[]): Promise<TravelData> {
  const [policies, rules] = await Promise.all([
    prisma.visaPolicy.findMany(),
    prisma.visaRule.findMany({
      where: { nationality: { in: passports } },
      select: { ...ruleFields, nationality: true },
    }),
  ]);
  const covered = [...new Set(policies.flatMap((policy) => policy.destinations))].sort();

  const byId = new Map(policies.map((policy) => [policy.id, policy]));
  const routes: TravelData["routes"] = {};
  for (const passport of passports) {
    for (const rule of rules) {
      if (rule.nationality !== passport) continue;
      (routes[rule.destination] ??= []).push({ ...toTravelRule(rule, byId.has(rule.policyId) ? documentCount(byId.get(rule.policyId)!, rule.destination) : 0), nationality: passport });
    }
  }

  return {
    passports,
    covered,
    routes,
    policies: Object.fromEntries(policies.map((policy) => [policy.id, toPolicyInfo(policy)])),
    sources: policies.flatMap(toSources),
  };
}

export async function lookupRule(nationality: string, destination: string) {
  const rule = await prisma.visaRule.findUnique({
    where: { destination_nationality: { destination, nationality } },
    select: { ...ruleFields, policy: true },
  });
  if (!rule) return null;

  const { policy, ...fields } = rule;
  const travelRule = toTravelRule(fields, documentCount(policy, destination));
  const info = toPolicyInfo(policy, destination);
  const cited = new Set(travelRule.sourceIds);
  const sources = toSources(policy);

  return {
    rule: travelRule,
    policy: info,
    sources: [
      ...sources.filter((source) => cited.has(source.id)),
      ...sources.filter((source) => !cited.has(source.id)),
    ],
  };
}

export async function lookupForTraveller(profile: TravellerProfile, destination: string) {
  const rows = await prisma.visaRule.findMany({
    where: { destination, nationality: { in: profile.passports } },
    select: { ...ruleFields, nationality: true, policy: true },
  });
  if (rows.length === 0) return null;

  const policy = rows[0].policy;
  const rules = rows.map((row) => ({ ...toTravelRule(row, documentCount(row.policy, destination)), nationality: row.nationality }));
  const today = new Date().toISOString().slice(0, 10);
  const chosen = chooseRoute(rules, profile, today);
  if (!chosen) return null;
  const alreadyHeld = chosen.best.requirement === "visa_free" ? undefined : heldFor(destination, profile, today);

  const info = toPolicyInfo(policy, destination);
  const cited = new Set(chosen.best.sourceIds);
  const sources = toSources(policy);
  const missions = info.applyFrom?.missions.filter(
    (mission) => profile.residence && mission.residenceCountries.includes(profile.residence),
  );

  const eachPassport =
    profile.passports.length > 1
      ? profile.passports.flatMap((passport) => {
          const alone = chooseRoute(rules.filter((rule) => rule.nationality === passport), { ...profile, passports: [passport] }, today);
          return alone
            ? [{ passport, requirement: alone.best.requirement, maxStayDays: alone.best.maxStayDays, onlyWith: alone.best.conditional ? alone.best.label : "" }]
            : [];
        })
      : [];

  return {
    ...chosen,
    eachPassport,
    alreadyHeld: alreadyHeld ?? null,
    policy: info,
    whereToApply: info.applyFrom
      ? { rule: info.applyFrom.rule, note: info.applyFrom.note, missions: missions ?? [] }
      : null,
    sources: [
      ...sources.filter((source) => cited.has(source.id)),
      ...sources.filter((source) => !cited.has(source.id)),
    ],
  };
}
