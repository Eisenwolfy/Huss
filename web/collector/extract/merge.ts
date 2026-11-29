import { countryName, isCountryCode } from "@/lib/countries";
import {
  REQUIREMENT_ORDER,
  type ApplyFrom,
  type CountryNotes,
  type PolicyFile,
  type PolicyGroup,
  type PolicySource,
  type RouteLimit,
  type StandardVisa,
  type VisaRequirement,
} from "@/lib/visa/schema";
import { LIMIT_WORDS, limitInText } from "@/lib/visa/limits";
import { feesIn, firstUrl, parseFee, parseProcessing, parseStay, readStay, type Fee } from "./amounts";
import { ruleIsSaid, squash, withoutOtherPassports, type PageFacts, type RouteFact } from "./facts";
import { HIDDEN_SECTION } from "@/collector/fetch/html";
import { IMAGE_SECTION } from "@/collector/fetch/vision";
import { mapName, normalizeName } from "./names";

export type PageInput = {
  sourceId: string;
  url: string;
  title: string;
  publisher: string;
  official: boolean;
  fetchedOn: string;
  facts: PageFacts;
  text?: string;
};

export type MergeReview = {
  unmapped: { name: string; reason: string; sourceId: string; quote: string }[];
  noEvidence: { what: string; sourceId: string; quote: string }[];
  notOnPage: { name: string; sourceId: string }[];
  hidden: string[];
  fromImages: string[];
  conflicts: string[];
  notCovered: string[];
  kept: string[];
  notes: string[];
  failed: { sourceId: string; job: string; error: string }[];
  unusedPages: string[];
  evidence: { label: string; sourceId: string; quote: string }[];
};

type Entry = {
  page: PageInput;
  order: number;
  fact: RouteFact;
  codes: string[];
  everyone: boolean;
  stayDays: number | null;
  fee: Fee;
  processingDays: number | null;
  applyUrl: string;
  conditional: boolean;
  limitedTo: RouteLimit | undefined;
  conditionsKey: string;
  size: number;
};

type Draft = {
  requirement: Exclude<VisaRequirement, "visa_required">;
  conditional: boolean;
  limitedTo: RouteLimit | undefined;
  conditionsKey: string;
  everyone: boolean;
  stayDays: number | null;
  fee: Fee;
  processingDays: number | null;
  applyUrl: string;
  members: Map<string, Entry[]>;
  entries: Set<Entry>;
  extraSources: Set<string>;
};

const feeKey = (fee: Fee) => (fee ? (fee.known ? `usd${fee.usd}` : `${fee.amount}${fee.currency}`) : "?");
const short = (text: string, max = 280) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function better(a: Entry, b: Entry) {
  return a.size !== b.size ? a.size < b.size : a.order <= b.order;
}

const best = (entries: Entry[]) => entries.reduce((winner, entry) => (better(entry, winner) ? entry : winner));

const isCountry = (match: ReturnType<typeof mapName>, code: string) => match.kind === "country" && match.codes.includes(code);

export function listRestart(names: readonly string[]): number {
  const keys = names.map((name) => name.toLowerCase().trim());
  const runs: number[] = [0];
  for (let index = 1; index < keys.length; index += 1) {
    if (keys[index] < keys[index - 1]) runs.push(index);
  }
  for (let run = 1; run < runs.length; run += 1) {
    const start = runs[run];
    const previousStart = runs[run - 1];
    const end = runs[run + 1] ?? keys.length;
    const early = keys[previousStart + Math.floor((start - previousStart) / 4)];
    const below = keys.slice(start, end).filter((key) => key < keys[start - 1]).length;
    if (start - previousStart >= 8 && end - start >= 8 && keys[start] < early && below >= 3) return start;
  }
  return -1;
}

export function namesOnlyUnder(mark: string, names: readonly string[], pageText: string): string[] {
  if (!pageText.includes(mark)) return [];
  const elsewhere: string[] = [];
  const marked: string[] = [];
  let inMarked = false;
  for (const line of pageText.split("\n")) {
    if (/^#{1,6}\s/.test(line)) inMarked = line.includes(mark);
    else if (line.trim()) (inMarked ? marked : elsewhere).push(` ${squash(line)} `);
  }
  return names.filter((name) => {
    const key = ` ${squash(name)} `;
    return marked.some((line) => line.includes(key)) && !elsewhere.some((line) => line.includes(key));
  });
}

const STAY_PHRASE = /(?:up to |maximum of |max\.? |not exceeding )?\d+\s*(?:calendar )?(?:days?|weeks?|months?)/i;

function rowRemark(row: string, name: string) {
  const rest = row
    .replace(/\|/g, " ")
    .replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ")
    .replace(/\d{4}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{1,2}/g, " ")
    .replace(STAY_PHRASE, " ")
    .replace(/\b(?:all|ordinary|regular|national|biometric|e-?)\s*(?:types of\s*)?passports?\b/gi, " ")
    .replace(/^\s*\d+\s/, " ")
    .replace(/[\s,;:/*()\-–]+/g, " ")
    .trim();
  return rest.split(" ").filter((word) => /\p{L}{2,}/u.test(word)).length >= 2 ? rest : "";
}

export function splitByRow(fact: RouteFact, pageText: string): RouteFact[] {
  if (fact.who.length === 0 || !(fact.stay === "" || readStay(fact.stay).several)) return [fact];
  const rows = withoutOtherPassports(pageText)
    .text.split("\n")
    .filter((line) => /^\s*(?:\||[-*•]\s|\d+[.)]\s)/.test(line))
    .map((line) => ({ line: line.replace(/\s+/g, " ").trim(), key: ` ${squash(line)} ` }));
  const groups = new Map<string, { days: number; remark: string; names: string[]; row: string }>();
  const rest: string[] = [];
  for (const name of fact.who) {
    const key = ` ${squash(name)} `;
    const stays = new Map<number, string>();
    for (const row of rows) {
      if (!row.key.includes(key)) continue;
      const stay = readStay(row.line);
      if (stay.days === null) continue;
      if (stay.several) stays.set(-1, row.line);
      else if (!stays.has(stay.days)) stays.set(stay.days, row.line);
    }
    const [only] = [...stays];
    if (stays.size !== 1 || only[0] === -1) {
      rest.push(name);
      continue;
    }
    const remark = rowRemark(only[1], name);
    const groupKey = `${only[0]}|${remark}`;
    const group = groups.get(groupKey) ?? { days: only[0], remark, names: [], row: only[1] };
    group.names.push(name);
    groups.set(groupKey, group);
  }
  if (groups.size === 0) return [fact];
  const split: RouteFact[] = [...groups.values()].map((group, index) => ({
    ...fact,
    who: group.names,
    whoNotOnPage: [],
    stay: STAY_PHRASE.exec(group.row)?.[0] ?? `${group.days} days`,
    conditions: group.remark,
    structured: undefined,
    needsDocument: undefined,
    quote: group.row,
    evidence: "exact",
    notes:
      index > 0
        ? []
        : [
            ...fact.notes.filter((note) => !note.startsWith('stay "')),
            `the model gave one rule for a table of ${fact.who.length} countries; it was split by the stay on each country's own row`,
            ...(fact.conditions ? [`the model's conditions for the whole table were not carried over ("${short(fact.conditions, 200)}")`] : []),
          ],
  }));
  if (rest.length || fact.whoNotOnPage.length) split.push({ ...fact, who: rest });
  return split;
}

const ROUTE_NAME: Record<Draft["requirement"], string> = {
  visa_free: "Visa exemption",
  eta: "Online travel permit",
  visa_on_arrival: "Visa on arrival",
  e_visa: "e-Visa",
};

export function mergeFacts(input: {
  list: { id: string; name: string; destinations: string[] };
  pages: PageInput[];
  current?: PolicyFile;
  today: string;
}): { policy: PolicyFile | null; review: MergeReview } {
  const { list, pages, current } = input;
  const review: MergeReview = {
    unmapped: [],
    noEvidence: [],
    notOnPage: [],
    hidden: [],
    fromImages: [],
    conflicts: [],
    notCovered: [],
    kept: [],
    notes: [],
    failed: [],
    unusedPages: [],
    evidence: [],
  };
  const used = new Map<string, string>();
  const cite = (page: PageInput, quote: string) => {
    if (!used.has(page.sourceId) || (!used.get(page.sourceId) && quote)) used.set(page.sourceId, quote);
  };

  const entries: Entry[] = [];
  const generic: Entry[] = [];
  const required: Entry[] = [];
  pages.forEach((page, order) => {
    if (page.facts.otherPassports) {
      review.notes.push(`${page.sourceId}: ${page.facts.otherPassports} row(s) about diplomatic or service passports only were not read`);
    }
    for (const piece of page.facts.pieces) {
      for (const failure of piece.failed) review.failed.push({ sourceId: page.sourceId, ...failure });

      const facts = piece.routes.flatMap((fact) =>
        page.text && fact.evidence !== "none" && listRestart(fact.who) === -1 ? splitByRow(fact, page.text) : [fact],
      );
      for (let fact of facts) {
        if (!fact.who.length && !fact.whoNotOnPage.length && !fact.quote && !fact.stay && !fact.fee && !fact.conditions) continue;
        const what = `${fact.requirement} for ${fact.who.slice(0, 4).join(", ") || "(nobody named)"}${fact.who.length > 4 ? ` and ${fact.who.length - 4} more` : ""}`;
        if (fact.evidence === "none") {
          review.noEvidence.push({ what, sourceId: page.sourceId, quote: fact.quote });
          continue;
        }
        if (fact.evidence === "loose") review.notes.push(`${page.sourceId}: the quote for "${what}" is close to the page but not word for word`);
        if (!piece.english && fact.who.length) {
          review.notes.push(`${page.sourceId}: "${what}" comes from a text that is not English; the model translated the names and they were not checked against the page`);
        }
        const restart = listRestart(fact.who);
        if (restart !== -1) {
          review.conflicts.push(
            `${page.sourceId}: the list of ${fact.who.length} names for ${fact.requirement} starts again from the top of the alphabet at "${fact.who[restart]}" (after "${fact.who[restart - 1]}"). It is probably several lists whose headings were lost when the page was fetched, so none of it is used. Read the page itself.`,
          );
          continue;
        }
        const fromImage = piece.heading.includes(IMAGE_SECTION) ? fact.who : namesOnlyUnder(IMAGE_SECTION, fact.who, page.text ?? "");
        if (fromImage.length) {
          review.fromImages.push(
            `${page.sourceId}: ${fact.requirement} for ${fromImage.length === fact.who.length ? "all" : fromImage.length} of its ${fact.who.length} names (${short(fromImage.join(", "), 400)}) rests on text a vision model read from an image. A model can misread a name or skip a row: compare with the image on the page before accepting.`,
          );
        }
        const hidden = piece.heading.includes(HIDDEN_SECTION) ? fact.who : namesOnlyUnder(HIDDEN_SECTION, fact.who, page.text ?? "");
        if (hidden.length) {
          const whole = hidden.length * 2 >= fact.who.length;
          const dropped = whole ? fact.who : hidden;
          review.hidden.push(
            `${page.sourceId}: ${fact.requirement} for ${dropped.length} names comes from a section marked ${HIDDEN_SECTION}: it is in the page's code, but visitors cannot open it, perhaps because it is out of date. Not used from this page; a name is in the candidate only if another page states it. The names: ${dropped.join(", ")}`,
          );
          if (whole) continue;
          fact = { ...fact, who: fact.who.filter((name) => !hidden.includes(name)) };
        }
        for (const name of fact.whoNotOnPage) review.notOnPage.push({ name, sourceId: page.sourceId });
        for (const note of fact.notes) review.notes.push(`${page.sourceId}: ${what}: ${note}`);

        const codes = new Set<string>();
        let everyone = false;
        let unmappedHere = 0;
        for (const name of fact.who) {
          const match = mapName(name);
          if (match.kind === "country") {
            match.codes.forEach((code) => codes.add(code));
            if (match.spelledAs) review.notes.push(`${page.sourceId}: "${name}" is misspelled on the page and was read as ${countryName(match.codes[0])}`);
          } else if (match.kind === "group") {
            match.codes.forEach((code) => codes.add(code));
            review.notes.push(`${page.sourceId}: "${name}" was written out as its ${match.codes.length} members (${match.group})`);
          } else if (match.kind === "everyone") {
            everyone = true;
          } else if (match.kind === "rest") {
            if (fact.requirement !== "visa_required") {
              unmappedHere += 1;
              review.unmapped.push({ name, reason: "means whoever is not named elsewhere", sourceId: page.sourceId, quote: fact.quote });
            }
          } else if (normalizeName(name) === "congo" && fact.who.some((other) => isCountry(mapName(other), "CD"))) {
            codes.add("CG");
            review.notes.push(`${page.sourceId}: "${name}" was read as Congo (Republic), because the same list names the Democratic Republic separately`);
          } else {
            unmappedHere += 1;
            review.unmapped.push({ name, reason: match.reason, sourceId: page.sourceId, quote: fact.quote });
          }
        }
        for (const destination of list.destinations) codes.delete(destination);
        const stay = readStay(fact.stay);
        if (stay.several && codes.size > 1) {
          review.notes.push(`${page.sourceId}: "${what}" gives several stays at once ("${fact.stay}"), so the stay of each country is not known from it`);
        }
        const known = [...codes].filter(isCountryCode).sort();
        const limit = limitInText(fact.conditions);
        if (limit) {
          review.notes.push(`${page.sourceId}: "${what}" reads as open to ${LIMIT_WORDS[limit.kind]} ("${limit.words}"): written with limitedTo "${limit.kind}", so it is offered as a question and never shown as the rule. Check that`);
        }
        const entry: Entry = {
          page,
          order,
          fact,
          codes: known,
          everyone,
          stayDays: stay.several && codes.size > 1 ? null : stay.days,
          fee: fact.requirement === "visa_free" ? (parseFee(fact.fee) ?? { known: true, amount: 0, currency: "USD", usd: 0 }) : parseFee(fact.fee),
          processingDays: parseProcessing(fact.processing),
          applyUrl: firstUrl(fact.applyAt),
          conditional: Boolean(fact.needsDocument),
          limitedTo: limit?.kind,
          conditionsKey: JSON.stringify(fact.structured ?? {}),
          size: Math.max(1, fact.who.length),
        };
        if (fact.fee && !entry.fee) review.notes.push(`${page.sourceId}: the fee "${fact.fee}" for "${what}" could not be read as an amount`);
        if (entry.fee && !entry.fee.known) {
          review.notes.push(`${page.sourceId}: the fee ${entry.fee.amount} ${entry.fee.currency} is in a currency with no rate in the table: fee marked as not known`);
        }
        if (fact.requirement === "visa_required") {
          if (known.length) required.push(entry);
        } else if (known.length || everyone) {
          entries.push(entry);
        } else if (fact.who.length === 0) {
          generic.push(entry);
        } else if (unmappedHere === 0) {
          review.notes.push(`${page.sourceId}: "${what}" named only the destination itself: ignored`);
        }
      }
    }
  });

  const drafts = new Map<string, Draft>();
  for (const entry of entries) {
    const requirement = entry.fact.requirement as Draft["requirement"];
    const key = [
      requirement,
      entry.conditional ? "with" : "plain",
      entry.limitedTo ?? "",
      entry.conditionsKey,
      entry.everyone ? "all" : "",
      entry.stayDays ?? "?",
      feeKey(entry.fee),
    ].join("|");
    let draft = drafts.get(key);
    if (!draft) {
      draft = {
        requirement,
        conditional: entry.conditional,
        limitedTo: entry.limitedTo,
        conditionsKey: entry.conditionsKey,
        everyone: entry.everyone,
        stayDays: entry.stayDays,
        fee: entry.fee,
        processingDays: null,
        applyUrl: "",
        members: new Map(),
        entries: new Set(),
        extraSources: new Set(),
      };
      drafts.set(key, draft);
    }
    draft.entries.add(entry);
    for (const code of entry.codes) draft.members.set(code, [...(draft.members.get(code) ?? []), entry]);
  }
  const all = () => [...drafts.values()];
  const sameRoute = (a: Draft, b: Draft) =>
    a.requirement === b.requirement && a.conditional === b.conditional && a.limitedTo === b.limitedTo && a.conditionsKey === b.conditionsKey && a.everyone === b.everyone;

  for (const vague of all()) {
    for (const full of all()) {
      if (vague === full || !sameRoute(vague, full)) continue;
      const stayFits = vague.stayDays === null || vague.stayDays === full.stayDays;
      const feeFits = vague.fee === null || feeKey(vague.fee) === feeKey(full.fee);
      const knowsLess = (vague.stayDays === null && full.stayDays !== null) || (vague.fee === null && full.fee !== null);
      if (!stayFits || !feeFits || !knowsLess) continue;
      for (const [code, support] of [...vague.members]) {
        if (!full.members.has(code)) continue;
        full.members.get(code)!.push(...support);
        support.forEach((entry) => full.entries.add(entry));
        vague.members.delete(code);
      }
    }
  }

  const pairs = all();
  const disagreements = new Map<string, { codes: string[]; route: string; rest: string }>();
  for (let a = 0; a < pairs.length; a += 1) {
    for (let b = a + 1; b < pairs.length; b += 1) {
      const first = pairs[a];
      const second = pairs[b];
      if (!sameRoute(first, second)) continue;
      const stayDiffers = first.stayDays !== null && second.stayDays !== null && first.stayDays !== second.stayDays;
      const feeDiffers = first.fee !== null && second.fee !== null && feeKey(first.fee) !== feeKey(second.fee);
      if (!stayDiffers && !feeDiffers) continue;
      for (const code of [...first.members.keys()].filter((code) => second.members.has(code))) {
        const one = best(first.members.get(code)!);
        const two = best(second.members.get(code)!);
        const keepFirst = better(one, two);
        const [winner, loser, loserDraft] = keepFirst ? [one, two, second] : [two, one, first];
        const say = (entry: Entry) =>
          `${[entry.fact.stay || "no stay given", entry.fact.fee].filter(Boolean).join(", ")} (${entry.page.sourceId})`;
        const why =
          winner.size < loser.size
            ? `Followed ${winner.page.sourceId}, which names fewer countries and so is more specific`
            : winner.page === loser.page
              ? "Both are on the same page, which may give one stay for each kind of visa; followed the one it states first"
              : `Followed ${winner.page.sourceId}, which comes first in the source list`;
        const rest = `${say(winner)} against ${say(loser)}. ${why}.`;
        const route = ROUTE_NAME[first.requirement].toLowerCase();
        const line = disagreements.get(`${route}: ${rest}`) ?? { codes: [], route, rest };
        line.codes.push(code);
        disagreements.set(`${route}: ${rest}`, line);
        loserDraft.members.delete(code);
      }
    }
  }
  for (const { codes, route, rest } of disagreements.values()) {
    const names = codes.map((code) => `${countryName(code)} (${code})`);
    const who = names.length > 6 ? `${names.length} nationalities (${names.slice(0, 4).join(", ")} and ${names.length - 4} more)` : names.join(", ");
    review.conflicts.push(`${who}, ${route}: ${rest}`);
  }

  for (const entry of required) {
    if (entry.fact.stay || entry.fact.conditions) continue;
    for (const code of entry.codes) {
      for (const draft of all()) {
        if (draft.conditional || draft.limitedTo || (draft.requirement !== "visa_free" && draft.requirement !== "eta")) continue;
        const support = draft.members.get(code);
        if (!support) continue;
        const other = best(support);
        if (other.page === entry.page) continue;
        const visaWins = better(entry, other) && entry.size < other.size;
        review.conflicts.push(
          `${countryName(code)} (${code}): ${entry.page.sourceId} says a visa is needed, ${other.page.sourceId} says ${ROUTE_NAME[draft.requirement].toLowerCase()}. Followed ${visaWins ? entry.page.sourceId : other.page.sourceId}${visaWins ? ", which names fewer countries and so is more specific" : ", because the page that lists the easier route is at least as specific"}.`,
        );
        if (visaWins) {
          draft.members.delete(code);
          cite(entry.page, entry.fact.quote);
        }
      }
    }
  }

  for (const entry of generic) {
    const targets = all().filter((draft) => draft.requirement === entry.fact.requirement && (draft.members.size || draft.everyone));
    if (targets.length === 0) {
      const detail = [entry.fact.stay, entry.fact.fee, entry.fact.processing].filter(Boolean).join(", ");
      if (detail) review.notCovered.push(`${entry.page.sourceId} describes a route (${entry.fact.requirement}: ${detail}) but no page says who it is for`);
      continue;
    }
    for (const draft of targets) {
      let filled = false;
      if (draft.stayDays === null && entry.stayDays !== null) {
        draft.stayDays = entry.stayDays;
        filled = true;
      }
      if (draft.fee === null && entry.fee !== null) {
        draft.fee = entry.fee;
        filled = true;
      }
      if (draft.processingDays === null && entry.processingDays !== null) {
        draft.processingDays = entry.processingDays;
        filled = true;
      }
      if (!draft.applyUrl && entry.applyUrl) {
        draft.applyUrl = entry.applyUrl;
        filled = true;
      }
      if (filled) {
        draft.extraSources.add(entry.page.sourceId);
        cite(entry.page, entry.fact.quote);
      }
    }
  }

  const groups: PolicyGroup[] = [];
  const labels = new Map<string, number>();
  const ordered = all()
    .filter((draft) => draft.members.size > 0 || draft.everyone)
    .sort(
      (a, b) =>
        REQUIREMENT_ORDER.indexOf(a.requirement) - REQUIREMENT_ORDER.indexOf(b.requirement) ||
        Number(a.conditional || Boolean(a.limitedTo)) - Number(b.conditional || Boolean(b.limitedTo)) ||
        (b.stayDays ?? 0) - (a.stayDays ?? 0) ||
        b.members.size - a.members.size,
    );
  for (const draft of ordered) {
    const support = [...new Set([...draft.members.values()].flat())].filter((entry) => draft.entries.has(entry));
    const backing = (support.length ? support : [...draft.entries]).sort((a, b) => a.order - b.order);
    for (const entry of backing) cite(entry.page, entry.fact.quote);
    const processing = backing.map((entry) => entry.processingDays).filter((days): days is number => days !== null);
    const processingDays = processing.length ? Math.max(...processing) : (draft.processingDays ?? 0);
    const structured = JSON.parse(draft.conditionsKey) as RouteFact["structured"] & object;

    const told = new Map<string, string>();
    for (const entry of backing) {
      review.evidence.push({ label: "", sourceId: entry.page.sourceId, quote: entry.fact.quote });
      if (!entry.fact.conditions) continue;
      const who = entry.fact.who.length <= 3 && draft.members.size > entry.fact.who.length ? `${entry.fact.who.join(", ")}: ` : "";
      told.set(squash(entry.fact.conditions), `${who}${entry.fact.conditions.replace(/[.;\s]+$/, "")}`);
    }
    const evidenceFrom = review.evidence.length - backing.length;
    const stayText = backing.find((entry) => entry.fact.stay && entry.stayDays === draft.stayDays)?.fact.stay ?? "";
    if (draft.stayDays === null) review.notCovered.push(`no page gives the stay for ${ROUTE_NAME[draft.requirement].toLowerCase()} (${draft.members.size || "all"} nationalities): 0 in the candidate means not stated`);
    const feeKnown = Boolean(draft.fee?.known);
    if (!feeKnown && draft.requirement !== "visa_free") {
      review.notCovered.push(`no page gives a usable fee for ${ROUTE_NAME[draft.requirement].toLowerCase()} (${draft.members.size || "all"} nationalities): marked as not known`);
    }
    if (draft.fee?.known && draft.fee.currency !== "USD" && draft.fee.amount > 0) {
      review.notes.push(`${ROUTE_NAME[draft.requirement]}: ${draft.fee.amount} ${draft.fee.currency} written as about USD ${draft.fee.usd}, at the fixed approximate rate`);
    }

    let label = `${ROUTE_NAME[draft.requirement]}${draft.stayDays ? ` (${draft.stayDays} days)` : ""}`;
    if (draft.conditional) label += ", holding another country's visa or permit";
    if (draft.limitedTo) label += `, ${LIMIT_WORDS[draft.limitedTo]}`;
    if (draft.everyone) label += ", any nationality";
    const seen = labels.get(label) ?? 0;
    labels.set(label, seen + 1);
    if (seen) label += draft.fee?.known && draft.fee.amount ? ` (${draft.fee.currency} ${draft.fee.amount})` : ` (${seen + 1})`;

    for (const item of review.evidence.slice(evidenceFrom)) item.label = label;
    groups.push({
      requirement: draft.requirement,
      label,
      nationalities: [...draft.members.keys()].sort(),
      maxStayDays: draft.stayDays ?? 0,
      stayRule: stayText,
      feeUsd: feeKnown ? draft.fee!.usd : 0,
      feeKnown,
      processingDays,
      applyUrl: backing.find((entry) => entry.applyUrl)?.applyUrl ?? draft.applyUrl,
      needsOtherVisa: draft.conditional,
      ...(structured.requires?.length ? { requires: structured.requires } : {}),
      ...(structured.residentsOf?.length ? { residentsOf: structured.residentsOf } : {}),
      ...(draft.everyone ? { everyone: true } : {}),
      ...(structured.entryBy?.length ? { entryBy: structured.entryBy } : {}),
      ...(draft.limitedTo ? { limitedTo: draft.limitedTo } : {}),
      conditions: told.size ? `${[...told.values()].slice(0, 6).join(". ")}.` : "",
      sourceIds: [...new Set([...backing.map((entry) => entry.page.sourceId), ...draft.extraSources])],
    });
  }

  const visa = mergeVisa(pages, current?.visa, review, cite);
  const applyFrom = mergeApplyFrom(pages, current?.applyFrom, review, cite);

  for (const page of pages) {
    if (!used.has(page.sourceId)) review.unusedPages.push(page.sourceId);
  }
  if (used.size === 0) return { policy: null, review };

  const sources: PolicySource[] = pages
    .filter((page) => used.has(page.sourceId))
    .map((page) => ({
      id: page.sourceId,
      title: page.title,
      publisher: page.publisher,
      url: page.url,
      excerpt: short(used.get(page.sourceId) ?? ""),
      official: page.official,
    }));

  if (current?.summary) review.kept.push("summary: written by hand and not rewritten; check it against the diff");
  else review.notCovered.push("summary: left empty, write one");
  if (current?.caveats.length) review.kept.push(`caveats: the ${current.caveats.length} of the current file, unchanged; check they still hold`);

  const everyGroupOfficial = groups.every((group) =>
    group.sourceIds.some((id) => sources.find((source) => source.id === id)?.official),
  );
  const confidence: PolicyFile["confidence"] = !everyGroupOfficial
    ? "low"
    : review.conflicts.length || review.unmapped.length || review.failed.length
      ? "medium"
      : "high";

  const fetched = pages.filter((page) => used.has(page.sourceId)).map((page) => page.fetchedOn).sort();
  const policy: PolicyFile = {
    id: list.id,
    destinations: list.destinations,
    checkedAt: fetched[fetched.length - 1] ?? input.today,
    name: list.name,
    summary: current?.summary ?? "",
    visa,
    ...(applyFrom ? { applyFrom } : {}),
    groups,
    sources,
    caveats: [...(current?.caveats ?? []), ...review.conflicts.map((conflict) => `Official pages disagree. ${conflict}`)],
    confidence,
  };
  return { policy, review };
}

type Cite = (page: PageInput, quote: string) => void;

const emptyReview = (): MergeReview => ({
  unmapped: [],
  noEvidence: [],
  notOnPage: [],
  hidden: [],
  fromImages: [],
  conflicts: [],
  notCovered: [],
  kept: [],
  notes: [],
  failed: [],
  unusedPages: [],
  evidence: [],
});

export function mergeCountryNotes(input: { pages: PageInput[]; today: string }): {
  notes: CountryNotes | null;
  sources: PolicySource[];
  review: MergeReview;
} {
  const review = emptyReview();
  const used = new Map<string, string>();
  const cite: Cite = (page, quote) => {
    if (!used.has(page.sourceId) || (!used.get(page.sourceId) && quote)) used.set(page.sourceId, quote);
  };
  for (const page of input.pages) {
    for (const piece of page.facts.pieces) {
      for (const failure of piece.failed) review.failed.push({ sourceId: page.sourceId, ...failure });
    }
  }
  const visa = mergeVisa(input.pages, undefined, review, cite);
  const applyFrom = mergeApplyFrom(input.pages, undefined, review, cite);

  const own: NonNullable<CountryNotes["visa"]> = {
    ...(visa.feeKnown ? { feeAmount: visa.feeAmount, feeCurrency: visa.feeCurrency, feeUsd: visa.feeUsd, feeKnown: true } : {}),
    ...(visa.processingDays > 0 ? { processingDays: visa.processingDays } : {}),
    ...(visa.processingNote ? { processingNote: visa.processingNote } : {}),
    ...(visa.applyUrl ? { applyUrl: visa.applyUrl } : {}),
    ...(visa.applyAt ? { applyAt: visa.applyAt } : {}),
    ...(visa.documents.length ? { documents: visa.documents } : {}),
    ...(visa.passportValidity ? { passportValidity: visa.passportValidity } : {}),
  };
  const sources: PolicySource[] = input.pages
    .filter((page) => used.has(page.sourceId))
    .map((page) => ({
      id: page.sourceId,
      title: page.title,
      publisher: page.publisher,
      url: page.url,
      excerpt: short(used.get(page.sourceId) ?? ""),
      official: page.official,
    }));
  if (sources.length === 0 || (Object.keys(own).length === 0 && !applyFrom)) return { notes: null, sources: [], review };

  const fetched = input.pages.filter((page) => used.has(page.sourceId)).map((page) => page.fetchedOn).sort();
  return {
    notes: {
      ...(Object.keys(own).length ? { visa: own } : {}),
      ...(applyFrom ? { applyFrom } : {}),
      caveats: review.conflicts.map((conflict) => `Its official pages disagree. ${conflict}`),
      sourceIds: sources.map((source) => source.id),
      checkedAt: fetched[fetched.length - 1] ?? input.today,
    },
    sources,
    review,
  };
}

function mergeVisa(pages: PageInput[], current: StandardVisa | undefined, review: MergeReview, cite: Cite): StandardVisa {
  const facts = pages.flatMap((page) =>
    page.facts.pieces.flatMap((piece) => {
      if (!piece.visa) return [];
      if (piece.visa.evidence === "none") {
        review.noEvidence.push({ what: "standard visa details", sourceId: page.sourceId, quote: piece.visa.quote });
        return [];
      }
      for (const note of piece.visa.notes) review.notes.push(`${page.sourceId}: standard visa: ${note}`);
      return [{ page, fact: piece.visa }];
    }),
  );
  const first = <T>(pick: (entry: (typeof facts)[number]) => T | null | undefined | "") => {
    for (const entry of facts) {
      const value = pick(entry);
      if (value !== null && value !== undefined && value !== "") {
        cite(entry.page, entry.fact.quote);
        return { value: value as T, entry };
      }
    }
    return undefined;
  };
  const keep = <T>(field: string, value: T | undefined, blank: T): T => {
    if (value !== undefined) {
      review.kept.push(`visa.${field}: not on the fetched pages, kept from the current file`);
      return value;
    }
    review.notCovered.push(`visa.${field}: not on the fetched pages`);
    return blank;
  };

  const fees = facts
    .map((entry) => ({ entry, fee: parseFee(entry.fact.fee) }))
    .filter((item): item is { entry: (typeof facts)[number]; fee: NonNullable<Fee> } => item.fee !== null);
  const distinct = new Set(fees.map((item) => feeKey(item.fee)));
  const feeNotes: string[] = [];
  let fee = { feeAmount: 0, feeCurrency: "USD", feeUsd: 0, feeKnown: false };
  if (distinct.size === 1 && fees[0].fee.known) {
    fee = { feeAmount: fees[0].fee.amount, feeCurrency: fees[0].fee.currency, feeUsd: fees[0].fee.usd, feeKnown: true };
    cite(fees[0].entry.page, fees[0].entry.fact.quote);
    if (feesIn(fees[0].entry.fact.fee).length > 1) {
      review.notes.push(`standard visa: ${fees[0].entry.page.sourceId} gives a price list ("${short(fees[0].entry.fact.fee, 160)}"); the first amount was taken as the fee`);
    }
    if (fees[0].fee.currency !== "USD") review.notes.push(`standard visa: ${fees[0].fee.amount} ${fees[0].fee.currency} written as about USD ${fees[0].fee.usd}, at the fixed approximate rate`);
  } else if (distinct.size > 0) {
    const listed = fees.map((item) => `${item.entry.fact.fee} (${item.entry.page.sourceId})`).join("; ");
    feeNotes.push(`Fees stated: ${listed}.`);
    fees.forEach((item) => cite(item.entry.page, item.entry.fact.quote));
    if (distinct.size > 1) review.conflicts.push(`Standard visa fee differs between pages: ${listed}. Marked as not known.`);
    else review.notes.push(`standard visa: the fee ${fees[0].entry.fact.fee} is in a currency with no rate in the table: marked as not known`);
  } else if (current) {
    fee = { feeAmount: current.feeAmount, feeCurrency: current.feeCurrency, feeUsd: current.feeUsd, feeKnown: current.feeKnown };
    review.kept.push("visa.fee: not on the fetched pages, kept from the current file");
  } else {
    review.notCovered.push("visa.fee: not on the fetched pages");
  }

  const waits = facts
    .map((entry) => ({ entry, days: parseProcessing(entry.fact.processing) }))
    .filter((item): item is { entry: (typeof facts)[number]; days: number } => item.days !== null);
  waits.forEach((item) => cite(item.entry.page, item.entry.fact.quote));
  const waitNotes = waits.length ? `Processing: ${waits.map((item) => `${item.entry.fact.processing} (${item.entry.page.sourceId})`).join("; ")}.` : "";
  if (new Set(waits.map((item) => item.days)).size > 1) {
    review.conflicts.push(`Standard visa processing time differs between pages: ${waits.map((item) => `${item.entry.fact.processing} (${item.entry.page.sourceId})`).join("; ")}. The longest was used.`);
  }

  const stays = facts
    .map((entry) => ({ entry, days: parseStay(entry.fact.stay) }))
    .filter((item): item is { entry: (typeof facts)[number]; days: number } => item.days !== null);
  if (stays.length) cite(stays[0].entry.page, stays[0].entry.fact.quote);
  if (new Set(stays.map((item) => item.days)).size > 1) {
    review.conflicts.push(`Standard visa stay differs between pages: ${stays.map((item) => `${item.entry.fact.stay} (${item.entry.page.sourceId})`).join("; ")}. Followed ${stays[0].entry.page.sourceId}, first in the source list.`);
  }

  const name = first((entry) => entry.fact.name);
  const applyAt = first((entry) => entry.fact.applyAt);
  const applyUrl = first((entry) => firstUrl(entry.fact.applyAt));
  const validity = first((entry) => entry.fact.passportValidity);
  const otherValidity = facts.filter((entry) => entry.fact.passportValidity && squash(entry.fact.passportValidity) !== squash(validity?.value ?? ""));
  if (otherValidity.length) {
    review.notes.push(`standard visa: passport validity is also given as ${otherValidity.map((entry) => `"${entry.fact.passportValidity}" (${entry.page.sourceId})`).join("; ")}`);
  }

  const documents: string[] = [];
  const seen = new Set<string>();
  for (const entry of facts) {
    for (const document of entry.fact.documents) {
      const key = squash(document);
      if (seen.has(key)) continue;
      seen.add(key);
      documents.push(document);
      cite(entry.page, entry.fact.quote);
    }
  }

  const processingNote = [waitNotes, ...feeNotes].filter(Boolean).join(" ");
  return {
    name: name?.value ?? keep("name", current?.name, ""),
    ...fee,
    processingDays: waits.length ? Math.max(...waits.map((item) => item.days)) : keep("processingDays", current?.processingDays, 0),
    processingNote: processingNote || keep("processingNote", current?.processingNote || undefined, ""),
    maxStayDays: stays.length ? stays[0].days : keep("maxStayDays", current?.maxStayDays, 0),
    stayRule: stays.length ? stays[0].entry.fact.stay : (current?.stayRule ?? ""),
    applyUrl: applyUrl?.value ?? keep("applyUrl", current?.applyUrl, ""),
    applyAt: applyAt?.value ?? keep("applyAt", current?.applyAt, ""),
    documents: documents.length ? documents.slice(0, 25) : keep("documents", current?.documents, []),
    passportValidity: validity?.value ?? keep("passportValidity", current?.passportValidity, ""),
  };
}

function mergeApplyFrom(pages: PageInput[], current: ApplyFrom | undefined, review: MergeReview, cite: Cite): ApplyFrom | undefined {
  let rule: ApplyFrom["rule"] = "unknown";
  let note = "";
  const missions = new Map<string, ApplyFrom["missions"][number]>();
  for (const page of pages) {
    for (const piece of page.facts.pieces) {
      const fact = piece.apply;
      if (!fact) continue;
      if (fact.evidence === "none") {
        review.noEvidence.push({ what: "where to apply", sourceId: page.sourceId, quote: fact.quote });
        continue;
      }
      if (fact.rule !== "unknown" && !ruleIsSaid(fact.rule, fact.quote)) {
        review.notes.push(`${page.sourceId}: the model read "apply from: ${fact.rule}" out of "${short(fact.quote, 140)}", which does not say that: not used`);
      } else if (fact.rule !== "unknown") {
        if (rule === "unknown") {
          rule = fact.rule;
          note = fact.quote;
          cite(page, fact.quote);
        } else if (rule !== fact.rule) {
          review.conflicts.push(`Where to apply: ${page.sourceId} says "${fact.rule}", an earlier page says "${rule}". Followed the earlier page.`);
        }
      }
      for (const mission of fact.missions) {
        const codes = new Set<string>();
        for (const name of mission.serves) {
          const match = mapName(name);
          if (match.kind === "country" || match.kind === "group") match.codes.forEach((code) => codes.add(code));
          else review.unmapped.push({ name, reason: `served by ${mission.name}: ${match.kind === "none" ? match.reason : "not a list of countries"}`, sourceId: page.sourceId, quote: fact.quote });
        }
        if (codes.size === 0) {
          review.notes.push(`${page.sourceId}: ${mission.name} is named, but not whose residents it serves: left out of applyFrom`);
          continue;
        }
        const key = squash(`${mission.name} ${mission.city}`);
        const existing = missions.get(key);
        if (existing) {
          existing.residenceCountries = [...new Set([...existing.residenceCountries, ...codes])].sort();
          if (!existing.sourceIds.includes(page.sourceId)) existing.sourceIds.push(page.sourceId);
        } else {
          missions.set(key, {
            residenceCountries: [...codes].sort(),
            name: mission.name,
            city: mission.city,
            url: firstUrl(mission.url),
            note: "",
            sourceIds: [page.sourceId],
          });
        }
        cite(page, fact.quote);
      }
    }
  }
  if (rule === "unknown" && missions.size === 0) {
    if (current) review.kept.push("applyFrom: not on the fetched pages, kept from the current file");
    else review.notCovered.push("applyFrom: no page says where to apply from, by country of residence");
    return current;
  }
  return { rule, note: short(note, 400), missions: [...missions.values()] };
}
