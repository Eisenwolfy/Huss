import { countryName } from "@/lib/countries";
import { formReach, type FormFile, type FormKind } from "./schema";

export type ListedForm = { id: string; title: string; issuer: string; policyId: string };

export type OfferedForm = ListedForm & {
  kind: FormKind;
  destinations: string[];
  offeredFor: string[];
  generic: boolean;
  tier: "mission" | "country" | "common";
  servesResidents: string[];
  languages: string[];
  publishedBy: string;
  forWhom?: string;
  note?: string;
};

const KIND_ORDER: FormKind[] = ["short_stay_application", "invitation", "extension", "other", "long_stay"];

export function offerForms(
  approved: readonly FormFile[],
  asked: readonly string[],
  policyDestinations: (policyId: string) => readonly string[],
  residence?: string,
): OfferedForm[] {
  const wanted = [...new Set(asked.map((code) => code.trim().toUpperCase()).filter(Boolean))];
  const home = residence?.trim().toUpperCase() || undefined;
  const tierOf = (file: FormFile, generic: boolean): OfferedForm["tier"] => (file.servesResidents.length ? "mission" : generic ? "common" : "country");
  const usable = approved
    .filter((file) => file.fields.length > 0 && !file.duplicateOf)
    .filter((file) => !file.servesResidents.length || (home !== undefined && file.servesResidents.includes(home)))
    .map((file) => {
      const reach = formReach(file, policyDestinations(file.policyId));
      return { file, reach, tier: tierOf(file, reach.generic) };
    });

  const RANK = { mission: 0, country: 1, common: 2 } as const;
  const closest = new Map<string, number>();
  for (const { file, reach, tier } of usable) {
    for (const code of reach.destinations) {
      const key = `${file.policyId} ${file.kind} ${code}`;
      closest.set(key, Math.min(closest.get(key) ?? RANK.common, RANK[tier]));
    }
  }

  const offered: OfferedForm[] = [];
  for (const { file, reach, tier } of usable) {
    const offeredFor = wanted.filter((code) => reach.destinations.includes(code) && closest.get(`${file.policyId} ${file.kind} ${code}`) === RANK[tier]);
    if (!offeredFor.length) continue;
    const places = offeredFor.map(countryName).join(" or ");
    const note =
      tier === "mission"
        ? `This is the edition of ${file.publishedBy || "the mission"}, which takes applications from people living in ${file.servesResidents.map(countryName).join(", ")}: the one for this person.`
        : tier === "common"
          ? `This is the common form, not one published by ${places}: ${offeredFor.length === 1 ? "its" : "their"} consulates may use their own layout.`
          : file.kind !== "short_stay_application"
            ? ""
            : home
              ? `This is the general form of ${places}. Huss has no form from the embassy or consulate that serves people living in ${countryName(home)}, which may hand out its own edition (often with the local language beside it): say so when you offer it, and tell them to compare it with that mission's page before they print.`
              : `This is the general form of ${places}. An embassy or consulate may hand out its own edition where this person lives, and Huss does not know where that is: ask before you call this the form to use.`;
    offered.push({
      id: file.id,
      title: file.title,
      issuer: file.issuer,
      policyId: file.policyId,
      kind: file.kind,
      destinations: reach.destinations,
      offeredFor,
      generic: reach.generic,
      tier,
      servesResidents: [...file.servesResidents],
      languages: file.languages,
      publishedBy: file.publishedBy,
      ...(file.forWhom ? { forWhom: file.forWhom } : {}),
      ...(note ? { note } : {}),
    });
  }
  return offered.sort(
    (a, b) =>
      RANK[a.tier] - RANK[b.tier] ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      a.title.localeCompare(b.title) ||
      a.id.localeCompare(b.id),
  );
}
