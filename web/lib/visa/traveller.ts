import type { ConditionalRoute } from "./expand";
import { ISSUER_GROUP_NAME, checkConditions, heldFor, type HeldDocument, type TravellerProfile } from "./profile";
import { countryName } from "@/lib/countries";
import { REQUIREMENT_ORDER, type RouteLimit, type VisaRequirement } from "./schema";
import { NOTHING_TO_ARRANGE, ease } from "./scores";
import type { PassportTravelRule, ResolvedRule } from "./types";

export type RouteFacts = {
  requirement: VisaRequirement;
  label: string;
  maxStayDays: number;
  stayRule: string;
  feeUsd: number | null;
  processingDays: number;
  applyUrl: string;
  conditions: string;
  sourceIds: string[];
};

export type PassportRule = RouteFacts & { nationality: string; alternatives: ConditionalRoute[] };

export type ChosenRoute = RouteFacts & {
  viaPassport: string;
  conditional: boolean;
};

export type PossibleRoute = ChosenRoute & {
  stillToKnow: string[];
  limitedTo?: RouteLimit;
};

const rank = (requirement: VisaRequirement) => REQUIREMENT_ORDER.indexOf(requirement);

const fromAlternative = (route: ConditionalRoute, viaPassport: string): ChosenRoute => ({
  requirement: route.requirement,
  label: route.label,
  maxStayDays: route.maxStayDays,
  stayRule: route.stayRule,
  feeUsd: route.feeKnown ? route.feeUsd : null,
  processingDays: route.processingDays,
  applyUrl: route.applyUrl,
  conditions: route.conditions,
  sourceIds: route.sourceIds,
  viaPassport,
  conditional: true,
});

export function chooseRoute(
  rules: readonly PassportRule[],
  profile: TravellerProfile,
  today: string,
): { best: ChosenRoute; possible: PossibleRoute[] } | null {
  if (rules.length === 0) return null;

  const open: ChosenRoute[] = [];
  const undecided: PossibleRoute[] = [];
  for (const rule of rules) {
    const { nationality } = rule;
    open.push({
      requirement: rule.requirement,
      label: rule.label,
      maxStayDays: rule.maxStayDays,
      stayRule: rule.stayRule,
      feeUsd: rule.feeUsd,
      processingDays: rule.processingDays,
      applyUrl: rule.applyUrl,
      conditions: rule.conditions,
      sourceIds: rule.sourceIds,
      viaPassport: nationality,
      conditional: false,
    });
    for (const alternative of rule.alternatives) {
      const route = fromAlternative(alternative, nationality);
      if (alternative.limitedTo || (!alternative.requires?.length && !alternative.residentsOf?.length)) {
        undecided.push({
          ...route,
          stillToKnow: [`whether this applies to them: ${alternative.conditions}`],
          ...(alternative.limitedTo ? { limitedTo: alternative.limitedTo } : {}),
        });
        continue;
      }
      const check = checkConditions(alternative, profile, today);
      if (check.status === "met") open.push(route);
      else if (check.status === "unknown") undecided.push({ ...route, stillToKnow: check.missing });
    }
  }

  const stay = (route: ChosenRoute) => (route.maxStayDays === 0 ? Infinity : route.maxStayDays);
  const [best] = [...open].sort(
    (one, two) =>
      rank(one.requirement) - rank(two.requirement) ||
      Number(one.conditional) - Number(two.conditional) ||
      stay(two) - stay(one),
  );

  const seen = new Set<string>();
  const possible = undecided
    .filter((route) => rank(route.requirement) < rank(best.requirement))
    .sort((one, two) => rank(one.requirement) - rank(two.requirement))
    .filter((route) => !seen.has(route.label) && Boolean(seen.add(route.label)));

  return { best, possible };
}

export function resolveTravel(
  routes: Readonly<Record<string, readonly PassportTravelRule[]>>,
  profile: TravellerProfile,
  today: string,
): Record<string, ResolvedRule> {
  const resolved: Record<string, ResolvedRule> = {};
  for (const [destination, rules] of Object.entries(routes)) {
    if (profile.passports.includes(destination)) continue;
    const mine = rules.filter((rule) => profile.passports.includes(rule.nationality));
    const chosen = chooseRoute(mine, profile.entryBy ? profile : { ...profile, entryBy: "air" }, today);
    if (!chosen) continue;
    const { best, possible } = chosen;
    const base = mine.find((rule) => rule.nationality === best.viaPassport)!;
    const document = best.requirement === "visa_free" ? undefined : heldFor(destination, profile, today);
    if (document) {
      const from = document.issuer in ISSUER_GROUP_NAME ? "the Schengen area" : countryName(document.issuer);
      const what = document.kind === "visa" ? "visa" : "residence permit";
      resolved[destination] = {
        ...base,
        requirement: "visa_free",
        label: `You hold a ${what}`,
        feeUsd: 0,
        processingDays: 0,
        conditions: `You said you hold a valid ${what} from ${from}. Check that it is still valid on your travel dates${
          document.kind === "visa" ? " and has an entry left" : ""
        }.`,
        shortcut: "",
        easeScore: NOTHING_TO_ARRANGE.score,
        easeReasons: NOTHING_TO_ARRANGE.reasons,
        viaPassport: best.viaPassport,
        conditional: true,
        possible: [],
      };
      continue;
    }
    const scored = ease({
      requirement: best.requirement,
      feeUsd: best.feeUsd,
      processingDays: best.processingDays,
      maxStayDays: best.maxStayDays,
      documents: best.conditional ? 0 : base.documents,
    });
    resolved[destination] = {
      destination,
      policyId: base.policyId,
      requirement: best.requirement,
      label: best.label,
      maxStayDays: best.maxStayDays,
      stayRule: best.stayRule,
      feeUsd: best.feeUsd,
      processingDays: best.processingDays,
      applyUrl: best.applyUrl,
      conditions: best.conditions,
      sourceIds: best.sourceIds,
      shortcut: "",
      alternatives: base.alternatives,
      easeScore: scored.score,
      easeReasons: scored.reasons,
      documents: base.documents,
      viaPassport: best.viaPassport,
      viaAny:
        mine.length > 1 &&
        !best.conditional &&
        mine.every((rule) => rule.requirement === best.requirement && rule.maxStayDays === best.maxStayDays),
      conditional: best.conditional,
      possible: possible.map((route) => ({
        requirement: route.requirement,
        label: route.label,
        conditions: route.conditions,
        stillToKnow: route.stillToKnow,
      })),
    };
  }
  return resolved;
}

export type DocumentQuestion = {
  issuer: string;
  kinds: HeldDocument["kind"][];
  destinations: string[];
  asksMultipleEntry: boolean;
  asksUsed: boolean;
  asksValidUntil: boolean;
};

export type ProfileQuestions = {
  documents: DocumentQuestion[];
  residenceMatters: string[];
};

export function profileQuestions(
  routes: Readonly<Record<string, readonly PassportTravelRule[]>>,
  passports: readonly string[],
): ProfileQuestions {
  const byIssuer = new Map<string, DocumentQuestion & { places: Set<string> }>();
  const residence = new Set<string>();
  for (const [destination, rules] of Object.entries(routes)) {
    if (passports.includes(destination)) continue;
    for (const rule of rules) {
      if (!passports.includes(rule.nationality)) continue;
      for (const alternative of rule.alternatives) {
        if (alternative.residentsOf?.length) residence.add(destination);
        for (const wanted of alternative.requires ?? []) {
          for (const issuer of wanted.issuers) {
            const question =
              byIssuer.get(issuer) ??
              { issuer, kinds: [], destinations: [], asksMultipleEntry: false, asksUsed: false, asksValidUntil: false, places: new Set<string>() };
            for (const kind of wanted.kinds) if (!question.kinds.includes(kind)) question.kinds.push(kind);
            question.places.add(destination);
            question.asksMultipleEntry ||= Boolean(wanted.multipleEntry);
            question.asksUsed ||= Boolean(wanted.usedBefore);
            question.asksValidUntil ||= Boolean(wanted.minValidDays);
            byIssuer.set(issuer, question);
          }
        }
      }
    }
  }
  const documents = [...byIssuer.values()]
    .map(({ places, ...question }) => ({
      ...question,
      kinds: [...question.kinds].sort().reverse(),
      destinations: [...places].sort(),
    }))
    .sort((one, two) => two.destinations.length - one.destinations.length || (one.issuer < two.issuer ? -1 : 1));
  return { documents, residenceMatters: [...residence].sort() };
}
