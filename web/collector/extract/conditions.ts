import { z } from "zod";
import { ISSUER_GROUP_MEMBERS } from "@/lib/visa/profile";
import { heldDocumentRuleSchema, type EntryMode, type HeldDocumentRule } from "@/lib/visa/schema";
import type { Asker } from "./model";
import { mapIssuer, placesIn } from "./names";

export type StructuredConditions = {
  requires?: HeldDocumentRule[];
  residentsOf?: string[];
  entryBy?: EntryMode[];
};

export type ConditionsResult = {
  structured: StructuredConditions;
  needsDocument: boolean;
  notes: string[];
  answer: unknown;
};

const answerSchema = z.object({
  documents: z
    .array(
      z.object({
        issuers: z
          .array(z.string())
          .describe('Who issued it, each as written in the text: "Schengen", "EU", "United States".'),
        kinds: z
          .array(z.enum(["visa", "residence_permit"]))
          .describe("visa, residence_permit, or both. A long-stay (D) visa or permanent residence is residence_permit, not visa."),
        multipleEntry: z.boolean().describe("true only if the text says the visa must allow two or more entries."),
        usedBefore: z
          .boolean()
          .describe("true only if the text says it must already have been used to enter (an entry stamp)."),
        validFor: z
          .string()
          .describe('A length of time the visa or permit must still be valid for, as written ("6 months"). "" when the text gives none.'),
      }),
    )
    .describe(
      "Each visa or residence permit of ANOTHER country that the traveller must hold. Alternatives are separate items. [] if none.",
    ),
  residentsOf: z
    .array(z.string())
    .describe("Places the traveller must LIVE in, as written, when the text says residents. [] when it does not, which is usual."),
  entryBy: z
    .array(z.enum(["air", "land", "sea"]))
    .describe('Only when the text limits the route to one way of arriving ("air travel only"). [] when any way is allowed, which is usual.'),
});
type Answer = z.infer<typeof answerSchema>;

const INSTRUCTIONS = [
  "You turn one visa rule into structured conditions.",
  "The rule describes one way of entering a country. Report only what the text says about THIS route.",
  "Do not use what you know about visas. If the text does not say something, leave it out.",
  "Requirements about the traveller's own passport (its validity, its type) are not documents: ignore them.",
  "Ignore sentences about another route, about fees, about age, about only some of the nationalities, and about what happens without the document.",
  'Most rules have no residence condition and no arrival condition: answer [] for those, and "" for a validity the text does not give.',
].join("\n");

const RESIDENT_WORDS = /\bresiden(?:t|ts|ce|cy)\b|\b(?:live|lives|living) in\b|\bdomiciled\b/i;
const ARRIVAL_WORDS =
  /\bby (?:air|land|sea|road|rail|train|car|bus|boat|ship|ferry)\b|\bair (?:travel|ticket)\b|\bairports?\b|\bfl(?:y|ies|ying|ights?)\b|\b(?:land|sea) border|\bseaports?\b|\bcruise|\bcheckpoints?\b|\bborder (?:crossing|gate)s?\b|\barriv(?:e|es|al|als|ing)\b/i;

export function talksOfConditions(group: { label: string; conditions: string; needsOtherVisa?: boolean }) {
  const text = `${group.label}. ${group.conditions}`.replace(/\b(?:up)?on[- ]arrival\b/gi, " ");
  return Boolean(group.needsOtherVisa) || RESIDENT_WORDS.test(text) || ARRIVAL_WORDS.test(text);
}

const ENTRY_WORDS: Record<EntryMode, RegExp> = {
  air: /\bair\b|\bairports?\b|\bairlines?\b|\bfl(?:y|ies|ying|ights?)\b|\bplane/i,
  land: /\bland\b|\broad\b|\brail\b|\bcar\b|\bbus\b|\btrains?\b|\boverland\b/i,
  sea: /\bsea\b|\bseaports?\b|\bports?\b|\bboats?\b|\bcruise|\bships?\b|\bferr(?:y|ies)\b|\bmaritime\b/i,
};
const VISA_WORD = /\bvisas?\b/i;
const NOT_A_HELD_VISA =
  /\bvisa[- ](?:free|exempt(?:ion|ions|ed)?|waiver|on[- ]arrival|regime|required|requirements?|applications?|fees?|policy|cent(?:re|er)s?)\b|\be-?visas?\b|\belectronic visas?\b|\b(?:tourist|visitor|sticker|standard|entry|transit) visas?\b|\bvisas? (?:is|are) (?:needed|required|not required)\b|\b(?:need|needs|require|requires|without) (?:a |an |any )?visa\b/gi;
const saysHeldVisa = (text: string) => VISA_WORD.test(text.replace(NOT_A_HELD_VISA, " "));
const PERMIT_WORD =
  /\bresiden(?:ce|cy|t) (?:permits?|cards?|visas?)\b|\bpermits?\b|\bpermanent residen|\bgreen card|\blong[- ]stay\b|\bnational \(?D\)? visa|\b\(D\)|\bD[- ]visa|\btype D\b|\bresidents?\b|\bresidency\b/i;
const MULTIPLE_WORD = /\bmultiple|\bmulti-entry|\btwo or (?:more|multiple)|\bdouble[- ]entry|\bat least (?:two|2) entr/i;
const USED_WORD =
  /\bused\b|\bentry stamp|\bstamps?\b|\b(?:previously|already) (?:entered|travell?ed|visited|been)\b|\bhas (?:entered|travell?ed)\b|\bat least once\b/i;
const PAST_WORD =
  /\b(?:held|had|was issued|were issued|been issued)\b[^.;]{0,60}\b(?:past|last|previous|within)\b|\bin the (?:past|last) \d+ (?:years?|months?)\b|\bexpired\b/i;

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
};
const DURATION = /(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve)[\s-]*(day|week|month|year)s?/gi;
const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };

export function durationDays(text: string): number | null {
  const match = new RegExp(DURATION.source, "i").exec(text);
  if (!match) return null;
  const count = WORD_NUMBERS[match[1].toLowerCase()] ?? Number(match[1]);
  return Math.round(count * UNIT_DAYS[match[2].toLowerCase()]);
}

export function documentValidities(text: string): Set<number> {
  const found = new Set<number>();
  for (const match of text.matchAll(DURATION)) {
    const start = match.index;
    const sentenceStart = Math.max(text.lastIndexOf(".", start), text.lastIndexOf(";", start)) + 1;
    const before = text.slice(sentenceStart, start).toLowerCase();
    if (!/\bvalid(?:ity)?\b[^,]{0,40}$/.test(before)) continue;
    const subjects = [...before.matchAll(/passports?|travel documents?|visas?|permits?/g)];
    const nearest = subjects[subjects.length - 1]?.[0] ?? "";
    if (!/visa|permit/.test(nearest)) continue;
    const days = durationDays(match[0]);
    if (days !== null) found.add(days);
  }
  return found;
}

function named(issuer: string, mentioned: Set<string>) {
  if (mentioned.has(issuer)) return true;
  if (issuer === "eu" && mentioned.has("eea")) return true;
  if ((issuer === "IS" || issuer === "LI" || issuer === "NO") && (mentioned.has("eea") || mentioned.has("efta"))) return true;
  if (issuer === "CH" && mentioned.has("efta")) return true;
  return false;
}

const sentencesOf = (text: string) => text.split(/(?<=[.;])\s+/).filter(Boolean);
const ONE_NATIONALITY = /^[A-Z][\p{L}' -]{2,30}:\s/u;

const extras = (rule: HeldDocumentRule) =>
  [rule.multipleEntry ? "multipleEntry" : "", rule.usedBefore ? "usedBefore" : "", rule.minValidDays ? "minValidDays" : ""].filter(Boolean);
const stricter = (a: HeldDocumentRule, b: HeldDocumentRule) =>
  extras(b).every((extra) => extras(a).includes(extra)) && extras(a).length > extras(b).length;
const describeRules = (rules: HeldDocumentRule[]) =>
  rules.map((rule) => `${rule.kinds.join(" or ")} of ${rule.issuers.join(", ")}`).join("; ");

export type VerifyOptions = {
  mayRequire?: boolean;
  destinations?: readonly string[];
};

export function verifyConditions(
  text: string,
  answer: Answer,
  options: VerifyOptions = {},
): Omit<ConditionsResult, "answer"> {
  const notes: string[] = [];
  const mentioned = placesIn(text);
  const validities = documentValidities(text);
  const requires: HeldDocumentRule[] = [];

  for (const document of answer.documents) {
    const issuers: string[] = [];
    for (const name of document.issuers) {
      const mapped = mapIssuer(name);
      if (!mapped) {
        notes.push(`issuer "${name}" is not a country or group I know: left out`);
        continue;
      }
      for (const issuer of mapped) {
        if (options.destinations?.includes(issuer)) notes.push(`issuer ${issuer} ("${name}") is the destination itself, not another country: dropped`);
        else if (!named(issuer, mentioned)) notes.push(`issuer ${issuer} ("${name}") is not named in the text: dropped`);
        else if (!issuers.includes(issuer)) issuers.push(issuer);
      }
    }
    const kinds = [...new Set(document.kinds)].filter((kind) => {
      const said = kind === "visa" ? saysHeldVisa(text) : PERMIT_WORD.test(text);
      if (!said) notes.push(`"${kind}" is not in the text: dropped`);
      return said;
    });
    if (issuers.length === 0 || kinds.length === 0) {
      notes.push("a document rule had no issuer or kind left after checking: dropped");
      continue;
    }

    const rule: HeldDocumentRule = { issuers, kinds };
    if (document.multipleEntry) {
      if (!kinds.includes("visa")) notes.push("multipleEntry on a rule without a visa: dropped");
      else if (MULTIPLE_WORD.test(text)) rule.multipleEntry = true;
      else notes.push("multipleEntry is not in the text: dropped");
    }
    if (document.usedBefore) {
      if (USED_WORD.test(text)) rule.usedBefore = true;
      else notes.push("usedBefore is not in the text: dropped");
    }
    const days = durationDays(document.validFor);
    if (days !== null) {
      if (validities.has(days)) rule.minValidDays = days;
      else notes.push(`minimum validity "${document.validFor}" is not said of the visa or permit in the text: dropped`);
    }
    const parsed = heldDocumentRuleSchema.safeParse(rule);
    if (!parsed.success) {
      notes.push("a document rule did not fit the schema: dropped");
      continue;
    }
    if (!requires.some((other) => JSON.stringify(other) === JSON.stringify(parsed.data))) requires.push(parsed.data);
  }

  for (const loose of [...requires]) {
    const strict = requires.find(
      (other) =>
        other !== loose &&
        JSON.stringify(other.issuers) === JSON.stringify(loose.issuers) &&
        JSON.stringify(other.kinds) === JSON.stringify(loose.kinds) &&
        stricter(other, loose),
    );
    if (strict) {
      requires.splice(requires.indexOf(loose), 1);
      notes.push(`a second rule for the same ${loose.kinds.join("/")} of ${loose.issuers.join(", ")} without the extra condition: dropped, the stricter one is kept`);
    }
  }

  const residentsOf: string[] = [];
  const withoutPermits = text.replace(/\bresiden(?:ce|cy|t) (?:permits?|cards?|visas?)\b/gi, "");
  for (const name of answer.residentsOf) {
    const mapped = mapIssuer(name);
    if (!mapped) {
      notes.push(`residence "${name}" is not a country or group I know: left out`);
      continue;
    }
    for (const place of mapped) {
      if (!RESIDENT_WORDS.test(withoutPermits)) notes.push(`residentsOf ${place}: the text speaks of no residents: dropped`);
      else if (!named(place, mentioned)) notes.push(`residentsOf ${place} is not named in the text: dropped`);
      else if (!residentsOf.includes(place)) residentsOf.push(place);
    }
  }
  const permitIssuers = requires.filter((rule) => rule.kinds.includes("residence_permit")).flatMap((rule) => rule.issuers);
  if (residentsOf.length && residentsOf.every((place) => permitIssuers.includes(place))) {
    notes.push("residentsOf repeats the residence-permit rule: left out");
    residentsOf.length = 0;
  }

  const modes = [...new Set(answer.entryBy)];
  const entryBy = (modes.length === 3 ? [] : modes).filter((mode) => {
    const sentences = sentencesOf(text).filter((sentence) => ENTRY_WORDS[mode].test(sentence));
    if (sentences.length === 0) {
      notes.push(`entryBy ${mode} is not in the text: dropped`);
      return false;
    }
    const general = sentences.filter((sentence) => !ONE_NATIONALITY.test(sentence));
    if (general.length === 0) {
      notes.push(`entryBy ${mode} is said only of some nationalities ("${sentences[0].slice(0, 80)}"): dropped`);
      return false;
    }
    return true;
  });

  const needsDocument = requires.length > 0;
  const structured: StructuredConditions = {};
  if (requires.length && options.mayRequire === false) {
    notes.push(
      `the text names a document to hold (${describeRules(requires)}), but the group is not marked needsOtherVisa: requires not written. Check whether the flag is right`,
    );
  } else if (requires.length && PAST_WORD.test(text)) {
    notes.push(
      `the text also counts a document held in the past, which requires cannot say: requires is left out, so nobody is turned away by it (would have been: ${describeRules(requires)})`,
    );
  } else if (requires.length) {
    structured.requires = requires;
  }
  if (residentsOf.length) structured.residentsOf = residentsOf;
  if (entryBy.length) structured.entryBy = entryBy;

  const used = new Set([...requires.flatMap((rule) => rule.issuers), ...residentsOf]);
  const covered = (place: string) =>
    used.has(place) ||
    (["schengen", "eu", "gcc"] as const).some((group) => used.has(group) && ISSUER_GROUP_MEMBERS[group].includes(place));
  const unused = [...mentioned].filter((place) => !covered(place) && !(place === "eea" && used.has("eu")));
  if ((requires.length || residentsOf.length) && unused.length) {
    notes.push(`also named in the text, not used: ${unused.join(", ")}`);
  }

  return { structured, needsDocument, notes };
}

export async function structureConditions(
  asker: Asker,
  route: { label: string; conditions: string },
  askLabel: string,
  options: VerifyOptions = {},
): Promise<ConditionsResult> {
  const answer = await asker.ask({
    label: askLabel,
    schema: answerSchema,
    instructions: INSTRUCTIONS,
    prompt: `Route: ${route.label}\nRule: ${route.conditions || "(no further text)"}`,
  });
  return { ...verifyConditions(`${route.label}. ${route.conditions}`, answer, options), answer };
}

export function describeConditions(structured: StructuredConditions & { everyone?: boolean }): string[] {
  const lines: string[] = [];
  for (const rule of structured.requires ?? []) {
    const extras = [
      rule.multipleEntry ? "multiple-entry" : "",
      rule.usedBefore ? "already used to enter" : "",
      rule.minValidDays ? `valid for ${rule.minValidDays} more days` : "",
    ].filter(Boolean);
    lines.push(
      `requires: ${rule.kinds.join(" or ")} issued by ${rule.issuers.join(", ")}${extras.length ? ` (${extras.join(", ")})` : ""}`,
    );
  }
  if (structured.residentsOf?.length) lines.push(`residentsOf: ${structured.residentsOf.join(", ")}`);
  if (structured.entryBy?.length) lines.push(`entryBy: ${structured.entryBy.join(", ")}`);
  if (structured.everyone) lines.push("everyone: true (any nationality)");
  return lines;
}
