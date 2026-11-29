import {
  TypeValidationError,
  convertToModelMessages,
  createIdGenerator,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  validateUIMessages,
} from "ai";
import { z } from "zod";
import { buildInstructions } from "@/lib/ai/instructions";
import { chatModel, chatProviderOptions, isChatConfigured } from "@/lib/ai/model";
import { messageMetadataSchema } from "@/lib/ai/schemas";
import { tools, type HusUIMessage } from "@/lib/ai/tools";
import { getCurrentUser } from "@/lib/auth/dal";
import { listFormsFor } from "@/lib/forms/registry";
import { applyingFor } from "@/lib/visa/applying";
import { profileNote, progressNote } from "@/lib/ai/plan";
import { currentTraveller, getJourney, progressOf, rememberTraveller, saveJourneyMessages, travellerOf } from "@/lib/journeys";
import { describeTraveller } from "@/lib/visa/profile-words";

export const maxDuration = 300;

const requestSchema = z.object({
  id: z.string(),
  messages: z.array(z.unknown()).min(1).max(500),
});

function jsonError(status: number, error: string) {
  return Response.json({ error }, { status });
}

function describeRejection(error: TypeValidationError) {
  const { field, entityName, entityId } = error.context ?? {};
  const where =
    [field, entityName, entityId && `id ${entityId}`].filter(Boolean).join(", ") ||
    "message list";
  const why = error.cause instanceof Error ? error.cause.message : String(error.cause);
  const value = JSON.stringify(error.value) ?? "undefined";
  const shown = value.length > 500 ? `${value.slice(0, 500)}… (${value.length} characters)` : value;
  return `At: ${where}\nWhy: ${why}\nValue: ${shown}`;
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return jsonError(401, "Sign in to continue.");

  const body = requestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return jsonError(400, "Invalid request.");

  const journey = await getJourney(user.id, body.data.id);
  if (!journey) return jsonError(404, "Trip not found.");

  if (!isChatConfigured()) {
    return jsonError(503, "The assistant isn't configured yet.");
  }

  let messages: HusUIMessage[];
  try {
    messages = await validateUIMessages<HusUIMessage>({
      messages: body.data.messages,
      tools,
      metadataSchema: messageMetadataSchema,
    });
  } catch (error) {
    if (error instanceof TypeValidationError) {
      console.error(
        `[chat] Rejected the messages of trip ${journey.id}. ${describeRejection(error)}`,
      );
      return jsonError(400, "Invalid messages.");
    }
    throw error;
  }

  const shownPlan = messages
    .flatMap((message) => message.parts)
    .findLast((part) => part.type === "tool-presentPlan" && part.state === "output-available");
  const traveller = await currentTraveller(user.id, journey);
  const today = new Date().toISOString().slice(0, 10);
  const changed = profileNote(describeTraveller(travellerOf(journey), today), describeTraveller(traveller, today));
  if (changed) await rememberTraveller(user.id, journey.id, traveller);
  const note = [
    `A note from the app, not typed by the person: today is ${today}.`,
    changed,
    progressNote(
      progressOf(journey),
      shownPlan?.type === "tool-presentPlan" && shownPlan.state === "output-available" ? (shownPlan.output.plan ?? shownPlan.input) : undefined,
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
  const toolContext = { userId: user.id, journeyId: journey.id };
  const tripContext = { destinations: journey.destinations, residence: traveller.residence };
  const result = streamText({
    model: chatModel,
    instructions: buildInstructions({
      userName: user.name,
      userEmail: user.email,
      traveller,
      destinations: journey.destinations,
      forms: await listFormsFor(journey.destinations, traveller.residence),
      applying: await applyingFor(journey.destinations),
    }),
    messages: [
      ...(await convertToModelMessages(messages, {
        tools,
        ignoreIncompleteToolCalls: true,
      })),
      ...(note ? [{ role: "user" as const, content: note }] : []),
    ],
    tools,
    toolsContext: {
      lookupVisaRules: toolContext,
      saveTravellerFacts: toolContext,
      openFormGuide: tripContext,
      presentPlan: tripContext,
      offerDownloads: tripContext,
      searchVisaKnowledge: toolContext,
      listVisaSources: toolContext,
    },
    stopWhen: isStepCount(10),
    maxOutputTokens: 16_000,
    providerOptions: chatProviderOptions,
  });

  result.consumeStream();

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      generateMessageId: createIdGenerator({ prefix: "msg", size: 16 }),
      onEnd: async ({ messages: finished }) => {
        const kept = finished.filter(
          (message) => message.role !== "assistant" || message.parts.length > 0,
        );
        await saveJourneyMessages(user.id, journey.id, kept);
      },
    }),
  });
}
