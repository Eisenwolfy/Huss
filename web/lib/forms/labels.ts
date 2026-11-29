import { countryName } from "@/lib/countries";
import { formReach, type FormFile } from "./schema";

export function languageName(code: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function describeReach(file: Pick<FormFile, "destinations" | "generic" | "policyId">, policyDestinations: readonly string[]) {
  const reach = formReach(file, policyDestinations);
  if (!reach.generic) return `For ${reach.destinations.map(countryName).join(", ")}`;
  if (!policyDestinations.length) return `The common form of ${file.policyId}, no country's own`;
  return `The common form of ${file.policyId} (${policyDestinations.length} countries), no country's own`;
}
