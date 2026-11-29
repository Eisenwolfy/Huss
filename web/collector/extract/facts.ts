import { z } from "zod";
import { entryMode, heldDocumentRuleSchema, requirementLabel, requirementSchema } from "@/lib/visa/schema";
import { structureConditions, talksOfConditions } from "./conditions";
import { RateLimitedError, type Asker } from "./model";
import { mapName, placesIn } from "./names";
import { splitText, type Piece } from "./split";

export const FACTS_VERSION = 1;

const evidence = z.enum(["exact", "loose", "none"]);

const routeFactSchema = z.object({
  requirement: requirementSchema,
  who: z.array(z.string()),
  whoNotOnPage: z.array(z.string()),
  stay: z.string(),
  fee: z.string(),
  processing: z.string(),
  applyAt: z.string(),
  conditions: z.string(),
  quote: z.string(),
  evidence,
  structured: z
    .object({
      requires: z.array(heldDocumentRuleSchema).optional(),
      residentsOf: z.array(z.string()).optional(),
      entryBy: z.array(entryMode).optional(),
    })
    .optional(),
  needsDocument: z.boolean().optional(),
  notes: z.array(z.string()),
});
export type RouteFact = z.infer<typeof routeFactSchema>;

const visaFactSchema = z.object({
  name: z.string(),
  fee: z.string(),
  processing: z.string(),
  stay: z.string(),
  applyAt: z.string(),
  passportValidity: z.string(),
  documents: z.array(z.string()),
  quote: z.string(),
  evidence,
  notes: z.array(z.string()),
});
export type VisaFact = z.infer<typeof visaFactSchema>;

const applyFactSchema = z.object({
  rule: z.enum(["residence", "anywhere", "unknown"]),
  missions: z.array(z.object({ name: z.string(), city: z.string(), serves: z.array(z.string()), url: z.string() })),
  quote: z.string(),
  evidence,
});
export type ApplyFact = z.infer<typeof applyFactSchema>;

const JOBS = ["routes", "visa", "apply"] as const;
export type Job = (typeof JOBS)[number];

const pieceFactsSchema = z.object({
  hash: z.string(),
  heading: z.string(),
  english: z.boolean(),
  asked: z.array(z.enum(JOBS)),
  failed: z.array(z.object({ job: z.string(), error: z.string() })),
  routes: z.array(routeFactSchema),
  visa: visaFactSchema.nullable(),
  apply: applyFactSchema.nullable(),
});
export type PieceFacts = z.infer<typeof pieceFactsSchema>;

export const pageFactsSchema = z.object({
  version: z.literal(FACTS_VERSION),
  model: z.string(),
  otherPassports: z.number(),
  pieces: z.array(pieceFactsSchema),
});
export type PageFacts = z.infer<typeof pageFactsSchema>;

export function squash(text: string) {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function checkQuote(quote: string, text: string): z.infer<typeof evidence> {
  const wanted = squash(quote);
  if (wanted.length < 8) return "none";
  const source = squash(text);
  if (source.includes(wanted)) return "exact";
  const words = [...new Set(wanted.split(" ").filter((word) => word.length >= 3))];
  if (words.length < 4) return "none";
  const present = new Set(source.split(" "));
  const hits = words.filter((word) => present.has(word)).length;
  return hits / words.length >= 0.85 ? "loose" : "none";
}

export function ruleIsSaid(rule: "residence" | "anywhere" | "unknown", quote: string) {
  if (rule === "residence") return /\bresid|\bjurisdiction|\baccredit|\blive\b|\bliving\b|consular district/i.test(quote);
  if (rule === "anywhere") return /\bany (?:embassy|consulate|mission|diplomatic)|\bregardless of\b|\birrespective of\b/i.test(quote);
  return true;
}

function backed(value: string, text: string) {
  if (!value.trim()) return true;
  const source = squash(text);
  const tokens = new Set(source.split(" "));
  const words = squash(value).split(" ").filter(Boolean);
  const numbers = words.filter((word) => /^\d+$/.test(word));
  if (numbers.some((number) => !tokens.has(number) && !source.includes(number))) return false;
  const other = words.filter((word) => !/^\d+$/.test(word) && word.length >= 3);
  if (other.length === 0) return true;
  return other.filter((word) => tokens.has(word)).length / other.length >= 0.6;
}

function isEnglish(text: string) {
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (!letters) return true;
  const latin = letters.replace(/[^A-Za-z]/g, "").length / letters.length;
  const common = (text.match(/\b(?:the|and|of|for|to|is|are|in|with|visa)\b/gi) ?? []).length;
  return latin > 0.8 && common >= Math.min(4, text.length / 200);
}

const OTHER_PASSPORT = /(?=.*\b(?:diplomatic|official|service|special)\b)(?=.*\bpassports?\b)|laissez[- ]passer|\bUNLP\b/i;
const ORDINARY_PASSPORT = /\bordinary\b|\ball (?:types of )?passports?\b|\bregular\b|\bnational passports?\b|\bany passport\b|\bcivil\b/i;

export function withoutOtherPassports(text: string): { text: string; removed: number } {
  let removed = 0;
  const kept = text.split("\n").filter((line) => {
    const isRow = /^\s*(?:\||[-*•]\s|\d+[.)]\s)/.test(line);
    if (isRow && OTHER_PASSPORT.test(line) && !ORDINARY_PASSPORT.test(line)) {
      removed += 1;
      return false;
    }
    return true;
  });
  return { text: kept.join("\n"), removed };
}

const ROUTE_WORDS =
  /visa[- ]?(?:free|exempt|waiver)|exempt|without (?:a |any |obtaining )?visa|no visa|not (?:need|require)|e-?visa|electronic visa|on arrival|\beta\b|travel authori[sz]ation|visa[- ]required|requires? (?:a |an )?(?:entry )?visa|needs? (?:a |an )?(?:entry )?visa|unilateral|bilateral|waive/i;
const VISA_WORDS =
  /\bfees?\b|\bcosts?\b|\bcharges?\b|processing|working days|business days|required documents|documents? required|supporting documents|application form|photo(?:graph)?s?\b|passport (?:must|should|has to|valid)|validity|valid for|\bhow to apply|\bapply|submit|\bembassy|\bconsulate/i;
const MISSION_WORDS = /\bembass(?:y|ies)|\bconsulates?|\bconsular|\bvisa (?:application )?cent(?:er|re)s?|\bVFS\b|\bmissions?\b/i;
const SERVES_WORDS =
  /\bresidents? (?:of|in)\b|\b(?:country|place) of residence\b|\bresiding in\b|jurisdiction|accredit|consular district|\bresponsible for\b|\bserv(?:es|ing) (?:the|residents|applicants|citizens)\b/i;

export function jobsFor(text: string): Job[] {
  if (squash(text).length < 60) return [];
  if (!isEnglish(text)) return ["routes", "visa"];
  const jobs: Job[] = [];
  if (ROUTE_WORDS.test(text)) jobs.push("routes");
  if (VISA_WORDS.test(text) && /visa/i.test(text)) jobs.push("visa");
  if (MISSION_WORDS.test(text) && SERVES_WORDS.test(text)) jobs.push("apply");
  return jobs;
}

const routesAnswer = z.object({
  routes: z
    .array(
      z.object({
        quote: z.string().describe("One sentence or table row from the text, copied word for word, that states this rule."),
        requirement: requirementSchema.describe(
          "visa_free: no visa needed. eta: online travel permit that is not a visa. visa_on_arrival: visa given at the border. e_visa: visa applied for online. visa_required: visa from an embassy before travel.",
        ),
        stay: z.string().describe('The one allowed stay of this item, as written: "90 days in any 180". "" if not said.'),
        fee: z.string().describe('Fee with its currency as written: "USD 20", "free". "" if not said.'),
        processing: z.string().describe('Processing time as written: "3 working days". "" if not said.'),
        applyAt: z.string().describe('Website or place to apply, as written. "" if not said.'),
        conditions: z
          .string()
          .describe('Conditions as written: another visa or permit to hold, where to live, how to arrive, purpose. "" if none.'),
        who: z
          .array(z.string())
          .describe('The countries it is for: one country name per item, as written, in the order of the text. [] if the text names none.'),
      }),
    )
    .describe(
      "One item per rule the text states. Countries with a different stay or a different fee go in different items. [] if the text states no rule.",
    ),
});

const visaAnswer = z.object({
  name: z.string().describe('Name of the ordinary visitor visa as written: "Tourist visa". "" if not said.'),
  fee: z.string().describe('Its fee with currency as written: "EUR 90". "" if not said.'),
  processing: z.string().describe('Processing time as written: "15 calendar days". "" if not said.'),
  stay: z.string().describe('Stay it allows, as written: "90 days in any 180". "" if not said.'),
  applyAt: z.string().describe('Where or how to apply (embassy, visa centre, website), as written. "" if not said.'),
  passportValidity: z.string().describe('What the passport must be, as written: "valid for 6 months after arrival". "" if not said.'),
  documents: z.array(z.string()).describe("Each document an applicant must hand in, as written, one per item. [] if none listed."),
  quote: z.string().describe('One sentence from the text, copied word for word, that the answer rests on. "" if every field is empty.'),
});

const applyAnswer = z.object({
  rule: z
    .enum(["residence", "anywhere", "unknown"])
    .describe(
      "residence: the text says to apply at the mission for the country you live in. anywhere: it says any mission accepts you. unknown: it does not say.",
    ),
  missions: z
    .array(
      z.object({
        name: z.string().describe("Embassy, consulate or visa centre, as written."),
        city: z.string().describe('City it is in. "" if not said.'),
        serves: z.array(z.string()).describe("Countries whose residents it serves, as written. [] if not said."),
        url: z.string().describe('Its web address if the text gives one. "" if not.'),
      }),
    )
    .describe("Missions the text names as taking visa applications. [] if none."),
  quote: z.string().describe('One sentence from the text, copied word for word, that the answer rests on. "" if nothing was found.'),
});

const COPY_RULES =
  "Copy what the text says. Do not explain, and do not add what you know from elsewhere. If the text does not say something, leave it empty.";

const instructionsFor = (job: Job, destination: string, english: boolean) => {
  const language = english
    ? "Write country names exactly as the text does."
    : "The text is not in English: give country names in English, and copy the quote in the original language.";
  if (job === "routes") {
    return [
      `You read part of an official page about entering ${destination} for a short visit (tourism, business, transit).`,
      "List the rules it states about who can enter and how: without a visa, with an online permit, with a visa on arrival, with an online visa, or only with a visa from an embassy.",
      COPY_RULES,
      language,
      "Leave out rules for diplomatic, service and official passports, and visas for work, study or living there.",
    ].join("\n");
  }
  if (job === "visa") {
    return [
      `You read part of an official page about the ordinary visitor (tourist) visa for ${destination}: the one applied for before travel at an embassy, consulate or visa centre.`,
      "Report what the text says about that visa.",
      COPY_RULES,
      "If the text is about another kind of visa (work, study, transit only, online visa) or says nothing about the visitor visa, leave every field empty.",
    ].join("\n");
  }
  return [
    `You read part of an official page about where to apply for a visa for ${destination}.`,
    "Report which embassies, consulates or visa centres take applications, and from residents of which countries.",
    COPY_RULES,
    language,
  ].join("\n");
};

export type PageContext = {
  destination: string;
  destinations: readonly string[];
  title: string;
  label: string;
};

const promptFor = (context: PageContext, piece: Piece) =>
  [`Page: ${context.title}`, piece.heading ? `Section: ${piece.heading}` : "", "", "Text:", '"""', piece.text, '"""']
    .filter((line, index) => line || index === 2)
    .join("\n");

const NOTHING = /^(?:none|n\/?a|no|nil|null|unknown|not (?:stated|specified|said|mentioned|applicable|given|provided|available)|-+|\.+)$/i;
const clean = (value: string) => {
  const text = value.replace(/\s+/g, " ").trim();
  return NOTHING.test(text) ? "" : text;
};

function onPage(name: string, pieceText: string, places: Set<string>) {
  if (squash(pieceText).includes(squash(name)) && squash(name).length >= 3) return true;
  const match = mapName(name);
  if (match.kind === "country") return match.codes.every((code) => places.has(code));
  if (match.kind === "group") return places.has(match.group);
  return false;
}

async function askRoutes(asker: Asker, context: PageContext, piece: Piece, english: boolean, label: string) {
  const whole = `${piece.heading}\n${piece.text}`;
  const places = placesIn(whole);
  const answer = await asker.ask({
    label: `routes ${label}`,
    schema: routesAnswer,
    instructions: instructionsFor("routes", context.destination, english),
    prompt: promptFor(context, piece),
  });
  const facts: RouteFact[] = [];
  const failures: { job: string; error: string }[] = [];
  for (const route of answer.routes) {
    const fee = /^0+$/.test(clean(route.fee)) ? "" : clean(route.fee);
    if (!route.who.some((name) => clean(name)) && !clean(route.quote) && !clean(route.stay) && !fee && !clean(route.conditions)) {
      continue;
    }
    const notes: string[] = [];
    const names = [...new Set(route.who.map(clean).filter(Boolean))];
    const who = english ? names.filter((name) => onPage(name, whole, places)) : names;
    const whoNotOnPage = names.filter((name) => !who.includes(name));
    const fact: RouteFact = {
      requirement: route.requirement,
      who,
      whoNotOnPage,
      stay: clean(route.stay),
      fee,
      processing: clean(route.processing),
      applyAt: clean(route.applyAt),
      conditions: clean(route.conditions),
      quote: clean(route.quote),
      evidence: checkQuote(route.quote, whole),
      notes,
    };
    for (const field of ["stay", "fee", "processing", "conditions"] as const) {
      if (english && !backed(fact[field], whole)) {
        notes.push(`${field} "${fact[field]}" is not in the text: left out`);
        fact[field] = "";
      }
    }
    if (fact.conditions && talksOfConditions({ label: requirementLabel[fact.requirement], conditions: fact.conditions })) {
      try {
        const result = await structureConditions(
          asker,
          { label: requirementLabel[fact.requirement], conditions: fact.conditions },
          `conditions ${label}`,
          { destinations: context.destinations },
        );
        fact.needsDocument = result.needsDocument;
        if (Object.keys(result.structured).length) fact.structured = result.structured;
        notes.push(...result.notes);
      } catch (error) {
        if (error instanceof RateLimitedError) throw error;
        failures.push({ job: "conditions", error: error instanceof Error ? error.message : String(error) });
        notes.push("the conditions could not be structured (the model's answer was not usable)");
      }
    }
    facts.push(fact);
  }
  return { facts, failures };
}

async function askVisa(asker: Asker, context: PageContext, piece: Piece, english: boolean, label: string): Promise<VisaFact | null> {
  const whole = `${piece.heading}\n${piece.text}`;
  const answer = await asker.ask({
    label: `visa ${label}`,
    schema: visaAnswer,
    instructions: instructionsFor("visa", context.destination, english),
    prompt: promptFor(context, piece),
  });
  const notes: string[] = [];
  const fact: VisaFact = {
    name: clean(answer.name),
    fee: clean(answer.fee),
    processing: clean(answer.processing),
    stay: clean(answer.stay),
    applyAt: clean(answer.applyAt),
    passportValidity: clean(answer.passportValidity),
    documents: [],
    quote: clean(answer.quote),
    evidence: checkQuote(answer.quote, whole),
    notes,
  };
  if (english) {
    for (const field of ["name", "fee", "processing", "stay", "applyAt", "passportValidity"] as const) {
      if (!backed(fact[field], whole)) {
        notes.push(`${field} "${fact[field]}" is not in the text: left out`);
        fact[field] = "";
      }
    }
  }
  for (const document of answer.documents.map(clean).filter(Boolean)) {
    if (!english || backed(document, whole)) fact.documents.push(document);
    else notes.push(`document "${document}" is not in the text: left out`);
  }
  const empty = !fact.name && !fact.fee && !fact.processing && !fact.stay && !fact.applyAt && !fact.passportValidity && !fact.documents.length;
  return empty ? null : fact;
}

async function askApply(asker: Asker, context: PageContext, piece: Piece, english: boolean, label: string): Promise<ApplyFact | null> {
  const whole = `${piece.heading}\n${piece.text}`;
  const answer = await asker.ask({
    label: `apply ${label}`,
    schema: applyAnswer,
    instructions: instructionsFor("apply", context.destination, english),
    prompt: promptFor(context, piece),
  });
  const missions = answer.missions
    .map((mission) => ({
      name: clean(mission.name),
      city: clean(mission.city),
      serves: mission.serves.map(clean).filter(Boolean),
      url: clean(mission.url),
    }))
    .filter((mission) => mission.name && (!english || backed(mission.name, whole)));
  if (answer.rule === "unknown" && missions.length === 0) return null;
  return { rule: answer.rule, missions, quote: clean(answer.quote), evidence: checkQuote(answer.quote, whole) };
}

export type PageReading = {
  facts: PageFacts;
  pieces: number;
  asked: number;
  reused: number;
  complete: boolean;
  rateLimited: boolean;
};

export async function readPage(
  asker: Asker,
  context: PageContext,
  text: string,
  options: { pieceChars: number; model: string; previous?: PageFacts | null; log?: (line: string) => void },
): Promise<PageReading> {
  const filtered = withoutOtherPassports(text);
  const pieces = splitText(filtered.text, options.pieceChars);
  const before = new Map((options.previous?.pieces ?? []).map((piece) => [piece.hash, piece]));
  const reading: PageReading = {
    facts: { version: FACTS_VERSION, model: options.model, otherPassports: filtered.removed, pieces: [] },
    pieces: pieces.length,
    asked: 0,
    reused: 0,
    complete: true,
    rateLimited: false,
  };

  for (const [index, piece] of pieces.entries()) {
    const english = isEnglish(piece.text);
    const jobs = jobsFor(piece.text);
    const old = before.get(piece.hash);
    const facts: PieceFacts = {
      hash: piece.hash,
      heading: piece.heading,
      english,
      asked: jobs,
      failed: [],
      routes: [],
      visa: null,
      apply: null,
    };
    const label = `${context.label}#${index + 1}`;
    for (const job of jobs) {
      if (old?.asked.includes(job) && !old.failed.some((failure) => failure.job === job || (job === "routes" && failure.job === "conditions"))) {
        if (job === "routes") facts.routes = old.routes;
        if (job === "visa") facts.visa = old.visa;
        if (job === "apply") facts.apply = old.apply;
        reading.reused += 1;
        continue;
      }
      if (reading.rateLimited) {
        facts.failed.push({ job, error: "skipped: the model stopped answering" });
        reading.complete = false;
        continue;
      }
      try {
        reading.asked += 1;
        if (job === "routes") {
          const result = await askRoutes(asker, context, piece, english, label);
          facts.routes = result.facts;
          facts.failed.push(...result.failures);
        } else if (job === "visa") {
          facts.visa = await askVisa(asker, context, piece, english, label);
        } else {
          facts.apply = await askApply(asker, context, piece, english, label);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        facts.failed.push({ job, error: message.slice(0, 300) });
        reading.complete = false;
        if (error instanceof RateLimitedError) reading.rateLimited = true;
        options.log?.(`  ${job} ${label}: failed and skipped (${message.slice(0, 140)})`);
      }
    }
    reading.facts.pieces.push(facts);
  }
  return reading;
}
