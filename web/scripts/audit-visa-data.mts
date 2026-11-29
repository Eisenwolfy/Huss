import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { countryName, passports } from "@/lib/countries";
import { compare, parseReference, summarise, type Disagreement } from "@/lib/visa/audit";
import { expandPolicy } from "@/lib/visa/expand";
import { policyFileSchema, requirementLabel } from "@/lib/visa/schema";

const REFERENCE = "https://raw.githubusercontent.com/ilyankou/passport-index-dataset/master/passport-index-tidy-iso2.csv";
const folder = join(import.meta.dirname, "../../data/visa/policies");

const args = process.argv.slice(2);
const all = args.includes("--all");
const fileAt = args.indexOf("--file");
const file = fileAt >= 0 ? args[fileAt + 1] : undefined;
const only = args.filter((arg, index) => !arg.startsWith("--") && (fileAt < 0 || index !== fileAt + 1));

let csv: string;
if (file) {
  csv = readFileSync(file, "utf8");
} else {
  const response = await fetch(REFERENCE);
  if (!response.ok) {
    console.error(`Could not fetch the reference dataset (${response.status}). Pass a copy with --file.`);
    process.exit(1);
  }
  csv = await response.text();
}
const reference = parseReference(csv);

const nationalities = passports.map((country) => country.code);
const found: Disagreement[] = [];
let pairs = 0;
let agreed = 0;
for (const name of readdirSync(folder).filter((entry) => entry.endsWith(".json")).sort()) {
  const policy = policyFileSchema.parse(JSON.parse(readFileSync(join(folder, name), "utf8")));
  if (only.length && !only.includes(policy.id)) continue;
  const result = compare(policy.id, expandPolicy(policy, nationalities), reference);
  pairs += result.compared;
  agreed += result.agreed;
  found.push(...result.disagreements);
}

const shown = found.filter((entry) => all || entry.kind === "easier");
const byPolicy = new Map<string, Disagreement[]>();
for (const entry of shown) byPolicy.set(entry.policyId, [...(byPolicy.get(entry.policyId) ?? []), entry]);

for (const [policyId, entries] of byPolicy) {
  console.log(`\n${policyId}`);
  for (const line of summarise(entries)) {
    const who = line.nationalities.map((code) => `${countryName(code)} (${code})`).join(", ");
    const where = line.destinations.length > 3 ? `${line.destinations.length} countries (${line.destinations.join(" ")})` : line.destinations.map(countryName).join(", ");
    console.log(`  ${line.kind === "easier" ? "!" : "·"} ${where}: files say "${requirementLabel[line.ours]}" under "${line.label}", the reference says "${line.theirs}"`);
    console.log(`      ${who}`);
  }
}

const easier = found.filter((entry) => entry.kind === "easier").length;
console.log(
  `\n${pairs} pairs compared, ${agreed} agree. ${easier} where the files are the easier of the two` +
    (all ? `, ${found.length - easier} where they are the stricter.` : `; ${found.length - easier} more where they are the stricter (--all).`),
);
console.log("Open the cited source for each pair before changing a file: the reference is a second opinion, not the answer.");
