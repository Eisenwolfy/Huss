import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { tidy } from "./html";

export const PDF_PAGE_LIMIT = 60;

export type PdfText = {
  text: string;
  title: string;
  pages: number;
  truncated: boolean;
};

type Piece = { x: number; y: number; width: number; size: number; text: string };

const BULLET = /^[•·▪●◦‣■□➢►❖✔✓]\s*(?=\S)/;
const MARKER = /^(?:[•·▪●◦‣■□➢►❖✔✓*–-]|\(?(?:\d{1,3}|[a-z]|[ivxlc]{1,6})[.)]{1,2}|\d{1,2}(?:\.\d{1,2}){1,3}\.?)$/i;

function lineText(pieces: Piece[]) {
  pieces.sort((a, b) => a.x - b.x);
  const cells = [""];
  let end: number | undefined;
  for (const piece of pieces) {
    if (end !== undefined) {
      const gap = piece.x - end;
      const current = cells[cells.length - 1];
      if (gap > Math.max(piece.size * 1.8, 14)) cells.push("");
      else if (gap > piece.size * 0.15 && !current.endsWith(" ") && !piece.text.startsWith(" ")) {
        cells[cells.length - 1] += " ";
      }
    }
    cells[cells.length - 1] += piece.text;
    end = Math.max(end ?? -Infinity, piece.x + piece.width);
  }
  const shown = cells.map((cell) => tidy(cell)).filter(Boolean);
  if (shown.length === 0) return "";
  if (shown.length === 2 && MARKER.test(shown[0])) return `${shown[0]} ${shown[1]}`.replace(BULLET, "- ");
  if (shown.length === 1) return shown[0].replace(BULLET, "- ");
  return `| ${shown.map((cell) => cell.replace(/\|/g, "/")).join(" | ")} |`;
}

function pageText(pieces: Piece[]) {
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; size: number; pieces: Piece[] }[] = [];
  for (const piece of pieces) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - piece.y) <= Math.max(2, line.size * 0.45)) {
      line.pieces.push(piece);
      line.size = Math.max(line.size, piece.size);
    } else {
      lines.push({ y: piece.y, size: piece.size, pieces: [piece] });
    }
  }
  const out: string[] = [];
  let previous: { y: number; size: number } | undefined;
  for (const line of lines) {
    const text = lineText(line.pieces);
    if (!text) continue;
    if (previous && previous.y - line.y > Math.max(previous.size, line.size) * 1.7) out.push("");
    out.push(text);
    previous = line;
  }
  return out.join("\n");
}

export async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const local = join(process.cwd(), "node_modules", "pdfjs-dist");
  const home = existsSync(join(local, "package.json"))
    ? local
    : dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const scope = globalThis as { pdfjsWorker?: unknown };
  // @ts-expect-error the worker build ships without types
  scope.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  return { pdfjs, home };
}

export async function pdfToText(data: Uint8Array, pageLimit = PDF_PAGE_LIMIT): Promise<PdfText> {
  const { pdfjs, home } = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    useSystemFonts: true,
    cMapUrl: join(home, "cmaps") + "/",
    standardFontDataUrl: join(home, "standard_fonts") + "/",
  });
  try {
    const document = await task.promise;
    const pages = document.numPages;
    const read = Math.min(pages, pageLimit);
    const parts: string[] = [];
    for (let number = 1; number <= read; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const pieces: Piece[] = [];
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , c, d, x, y] = item.transform as number[];
        pieces.push({ x, y, width: item.width, size: Math.hypot(c, d) || item.height || 10, text: item.str });
      }
      const text = pageText(pieces);
      if (text) parts.push(text);
      page.cleanup();
    }
    const truncated = pages > read;
    if (truncated) parts.push(`[Only the first ${read} of ${pages} pages were read.]`);
    let title = "";
    try {
      const info = (await document.getMetadata()).info as { Title?: unknown };
      if (typeof info.Title === "string") title = tidy(info.Title);
    } catch {
    }
    return { text: parts.join("\n\n"), title, pages, truncated };
  } finally {
    await task.destroy();
  }
}

export const SCAN_PAGE_LIMIT = 12;

export async function pdfPagesAsImages(data: Uint8Array, pageLimit = SCAN_PAGE_LIMIT): Promise<{ images: Uint8Array[]; pages: number }> {
  const { pdfjs, home } = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    useSystemFonts: true,
    cMapUrl: join(home, "cmaps") + "/",
    standardFontDataUrl: join(home, "standard_fonts") + "/",
  });
  try {
    const document = await task.promise;
    const images: Uint8Array[] = [];
    for (let number = 1; number <= Math.min(document.numPages, pageLimit); number++) {
      const page = await document.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2.1, 2000 / Math.max(base.width, base.height)) });
      const factory = document.canvasFactory as {
        create(width: number, height: number): { canvas: { toBuffer(type: "image/png"): Buffer }; context: object };
        destroy(target: object): void;
      };
      const target = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvas: target.canvas as never, canvasContext: target.context as never, viewport }).promise;
      images.push(new Uint8Array(target.canvas.toBuffer("image/png")));
      factory.destroy(target);
      page.cleanup();
    }
    return { images, pages: document.numPages };
  } finally {
    await task.destroy();
  }
}
