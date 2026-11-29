import "server-only";
import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { isConfigured, languageModel, modelChoice } from "./providers";

const choice = modelChoice("chat");

export const CHAT_MODEL_ID = choice.model;
export const chatModel = languageModel(choice);

const anthropicOptions = {
  effort: "medium",
  fallbacks: "default",
  thinking: {
    type: "adaptive",
    blockBinding: { prefixMismatchBehavior: "drop_block" },
  },
} satisfies AnthropicLanguageModelOptions;

export const chatProviderOptions =
  choice.provider === "anthropic" ? { anthropic: anthropicOptions } : undefined;

export function isChatConfigured() {
  return isConfigured(choice.provider);
}
