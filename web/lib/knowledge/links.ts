import { createHash } from "node:crypto";
import type { Source } from "@/lib/ai/schemas";

type PageRow = { id: number; title: string; publisher: string; url: string; policyId: string; fetchedAt: Date; text: string };

export type LinksDb = {
  sourcePage: {
    findFirst(args: {
      where: object;
      select: { id: true; title: true; publisher: true; url: true; policyId: true; fetchedAt: true; text: true };
      orderBy?: object;
    }): Promise<PageRow | null>;
  };
};

const select = { id: true, title: true, publisher: true, url: true, policyId: true, fetchedAt: true, text: true } as const;

const PRIVATE_HOST = /^(?:localhost|.*\.local|.*\.internal|127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|\[?f[cd][0-9a-f]{2}:)/i;

export function normalizeLink(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (PRIVATE_HOST.test(url.hostname) || !url.hostname.includes(".")) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function linkLabel(text: string, url: string): string | null {
  const bare = url.replace(/\/$/, "");
  const forms = [...new Set([bare, decodeURI(bare)])].map((form) => `${escape(form)}/?`).join("|");
  const marked = new RegExp(`\\[([^\\]\\n]{0,200})\\]\\((?:${forms})(?:\\s[^)]*)?\\)`).exec(text);
  if (marked) return marked[1].replace(/\s+/g, " ").trim();
  return new RegExp(`(?:^|[\\s(<"'])(?:${forms})(?=$|[\\s)>"',])`, "m").test(text) ? "" : null;
}

export type KnownLink = {
  url: string;
  label: string;
  stored: boolean;
  page: Omit<PageRow, "text"> & { text: string };
};

export async function findKnownLink(db: LinksDb, raw: string): Promise<KnownLink | null> {
  const url = normalizeLink(raw);
  if (!url) return null;
  const bare = url.replace(/\/$/, "");
  const own = await db.sourcePage.findFirst({
    where: { status: "ok", url: { in: [url, bare, `${bare}/`] } },
    select,
    orderBy: { fetchedAt: "desc" },
  });
  if (own) return { url: own.url, label: own.title, stored: true, page: own };
  for (const needle of [bare, decodeURI(bare)]) {
    const page = await db.sourcePage.findFirst({
      where: { status: "ok", text: { contains: needle } },
      select,
      orderBy: { fetchedAt: "desc" },
    });
    const label = page ? linkLabel(page.text, url) : null;
    if (page && label !== null) return { url, label, stored: false, page };
  }
  return null;
}

const FILE_KIND: Record<string, string> = { pdf: "PDF", doc: "Word", docx: "Word", rtf: "Word", odt: "Word", xls: "Excel", xlsx: "Excel", zip: "ZIP" };

export function fileNameOf(url: string) {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
    return last.replace(/[^\w.\- ()]+/g, "_").slice(0, 120);
  } catch {
    return "";
  }
}

export function fileKindOf(url: string) {
  return FILE_KIND[/\.([a-z0-9]{2,4})$/i.exec(fileNameOf(url))?.[1]?.toLowerCase() ?? ""] ?? "";
}

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

export function linkSource(link: KnownLink, title: string, today: string): Source {
  return {
    id: `link:${createHash("sha256").update(link.url).digest("hex").slice(0, 12)}`,
    title: title || link.label || hostOf(link.url),
    publisher: hostOf(link.url),
    url: link.url,
    checkedAt: today,
  };
}

export const LINK_TEXT_LIMIT = 9000;

type Opened = { title: string; text: string; kind: string; at: number } | { failed: string; at: number };
const opened = new Map<string, Opened>();
const KEEP_MS = 15 * 60 * 1000;

export async function openLink(url: string, now = Date.now()): Promise<Opened> {
  const kept = opened.get(url);
  if (kept && now - kept.at < KEEP_MS) return kept;
  const [{ fetchPageWith }, { httpGet }] = await Promise.all([
    import("@/collector/fetch/page"),
    import("@/collector/fetch/transports"),
  ]);
  const refuse = async () => ({ ok: false as const, kind: "error" as const, reason: "not tried" });
  const page = await fetchPageWith(url, { http: (address) => httpGet(address), browser: null, archive: refuse, vision: null });
  const result: Opened =
    page.status === "ok"
      ? { title: page.title, text: page.text, kind: page.kind, at: now }
      : { failed: page.error || `the site answered ${page.httpStatus ?? "nothing"}`, at: now };
  if (!("failed" in result)) {
    opened.set(url, result);
    if (opened.size > 40) opened.delete(opened.keys().next().value!);
  }
  return result;
}
