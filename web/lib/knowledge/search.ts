import { embed } from "ai";
import { embeddingChoice, embeddingModel, type EmbeddingChoice } from "@/lib/ai/providers";
import type { Source } from "@/lib/ai/schemas";
import type { PrismaClient } from "@/lib/generated/prisma/client";
import { plainText, rankPassages } from "./rank";
import { TOPICS, type Topic } from "./topics";

export type KnowledgeDb = Pick<PrismaClient, "knowledgeChunk">;

export type KnowledgeQuery = {
  destination: string;
  query: string;
  topic?: Topic;
  limit?: number;
  residence?: string;
};

export function forTraveller(destination: string, residence?: string) {
  const home = residence?.trim().toUpperCase();
  return {
    destinations: { has: destination.toUpperCase() },
    OR: [{ residents: { isEmpty: true } }, ...(home ? [{ residents: { has: home } }] : [])],
  };
}

export type KnowledgePassage = {
  id: number;
  heading: string;
  topic: Topic;
  text: string;
  source: Source;
  servesResidents?: string[];
};

export type MissionPage = { source: Source; passages: number };

export type KnowledgeResult = {
  passages: KnowledgePassage[];
  searched: { pages: number; passages: number };
  missionPages: MissionPage[];
};

const EXCERPT_LENGTH = 220;

export function embeddingName(choice: EmbeddingChoice): string {
  return `${choice.provider}:${choice.model}`;
}

export function embeddingInput(passage: { heading: string; text: string }): string {
  const text = plainText(passage.text);
  return passage.heading ? `${passage.heading}\n\n${text}` : text;
}

function excerpt(text: string): string {
  const line = plainText(text)
    .replace(/^\s*(?:[-*•]|\|)\s*/gm, "")
    .replace(/\s*\|\s*/g, " · ")
    .replace(/[\s·]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (line.length <= EXCERPT_LENGTH) return line;
  const cut = line.slice(0, EXCERPT_LENGTH);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), EXCERPT_LENGTH - 40)).replace(/[\s·,;:]+$/, "")}…`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

async function embedQuery(choice: EmbeddingChoice, query: string): Promise<number[] | undefined> {
  try {
    const { embedding } = await embed({ model: embeddingModel(choice), value: query });
    return embedding;
  } catch {
    return undefined;
  }
}

export async function searchKnowledge(
  db: KnowledgeDb,
  { destination, query, topic, limit = 5, residence }: KnowledgeQuery,
): Promise<KnowledgeResult> {
  const choice = embeddingChoice();
  const rows = await db.knowledgeChunk.findMany({
    where: forTraveller(destination, residence),
    orderBy: { id: "asc" },
    select: {
      id: true,
      pageId: true,
      topic: true,
      heading: true,
      text: true,
      embeddingModel: true,
      residents: true,
      embedding: choice !== null,
      page: { select: { id: true, title: true, publisher: true, url: true, fetchedAt: true } },
    },
  });
  const searched = { pages: new Set(rows.map((row) => row.pageId)).size, passages: rows.length };
  const sourceOf = (row: (typeof rows)[number], text?: string): Source => ({
    id: `page:${row.page.id}`,
    title: row.page.title || hostOf(row.page.url),
    publisher: row.page.publisher || undefined,
    url: row.page.url,
    ...(text === undefined ? {} : { excerpt: excerpt(text) }),
    checkedAt: row.page.fetchedAt.toISOString().slice(0, 10),
  });
  const ofMission = new Map<number, MissionPage>();
  for (const row of rows) {
    if (!row.residents.length) continue;
    const page = ofMission.get(row.pageId) ?? { source: sourceOf(row), passages: 0 };
    page.passages += 1;
    ofMission.set(row.pageId, page);
  }
  const missionPages = [...ofMission.values()];
  if (!rows.length || !query.trim()) return { passages: [], searched, missionPages };

  const name = choice ? embeddingName(choice) : "";
  const comparable = choice !== null && rows.every((row) => row.embeddingModel === name && row.embedding?.length);
  const queryEmbedding = comparable ? await embedQuery(choice, query) : undefined;

  const ranked = rankPassages(
    rows.map((row) => ({
      id: row.id,
      heading: row.heading,
      text: row.text,
      topic: row.topic,
      context: `${row.page.title} ${row.page.publisher}`,
      embedding: queryEmbedding ? row.embedding : undefined,
      preferred: row.residents.length > 0,
      row,
    })),
    { query, queryEmbedding, topic, limit },
  );

  return {
    passages: ranked.map(({ doc: { row } }) => ({
      id: row.id,
      heading: row.heading,
      topic: (TOPICS as readonly string[]).includes(row.topic) ? (row.topic as Topic) : "other",
      text: row.text,
      source: sourceOf(row, row.text),
      ...(row.residents.length ? { servesResidents: row.residents } : {}),
    })),
    searched,
    missionPages,
  };
}
