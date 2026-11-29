import type { ExpandedRule } from "./expand";
import type { VisaRequirement } from "./schema";

export type Reference = Map<string, Map<string, { requirement: VisaRequirement | "no_admission"; words: string }>>;

export function parseReference(csv: string): Reference {
  const reference: Reference = new Map();
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const [passport, destination, raw] = line.split(",").map((cell) => cell.trim());
    if (!passport || !destination || !raw || raw === "-1") continue;
    const words = raw.toLowerCase();
    const requirement: VisaRequirement | "no_admission" | undefined = /^\d+$/.test(words)
      ? "visa_free"
      : words === "visa free"
        ? "visa_free"
        : words === "eta"
          ? "eta"
          : words === "visa on arrival"
            ? "visa_on_arrival"
            : words === "e-visa"
              ? "e_visa"
              : words === "visa required"
                ? "visa_required"
                : words === "no admission"
                  ? "no_admission"
                  : undefined;
    if (!requirement) continue;
    const row = reference.get(passport) ?? new Map();
    row.set(destination, { requirement, words: /^\d+$/.test(words) ? `visa free, ${words} days` : words });
    reference.set(passport, row);
  }
  return reference;
}

export type Disagreement = {
  policyId: string;
  destination: string;
  nationality: string;
  ours: VisaRequirement;
  label: string;
  theirs: string;
  kind: "easier" | "stricter";
};

const ADVANCE: Record<VisaRequirement | "no_admission", number> = {
  visa_free: 0,
  visa_on_arrival: 0,
  eta: 1,
  e_visa: 1,
  visa_required: 2,
  no_admission: 3,
};

export function compare(policyId: string, rules: readonly ExpandedRule[], reference: Reference) {
  const disagreements: Disagreement[] = [];
  let compared = 0;
  let agreed = 0;
  for (const rule of rules) {
    const theirs = reference.get(rule.nationality)?.get(rule.destination);
    if (!theirs) continue;
    compared++;
    if (theirs.requirement === rule.requirement) {
      agreed++;
      continue;
    }
    const entry = { policyId, destination: rule.destination, nationality: rule.nationality, ours: rule.requirement, label: rule.label, theirs: theirs.words };
    disagreements.push({ ...entry, kind: ADVANCE[rule.requirement] < ADVANCE[theirs.requirement] ? "easier" : "stricter" });
  }
  return { compared, agreed, disagreements };
}

export function summarise(entries: readonly Disagreement[]) {
  type Line = Omit<Disagreement, "nationality" | "policyId" | "destination">;
  const places = new Map<string, Line & { nationality: string; destinations: string[] }>();
  for (const { nationality, destination, ours, label, theirs, kind } of entries) {
    const key = [nationality, ours, label, theirs, kind].join("|");
    const place = places.get(key) ?? { nationality, ours, label, theirs, kind, destinations: [] };
    place.destinations.push(destination);
    places.set(key, place);
  }
  const lines = new Map<string, Line & { destinations: string[]; nationalities: string[] }>();
  for (const { nationality, ...rest } of places.values()) {
    const destinations = [...rest.destinations].sort();
    const key = [destinations.join(","), rest.ours, rest.label, rest.theirs, rest.kind].join("|");
    const line = lines.get(key) ?? { ...rest, destinations, nationalities: [] };
    line.nationalities.push(nationality);
    lines.set(key, line);
  }
  return [...lines.values()]
    .map((line) => ({ ...line, nationalities: [...line.nationalities].sort() }))
    .sort((one, two) => Number(two.kind === "easier") - Number(one.kind === "easier") || two.nationalities.length - one.nationalities.length);
}
