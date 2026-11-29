import { anthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { wrapLanguageModel, type EmbeddingModel, type LanguageModel } from "ai";

export const PROVIDERS = ["openrouter", "anthropic", "local"] as const;
export type ProviderName = (typeof PROVIDERS)[number];
export type ModelChoice = { provider: ProviderName; model: string };

export function localBaseUrl() {
  const given = (process.env.LOCAL_AI_BASE_URL || "http://localhost:11434/v1").trim().replace(/\/+$/, "");
  try {
    return new URL(given).pathname === "/" ? `${given}/v1` : given;
  } catch {
    return given;
  }
}

const DEFAULT_MODEL: Record<ProviderName, string> = {
  openrouter: "nvidia/nemotron-3-ultra-550b-a55b:free",
  anthropic: "claude-opus-5-5",
  local: "gemma3n:e4b",
};

const isProvider = (value: string | undefined): value is ProviderName =>
  PROVIDERS.includes(value as ProviderName);

export function modelChoice(job: "chat" | "collect"): ModelChoice {
  const chatProvider = isProvider(process.env.AI_PROVIDER) ? process.env.AI_PROVIDER : "openrouter";
  if (job === "chat") {
    return { provider: chatProvider, model: process.env.AI_MODEL || DEFAULT_MODEL[chatProvider] };
  }
  const provider = isProvider(process.env.COLLECT_PROVIDER) ? process.env.COLLECT_PROVIDER : chatProvider;
  const inherited = provider === chatProvider ? process.env.AI_MODEL : undefined;
  return { provider, model: process.env.COLLECT_MODEL || inherited || DEFAULT_MODEL[provider] };
}

function local() {
  return createOpenAICompatible({
    name: "local",
    baseURL: localBaseUrl(),
    apiKey: process.env.LOCAL_AI_API_KEY || "local",
    supportsStructuredOutputs: true,
  });
}

export function languageModel(choice: ModelChoice): LanguageModel {
  switch (choice.provider) {
    case "anthropic":
      return anthropic(choice.model);
    case "local":
      return local().chatModel(choice.model);
    default:
      return createOpenRouter({ apiKey: process.env.OPENROUTER_API_KEY })(choice.model);
  }
}

export function collectorModel(choice: ModelChoice): LanguageModel {
  const model = languageModel(choice);
  if (typeof model === "string") return model;
  if (choice.provider === "anthropic") {
    return wrapLanguageModel({
      model,
      middleware: { specificationVersion: "v4", transformParams: async ({ params }) => ({ ...params, temperature: undefined }) },
    });
  }
  if (choice.provider !== "local" || process.env.COLLECT_THINKING === "on") return model;
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      transformParams: async ({ params }) => ({ ...params, reasoning: params.reasoning ?? "none" }),
    },
  });
}

const DEFAULT_VISION_MODEL: Record<ProviderName, string> = {
  openrouter: "nvidia/nemotron-3.5-super-vl:free",
  anthropic: "claude-haiku-5-5",
  local: "qwen3-vl:8b-instruct",
};

export function visionChoice(): ModelChoice | null {
  const provider = process.env.VISION_PROVIDER;
  if (!isProvider(provider)) return null;
  return { provider, model: process.env.VISION_MODEL || DEFAULT_VISION_MODEL[provider] };
}

export function isConfigured(provider: ProviderName) {
  if (provider === "anthropic") return Boolean(process.env.ANTHROPIC_API_KEY);
  if (provider === "openrouter") return Boolean(process.env.OPENROUTER_API_KEY);
  return true;
}

export function missingKey(provider: ProviderName, variable: string) {
  const key = provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENROUTER_API_KEY";
  return `the provider is ${provider}, and ${key} is not set in .env. Set the key, or put ${variable}=local in .env to use a model on this machine (Ollama, or LOCAL_AI_BASE_URL)`;
}

export type EmbeddingChoice = { provider: "openrouter" | "local"; model: string };

const DEFAULT_EMBEDDING_MODEL = {
  openrouter: "openai/text-embedding-3-small",
  local: "embeddinggemma",
} as const;

export function embeddingChoice(): EmbeddingChoice | null {
  const provider = process.env.EMBED_PROVIDER;
  if (provider !== "openrouter" && provider !== "local") return null;
  return { provider, model: process.env.EMBED_MODEL || DEFAULT_EMBEDDING_MODEL[provider] };
}

export function embeddingModel(choice: EmbeddingChoice): EmbeddingModel {
  if (choice.provider === "local") return local().embeddingModel(choice.model);
  return createOpenAICompatible({
    name: "openrouter",
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY,
  }).embeddingModel(choice.model);
}
