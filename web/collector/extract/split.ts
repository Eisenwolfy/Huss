import { createHash } from "node:crypto";

export type Piece = {
  heading: string;
  text: string;
  hash: string;
};

type Block = { kind: "heading" | "table" | "list" | "paragraph"; lines: string[] };

const isTableRow = (line: string) => /^\s*\|/.test(line);
const isListItem = (line: string) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line);
const isHeading = (line: string) => /^#{1,6}\s/.test(line);
const isTableRule = (line: string) => /^\s*\|[\s|:-]+\|?\s*$/.test(line);

function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let current: Block | undefined;
  const close = () => {
    if (current) blocks.push(current);
    current = undefined;
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      close();
    } else if (isHeading(line)) {
      close();
      blocks.push({ kind: "heading", lines: [line] });
    } else if (isTableRow(line)) {
      if (current?.kind !== "table") close();
      current ??= { kind: "table", lines: [] };
      current.lines.push(line);
    } else if (isListItem(line)) {
      if (current?.kind !== "list") close();
      current ??= { kind: "list", lines: [] };
      current.lines.push(line);
    } else if (current?.kind === "list" && /^\s+/.test(raw)) {
      current.lines[current.lines.length - 1] += `\n${line}`;
    } else {
      if (current?.kind !== "paragraph") close();
      current ??= { kind: "paragraph", lines: [] };
      current.lines.push(line);
    }
  }
  close();
  return blocks;
}

function cutLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("; "), window.lastIndexOf("\n"));
    const space = window.lastIndexOf(" ");
    const cut = sentence > max * 0.4 ? sentence + 1 : space > max * 0.4 ? space : max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

const hashOf = (heading: string, text: string) =>
  createHash("sha256").update(`${heading}\n${text}`).digest("hex").slice(0, 16);

const LEAD_IN_MAX = 400;

type Unit = {
  text: string;
  kind: "heading" | "paragraph" | "row";
  trail: string;
  block: number;
  context: string;
};

function unitsOf(text: string, maxChars: number): Unit[] {
  const units: Unit[] = [];
  const trail: { level: number; title: string }[] = [];
  const trailNow = () => trail.map((entry) => entry.title).join(" > ");
  let previous: Block | undefined;
  let block = 0;
  const room = Math.max(200, maxChars - Math.min(160, Math.round(maxChars / 4)));

  for (const current of blocksOf(text)) {
    block += 1;
    if (current.kind === "heading") {
      const line = current.lines[0];
      const level = /^#+/.exec(line)![0].length;
      while (trail.length && trail[trail.length - 1].level >= level) trail.pop();
      units.push({ text: line, kind: "heading", trail: trailNow(), block, context: "" });
      trail.push({ level, title: line.replace(/^#+\s*/, "").trim() });
    } else if (current.kind === "paragraph") {
      for (const part of cutLong(current.lines.join("\n"), room)) {
        units.push({ text: part, kind: "paragraph", trail: trailNow(), block, context: "" });
        block += 1;
      }
    } else {
      const leadIn =
        previous?.kind === "paragraph" && previous.lines.join("\n").length <= LEAD_IN_MAX
          ? previous.lines.join("\n")
          : "";
      const header: string[] = [];
      if (current.kind === "table" && current.lines.length > 2) {
        header.push(current.lines[0]);
        if (isTableRule(current.lines[1])) header.push(current.lines[1]);
      }
      const context = [leadIn, ...header].filter(Boolean).join("\n");
      const budget = Math.max(200, room - context.length - 20);
      current.lines.forEach((line, index) => {
        for (const part of cutLong(line, budget)) {
          units.push({
            text: part,
            kind: "row",
            trail: trailNow(),
            block,
            context: index < header.length ? "" : context,
          });
        }
      });
    }
    previous = current;
  }
  return units;
}

export function splitText(text: string, maxChars: number): Piece[] {
  const pieces: Piece[] = [];
  let current: Unit[] = [];
  let size = 0;
  let continued = "";

  const flush = () => {
    const carried: Unit[] = [];
    while (current.length && current[current.length - 1].kind === "heading") carried.unshift(current.pop()!);
    if (current.length) {
      let body = continued ? `(continued) ${continued}` : "";
      current.forEach((unit, index) => {
        const joined = index > 0 && current[index - 1].block === unit.block;
        body += (body ? (joined || (index === 0 && continued) ? "\n" : "\n\n") : "") + unit.text;
      });
      if (current.some((unit) => unit.kind !== "heading")) {
        pieces.push({ heading: current[0].trail, text: body, hash: hashOf(current[0].trail, body) });
      }
    }
    current = carried;
    size = carried.reduce((sum, unit) => sum + unit.text.length + 2, 0);
    continued = "";
  };

  let last: Unit | undefined;
  for (const unit of unitsOf(text, maxChars)) {
    const hasContent = current.some((entry) => entry.kind !== "heading");
    if (hasContent && size + unit.text.length + 2 > maxChars) flush();
    if (current.length === 0 && unit.kind === "row" && unit.context && last?.block === unit.block) {
      continued = unit.context;
      size += continued.length + 14;
    }
    current.push(unit);
    size += unit.text.length + 2;
    last = unit;
  }
  flush();
  return pieces;
}
