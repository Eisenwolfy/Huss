import { htmlToText, tidy, type PageImage } from "./html";
import { isDocumentUrl, type PageLink } from "./links";
import { OFFICE_NAMES, isArchive, officeKind, officeToPdf, type Converter } from "./office";
import { SCAN_PAGE_LIMIT, pdfPagesAsImages, pdfToText } from "./pdf";
import type { Loaded, NotLoaded, Transports } from "./transports";
import { IMAGE_SECTION, imageSection } from "./vision";

export type FetchedPage = {
  url: string;
  status: "ok" | "blocked" | "failed" | "empty";
  fetchedVia: "http" | "browser" | "archive" | "";
  httpStatus: number | null;
  error: string;
  text: string;
  title: string;
  kind: "html" | "pdf" | "text" | "";
  links: PageLink[];
  capturedOn?: string;
  pictures?: PictureTally;
};

export type PictureTally = {
  read: number;
  empty: number;
  failed: number;
  unread: number;
  errors: string[];
};

const newTally = (): PictureTally => ({ read: 0, empty: 0, failed: 0, unread: 0, errors: [] });

function whyNot(error: unknown): string {
  const last = (error as { lastError?: unknown })?.lastError ?? error;
  const message = last instanceof Error ? last.message : String(last);
  return message.replace(/\s+/g, " ").slice(0, 200);
}

export const THIN_TEXT = 200;
export const USABLE_TEXT = 40;

export const TEXT_LIMIT = 400_000;

function capped(text: string) {
  if (text.length <= TEXT_LIMIT) return text;
  const cut = text.lastIndexOf("\n", TEXT_LIMIT);
  return `${text.slice(0, cut > 0 ? cut : TEXT_LIMIT).trimEnd()}\n\n[Only the first ${TEXT_LIMIT} characters of ${text.length} were kept.]`;
}

export const ARCHIVE_NOTE = /^Archived copy [^\n]*from web\.archive\.org[^\n]*\n\n/;

const BLOCK_PAGE =
  /just a moment\.\.\.|checking (?:if the site connection is secure|your browser)|verif(?:y|ying) (?:that )?you are (?:a )?human|are you a robot|i['’]m not a robot|complete the captcha|access denied|requested url was rejected|request (?:has been )?blocked|403 forbidden|don['’]t have permission to access|unusual traffic|pardon our interruption|incapsula|attention required|ddos protection|web application firewall|you have been blocked|your (?:ip|access)[^\n]{0,20}blocked|error 1020|bot (?:detection|protection)|radware|enable javascript and cookies|incident id|your support id/i;
const NOT_FOUND =
  /\b(?:error|http) 404\b|\b404[\s:.–-]{1,3}(?:not found|error|page|file)|\b(?:page|file|document)(?: you requested| requested)? (?:was |could |can)?(?:not |n['’]t )(?:be )?found|page you (?:requested|are looking for)|page (?:is )?no longer (?:exists|available)|page does not exist/i;
const SERVER_ERROR =
  /\b(?:error|status)(?: code)?[\s:#]{0,3}5[0-2]\d\b|\b5[0-2]\d[\s:–-]{1,3}(?:bad gateway|service|gateway|internal|origin|web server|connection)|bad gateway|service (?:is )?(?:temporarily )?unavailable|internal server error|gateway time-?out|(?:under|down for) maintenance/i;
const PROXY_ERROR = /origin web server|origin is unreachable|web server is (?:down|returning|not reachable)|site can['’]t be reached/i;
const NEEDS_SCRIPTS =
  /enable javascript|requires javascript|javascript is (?:disabled|required|not enabled)|turn on javascript|without javascript/i;
const APP_SHELL = /id=["'](?:root|app|__next|__nuxt)["']|<app-root|ng-version=|data-reactroot/i;

type Read = {
  kind: "html" | "pdf" | "text";
  text: string;
  title: string;
  links: PageLink[];
  images?: PageImage[];
  pictures?: PictureTally;
  pdf?: Uint8Array;
};

export function replaceImageMark(text: string, mark: string, block: string) {
  const lines = text.split("\n");
  const at = lines.indexOf(mark);
  if (at === -1) return text;
  const isHeading = (line: string) => /^#{1,6}\s/.test(line);
  let insert = block ? [block] : [];
  if (block.startsWith("#")) {
    const next = lines.slice(at + 1).find((line) => line.trim());
    if (next && !isHeading(next)) {
      const above = lines.slice(0, at).reverse().find(isHeading);
      insert = [block, "", above ? `${above} (continued)` : "### After the image"];
    }
  }
  lines.splice(at, 1, ...insert);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function withPictures(read: Read, transports: Transports): Promise<Read> {
  if (!read.images?.length) return read;
  const pictures = newTally();
  let text = read.text;
  for (const image of read.images) {
    let block = "";
    if (!transports.vision) {
      pictures.unread++;
    } else {
      try {
        const loaded = await transports.http(image.url);
        if (!loaded.ok) throw new Error(loaded.reason);
        const words = await transports.vision(loaded.body);
        if (words) {
          pictures.read++;
          block = imageSection(image.name, words);
        } else {
          pictures.empty++;
        }
      } catch (error) {
        pictures.failed++;
        pictures.errors.push(`${image.name}: ${whyNot(error)}`);
      }
    }
    text = replaceImageMark(text, image.mark, block);
  }
  return { ...read, text, images: undefined, pictures };
}

async function readScan(body: Uint8Array, vision: NonNullable<Transports["vision"]>): Promise<Pick<Read, "text" | "pictures">> {
  const { images, pages } = await pdfPagesAsImages(body);
  const pictures = newTally();
  const parts: string[] = [];
  for (const [index, image] of images.entries()) {
    try {
      const words = await vision(image);
      if (words) {
        pictures.read++;
        parts.push(`### Page ${index + 1} ${IMAGE_SECTION}\n\n${words}`);
      } else {
        pictures.empty++;
      }
    } catch (error) {
      pictures.failed++;
      pictures.errors.push(`page ${index + 1}: ${whyNot(error)}`);
      parts.push(`[Page ${index + 1} of this scanned document could not be read.]`);
    }
  }
  if (pages > images.length) parts.push(`[Only the first ${SCAN_PAGE_LIMIT} of ${pages} pages were read.]`);
  return { text: pictures.read ? parts.join("\n\n") : "", pictures };
}

function charsetOf(contentType: string) {
  return contentType.match(/charset\s*=\s*["']?([^"';\s]+)/i)?.[1];
}

function decode(body: Uint8Array, charset?: string) {
  try {
    return new TextDecoder(charset || "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

function plainText(raw: string) {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => tidy(line));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function jsonText(raw: string) {
  const lines: string[] = [];
  const visit = (value: unknown, path: string) => {
    if (value === null || value === undefined || value === "") return;
    if (typeof value === "object") {
      for (const [key, inner] of Object.entries(value)) visit(inner, path ? `${path}.${key}` : key);
    } else {
      lines.push(`- ${path ? `${path}: ` : ""}${tidy(String(value).replace(/\s+/g, " "))}`);
    }
  };
  visit(JSON.parse(raw), "");
  return lines.join("\n");
}

const MARKUP_TYPE = /html|(?:^|[/+])xml$/;

export async function readLoaded(loaded: Loaded, url: string, convert: Converter = officeToPdf): Promise<Read | string> {
  const type = loaded.contentType.toLowerCase();
  const kind = type.split(";")[0].trim();
  const start = Buffer.from(loaded.body.subarray(0, 1024)).toString("latin1").trimStart();
  try {
    if (start.startsWith("%PDF-") || type.includes("application/pdf")) {
      const pdf = await pdfToText(loaded.body);
      return { kind: "pdf", text: pdf.text, title: pdf.title, links: [] };
    }
    const office = officeKind(loaded.body, url, type);
    if (office) {
      const converted = await convert(loaded.body, office);
      if (!converted) return `${OFFICE_NAMES[office] === "Word" ? "a Word" : "an Excel"} file that could not be turned into a PDF (is LibreOffice installed?)`;
      const pdf = await pdfToText(converted);
      return { kind: "pdf", text: pdf.text, title: pdf.title, links: [], pdf: converted };
    }
    if (isArchive(loaded.body) || (loaded.body.subarray(0, 4096).includes(0) && !/utf-?16|utf-?32|ucs-?2/.test(type))) {
      return `unsupported content type ${kind || "unknown"}`;
    }
    if (type.includes("json") || (!type.includes("html") && /\.json$/i.test(new URL(url).pathname))) {
      return { kind: "text", text: jsonText(decode(loaded.body, charsetOf(type))), title: "", links: [] };
    }
    const looksHtml = /^(?:<!doctype html|<html|<head|<body|<\?xml|<!--)/i.test(start);
    if (MARKUP_TYPE.test(kind) || looksHtml || (!type && start.startsWith("<"))) {
      return { kind: "html", ...htmlToText(loaded.body, url, charsetOf(type)) };
    }
    if (type.startsWith("text/") || !type) {
      return { kind: "text", text: plainText(decode(loaded.body, charsetOf(type))), title: "", links: [] };
    }
    return `unsupported content type ${kind || "unknown"}`;
  } catch (error) {
    return `could not be read: ${error instanceof Error ? error.message.slice(0, 120) : String(error)}`;
  }
}

type Verdict = "good" | "thin" | "blocked" | "notfound" | "down";

export function assess(read: Read, loaded?: Loaded): Verdict {
  const length = read.text.length;
  if (length < 1500) {
    const top = `${read.title}\n${read.text}`;
    if (BLOCK_PAGE.test(top)) return "blocked";
    if (read.kind === "html" && (PROXY_ERROR.test(top) || (length < 300 && SERVER_ERROR.test(top)))) return "down";
    if (read.kind === "html" && NOT_FOUND.test(`${read.title}\n${read.text.slice(0, 200)}`)) return "notfound";
  }
  if (length < THIN_TEXT) return "thin";
  if (read.kind === "html" && length < 600) {
    if (NEEDS_SCRIPTS.test(read.text)) return "thin";
    if (loaded && APP_SHELL.test(Buffer.from(loaded.body).toString("latin1"))) return "thin";
  }
  return "good";
}

function archiveNote(capturedOn: string | undefined) {
  return `Archived copy ${capturedOn ? `of ${capturedOn} ` : ""}from web.archive.org; the live page could not be read.`;
}

export async function fetchPageWith(url: string, transports: Transports): Promise<FetchedPage> {
  const notes: string[] = [];
  let httpStatus: number | null = null;
  let refused = false;
  let loadedEmpty = false;
  let short: { via: "http" | "browser"; read: Read } | undefined;
  let tryBrowser = !isDocumentUrl(url);
  let tryArchive = true;
  let liveAnswer = false;

  const result = (
    status: FetchedPage["status"],
    via: FetchedPage["fetchedVia"],
    read: Read | undefined,
    extra: Partial<FetchedPage> = {},
  ): FetchedPage => ({
    url,
    status,
    fetchedVia: via,
    httpStatus,
    error: via === "http" ? "" : notes.join("; ").slice(0, 400),
    text: capped(read?.text ?? ""),
    title: read?.title ?? "",
    kind: read?.kind ?? "",
    links: read?.links ?? [],
    pictures: read?.pictures,
    ...extra,
  });

  const fail = (way: string, failure: NotLoaded) => {
    notes.push(`${way}: ${failure.reason}`);
    if (failure.kind === "refused") refused = true;
  };

  const consider = (way: "http" | "browser", read: Read, loaded: Loaded): Read | undefined => {
    const verdict = assess(read, loaded);
    if (verdict === "good") return read;
    if (verdict === "blocked") {
      refused = true;
      notes.push(`${way}: a bot check instead of the page`);
    } else if (verdict === "down") {
      refused = true;
      notes.push(`${way}: an error page instead of the page`);
    } else if (verdict === "notfound") {
      notes.push(`${way}: page not found`);
      if (way === "http") tryBrowser = false;
    } else {
      notes.push(`${way}: only ${read.text.length} characters of text`);
      if (read.text.length < USABLE_TEXT) loadedEmpty = true;
      if (!short || read.text.length > short.read.text.length) short = { via: way, read };
      if (way === "http") liveAnswer = true;
    }
    return undefined;
  };

  const http = await transports.http(url);
  if (http.ok) {
    httpStatus = http.status;
    const loaded = await readLoaded(http, url, transports.office);
    if (typeof loaded === "string") {
      notes.push(`http: ${loaded}`);
      return result("failed", "", undefined);
    }
    let read = await withPictures(loaded, transports);
    if (read.kind !== "html") tryBrowser = false;
    if (read.kind === "pdf") tryArchive = false;
    if (read.kind === "pdf" && read.text.length < USABLE_TEXT && transports.vision) {
      try {
        read = { ...read, ...(await readScan(read.pdf ?? http.body, transports.vision)) };
      } catch (error) {
        notes.push(`http: the scan could not be drawn (${error instanceof Error ? error.message.slice(0, 80) : String(error)})`);
      }
    }
    const good = consider("http", read, http);
    if (good) return result("ok", "http", good);
    if (read.kind === "pdf" && read.text.length < USABLE_TEXT) {
      notes[notes.length - 1] = transports.vision
        ? "http: the PDF has no text and the vision model read none in its pages"
        : "http: the PDF has no text, it is probably a scan (set VISION_PROVIDER to read scans)";
    }
  } else {
    httpStatus = http.status ?? null;
    fail("http", http);
    if (http.kind === "missing" || http.kind === "unreachable") tryBrowser = false;
  }

  if (tryBrowser) {
    if (!transports.browser) {
      notes.push("browser: no chromium on this machine");
    } else {
      const dom = await transports.browser(url);
      if (dom.ok) {
        const read = await withPictures({ kind: "html", ...htmlToText(dom.body, url, "utf-8") }, transports);
        const good = consider("browser", read, dom);
        if (good) return result("ok", "browser", good);
      } else {
        fail("browser", dom);
      }
    }
  }

  const shortPage = (): FetchedPage | undefined => {
    if (!short || short.read.text.length < USABLE_TEXT) return undefined;
    return { ...result("ok", short.via, short.read), error: "" };
  };
  if (liveAnswer && !refused) {
    const page = shortPage();
    if (page) return page;
  }

  if (tryArchive) {
    const copy = await transports.archive(url);
    if (copy.ok) {
      const loaded = await readLoaded(copy, url, transports.office);
      if (typeof loaded === "string") {
        notes.push(`archive: ${loaded}`);
      } else {
        const read = await withPictures(loaded, transports);
        const verdict = assess(read, copy);
        const better = !short || short.read.text.length < USABLE_TEXT;
        if (verdict === "good" || (verdict === "thin" && read.text.length >= USABLE_TEXT && better)) {
          notes.unshift(copy.capturedOn ? `archive copy of ${copy.capturedOn}` : "archive copy, date unknown");
          const text = `${archiveNote(copy.capturedOn)}\n\n${read.text}`;
          return result("ok", "archive", { ...read, text }, { capturedOn: copy.capturedOn });
        }
        notes.push(
          verdict === "blocked"
            ? "archive: the copy is of a bot check"
            : verdict === "notfound" || verdict === "down"
              ? "archive: the copy is of an error page"
              : `archive: the copy has only ${read.text.length} characters of text`,
        );
      }
    } else {
      notes.push(copy.reason.startsWith("archive") ? copy.reason : `archive: ${copy.reason}`);
    }
  }

  const page = shortPage();
  if (page) return page;
  const status = refused ? "blocked" : loadedEmpty || short ? "empty" : "failed";
  return { ...result(status, "", undefined), error: notes.join("; ").slice(0, 400) };
}
