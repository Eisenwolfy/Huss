import { generateText, Output, type LanguageModel, type ModelMessage } from "ai";
import { DOWN_WAITS_MS, findApiError, isUnreachable, reasonOf } from "@/collector/reason";
import { z } from "zod";

export type Question<T> = {
  label: string;
  schema: z.ZodType<T>;
  instructions: string;
  prompt: string;
};

export type Asker = {
  ask<T>(question: Question<T>): Promise<T>;
  stats: { calls: number; answered: number; failed: number; retries: number; textMode: number };
};

export class RateLimitedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RateLimitedError";
  }
}

export class SpentThinkingError extends Error {
  constructor(tokens: number | undefined) {
    super(
      `the model used its whole answer${tokens ? ` (${tokens} tokens)` : ""} thinking and wrote none of it. Turn its thinking off, or use a model that does not think`,
    );
    this.name = "SpentThinkingError";
  }
}

type Reply = { text: string; reasoningText?: string; finishReason: string; usage: { outputTokens?: number } };

function mustHaveText(reply: Reply) {
  if (reply.text.trim()) return;
  if (reply.reasoningText?.trim() && reply.finishReason === "length") throw new SpentThinkingError(reply.usage.outputTokens);
  throw new Error("the model answered with nothing");
}

export type AskerOptions = {
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  pauseMs?: number;
  backoffMs?: number[];
  downWaitMs?: number[];
  corrections?: number;
  timeoutMs?: number;
  maxOutputTokens?: number;
};

const DEFAULT_BACKOFF = [5_000, 15_000, 45_000, 90_000];
const LONGEST_WAIT_MS = 180_000;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function isRateLimit(error: unknown) {
  const api = findApiError(error);
  if (api?.statusCode === 429) return true;
  return /\b429\b|rate.?limit|too many requests/i.test(`${messageOf(error)} ${api?.responseBody ?? ""}`);
}

function isTransient(error: unknown) {
  const api = findApiError(error);
  if (api?.statusCode && api.statusCode >= 500) return true;
  if (api && api.statusCode === undefined) return true;
  return /timeout|timed out|ECONNRESET|ECONNREFUSED|fetch failed|socket hang up|aborted/i.test(messageOf(error));
}

function isUnsupported(error: unknown) {
  const status = findApiError(error)?.statusCode;
  return status !== undefined && status >= 400 && status < 500 && status !== 429 && status !== 401 && status !== 403;
}

function retryAfterMs(error: unknown): number | undefined {
  const headers = findApiError(error)?.responseHeaders;
  if (!headers) return undefined;
  const seconds = Number(headers["retry-after"]);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  const reset = Number(headers["x-ratelimit-reset"]);
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset - Date.now());
  return undefined;
}

export function extractJson(reply: string): unknown {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/gi, "");
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (inString) {
        if (char === "\\") index += 1;
        else if (char === '"') inString = false;
      } else if (char === '"') {
        inString = true;
      } else if (char === "{") {
        depth += 1;
      } else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          const candidate = text.slice(start, index + 1);
          try {
            return JSON.parse(candidate);
          } catch {
            try {
              return JSON.parse(candidate.replace(/,\s*([}\]])/g, "$1"));
            } catch {
              break;
            }
          }
        }
      }
    }
  }
  throw new Error("the reply has no JSON object");
}

type JsonSchema = {
  type?: string | string[];
  description?: string;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
};

function placeholder(schema: JsonSchema): unknown {
  if (schema.enum) return schema.enum.join(" | ");
  if (schema.anyOf) return placeholder(schema.anyOf.find((option) => option.type !== "null") ?? {});
  const type = Array.isArray(schema.type) ? schema.type.find((entry) => entry !== "null") : schema.type;
  if (type === "object") {
    return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([key, value]) => [key, placeholder(value)]));
  }
  if (type === "array") return [placeholder(schema.items ?? {})];
  if (type === "number" || type === "integer") return 0;
  if (type === "boolean") return false;
  return "";
}

function fieldNotes(schema: JsonSchema, path = ""): string[] {
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  const notes = path && schema.description ? [`- ${path}: ${schema.description}`] : [];
  if (type === "object") {
    for (const [key, value] of Object.entries(schema.properties ?? {})) {
      notes.push(...fieldNotes(value, path ? `${path}.${key}` : key));
    }
  }
  if (type === "array" && schema.items) notes.push(...fieldNotes(schema.items, `${path}[]`).filter((note) => !note.startsWith(`- ${path}[]:`)));
  return notes;
}

export function describeShape(schema: z.ZodType): string {
  const json = z.toJSONSchema(schema) as JsonSchema;
  return `${JSON.stringify(placeholder(json))}\n${fieldNotes(json).join("\n")}`;
}

function problemsOf(error: z.ZodError) {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "(top level)"}: ${issue.message}`)
    .join("; ");
}

export function createAsker(model: LanguageModel, options: AskerOptions = {}): Asker {
  const log = options.log ?? (() => {});
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const backoff = options.backoffMs ?? DEFAULT_BACKOFF;
  const downWaits = options.downWaitMs ?? DOWN_WAITS_MS;
  const corrections = options.corrections ?? 2;
  const stats = { calls: 0, answered: 0, failed: 0, retries: 0, textMode: 0 };

  let structured = true;
  let structuredMisses = 0;
  let exhausted: string | undefined;
  let lastCall = 0;
  let cooling: Promise<void> | undefined;

  async function send(label: string, run: () => Promise<string | object>) {
    if (exhausted) throw new RateLimitedError(exhausted);
    let hiccups = 0;
    let down = 0;
    for (let attempt = 0; ; attempt += 1) {
      if (cooling) await cooling;
      if (exhausted) throw new RateLimitedError(exhausted);
      const wait = (options.pauseMs ?? 0) - (Date.now() - lastCall);
      if (lastCall && wait > 0) await sleep(wait);
      stats.calls += 1;
      try {
        const result = await run();
        lastCall = Date.now();
        return result;
      } catch (error) {
        lastCall = Date.now();
        if (isRateLimit(error)) {
          const delay = retryAfterMs(error) ?? backoff[attempt];
          if (delay === undefined || delay > LONGEST_WAIT_MS || attempt >= backoff.length) {
            exhausted = `rate limited and still refused after ${attempt} retries (${messageOf(error).slice(0, 160)})`;
            throw new RateLimitedError(exhausted);
          }
          stats.retries += 1;
          log(`  ${label}: rate limited, waiting ${Math.round(delay / 1000)}s`);
          const mine = sleep(delay);
          cooling = mine;
          await mine;
          if (cooling === mine) cooling = undefined;
        } else if (isUnreachable(error)) {
          const delay = downWaits[down];
          if (delay === undefined) {
            exhausted = `the model's server could not be reached, and ${down} more tries did not find it (${reasonOf(error, 200)})`;
            throw new RateLimitedError(exhausted);
          }
          down += 1;
          stats.retries += 1;
          log(`  ${label}: ${reasonOf(error, 120)}; waiting ${Math.round(delay / 1000)}s for the server to come back`);
          await sleep(delay);
        } else if (isTransient(error) && hiccups < 1) {
          hiccups += 1;
          stats.retries += 1;
          log(`  ${label}: ${reasonOf(error, 120)}, trying once more`);
          await sleep(2_000);
        } else {
          throw error;
        }
      }
    }
  }

  const settings = () => ({
    model,
    temperature: 0,
    maxRetries: 0,
    maxOutputTokens: options.maxOutputTokens ?? 6_000,
    timeout: options.timeoutMs ?? 240_000,
  });

  async function askStructured<T>(question: Question<T>): Promise<T> {
    const output = await send(question.label, async () => {
      const result = await generateText({
        ...settings(),
        instructions: question.instructions,
        prompt: question.prompt,
        output: Output.object({ schema: question.schema }),
      });
      mustHaveText(result);
      return result.output as object;
    });
    return question.schema.parse(output);
  }

  async function askText<T>(question: Question<T>): Promise<T> {
    stats.textMode += 1;
    const first = `${question.prompt}\n\nAnswer with one JSON object and nothing else, in this shape:\n${describeShape(question.schema)}`;
    let messages: ModelMessage[] = [{ role: "user", content: first }];
    let problem = "";
    for (let attempt = 0; attempt <= corrections; attempt += 1) {
      const reply = (await send(question.label, async () => {
        const result = await generateText({ ...settings(), instructions: question.instructions, messages });
        mustHaveText(result);
        return result.text;
      })) as string;
      try {
        const parsed = question.schema.safeParse(extractJson(reply));
        if (parsed.success) return parsed.data;
        problem = problemsOf(parsed.error);
      } catch (error) {
        problem = messageOf(error);
      }
      if (attempt < corrections) {
        stats.retries += 1;
        log(`  ${question.label}: answer did not fit (${problem.slice(0, 140)}), asking again`);
      }
      messages = [
        { role: "user", content: first },
        { role: "assistant", content: reply.slice(0, 3_000) },
        {
          role: "user",
          content: `That answer cannot be used: ${problem.slice(0, 600)}. Answer again with only the corrected JSON object.`,
        },
      ];
    }
    throw new Error(`no usable answer after ${corrections + 1} tries: ${problem.slice(0, 300)}`);
  }

  return {
    stats,
    async ask<T>(question: Question<T>): Promise<T> {
      try {
        let answer: T;
        if (structured) {
          try {
            answer = await askStructured(question);
          } catch (error) {
            if (error instanceof RateLimitedError || error instanceof SpentThinkingError) throw error;
            if (isUnsupported(error)) {
              structured = false;
              log(`  ${question.label}: this model takes no schema (${reasonOf(error, 120)}); asking in plain text from here on`);
            } else {
              structuredMisses += 1;
              if (structuredMisses >= 3) structured = false;
              log(`  ${question.label}: structured answer failed (${reasonOf(error, 120)}); asking in plain text`);
            }
            answer = await askText(question);
          }
        } else {
          answer = await askText(question);
        }
        stats.answered += 1;
        return answer;
      } catch (error) {
        stats.failed += 1;
        if (!(error instanceof RateLimitedError) && findApiError(error)) throw new Error(reasonOf(error), { cause: error });
        throw error;
      }
    },
  };
}
