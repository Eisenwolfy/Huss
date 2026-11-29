import type { PolicyGroup, RouteLimit } from "./schema";

export const LIMIT_WORDS: Record<RouteLimit, string> = {
  area: "one part of the country only",
  group: "organised groups only",
  transit: "passengers in transit only",
  age: "some ages only",
  other: "some travellers only",
};

type Pattern = readonly [kind: RouteLimit, where: "label" | "conditions", pattern: RegExp];

const PATTERNS: readonly Pattern[] = [
  ["transit", "label", /\b(?:airport |airside )?transit(?: passengers?)?\b/i],
  ["transit", "conditions", /^transit only\b|\bnot for ordinary (?:tourist )?(?:trips|visits)\b/i],
  ["group", "label", /\b(?:tour(?:ist)? groups?|group tours?|organi[sz]ed (?:tour )?groups?|package tours?)\b/i],
  ["group", "conditions", /\bonly for (?:organi[sz]ed |tour(?:ist)? )?groups\b|\bnot available to individual travell?ers\b/i],
  ["age", "label", /\baged? \d+|\b\d+ (?:years? )?(?:and|or) (?:over|older|above)\b|\bage (?:bands?|limits?)\b|\bover-?\d+s\b/i],
  ["age", "conditions", /\bonly for (?:citizens|nationals|travell?ers|tourists|visitors|those|people) aged\b|^age limits?:/i],
  ["area", "label", /\b(?:province|island|region|zone|city|peninsula)s? only\b/i],
  ["area", "conditions", /\bmay not leave\b[^.]{0,60}\bfor the mainland\b|\bnot valid for (?:entering |travel to )?(?:the )?mainland\b|\bstaying only in\b/i],
];

export function limitInWords(group: Pick<PolicyGroup, "label" | "conditions">): { kind: RouteLimit; words: string } | null {
  for (const [kind, where, pattern] of PATTERNS) {
    const match = pattern.exec(group[where]);
    if (match) return { kind, words: match[0] };
  }
  return null;
}

export function limitInText(text: string): { kind: RouteLimit; words: string } | null {
  for (const [kind, , pattern] of PATTERNS) {
    const match = pattern.exec(text);
    if (match) return { kind, words: match[0] };
  }
  return null;
}
