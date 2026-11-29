import "server-only";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export type Applying = { destination: string; onlineOnly: boolean; howToApply: string; checkedAt: string };

const DIR = join(process.cwd(), "..", "data", "visa", "sources");

export async function applyingFor(destinations: readonly string[], dir = DIR): Promise<Applying[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const found: Applying[] = [];
  for (const name of names.filter((file) => file.endsWith(".json"))) {
    try {
      const { applying } = JSON.parse(await readFile(join(dir, name), "utf8")) as { applying?: unknown };
      if (!Array.isArray(applying)) continue;
      for (const entry of applying as Partial<Applying>[]) {
        if (
          typeof entry?.destination === "string" &&
          destinations.includes(entry.destination) &&
          typeof entry.howToApply === "string" &&
          entry.howToApply
        ) {
          found.push({
            destination: entry.destination,
            onlineOnly: entry.onlineOnly === true,
            howToApply: entry.howToApply,
            checkedAt: typeof entry.checkedAt === "string" ? entry.checkedAt : "",
          });
        }
      }
    } catch {
    }
  }
  return destinations.flatMap((code) => found.filter((entry) => entry.destination === code).slice(0, 1));
}
