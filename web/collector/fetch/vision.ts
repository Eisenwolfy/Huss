import { createHash } from "node:crypto";
import { generateText, type LanguageModel } from "ai";
import { DOWN_WAITS_MS, isUnreachable, reasonOf } from "@/collector/reason";

export const IMAGE_SECTION = "(read from an image by a model)";

export type ImageReader = (image: Uint8Array) => Promise<string | null>;

export type ImageCache = {
  get(hash: string, model: string): Promise<string | null | undefined>;
  set(hash: string, model: string, text: string | null): Promise<void>;
};

const NO_TEXT = "NO_TEXT";
const INSTRUCTIONS = [
  "You copy out the text in an image, exactly as it is written. You are a transcriber, not an assistant.",
  "- Copy every word. Do not summarise, translate, correct spelling, explain or add anything that is not in the image.",
  "- A list: one item per line, each starting with '- '. Read columns top to bottom, the left column first.",
  "- A table: one row per line, cells separated by ' | ', starting and ending with '|'.",
  "- A title or heading in the image: its own line, starting with '### '.",
  "- A word you cannot read: write [unreadable]. Never guess.",
  `- If the image is a photo, a logo, a map or a decoration with no text that informs, answer exactly ${NO_TEXT}.`,
  "Answer with the transcription only.",
].join("\n");

export const MIN_IMAGE_WIDTH = 300;
export const MIN_IMAGE_HEIGHT = 100;
const MAX_SIDE = 2000;
const TALL = 2.5;
const OVERLAP = 0.06;
export const TRANSCRIPTION_LIMIT = 30_000;

export function hashImage(image: Uint8Array) {
  return createHash("sha256").update(image).digest("hex");
}

export function tileRows(width: number, height: number): { top: number; height: number }[] {
  if (height <= width * TALL) return [{ top: 0, height }];
  const tile = Math.round(width * 2);
  const step = Math.round(tile * (1 - OVERLAP));
  const rows: { top: number; height: number }[] = [];
  for (let top = 0; top < height; top += step) {
    rows.push({ top, height: Math.min(tile, height - top) });
    if (top + tile >= height) break;
  }
  return rows;
}

export async function prepareImage(image: Uint8Array): Promise<Uint8Array[] | null> {
  const { default: sharp } = await import("sharp");
  let width: number;
  let height: number;
  try {
    const meta = await sharp(image).metadata();
    width = meta.width ?? 0;
    height = meta.height ?? 0;
  } catch {
    return null;
  }
  if (width < MIN_IMAGE_WIDTH || height < MIN_IMAGE_HEIGHT) return null;
  const parts: Uint8Array[] = [];
  for (const row of tileRows(width, height)) {
    const part = sharp(image)
      .extract({ left: 0, top: row.top, width, height: row.height })
      .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .png();
    parts.push(new Uint8Array(await part.toBuffer()));
  }
  return parts;
}

export function cleanTranscription(raw: string): string | null {
  let text = raw.replace(/\r\n?/g, "\n").trim();
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = /^```[a-z]*\n([\s\S]*?)\n?```$/i.exec(text);
  if (fenced) text = fenced[1].trim();
  if (!text || text.replace(/[\s.`"']/g, "").toUpperCase() === NO_TEXT) return null;
  const lines: string[] = [];
  let repeats = 0;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[^\S\n]+/g, " ").trimEnd();
    const previous = lines[lines.length - 1];
    if (line.trim() && line === previous) {
      repeats += 1;
      if (repeats >= 2) continue;
    } else {
      repeats = 0;
    }
    if (!line.trim() && !previous?.trim()) continue;
    lines.push(/^#{1,6}\s/.test(line) ? `### ${line.replace(/^#+\s*/, "")} ${IMAGE_SECTION}` : line);
  }
  const cleaned = lines.join("\n").trim().slice(0, TRANSCRIPTION_LIMIT);
  return cleaned.replace(/[^\p{L}\p{N}]/gu, "").length >= 12 ? cleaned : null;
}

export function joinParts(parts: string[]): string {
  const out: string[] = [];
  for (const part of parts) {
    const lines = part.split("\n");
    let skip = 0;
    for (let size = Math.min(6, lines.length, out.length); size > 0; size--) {
      if (lines.slice(0, size).every((line, index) => line.trim() === out[out.length - size + index].trim())) {
        skip = size;
        break;
      }
    }
    out.push(...lines.slice(skip));
  }
  return out.join("\n");
}

export function imageSection(name: string, text: string) {
  return `### Image: ${name.replace(/\s+/g, " ").trim().slice(0, 80) || "untitled"} ${IMAGE_SECTION}\n\n${text}`;
}

const REFUSED_FOR_NOW = /\b(?:401|402|403|429)\b|rate.?limit|too many requests|quota|credits?|unauthori[sz]ed|api key/i;

export { reasonOf };

export async function askForText(model: LanguageModel, png: Uint8Array, timeoutMs = 180_000): Promise<string> {
  const answer = await generateText({
    model,
    instructions: INSTRUCTIONS,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Copy out the text in this image." },
          { type: "file", data: png, mediaType: "image/png" },
        ],
      },
    ],
    temperature: 0,
    maxOutputTokens: 8000,
    maxRetries: 1,
    abortSignal: AbortSignal.timeout(timeoutMs),
  });
  return answer.text;
}

const STAYED_GONE = "the model's server could not be reached";

export function createImageReader(options: {
  model: LanguageModel;
  modelName: string;
  cache?: ImageCache;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  downWaitMs?: number[];
}): ImageReader {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const downWaits = options.downWaitMs ?? DOWN_WAITS_MS;
  const transcribe = async (png: Uint8Array) => {
    for (let down = 0; ; down += 1) {
      try {
        return await askForText(options.model, png);
      } catch (error) {
        if (!isUnreachable(error)) throw error;
        const delay = downWaits[down];
        if (delay === undefined) throw new Error(`${STAYED_GONE} (${reasonOf(error)})`, { cause: error });
        options.log?.(`vision model: ${reasonOf(error, 120)}; waiting ${Math.round(delay / 1000)}s for the server to come back`);
        await sleep(delay);
      }
    }
  };

  let stopped: string | undefined;

  return async (image) => {
    const hash = hashImage(image);
    const cached = await options.cache?.get(hash, options.modelName);
    if (cached !== undefined) return cached;
    const parts = await prepareImage(image);
    let text: string | null = null;
    if (parts) {
      if (stopped) throw new Error(stopped);
      const read: string[] = [];
      for (const part of parts) {
        let answer: string;
        try {
          answer = await transcribe(part);
        } catch (error) {
          const why = reasonOf(error);
          if (REFUSED_FOR_NOW.test(why) || why.startsWith(STAYED_GONE)) {
            stopped = `the vision model stopped answering, so no more images were sent in this run (${why})`;
            options.log?.(stopped);
            throw new Error(stopped);
          }
          throw error;
        }
        const cleaned = cleanTranscription(answer);
        if (cleaned) read.push(cleaned);
      }
      text = read.length ? joinParts(read) : null;
    }
    await options.cache?.set(hash, options.modelName, text);
    return text;
  };
}
