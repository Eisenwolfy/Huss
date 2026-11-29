import { embedMany } from "ai";
import { db, type StageOptions, type StageResult } from "@/collector/context";
import { loadSourceLists, pageResidents, pageScope } from "@/collector/registry";
import { embeddingChoice, embeddingModel } from "@/lib/ai/providers";
import type { PrismaClient } from "@/lib/generated/prisma/client";
import { embeddingInput, embeddingName } from "@/lib/knowledge/search";
import { TOPICS, type Topic } from "@/lib/knowledge/topics";
import { chunkPage, passageKey, type Passage } from "./chunk";
import { labelTopic } from "./topic";

export type Embedder = {
  name: string;
  embed: (values: string[]) => Promise<number[][]>;
};

export type IndexPolicy = { id: string; destinations: string[]; pages?: { url: string; destinations?: string[]; servesResidents?: string[] }[] };

export type IndexDb = Pick<PrismaClient, "sourcePage" | "knowledgeChunk" | "$transaction">;

const EMBED_BATCH = 64;

function configuredEmbedder(): Embedder | null {
  const choice = embeddingChoice();
  if (!choice) return null;
  const model = embeddingModel(choice);
  return {
    name: embeddingName(choice),
    embed: async (values) => (await embedMany({ model, values })).embeddings,
  };
}

export async function runIndex(options: StageOptions): Promise<StageResult> {
  const lists = loadSourceLists(options.only);
  const result = await indexPolicies(db(), lists, options, configuredEmbedder());
  for (const id of options.only) {
    if (!lists.some((list) => list.id === id)) result.problems.push(`${id}: no source list in data/visa/sources.`);
  }
  return result;
}

type Page = { id: number; url: string; text: string; contentHash: string; indexedHash: string; destinations?: string[]; residents?: string[] };
type Stored = { pageId: number; text: string; embedding: number[]; embeddingModel: string; destinations?: string[]; residents?: string[] };
type Draft = Passage & { topic: Topic; key: string; embedding: number[] };

const sameCountries = (a: readonly string[], b: readonly string[]) => [...a].sort().join() === [...b].sort().join();
const reachKeys = (countries: readonly string[], residents: readonly string[]) =>
  residents.length ? countries.flatMap((code) => residents.map((home) => `${code}~${home}`)) : [...countries];
const covers = (wide: readonly string[], narrow: readonly string[]) =>
  narrow.every((key) => wide.includes(key) || wide.includes(key.split("~")[0]));

export function indexMark(contentHash: string, scope: readonly string[], residents: readonly string[] = []) {
  const mark = scope.length ? `${contentHash}@${[...scope].sort().join(",")}` : contentHash;
  return residents.length ? `${mark}~${[...residents].sort().join(",")}` : mark;
}

export async function indexPolicies(
  client: IndexDb,
  policies: readonly IndexPolicy[],
  options: StageOptions,
  embedder: Embedder | null,
): Promise<StageResult> {
  const summary: string[] = [];
  const problems: string[] = [];
  const byTopic = new Map<Topic, number>();
  let pagesIndexed = 0;
  let passagesIndexed = 0;
  let pagesUnchanged = 0;
  let embedded = 0;
  let reused = 0;
  let left = options.limit ?? Infinity;

  for (const policy of policies) {
    if (left <= 0) break;
    const pages: Page[] = await client.sourcePage.findMany({
      where: { policyId: policy.id, status: "ok" },
      orderBy: { id: "asc" },
      select: { id: true, url: true, text: true, contentHash: true, indexedHash: true, destinations: true, residents: true },
    });
    if (!pages.length) {
      problems.push(`${policy.id}: no fetched pages to index.`);
      continue;
    }
    const stored: Stored[] = await client.knowledgeChunk.findMany({
      where: { policyId: policy.id },
      select: { pageId: true, text: true, embedding: true, embeddingModel: true, destinations: true, residents: true },
    });
    const storedOf = (pageId: number) => stored.filter((chunk) => chunk.pageId === pageId);

    const scopes = new Map(pages.map((page) => [page.id, pageScope(policy.pages ? { pages: policy.pages } : undefined, page.url, page.destinations ?? [])]));
    const scopeOf = (page: Page) => scopes.get(page.id)!;
    const homes = new Map(pages.map((page) => [page.id, pageResidents(policy.pages ? { pages: policy.pages } : undefined, page.url, page.residents ?? [])]));
    const residentsOf = (page: Page) => homes.get(page.id)!;
    const countriesOf = (page: Page) => (scopeOf(page).length ? scopeOf(page) : [...policy.destinations]);
    const reachOf = (page: Page) => reachKeys(countriesOf(page), residentsOf(page));
    const reaches = new Map(pages.map((page) => [page.id, reachOf(page)]));
    const storedReach = (chunk: Stored) =>
      chunk.destinations ? reachKeys(chunk.destinations, chunk.residents ?? []) : (reaches.get(chunk.pageId) ?? [...policy.destinations]);

    const isStale = (page: Page) =>
      options.force ||
      indexMark(page.contentHash, scopeOf(page), residentsOf(page)) !== page.indexedHash ||
      storedOf(page.id).some((chunk) => chunk.destinations !== undefined && !sameCountries(storedReach(chunk), reachOf(page))) ||
      (embedder !== null && storedOf(page.id).some((chunk) => chunk.embeddingModel !== embedder.name));
    const stale = pages.filter(isStale);
    pagesUnchanged += pages.length - stale.length;
    if (!stale.length) continue;
    const redo = new Set(stale.slice(0, left).map((page) => page.id));

    const cut = new Map<number, Passage[]>();
    const passagesOf = (page: Page) => {
      if (!cut.has(page.id)) cut.set(page.id, chunkPage(page.text));
      return cut.get(page.id)!;
    };

    const widestFirst = [...pages].sort(
      (a, b) => Number(residentsOf(a).length > 0) - Number(residentsOf(b).length > 0) || countriesOf(b).length - countriesOf(a).length || a.id - b.id,
    );
    let plan = new Map<number, Passage[]>();
    for (;;) {
      const seen = new Map<string, string[][]>();
      const isSeen = (key: string, reach: readonly string[]) => (seen.get(key) ?? []).some((had) => covers(had, reach));
      const see = (key: string, reach: string[]) => seen.set(key, [...(seen.get(key) ?? []), reach]);
      for (const chunk of stored) if (!redo.has(chunk.pageId)) see(passageKey(chunk.text), storedReach(chunk));
      plan = new Map();
      const placed = new Map<string, string[][]>();
      for (const page of widestFirst) {
        if (!redo.has(page.id)) continue;
        const reach = reachOf(page);
        const fresh = passagesOf(page).filter((passage) => !isSeen(passageKey(passage.text), reach));
        for (const passage of fresh) {
          const key = passageKey(passage.text);
          see(key, reach);
          placed.set(key, [...(placed.get(key) ?? []), reach]);
        }
        plan.set(page.id, fresh);
      }
      const needless = new Set(
        stored
          .filter((chunk) => !redo.has(chunk.pageId))
          .filter((chunk) => (placed.get(passageKey(chunk.text)) ?? []).some((reach) => covers(reach, storedReach(chunk))))
          .map((chunk) => chunk.pageId),
      );
      const dropped = stored
        .filter((chunk) => redo.has(chunk.pageId))
        .filter((chunk) => !isSeen(passageKey(chunk.text), storedReach(chunk)))
        .map((chunk) => passageKey(chunk.text));
      const affected = pages.filter(
        (page) =>
          !redo.has(page.id) &&
          !stale.includes(page) &&
          (needless.has(page.id) || passagesOf(page).some((passage) => dropped.includes(passageKey(passage.text)))),
      );
      if (!affected.length) break;
      for (const page of affected) redo.add(page.id);
    }

    const known = new Map<string, number[]>();
    if (embedder && !options.force) {
      for (const chunk of stored) {
        if (chunk.embeddingModel === embedder.name && chunk.embedding.length) {
          known.set(passageKey(chunk.text), chunk.embedding);
        }
      }
    }

    for (const page of pages) {
      const passages = plan.get(page.id);
      if (!passages) continue;
      left--;
      const drafts: Draft[] = passages.map((passage) => {
        const key = passageKey(passage.text);
        return { ...passage, topic: labelTopic(passage), key, embedding: known.get(key) ?? [] };
      });

      if (embedder) {
        const missing = drafts.filter((draft) => !draft.embedding.length);
        reused += drafts.length - missing.length;
        try {
          for (let start = 0; start < missing.length; start += EMBED_BATCH) {
            const batch = missing.slice(start, start + EMBED_BATCH);
            const vectors = await embedder.embed(batch.map(embeddingInput));
            if (vectors.length !== batch.length || vectors.some((vector) => !vector.length)) {
              throw new Error(`asked for ${batch.length} vectors, got ${vectors.length}`);
            }
            batch.forEach((draft, i) => (draft.embedding = vectors[i]));
            embedded += batch.length;
          }
        } catch (error) {
          problems.push(
            `${policy.id}: could not embed ${page.url} with ${embedder.name}, page not indexed: ${error instanceof Error ? error.message : String(error)}`,
          );
          continue;
        }
      }

      await client.$transaction([
        client.knowledgeChunk.deleteMany({ where: { pageId: page.id } }),
        client.knowledgeChunk.createMany({
          data: drafts.map((draft) => ({
            pageId: page.id,
            policyId: policy.id,
            destinations: countriesOf(page),
            residents: residentsOf(page),
            topic: draft.topic,
            heading: draft.heading,
            text: draft.text,
            embedding: draft.embedding,
            embeddingModel: draft.embedding.length ? embedder!.name : "",
          })),
        }),
        client.sourcePage.update({
          where: { id: page.id },
          data: { indexedHash: indexMark(page.contentHash, scopeOf(page), residentsOf(page)), destinations: scopeOf(page), residents: residentsOf(page) },
        }),
      ]);

      pagesIndexed++;
      passagesIndexed += drafts.length;
      for (const draft of drafts) byTopic.set(draft.topic, (byTopic.get(draft.topic) ?? 0) + 1);
      const duplicates = passagesOf(page).length - drafts.length;
      options.log(
        `${policy.id}: ${drafts.length} passages from ${page.url}` +
          (scopeOf(page).length ? ` for ${scopeOf(page).join(", ")}` : "") +
          (residentsOf(page).length ? `, for people living in ${residentsOf(page).join(", ")}` : "") +
          (duplicates ? ` (${duplicates} more are already stored from another page)` : ""),
      );
      if (!passagesOf(page).length) problems.push(`${policy.id}: nothing to index in ${page.url}.`);
    }
  }

  summary.push(
    `Indexed ${pagesIndexed} ${pagesIndexed === 1 ? "page" : "pages"} into ${passagesIndexed} passages. ${pagesUnchanged} unchanged.`,
  );
  if (passagesIndexed) {
    const topics = TOPICS.filter((topic) => byTopic.has(topic)).map((topic) => `${topic} ${byTopic.get(topic)}`);
    summary.push(`By topic: ${topics.join(", ")}.`);
    summary.push(
      embedder
        ? `Vectors from ${embedder.name}: ${embedded} made, ${reused} kept.`
        : "No embedding model is configured: passages have no vectors and search ranks by words.",
    );
  }
  return { summary, problems };
}
