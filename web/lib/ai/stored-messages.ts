import type { HusUIMessage } from "./tools";

type StoredPart = { type?: string; state?: string; input?: unknown; [key: string]: unknown };

export function upgradeStoredMessages(stored: unknown): HusUIMessage[] {
  if (!Array.isArray(stored)) return [];
  return stored.map((message: { parts?: StoredPart[] }) => ({
    ...message,
    parts: (message.parts ?? []).flatMap((part): StoredPart[] => {
      if (part.type === "tool-searchVisaKnowledge") return [upgradeSearch(part)];
      if (part.type !== "tool-proposeEmail") return [part];
      if (!part.input || part.state === "input-streaming" || part.state === "output-error") {
        return [];
      }
      return [
        {
          type: "tool-draftEmail",
          toolCallId: part.toolCallId,
          state: "output-available",
          input: part.input,
          output: { shown: true },
        },
      ];
    }),
  })) as unknown as HusUIMessage[];
}

type OldSearch = { destination?: string; found?: boolean; note?: string; passages?: unknown[]; sources?: unknown[] };

function upgradeSearch(part: StoredPart): StoredPart {
  const input = part.input as ({ destination?: string } & Record<string, unknown>) | undefined;
  const output = part.output as OldSearch | undefined;
  const upgraded = { ...part };
  if (input && typeof input.destination === "string") {
    const { destination, ...rest } = input;
    upgraded.input = { ...rest, destinations: [destination] };
  }
  if (output && typeof output.destination === "string") {
    upgraded.output = {
      found: Boolean(output.found),
      note: output.note ?? "",
      results: [
        {
          destination: output.destination,
          found: Boolean(output.found),
          note: output.note ?? "",
          passages: output.passages ?? [],
        },
      ],
      sources: output.sources ?? [],
    };
  }
  return upgraded;
}
