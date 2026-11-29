import "dotenv/config";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { countries, passports } from "@/lib/countries";
import { Prisma, PrismaClient } from "@/lib/generated/prisma/client";
import { checkPolicy, expandPolicy } from "@/lib/visa/expand";
import { policyFileSchema, type PolicyFile } from "@/lib/visa/schema";

const folder = join(import.meta.dirname, "../../data/visa/policies");
const checkOnly = process.argv.includes("--check");
const known = new Set(countries.map((country) => country.code));
const nationalities = passports.map((country) => country.code);

const policies: PolicyFile[] = [];
let failed = false;

for (const file of readdirSync(folder).filter((name) => name.endsWith(".json")).sort()) {
  const parsed = policyFileSchema.safeParse(JSON.parse(readFileSync(join(folder, file), "utf8")));
  if (!parsed.success) {
    failed = true;
    console.error(`✗ ${file}: does not match the schema`);
    for (const issue of parsed.error.issues.slice(0, 8)) {
      console.error(`    ${issue.path.join(".")}: ${issue.message}`);
    }
    continue;
  }
  const problems = checkPolicy(parsed.data, known);
  if (`${parsed.data.id}.json` !== file) problems.push(`id "${parsed.data.id}" does not match the file name`);
  if (problems.length) {
    failed = true;
    console.error(`✗ ${file}`);
    for (const problem of problems) console.error(`    ${problem}`);
    continue;
  }
  policies.push(parsed.data);
}

const claimed = new Map<string, string>();
for (const policy of policies) {
  for (const destination of policy.destinations) {
    const other = claimed.get(destination);
    if (other) {
      failed = true;
      console.error(`✗ ${destination} is covered by both ${other} and ${policy.id}`);
    }
    claimed.set(destination, policy.id);
  }
}

if (failed) {
  console.error("\nFix the files above. Nothing was imported.");
  process.exit(1);
}

const destinationCount = claimed.size;
console.log(`✓ ${policies.length} policies cover ${destinationCount} destinations`);
if (checkOnly) process.exit(0);

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

let ruleCount = 0;
await prisma.$transaction(
  async (tx) => {
    await tx.visaPolicy.deleteMany({ where: { id: { notIn: policies.map((policy) => policy.id) } } });
    for (const policy of policies) {
      const fields = {
        name: policy.name,
        summary: policy.summary,
        destinations: policy.destinations,
        checkedAt: new Date(policy.checkedAt),
        confidence: policy.confidence,
        visa: policy.visa,
        sources: policy.sources,
        caveats: policy.caveats,
        applyFrom: policy.applyFrom ?? Prisma.DbNull,
        countries: policy.countries ?? Prisma.DbNull,
        importedAt: new Date(),
      };
      await tx.visaPolicy.upsert({
        where: { id: policy.id },
        create: { id: policy.id, ...fields },
        update: fields,
      });
      await tx.visaRule.deleteMany({ where: { policyId: policy.id } });
      const rules = expandPolicy(policy, nationalities);
      await tx.visaRule.createMany({
        data: rules.map((rule) => ({ policyId: policy.id, ...rule })),
      });
      ruleCount += rules.length;
    }
  },
  { timeout: 120_000 },
);
await prisma.$disconnect();
console.log(`✓ imported ${ruleCount} rules`);
