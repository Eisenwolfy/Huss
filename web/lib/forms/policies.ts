import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const DATA = join(process.cwd(), "..", "data", "visa");
const ID = /^[A-Za-z0-9-]+$/;

export async function policyDestinations(policyId: string, dataDir = DATA): Promise<string[]> {
  if (!ID.test(policyId)) return [];
  for (const folder of ["policies", "sources"]) {
    const raw = await readFile(join(dataDir, folder, `${policyId}.json`), "utf8").catch(() => null);
    if (!raw) continue;
    try {
      const { destinations } = JSON.parse(raw) as { destinations?: unknown };
      if (Array.isArray(destinations)) {
        const codes = destinations.filter((code): code is string => typeof code === "string" && /^[A-Z]{2}$/.test(code));
        if (codes.length) return codes;
      }
    } catch {
    }
  }
  return [];
}

export async function destinationsOfPolicies(policyIds: readonly string[], dataDir = DATA): Promise<Map<string, string[]>> {
  const unique = [...new Set(policyIds)];
  const found = await Promise.all(unique.map((id) => policyDestinations(id, dataDir)));
  return new Map(unique.map((id, index) => [id, found[index]]));
}
