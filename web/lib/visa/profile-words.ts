import { countryName } from "@/lib/countries";
import { ISSUER_GROUP_NAME, hasExpired, type HeldDocument, type TravellerProfile } from "./profile";

const place = (code: string) => `${countryName(code)} (${code})`;

export function describeDocument(document: HeldDocument, today?: string) {
  const issuer =
    document.issuer in ISSUER_GROUP_NAME
      ? `${ISSUER_GROUP_NAME[document.issuer as keyof typeof ISSUER_GROUP_NAME]} (issuer "${document.issuer}", the country was not given)`
      : place(document.issuer);
  const details = [
    document.multipleEntry === undefined ? "" : document.multipleEntry ? "multiple-entry" : "single-entry",
    document.used === undefined ? "" : document.used ? "already used to enter" : "not used yet",
    document.validUntil
      ? today && hasExpired(document, today)
        ? `EXPIRED on ${document.validUntil}`
        : `valid until ${document.validUntil}`
      : "expiry date not given",
  ].filter(Boolean);
  return `${document.kind === "visa" ? "visa" : "residence permit"} from ${issuer}${details.length ? `, ${details.join(", ")}` : ""}`;
}

export function describeTraveller({ passports, passportDetails, residence, held }: TravellerProfile, today?: string) {
  const passport = (code: string) => {
    const until = passportDetails?.[code]?.validUntil;
    return `${place(code)}, ${until ? `passport valid until ${until}` : "passport expiry date not given"}`;
  };
  const [first, ...others] = passports;
  return [
    `Nationality: ${passport(first)}`,
    others.length ? `Other passports: ${others.map(passport).join("; ")}` : "Other passports: none given",
    `Lives in: ${residence ? place(residence) : "not asked yet"}`,
    `Visas and residence permits they hold: ${
      held === undefined
        ? "not asked yet"
        : held.length
          ? held.map((document) => describeDocument(document, today)).join("; ")
          : "none, they said"
    }`,
  ].join("\n");
}
