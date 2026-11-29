import { closeDb, db, type StageOptions, type StageResult } from "@/collector/context";
import { embeddingChoice, isConfigured, missingKey, modelChoice, visionChoice } from "@/lib/ai/providers";
import { listedForms, loadSourceLists, readablePages } from "@/collector/registry";

type Stage = (options: StageOptions) => Promise<StageResult>;

const stages: Record<string, () => Promise<Stage>> = {
  fetch: async () => (await import("@/collector/fetch/index")).runFetch,
  index: async () => (await import("@/collector/passages/index")).runIndex,
  enrich: async () => (await import("@/collector/extract/index")).runEnrich,
  extract: async () => (await import("@/collector/extract/index")).runExtract,
  eval: async () => (await import("@/collector/extract/index")).runEval,
  accept: async () => (await import("@/collector/extract/index")).runAccept,
  "accept-countries": async () => (await import("@/collector/extract/index")).runAcceptCountries,
  status: async () => status,
  check: async () => (await import("@/collector/check")).runCheck,
  forms: async () => (await import("@/collector/forms/index")).runForms,
  "forms-migrate": async () => (await import("@/collector/forms/migrate")).runFormsMigrate,
  coverage: async () => (await import("@/collector/forms/coverage")).runCoverage,
  missions: async () => (await import("@/collector/missions")).runMissions,
  "missions-accept": async () => (await import("@/collector/missions")).runMissionsAccept,
  documents: async () => (await import("@/collector/documents")).runDocuments,
  "documents-accept": async () => (await import("@/collector/documents")).runDocumentsAccept,
};
const NEEDS_MODEL = new Set(["enrich", "extract", "forms"]);

const [name, ...flags] = process.argv.slice(2);
const flag = (wanted: string) => {
  const at = flags.indexOf(wanted);
  return at === -1 ? undefined : flags[at + 1];
};
const options: StageOptions & { allKinds: boolean; approved: boolean; tryPairs?: string; directoriesFile?: string } = {
  only: (flag("--only") ?? "").split(",").map((id) => id.trim()).filter(Boolean),
  force: flags.includes("--force"),
  limit: flag("--limit") ? Number(flag("--limit")) : undefined,
  parallel: Number(flag("--parallel")) > 0 ? Math.floor(Number(flag("--parallel"))) : undefined,
  log: (line) => console.log(line),
  allKinds: flags.includes("--all-kinds"),
  approved: flags.includes("--approved"),
  tryPairs: flag("--try"),
  directoriesFile: flag("--directories"),
};

async function status(options: StageOptions): Promise<StageResult> {
  const lists = loadSourceLists(options.only);
  const [pages, chunks] = await Promise.all([
    db().sourcePage.groupBy({ by: ["policyId", "status"], _count: { _all: true } }),
    db().knowledgeChunk.groupBy({ by: ["policyId"], _count: { _all: true } }),
  ]);
  const summary = lists.map((list) => {
    const mine = pages.filter((row) => row.policyId === list.id);
    const ok = mine.find((row) => row.status === "ok")?._count._all ?? 0;
    const other = mine.filter((row) => row.status !== "ok").reduce((sum, row) => sum + row._count._all, 0);
    const passages = chunks.find((row) => row.policyId === list.id)?._count._all ?? 0;
    const forms = listedForms(list).length;
    return (
      `${list.id.padEnd(9)} listed ${String(readablePages(list).length).padStart(3)}  read ${String(ok).padStart(3)}  unreadable ${String(other).padStart(2)}  passages ${String(passages).padStart(4)}` +
      (forms ? `  form files ${forms}` : "")
    );
  });
  const collect = modelChoice("collect");
  const embed = embeddingChoice();
  const vision = visionChoice();
  summary.push(
    "",
    `Extraction model: ${collect.provider} ${collect.model}${isConfigured(collect.provider) ? "" : " (its key is not set)"}`,
    `Embedding model:  ${embed ? `${embed.provider} ${embed.model}` : "none, search ranks by words"}`,
    `Vision model:     ${vision ? `${vision.provider} ${vision.model}` : "none, images and scanned PDFs are not read"}`,
    "",
    "Forms: `npm run collect -- coverage` says which destinations have an application form, a draft, or none and why.",
    "Linked files: `npm run collect -- documents` proposes the PDF, Word and Excel files the stored pages link to and nobody has read.",
  );
  return { summary, problems: [] };
}

async function run(stage: string) {
  const load = stages[stage];
  if (!load) return null;
  const collect = modelChoice("collect");
  if (NEEDS_MODEL.has(stage) && !isConfigured(collect.provider)) {
    return { summary: [], problems: [`${stage} needs a model: ${missingKey(collect.provider, "COLLECT_PROVIDER")}.`] };
  }
  console.log(`\n== ${stage} ==`);
  return (await load())(options);
}

const sequence = name === "run" ? ["fetch", "index"] : [name];
let failed = false;
try {
  for (const stage of sequence) {
    const result = await run(stage);
    if (!result) {
      console.error(`Unknown stage "${stage ?? ""}". One of: ${[...Object.keys(stages), "run"].join(", ")}.`);
      failed = true;
      break;
    }
    for (const line of result.summary) console.log(line);
    if (result.problems.length) {
      console.log(`\n${result.problems.length} to look at:`);
      for (const line of result.problems) console.log(`  - ${line}`);
    }
  }
} finally {
  await closeDb();
}
process.exit(failed ? 1 : 0);
