import type { Box } from "@/lib/ai/schemas";
import { loadPdfjs } from "@/collector/fetch/pdf";

export type Line = {
  text: string;
  box: Box;
  blank?: Box;
};

export type Widget = {
  name: string;
  kind: string;
  hint: string;
  box: Box;
};

export type PageLayout = { number: number; lines: Line[]; widgets: Widget[] };
export type FormLayout = { pages: PageLayout[]; pageCount: number; fillable: boolean };

export const FORM_PAGE_LIMIT = 12;
const BLANK = /(?:\.\s?){6,}|…{3,}|_{5,}/;
const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;

const cover = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
};

export async function readLayout(data: Uint8Array, pageLimit = FORM_PAGE_LIMIT): Promise<FormLayout> {
  const { pdfjs } = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(data), verbosity: pdfjs.VerbosityLevel.ERRORS, useSystemFonts: true });
  try {
    const document = await task.promise;
    const pages: PageLayout[] = [];
    for (let number = 1; number <= Math.min(document.numPages, pageLimit); number += 1) {
      const page = await document.getPage(number);
      const view = page.getViewport({ scale: 1 });
      const toBox = (left: number, bottom: number, right: number, top: number): Box => {
        const [x1, y1] = view.convertToViewportPoint(left, bottom);
        const [x2, y2] = view.convertToViewportPoint(right, top);
        return {
          x: round(Math.min(x1, x2) / view.width),
          y: round(Math.min(y1, y2) / view.height),
          width: round(Math.abs(x2 - x1) / view.width),
          height: round(Math.abs(y2 - y1) / view.height),
        };
      };

      const pieces: { text: string; box: Box }[] = [];
      for (const item of (await page.getTextContent()).items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, , , d, x, y] = item.transform as number[];
        const height = item.height || Math.abs(d) || 10;
        pieces.push({ text: item.str, box: toBox(x, y, x + item.width, y + height) });
      }
      pieces.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
      const rows: { text: string; box: Box }[][] = [];
      for (const piece of pieces) {
        const row = rows.at(-1);
        const first = row?.[0];
        if (row && first && Math.abs(first.box.y - piece.box.y) < Math.max(first.box.height, piece.box.height) * 0.6) row.push(piece);
        else rows.push([piece]);
      }
      const lines: Line[] = rows.map((row) => {
        row.sort((a, b) => a.box.x - b.box.x);
        const blanks = row.filter((piece) => BLANK.test(piece.text));
        return {
          text: row.map((piece) => piece.text.trim()).join(" ").replace(/\s+/g, " "),
          box: cover(row.map((piece) => piece.box)),
          ...(blanks.length ? { blank: cover(blanks.map((piece) => piece.box)) } : {}),
        };
      });

      const widgets: Widget[] = [];
      for (const note of await page.getAnnotations()) {
        if (note.subtype !== "Widget" || note.hidden || note.readOnly) continue;
        const [left, bottom, right, top] = note.rect as number[];
        const kind = note.fieldType === "Tx" ? "text" : note.fieldType === "Ch" ? "choice" : note.checkBox ? "checkbox" : note.radioButton ? "radio" : "";
        if (!kind) continue;
        widgets.push({ name: String(note.fieldName ?? ""), kind, hint: String(note.alternativeText ?? ""), box: toBox(left, bottom, right, top) });
      }
      widgets.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
      pages.push({ number, lines, widgets });
      page.cleanup();
    }
    return { pages, pageCount: document.numPages, fillable: pages.reduce((sum, page) => sum + page.widgets.length, 0) > 3 };
  } finally {
    await task.destroy();
  }
}

export function placeBox(line: Line, where: "blank" | "right" | "below"): Box {
  const { box } = line;
  if (where === "blank" && line.blank) return { ...line.blank, y: round(line.blank.y - box.height * 0.25), height: round(box.height * 1.5) };
  if (where === "below") return { x: box.x, y: round(box.y + box.height * 1.2), width: round(Math.max(box.width, 0.9 - box.x)), height: round(box.height * 1.8) };
  const start = Math.min(0.9, box.x + box.width + 0.01);
  return { x: round(start), y: round(box.y - box.height * 0.2), width: round(Math.max(0.05, 0.95 - start)), height: round(box.height * 1.4) };
}
