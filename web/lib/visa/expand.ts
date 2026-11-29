import { LIMIT_WORDS, limitInWords } from "./limits";
import {
  REQUIREMENT_ORDER,
  type EntryMode,
  type HeldDocumentRule,
  type PolicyFile,
  type PolicyGroup,
  type RouteLimit,
  type VisaRequirement,
  visaFor,
} from "./schema";

export type ConditionalRoute = {
  requirement: VisaRequirement;
  label: string;
  maxStayDays: number;
  stayRule: string;
  feeUsd: number;
  feeKnown: boolean;
  processingDays: number;
  applyUrl: string;
  conditions: string;
  requires?: HeldDocumentRule[];
  residentsOf?: string[];
  entryBy?: EntryMode[];
  limitedTo?: RouteLimit;
  sourceIds: string[];
};

export const isConditional = (group: Pick<PolicyGroup, "needsOtherVisa" | "requires" | "residentsOf" | "limitedTo">) =>
  group.needsOtherVisa || Boolean(group.requires?.length) || Boolean(group.residentsOf?.length) || Boolean(group.limitedTo);

const rank = (requirement: VisaRequirement) => REQUIREMENT_ORDER.indexOf(requirement);

export type ExpandedRule = {
  destination: string;
  nationality: string;
  requirement: VisaRequirement;
  label: string;
  maxStayDays: number;
  stayRule: string;
  feeUsd: number;
  feeKnown: boolean;
  processingDays: number;
  applyUrl: string;
  conditions: string;
  shortcut: string;
  alternatives: ConditionalRoute[];
  sourceIds: string[];
};

export const sourceKey = (policyId: string, sourceId: string) => `${policyId}:${sourceId}`;

export function expandPolicy(policy: PolicyFile, nationalities: readonly string[]) {
  const officialSources = policy.sources
    .filter((source) => source.official)
    .map((source) => sourceKey(policy.id, source.id));

  const easiest = new Map<string, PolicyGroup>();
  const conditional = new Map<string, PolicyGroup[]>();
  const forEveryone: PolicyGroup[] = [];
  for (const group of policy.groups) {
    if (isConditional(group)) {
      if (group.everyone) forEveryone.push(group);
      else {
        for (const nationality of group.nationalities) {
          conditional.set(nationality, [...(conditional.get(nationality) ?? []), group]);
        }
      }
      continue;
    }
    for (const nationality of group.everyone ? nationalities : group.nationalities) {
      const current = easiest.get(nationality);
      if (!current || rank(group.requirement) < rank(current.requirement)) {
        easiest.set(nationality, group);
      }
    }
  }

  const toRoute = (group: PolicyGroup): ConditionalRoute => ({
    requirement: group.requirement,
    label: group.label,
    maxStayDays: Math.round(group.maxStayDays),
    stayRule: group.stayRule,
    feeUsd: group.feeUsd,
    feeKnown: group.feeKnown,
    processingDays: Math.round(group.processingDays),
    applyUrl: group.applyUrl,
    conditions: group.conditions,
    ...(group.requires?.length ? { requires: group.requires } : {}),
    ...(group.residentsOf?.length ? { residentsOf: group.residentsOf } : {}),
    ...(group.entryBy?.length ? { entryBy: group.entryBy } : {}),
    ...(group.limitedTo ? { limitedTo: group.limitedTo } : {}),
    sourceIds: group.sourceIds.map((id) => sourceKey(policy.id, id)),
  });

  const rules: ExpandedRule[] = [];
  for (const destination of policy.destinations) {
    for (const nationality of nationalities) {
      if (nationality === destination) continue;
      const group = easiest.get(nationality);
      const normal = group?.requirement ?? "visa_required";
      const visa = visaFor(policy, destination);
      const alternatives = [...(conditional.get(nationality) ?? []), ...forEveryone]
        .filter((other) => rank(other.requirement) < rank(normal))
        .sort((one, two) => rank(one.requirement) - rank(two.requirement))
        .map(toRoute);
      const first = alternatives.find((route) => !route.limitedTo);
      const shortcut = first ? `${first.label}. ${first.conditions}`.trim() : "";
      rules.push(
        group
          ? {
              destination,
              nationality,
              requirement: group.requirement,
              label: group.label,
              maxStayDays: Math.round(group.maxStayDays),
              stayRule: group.stayRule,
              feeUsd: group.feeUsd,
              feeKnown: group.feeKnown,
              processingDays: Math.round(group.processingDays),
              applyUrl: group.applyUrl,
              conditions: group.conditions,
              shortcut,
              alternatives,
              sourceIds: group.sourceIds.map((id) => sourceKey(policy.id, id)),
            }
          : {
              destination,
              nationality,
              requirement: "visa_required",
              label: visa.name,
              maxStayDays: Math.round(visa.maxStayDays),
              stayRule: visa.stayRule,
              feeUsd: visa.feeUsd,
              feeKnown: visa.feeKnown,
              processingDays: Math.round(visa.processingDays),
              applyUrl: visa.applyUrl,
              conditions: "",
              shortcut,
              alternatives,
              sourceIds: officialSources,
            },
      );
    }
  }
  return rules;
}

const UNUSED_CODES = new Set(["AQ", "BV", "GS", "HM", "TF", "UM"]);

export function checkPolicy(policy: PolicyFile, knownCountries: ReadonlySet<string>) {
  const problems: string[] = [];
  const sourceIds = new Set(policy.sources.map((source) => source.id));

  for (const code of policy.destinations) {
    if (!knownCountries.has(code)) problems.push(`unknown destination ${code}`);
  }
  for (const group of policy.groups) {
    const unknown = group.nationalities.filter(
      (code) => !knownCountries.has(code) && !UNUSED_CODES.has(code),
    );
    if (unknown.length) {
      problems.push(`"${group.label}": codes not in lib/countries.ts: ${unknown.join(", ")}`);
    }
    if (new Set(group.nationalities).size !== group.nationalities.length) {
      problems.push(`"${group.label}": a nationality is listed twice`);
    }
    const missing = group.sourceIds.filter((id) => !sourceIds.has(id));
    if (missing.length) problems.push(`"${group.label}": unknown source ${missing.join(", ")}`);
    if (group.sourceIds.length === 0) problems.push(`"${group.label}": no source`);
    if (group.everyone && !(group.needsOtherVisa || group.requires?.length || group.residentsOf?.length)) {
      problems.push(`"${group.label}": "everyone" needs a condition (requires or residentsOf)`);
    }
    const limit = isConditional(group) ? null : limitInWords(group);
    if (limit) {
      problems.push(
        `"${group.label}": reads as open to ${LIMIT_WORDS[limit.kind]} ("${limit.words}"), but would be shown as the rule for every traveller of ${group.nationalities.length} nationalities. Set limitedTo: "${limit.kind}", or reword it if it is not limited`,
      );
    }
    if (!group.everyone && group.nationalities.length === 0) {
      problems.push(`"${group.label}": no nationalities`);
    }
    const places = [
      ...(group.residentsOf ?? []),
      ...(group.requires ?? []).flatMap((rule) => rule.issuers),
    ].filter((code) => /^[A-Z]{2}$/.test(code) && !knownCountries.has(code));
    if (places.length) problems.push(`"${group.label}": unknown country ${places.join(", ")}`);
  }
  for (const mission of policy.applyFrom?.missions ?? []) {
    const missing = mission.sourceIds.filter((id) => !sourceIds.has(id));
    if (missing.length) problems.push(`mission "${mission.name}": unknown source ${missing.join(", ")}`);
  }
  for (const [code, notes] of Object.entries(policy.countries ?? {})) {
    if (!policy.destinations.includes(code)) problems.push(`countries.${code}: not one of the policy's destinations`);
    const cited = [...notes.sourceIds, ...(notes.applyFrom?.missions ?? []).flatMap((mission) => mission.sourceIds)];
    const missing = [...new Set(cited.filter((id) => !sourceIds.has(id)))];
    if (missing.length) problems.push(`countries.${code}: unknown source ${missing.join(", ")}`);
  }
  if (!policy.sources.some((source) => source.official)) {
    problems.push("no official source");
  }
  return problems;
}
