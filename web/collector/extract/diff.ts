import { countryName, passports } from "@/lib/countries";
import {
  REQUIREMENT_ORDER,
  type PolicyFile,
  type PolicyGroup,
  type VisaRequirement,
} from "@/lib/visa/schema";
import { isConditional } from "@/lib/visa/expand";
import { describeConditions } from "./conditions";

const PASSPORTS = passports.map((country) => country.code);
const rank = (requirement: VisaRequirement) => REQUIREMENT_ORDER.indexOf(requirement);

export function requirementsOf(policy: PolicyFile) {
  const requirement = new Map<string, VisaRequirement>(PASSPORTS.map((code) => [code, "visa_required"]));
  const shortcut = new Set<string>();
  for (const group of policy.groups) {
    const codes = group.everyone ? PASSPORTS : group.nationalities;
    for (const code of codes) {
      if (!requirement.has(code)) continue;
      if (isConditional(group)) shortcut.add(code);
      else if (rank(group.requirement) < rank(requirement.get(code)!)) requirement.set(code, group.requirement);
    }
  }
  for (const destination of policy.destinations) {
    if (policy.destinations.length === 1) requirement.delete(destination);
  }
  return { requirement, shortcut };
}

export type Agreement = {
  rows: {
    requirement: VisaRequirement;
    match: string[];
    missing: string[];
    extra: string[];
  }[];
  total: number;
  same: number;
  percent: number;
  easierTotal: number;
  easierSame: number;
  easierPercent: number;
  shortcuts: { match: string[]; missing: string[]; extra: string[] };
};

const percent = (part: number, whole: number) => (whole === 0 ? 100 : Math.round((part / whole) * 1000) / 10);

export function agreement(current: PolicyFile, candidate: PolicyFile): Agreement {
  const before = requirementsOf(current);
  const after = requirementsOf(candidate);
  const codes = [...before.requirement.keys()].filter((code) => after.requirement.has(code)).sort();
  const rows = REQUIREMENT_ORDER.map((requirement) => {
    const was = codes.filter((code) => before.requirement.get(code) === requirement);
    const is = codes.filter((code) => after.requirement.get(code) === requirement);
    return {
      requirement,
      match: was.filter((code) => is.includes(code)),
      missing: was.filter((code) => !is.includes(code)),
      extra: is.filter((code) => !was.includes(code)),
    };
  });
  const same = codes.filter((code) => before.requirement.get(code) === after.requirement.get(code));
  const easier = codes.filter(
    (code) => before.requirement.get(code) !== "visa_required" || after.requirement.get(code) !== "visa_required",
  );
  const easierSame = easier.filter((code) => before.requirement.get(code) === after.requirement.get(code));
  return {
    rows,
    total: codes.length,
    same: same.length,
    percent: percent(same.length, codes.length),
    easierTotal: easier.length,
    easierSame: easierSame.length,
    easierPercent: percent(easierSame.length, easier.length),
    shortcuts: {
      match: [...before.shortcut].filter((code) => after.shortcut.has(code)),
      missing: [...before.shortcut].filter((code) => !after.shortcut.has(code)),
      extra: [...after.shortcut].filter((code) => !before.shortcut.has(code)),
    },
  };
}

export type PolicyDiff = {
  moves: { from: VisaRequirement; to: VisaRequirement; nationalities: string[] }[];
  shortcutsAdded: string[];
  shortcutsRemoved: string[];
  groupsAdded: PolicyGroup[];
  groupsRemoved: PolicyGroup[];
  groupsChanged: { before: PolicyGroup; after: PolicyGroup; added: string[]; removed: string[]; changes: string[] }[];
  visaChanges: string[];
  newFields: string[];
};

const overlap = (a: readonly string[], b: readonly string[]) => {
  const other = new Set(b);
  const shared = a.filter((code) => other.has(code)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : shared / union;
};

const conditionsOf = (group: PolicyGroup) => describeConditions(group).join("; ");
const money = (known: boolean, usd: number) => (known ? `USD ${usd}` : "not known");

export function diffPolicies(current: PolicyFile | undefined, candidate: PolicyFile): PolicyDiff {
  const diff: PolicyDiff = {
    moves: [],
    shortcutsAdded: [],
    shortcutsRemoved: [],
    groupsAdded: [],
    groupsRemoved: [],
    groupsChanged: [],
    visaChanges: [],
    newFields: [],
  };
  if (!current) {
    diff.groupsAdded = candidate.groups;
    return diff;
  }

  const before = requirementsOf(current);
  const after = requirementsOf(candidate);
  const moved = new Map<string, string[]>();
  for (const [code, was] of before.requirement) {
    const is = after.requirement.get(code);
    if (!is || is === was) continue;
    const key = `${was}>${is}`;
    moved.set(key, [...(moved.get(key) ?? []), code]);
  }
  diff.moves = [...moved]
    .map(([key, nationalities]) => {
      const [from, to] = key.split(">") as [VisaRequirement, VisaRequirement];
      return { from, to, nationalities: nationalities.sort() };
    })
    .sort((a, b) => rank(a.from) - rank(b.from) || rank(a.to) - rank(b.to));
  diff.shortcutsAdded = [...after.shortcut].filter((code) => !before.shortcut.has(code)).sort();
  diff.shortcutsRemoved = [...before.shortcut].filter((code) => !after.shortcut.has(code)).sort();

  const pairs: { before: PolicyGroup; after: PolicyGroup; score: number }[] = [];
  for (const old of current.groups) {
    for (const next of candidate.groups) {
      if (old.requirement !== next.requirement || old.needsOtherVisa !== next.needsOtherVisa) continue;
      const score =
        overlap(old.nationalities, next.nationalities) +
        (old.maxStayDays === next.maxStayDays ? 0.05 : 0) +
        (old.label === next.label ? 0.5 : 0) +
        (Boolean(old.everyone) && Boolean(next.everyone) ? 0.5 : 0);
      if (score > 0.05) pairs.push({ before: old, after: next, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const takenBefore = new Set<PolicyGroup>();
  const takenAfter = new Set<PolicyGroup>();
  for (const pair of pairs) {
    if (takenBefore.has(pair.before) || takenAfter.has(pair.after)) continue;
    takenBefore.add(pair.before);
    takenAfter.add(pair.after);
    const was = new Set(pair.before.nationalities);
    const is = new Set(pair.after.nationalities);
    const changes: string[] = [];
    if (pair.before.maxStayDays !== pair.after.maxStayDays) {
      changes.push(`stay: ${pair.before.maxStayDays} days → ${pair.after.maxStayDays} days`);
    }
    if (pair.before.feeKnown !== pair.after.feeKnown || pair.before.feeUsd !== pair.after.feeUsd) {
      changes.push(`fee: ${money(pair.before.feeKnown, pair.before.feeUsd)} → ${money(pair.after.feeKnown, pair.after.feeUsd)}`);
    }
    if (pair.before.processingDays !== pair.after.processingDays) {
      changes.push(`processing: ${pair.before.processingDays} days → ${pair.after.processingDays} days`);
    }
    if (conditionsOf(pair.before) !== conditionsOf(pair.after)) {
      changes.push(`structured conditions: ${conditionsOf(pair.before) || "none"} → ${conditionsOf(pair.after) || "none"}`);
      if (!conditionsOf(pair.before)) diff.newFields.push(`"${pair.after.label}": ${conditionsOf(pair.after)}`);
    }
    const added = [...is].filter((code) => !was.has(code)).sort();
    const removed = [...was].filter((code) => !is.has(code)).sort();
    if (added.length || removed.length || changes.length) {
      diff.groupsChanged.push({ before: pair.before, after: pair.after, added, removed, changes });
    }
  }
  diff.groupsAdded = candidate.groups.filter((group) => !takenAfter.has(group));
  diff.groupsRemoved = current.groups.filter((group) => !takenBefore.has(group));
  for (const group of diff.groupsAdded) {
    if (conditionsOf(group)) diff.newFields.push(`"${group.label}": ${conditionsOf(group)}`);
  }

  const a = current.visa;
  const b = candidate.visa;
  if (a.name !== b.name) diff.visaChanges.push(`name: "${a.name}" → "${b.name}"`);
  if (a.feeKnown !== b.feeKnown || a.feeUsd !== b.feeUsd || a.feeAmount !== b.feeAmount || a.feeCurrency !== b.feeCurrency) {
    const say = (visa: PolicyFile["visa"]) => (visa.feeKnown ? `${visa.feeCurrency} ${visa.feeAmount} (USD ${visa.feeUsd})` : "not known");
    diff.visaChanges.push(`fee: ${say(a)} → ${say(b)}`);
  }
  if (a.maxStayDays !== b.maxStayDays) diff.visaChanges.push(`stay: ${a.maxStayDays} days → ${b.maxStayDays} days`);
  if (a.processingDays !== b.processingDays) diff.visaChanges.push(`processing: ${a.processingDays} days → ${b.processingDays} days`);
  if (a.applyUrl !== b.applyUrl) diff.visaChanges.push(`applyUrl: ${a.applyUrl || "(none)"} → ${b.applyUrl || "(none)"}`);
  if (a.applyAt !== b.applyAt) diff.visaChanges.push(`applyAt: "${a.applyAt}" → "${b.applyAt}"`);
  if (a.passportValidity !== b.passportValidity) diff.visaChanges.push(`passportValidity: "${a.passportValidity}" → "${b.passportValidity}"`);
  if (JSON.stringify(a.documents) !== JSON.stringify(b.documents)) {
    diff.visaChanges.push(`documents: ${a.documents.length} listed → ${b.documents.length} listed`);
  }
  if (candidate.applyFrom && JSON.stringify(candidate.applyFrom) !== JSON.stringify(current.applyFrom)) {
    diff.newFields.push(
      `applyFrom: rule "${candidate.applyFrom.rule}", ${candidate.applyFrom.missions.length} mission(s)${current.applyFrom ? " (changed)" : " (new)"}`,
    );
  }
  return diff;
}

export const listCodes = (codes: readonly string[]) =>
  codes.length ? codes.map((code) => `${countryName(code)} (${code})`).join(", ") : "none";
