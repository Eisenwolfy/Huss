import { readFileSync } from "node:fs";
import { embed, generateText, type EmbeddingModel, type LanguageModel } from "ai";
import type { StageOptions, StageResult } from "@/collector/context";
import { askForText, cleanTranscription, reasonOf } from "@/collector/fetch/vision";

const PICTURE_WORDS = ["Albania", "30", "Mongolia", "45", "90"];

export type CheckDeps = {
  collect?: { name: string; model: LanguageModel } | { name: string; problem: string };
  vision?: { name: string; model: LanguageModel } | { name: string; problem: string } | null;
  embedding?: { name: string; model: EmbeddingModel } | null;
  browser?: string | null;
  office?: string | null;
  picture?: Uint8Array;
  timeoutMs?: number;
};

const seconds = (since: number) => `${((Date.now() - since) / 1000).toFixed(1)} s`;
const shown = (text: string) => JSON.stringify(text.replace(/\s+/g, " ").trim().slice(0, 160));

async function fromEnvironment(): Promise<Required<Omit<CheckDeps, "picture" | "timeoutMs">>> {
  const providers = await import("@/lib/ai/providers");
  const where = (provider: string) => (provider === "local" ? ` at ${providers.localBaseUrl()}` : "");
  const pick = (choice: { provider: "openrouter" | "anthropic" | "local"; model: string }, variable: string) => {
    const name = `${choice.provider} ${choice.model}${where(choice.provider)}`;
    return providers.isConfigured(choice.provider)
      ? { name, model: providers.collectorModel(choice) }
      : { name, problem: providers.missingKey(choice.provider, variable) };
  };
  const vision = providers.visionChoice();
  const embedding = providers.embeddingChoice();
  const { findBrowser } = await import("@/collector/fetch/transports");
  return {
    collect: pick(providers.modelChoice("collect"), "COLLECT_PROVIDER"),
    vision: vision ? pick(vision, "VISION_PROVIDER") : null,
    embedding: embedding
      ? { name: `${embedding.provider} ${embedding.model}${where(embedding.provider)}`, model: providers.embeddingModel(embedding) }
      : null,
    browser: findBrowser(),
    office: findBrowser(["soffice", "libreoffice"]),
  };
}

export async function runCheck(options: StageOptions, deps: CheckDeps = {}): Promise<StageResult> {
  const needed = deps.collect === undefined || deps.vision === undefined || deps.embedding === undefined || deps.browser === undefined || deps.office === undefined;
  const found = needed ? await fromEnvironment() : undefined;
  const collect = deps.collect ?? found!.collect;
  const vision = deps.vision === undefined ? found!.vision : deps.vision;
  const embedding = deps.embedding === undefined ? found!.embedding : deps.embedding;
  const browser = deps.browser === undefined ? found!.browser : deps.browser;
  const office = deps.office === undefined ? found!.office : deps.office;
  const timeoutMs = deps.timeoutMs ?? 180_000;
  const summary: string[] = [];
  const problems: string[] = [];
  const say = (ok: boolean, line: string) => {
    options.log(`${ok ? "ok    " : "FAILED"} ${line}`);
    (ok ? summary : problems).push(line);
  };

  if ("problem" in collect) {
    say(false, `Extraction model ${collect.name}: ${collect.problem}.`);
  } else {
    const started = Date.now();
    try {
      const { text } = await generateText({
        model: collect.model,
        prompt: "What is the capital of Japan? Answer with the name of the city only.",
        temperature: 0,
        maxOutputTokens: 400,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
      if (/tokyo/i.test(text)) say(true, `Extraction model ${collect.name}: answered in ${seconds(started)}.`);
      else say(false, `Extraction model ${collect.name}: asked for the capital of Japan, it wrote ${shown(text) || "nothing"}.`);
    } catch (error) {
      say(false, `Extraction model ${collect.name}: no answer after ${seconds(started)}. ${reasonOf(error)}`);
    }
  }

  if (!vision) {
    summary.push("Vision model: none set (VISION_PROVIDER). Images and scanned PDFs are not read.");
  } else if ("problem" in vision) {
    say(false, `Vision model ${vision.name}: ${vision.problem}.`);
  } else {
    const started = Date.now();
    try {
      const picture = deps.picture ?? new Uint8Array(readFileSync(new URL("./fetch/check-image.png", import.meta.url)));
      const raw = await askForText(vision.model, picture, timeoutMs);
      const text = cleanTranscription(raw) ?? "";
      const missing = PICTURE_WORDS.filter((word) => !text.toLowerCase().includes(word.toLowerCase()));
      if (!missing.length) {
        say(true, `Vision model ${vision.name}: read the test picture in ${seconds(started)}.`);
      } else if (!raw.trim()) {
        say(false, `Vision model ${vision.name}: answered with nothing in ${seconds(started)}. It may not accept images, or may spend its whole answer thinking.`);
      } else {
        say(
          false,
          `Vision model ${vision.name}: did not read the test picture (missing ${missing.join(", ")}). It wrote ${shown(raw)}. A model that cannot see images answers like this: check that the model named is a vision model.`,
        );
      }
    } catch (error) {
      say(false, `Vision model ${vision.name}: no answer after ${seconds(started)}. ${reasonOf(error)}`);
    }
  }

  if (!embedding) {
    summary.push("Embedding model: none set (EMBED_PROVIDER). Search ranks by words.");
  } else {
    const started = Date.now();
    try {
      const { embedding: vector } = await embed({
        model: embedding.model,
        value: "visa on arrival fee",
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(timeoutMs),
      });
      if (vector.length) say(true, `Embedding model ${embedding.name}: ${vector.length} numbers per passage, in ${seconds(started)}.`);
      else say(false, `Embedding model ${embedding.name}: gave an empty vector.`);
    } catch (error) {
      say(false, `Embedding model ${embedding.name}: no answer after ${seconds(started)}. ${reasonOf(error)}`);
    }
  }

  if (browser) summary.push(`Browser: ${browser}.`);
  else {
    say(
      false,
      "Browser: no Chromium on this machine (looked for chromium, chromium-browser, google-chrome on PATH). Pages that need scripts or refuse a plain request are not read; they keep the text of an earlier fetch.",
    );
  }
  if (office) summary.push(`LibreOffice: ${office}.`);
  else {
    say(
      false,
      "LibreOffice: not on this machine (looked for soffice, libreoffice on PATH). Word and Excel files are not read; they keep the text of an earlier fetch.",
    );
  }
  return { summary, problems };
}
