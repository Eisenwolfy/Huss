import { plainText } from "@/lib/knowledge/rank";

export const TARGET_MIN = 600;
export const TARGET_MAX = 1400;
const WHOLE_MAX = 2 * TARGET_MAX;
const TAIL = 250;
const STRETCH = 1.2;
const PIECE = 1000;
const LABEL_MAX = 300;

export type Passage = {
  heading: string;
  text: string;
};

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "para"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "table"; rows: string[] };

type Atom = {
  section: number;
  path: string[];
  block: number;
  kind: "para" | "item" | "row";
  text: string;
  size: number;
  introduces?: boolean;
  opens?: number;
  repeat?: string;
  repeated?: boolean;
};

const size = (text: string) => plainText(text).replace(/\s+/g, " ").trim().length;
const LETTER = /\p{L}/u;
const wordCount = (text: string) => plainText(text).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
const INVISIBLE = /[\u200b-\u200d\u2060\ufeff\ue000-\uf8ff]/g;

export function passageKey(text: string): string {
  return plainText(text).replace(/\s+/g, " ").trim().toLowerCase();
}

const HEADING = /^(#{1,6})\s+(\S.*)$/;
const LIST_ITEM = /^\s*(?:[-*•]|\d{1,2}[.)])\s+\S/;
const TABLE_ROW = /^\|.*\|$/;
const TABLE_RULE = /^\|[\s:|-]*\|$/;

function parse(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let attached = false;
  const endPara = () => {
    if (para.length) blocks.push({ kind: "para", text: para.join("\n") });
    para = [];
  };
  for (const raw of text.replace(/\r\n?/g, "\n").replace(INVISIBLE, "").split("\n")) {
    const line = raw.trim();
    if (!line) {
      endPara();
      attached = false;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      endPara();
      const title = plainText(heading[2]).replace(/\s+#+$/, "").replace(/\s+/g, " ").trim();
      if (title) blocks.push({ kind: "heading", level: heading[1].length, text: title });
      attached = false;
      continue;
    }
    if (TABLE_ROW.test(line)) {
      endPara();
      if (TABLE_RULE.test(line)) continue;
      const last = blocks[blocks.length - 1];
      if (last?.kind === "table" && attached) last.rows.push(line);
      else blocks.push({ kind: "table", rows: [line] });
      attached = true;
      continue;
    }
    const indented = /^(\s{2,}|\t)/.test(raw);
    if (LIST_ITEM.test(raw)) {
      endPara();
      const last = blocks[blocks.length - 1];
      const bullet = line.replace(/^[*•]\s+/, "- ");
      if (last?.kind === "list" && indented) {
        last.items[last.items.length - 1] += `\n  ${bullet}`;
      } else if (last?.kind === "list") {
        last.items.push(bullet);
      } else {
        blocks.push({ kind: "list", items: [bullet] });
      }
      attached = true;
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.kind === "list" && attached && indented && !para.length) {
      last.items[last.items.length - 1] += ` ${line}`;
      continue;
    }
    para.push(line);
    attached = false;
  }
  endPara();
  return blocks;
}

const NOISE = new RegExp(
  `^(${[
    "skip to (the )?(main )?content",
    "back to top|top of page|toggle navigation|menu|search|close|home|views?|read more",
    "print( this page)?|share( this( page)?)?( on .*| via .*|:)?|follow us.*",
    "(page )?(last )?(updated|modified|reviewed)( on| at)?:? (?=.*\\d)[\\w ,./-]{0,24}",
    "site ?map|accessibility|contact us|privacy (policy|statement|notice)|terms (of use|and conditions)",
    "cookies?( policy| settings| preferences)?|we use cookies.*|this (web)?site uses cookies.*|accept( all)?( cookies)?",
    "copyright\\b.*|©.*|all rights reserved.*|loading\\W*|javascript (is|must be) .*",
  ].join("|")})$`,
  "i",
);

const LINK = /\[[^\]]*\]\((?:[^()\s]|\([^()\s]*\))*\)/g;
const FILE_LINK = /\.(pdf|docx?|xlsx?|odt|rtf)(\?|#|\)|$)/i;

function isLinkMenu(lines: string[]): boolean {
  let links = 0;
  let words = 0;
  for (const line of lines) {
    const found = line.match(LINK) ?? [];
    if (!found.length || FILE_LINK.test(line)) return false;
    if (/[\p{L}\p{N}]/u.test(line.replace(LINK, ""))) return false;
    links += found.length;
    words += wordCount(line);
  }
  return links >= 3 && words / links <= 3;
}

function isBreadcrumb(text: string): boolean {
  if (text.includes("\n") || /\d/.test(text)) return false;
  const parts = plainText(text).split(/\s+[>›»/]\s+/);
  return parts.length >= 3 && parts.every((part) => wordCount(part) > 0 && wordCount(part) <= 5);
}

function isNoise(block: Block): boolean {
  return block.kind === "para" && (NOISE.test(plainText(block.text).trim()) || isBreadcrumb(block.text));
}

function isLabel(block: Block): boolean {
  if (block.kind !== "para" || block.text.includes("\n")) return false;
  const text = plainText(block.text);
  return wordCount(text) <= 12 && !/\d/.test(text) && !/[.!?:;]$/.test(text);
}

function withoutBoilerplate(blocks: Block[]): Block[] {
  const out: Block[] = [];
  const introduced = () => {
    const before = out[out.length - 1];
    return before?.kind === "heading" || (before?.kind === "para" && /:$/.test(before.text.trim()));
  };
  for (let i = 0; i < blocks.length; ) {
    const block = blocks[i];
    if (isLabel(block)) {
      let end = i;
      while (end < blocks.length && isLabel(blocks[end])) end++;
      const run = blocks.slice(i, end).filter((label) => !isNoise(label));
      if (run.length < 4 || introduced()) out.push(...run);
      i = end;
      continue;
    }
    i++;
    if (block.kind === "para") {
      const text = plainText(block.text).trim();
      if (!LETTER.test(text) && !/[$€£¥฿]\s?\d/.test(text)) continue;
      if (isNoise(block)) continue;
      if (isLinkMenu(block.text.split("\n")) && !introduced()) continue;
    }
    if (block.kind === "list" && isLinkMenu(block.items) && !introduced()) continue;
    out.push(block);
  }
  return out;
}

function splitLong(text: string): string[] {
  const sentences = (text.match(/[\s\S]*?(?:[.!?]["”’')\]]*(?:\s+|$)|\n+|$)/g) ?? []).filter(Boolean);
  const pieces: string[] = [];
  let piece = "";
  const end = () => {
    if (piece.trim()) pieces.push(piece.trim());
    piece = "";
  };
  for (let sentence of sentences) {
    while (sentence.length > TARGET_MAX) {
      end();
      const at = sentence.lastIndexOf(" ", PIECE);
      const cut = at > PIECE / 2 ? at : PIECE;
      pieces.push(sentence.slice(0, cut).trim());
      sentence = sentence.slice(cut);
    }
    if (piece && piece.length + sentence.length > PIECE) end();
    piece += sentence;
  }
  end();
  return pieces;
}

function topLevel(blocks: Block[]): number {
  const levels = blocks.flatMap((block) => (block.kind === "heading" ? [block.level] : []));
  if (!levels.length) return 0;
  for (let level = 1; level <= 6; level++) {
    if (levels.filter((other) => other <= level).length >= 3) return level;
  }
  return Math.max(...levels);
}

function toAtoms(blocks: Block[]): Atom[] {
  const top = topLevel(blocks);
  const atoms: Atom[] = [];
  const stack: { level: number; text: string }[] = [];
  let section = 0;

  blocks.forEach((block, index) => {
    if (block.kind === "heading") {
      while (stack.length && stack[stack.length - 1].level >= block.level) stack.pop();
      stack.push({ level: block.level, text: block.text });
      if (block.level <= top) section++;
      return;
    }
    const path = stack.map((heading) => heading.text);
    const add = (kind: Atom["kind"], text: string, extra: Partial<Atom> = {}) => {
      atoms.push({ section, path, block: index, kind, text, size: size(text), ...extra });
    };
    const addWhole = (kind: Atom["kind"], text: string, limit: number, extra: Partial<Atom> = {}) => {
      if (size(text) <= limit) add(kind, text, extra);
      else for (const piece of splitLong(text)) add(kind, piece, extra);
    };

    const start = atoms.length;
    if (block.kind === "para") {
      const next = blocks[index + 1];
      const leadsIn =
        next?.kind === "list" &&
        size(block.text) <= LABEL_MAX &&
        (/:$/.test(block.text.trim()) || wordCount(block.text) <= 12);
      addWhole("para", block.text, TARGET_MAX, leadsIn ? { introduces: true } : {});
    } else if (block.kind === "list") {
      const before = atoms[atoms.length - 1];
      const repeat = before?.introduces && before.block === index - 1 ? before.text : undefined;
      for (const item of block.items) addWhole("item", item, WHOLE_MAX, { repeat });
    } else {
      const [first, ...rest] = block.rows;
      const header = rest.length > 0 && size(first) <= LABEL_MAX ? first : undefined;
      if (header) add("row", header, { introduces: true });
      for (const row of header ? rest : block.rows) addWhole("row", row, WHOLE_MAX, { repeat: header });
    }
    if (block.kind !== "para" && atoms.length > start) {
      const before = atoms[start - 1];
      const leadIn = before?.introduces && before.block === index - 1 ? before : undefined;
      const all = total(atoms.slice(start));
      atoms[start].opens = all;
      if (leadIn) leadIn.opens = leadIn.size + all;
    }
  });
  return atoms;
}

const samePath = (a: string[], b: string[]) => a.length === b.length && a.every((part, i) => part === b[i]);
const total = (atoms: Atom[]) => atoms.reduce((sum, atom) => sum + atom.size, 0);

function pack(atoms: Atom[]): Atom[][] {
  const groups: Atom[][] = [];
  let current: Atom[] = [];
  let filled = 0;

  const close = () => {
    if (!current.length) return;
    const before = groups[groups.length - 1];
    const own = current.filter((atom) => !atom.repeated);
    if (
      before &&
      before[0].section === current[0].section &&
      samePath(before[before.length - 1].path, current[0].path) &&
      total(own) < TAIL &&
      total(before) + total(own) <= TARGET_MAX * STRETCH
    ) {
      before.push(...own);
    } else {
      groups.push(current);
    }
    current = [];
    filled = 0;
  };

  for (const atom of atoms) {
    const last = current[current.length - 1];
    if (last) {
      const fits = filled + atom.size <= TARGET_MAX;
      const sameSection = atom.section === last.section;
      const together = sameSection && samePath(atom.path, last.path);
      const cutsForNoNeed = filled >= TARGET_MIN && atom.opens !== undefined && filled + atom.opens > TARGET_MAX;
      const stays = together ? fits && !cutsForNoNeed : sameSection && fits && filled < TARGET_MIN;
      if (!stays) {
        const carried: Atom[] = [];
        while (together && current.length && current[current.length - 1].introduces) {
          carried.unshift(current.pop()!);
        }
        close();
        current = carried;
        filled = total(carried);
      }
    }
    if (!current.length && atom.repeat) {
      const opener: Atom = { ...atom, text: atom.repeat, size: size(atom.repeat), introduces: true, repeated: true, opens: undefined };
      current.push(opener);
      filled += opener.size;
    }
    current.push(atom);
    filled += atom.size;
  }
  close();
  return groups;
}

function render(group: Atom[]): Passage {
  let common = group[0].path;
  for (const atom of group) {
    let shared = 0;
    while (shared < common.length && shared < atom.path.length && common[shared] === atom.path[shared]) shared++;
    common = common.slice(0, shared);
  }
  let text = "";
  let before: Atom | undefined;
  for (const atom of group) {
    const below = atom.path.slice(common.length);
    if (below.length && (!before || !samePath(before.path, atom.path))) {
      text += `${text ? "\n\n" : ""}${below.join(" > ")}`;
      before = undefined;
    }
    const close = before && (before.block === atom.block || before.introduces);
    text += `${!text ? "" : close ? "\n" : "\n\n"}${atom.text}`;
    before = atom;
  }
  return { heading: common.join(" > "), text };
}

const NAV_HEADING =
  /^(related( \w+)?|see also|(quick|useful|external|other) links|links|share( \w+)?|follow us|subscriptions?|more (information|on this( topic)?)|navigation|breadcrumbs?|site ?map)$/i;

function saysNothing(passage: Passage): boolean {
  const text = plainText(passage.text);
  if (wordCount(text) < 4 && !/\d/.test(text) && !/[.!?]$/.test(text.trim())) return true;
  const last = passage.heading.split(" > ").pop() ?? "";
  if (passageKey(text) === passageKey(last)) return true;
  const lines = text.split("\n").filter((line) => line.trim());
  const onlyLabels = lines.every((line) => wordCount(line) <= 12 && !/\d/.test(line) && !/[.!?:;]$/.test(line.trim()));
  return NAV_HEADING.test(last) && onlyLabels;
}

export function chunkPage(text: string): Passage[] {
  const atoms = toAtoms(withoutBoilerplate(parse(text)));
  const seen = new Set<string>();
  const passages: Passage[] = [];
  for (const group of pack(atoms)) {
    const passage = render(group);
    const key = passageKey(passage.text);
    if (saysNothing(passage) || seen.has(key)) continue;
    seen.add(key);
    passages.push(passage);
  }
  return passages;
}
