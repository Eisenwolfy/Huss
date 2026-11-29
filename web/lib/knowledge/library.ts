import type { Source } from "@/lib/ai/schemas";
import { forTraveller, type KnowledgeDb } from "./search";
import { TOPICS, type Topic } from "./topics";

const pageFields = { id: true, title: true, publisher: true, url: true, fetchedAt: true, fetchedVia: true } as const;

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

export const sourceIdOf = (pageId: number) => `page:${pageId}`;

type PageFields = { id: number; title: string; publisher: string; url: string; fetchedAt: Date; fetchedVia: string };

const toSource = (page: PageFields): Source => ({
  id: sourceIdOf(page.id),
  title: page.title || hostOf(page.url),
  publisher: page.publisher || undefined,
  url: page.url,
  checkedAt: page.fetchedAt.toISOString().slice(0, 10),
});

export type StoredPage = {
  source: Source;
  passages: number;
  archived: boolean;
  servesResidents?: string[];
};

export type KnowledgeOverview = {
  destination: string;
  pages: StoredPage[];
  topics: { topic: Topic; passages: number }[];
  nothingOn: Topic[];
};

export async function describeKnowledge(db: KnowledgeDb, destination: string, residence?: string): Promise<KnowledgeOverview> {
  const rows = await db.knowledgeChunk.findMany({
    where: forTraveller(destination, residence),
    orderBy: { id: "asc" },
    select: { topic: true, residents: true, page: { select: pageFields } },
  });

  const pages = new Map<number, StoredPage>();
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.topic, (counts.get(row.topic) ?? 0) + 1);
    const page = pages.get(row.page.id);
    if (page) page.passages += 1;
    else {
      pages.set(row.page.id, {
        source: toSource(row.page),
        passages: 1,
        archived: row.page.fetchedVia === "archive",
        ...(row.residents.length ? { servesResidents: row.residents } : {}),
      });
    }
  }

  return {
    destination: destination.toUpperCase(),
    pages: [...pages.values()],
    topics: TOPICS.filter((topic) => counts.has(topic))
      .map((topic) => ({ topic, passages: counts.get(topic)! }))
      .sort((one, two) => two.passages - one.passages),
    nothingOn: TOPICS.filter((topic) => topic !== "other" && !counts.has(topic)),
  };
}

export type PageReading = {
  source: Source;
  passages: { heading: string; text: string }[];
  nextFrom: number | null;
  total: number;
};

export const READ_BUDGET = 6000;

export async function readKnowledge(
  db: KnowledgeDb,
  { sourceId, heading, from = 0 }: { sourceId: string; heading?: string; from?: number },
): Promise<PageReading | null> {
  const pageId = Number(/^page:(\d+)$/.exec(sourceId)?.[1]);
  if (!Number.isInteger(pageId)) return null;

  const rows = await db.knowledgeChunk.findMany({
    where: { pageId },
    orderBy: { id: "asc" },
    select: { heading: true, text: true, page: { select: pageFields } },
  });
  if (rows.length === 0) return null;

  const wanted = heading?.trim().toLowerCase();
  const matching = wanted ? rows.filter((row) => row.heading.toLowerCase().includes(wanted)) : rows;

  const passages: PageReading["passages"] = [];
  let used = 0;
  let index = Math.max(0, from);
  for (; index < matching.length; index += 1) {
    const { heading: title, text } = matching[index];
    if (passages.length > 0 && used + text.length > READ_BUDGET) break;
    passages.push({ heading: title, text });
    used += text.length;
  }

  return {
    source: toSource(rows[0].page),
    passages,
    nextFrom: index < matching.length ? index : null,
    total: matching.length,
  };
}
