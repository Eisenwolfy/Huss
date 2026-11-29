"use client";

import Link from "next/link";
import { BookOpenTextIcon, SearchCheckIcon, TriangleAlertIcon, UserRoundCheckIcon } from "lucide-react";
import type { Answers, FormGuide, TripProgress, VisaLookup } from "@/lib/ai/schemas";
import type { HusUIMessage } from "@/lib/ai/tools";
import { countryFlag, countryName } from "@/lib/countries";
import { RequirementBadge } from "@/components/map/country-card";
import { Globe } from "@/components/shell/globe";
import { DownloadsCard } from "@/components/tools/downloads-card";
import { EmailDraftCard } from "@/components/tools/email-draft-card";
import { FormGuideCard } from "@/components/tools/form-guide-card";
import { PlanNote } from "@/components/tools/plan-card";
import { QuestionsCard } from "@/components/tools/questions-card";
import { Markdown } from "./markdown";
import { isReading, SourcesUsed } from "./sources-used";

export type ChatHandlers = {
  onAnswerQuestions: (toolCallId: string, answers: Answers) => void;
  onEmailSent: (email: { to: string; subject: string }) => void;
  onOpenGuide: (guide: FormGuide) => void;
  onOpenPlan: () => void;
};

type Part = HusUIMessage["parts"][number];

export function MessageList({
  messages,
  busy,
  currentPlanCallId,
  planPinned = false,
  progress,
  handlers,
}: {
  messages: readonly HusUIMessage[];
  busy: boolean;
  currentPlanCallId?: string;
  planPinned?: boolean;
  progress?: TripProgress;
  handlers: ChatHandlers;
}) {
  const last = messages.at(-1);
  const waiting = busy && (last?.role !== "assistant" || !isWriting(last));
  const shown = messages.filter((message) => !message.metadata?.kickoff);

  return (
    <ol aria-label="Conversation" className="flex flex-col gap-7">
      {shown.map((message) => {
        const isLast = message === last;
        return (
          <li key={message.id} className="hus-rise">
            {message.role === "user" ? (
              <UserMessage message={message} />
            ) : (
              <div className="flex items-start gap-3">
                <Globe className="mt-1 size-9" />
                <div className="flex min-w-0 flex-1 flex-col gap-4">
                  <span className="sr-only">Huss: </span>
                  {withSources(withoutRepeats(message.parts)).map((item, partIndex) =>
                    item.kind === "sources" ? (
                      <SourcesUsed key={`sources-${partIndex}`} parts={item.parts} />
                    ) : (
                      <AssistantPart
                        key={"toolCallId" in item.part ? item.part.toolCallId : partIndex}
                        part={item.part}
                        open={isLast && !busy}
                        busy={busy}
                        currentPlanCallId={currentPlanCallId}
                        planPinned={planPinned}
                        progress={progress}
                        handlers={handlers}
                      />
                    ),
                  )}
                </div>
              </div>
            )}
          </li>
        );
      })}
      {waiting ? (
        <li className="flex items-center gap-3">
          <Globe className="size-9" />
          <p role="status" className="flex items-center gap-2 text-sm font-bold text-(--ui-muted-foreground)">
            <span aria-hidden="true" className="flex gap-1">
              <span className="size-2 animate-bounce rounded-full bg-(--hus-accent-bright) [animation-delay:-0.3s]" />
              <span className="size-2 animate-bounce rounded-full bg-(--hus-accent-bright) [animation-delay:-0.15s]" />
              <span className="size-2 animate-bounce rounded-full bg-(--hus-accent-bright)" />
            </span>
            {shown.length === 0 ? "Huss is getting your trip ready…" : "Huss is thinking…"}
          </p>
        </li>
      ) : null}
    </ol>
  );
}

function isWriting(message: HusUIMessage) {
  const part = message.parts.at(-1);
  if (!part) return false;
  if (part.type === "text") return part.text.trim() !== "";
  return part.type.startsWith("tool-") && "state" in part && part.state === "input-streaming";
}

function UserMessage({ message }: { message: HusUIMessage }) {
  const text = message.parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] rounded-3xl rounded-ee-lg border-2 border-(--hus-accent-bright) bg-(--hus-accent-surface) px-4 py-2.5 font-bold whitespace-pre-wrap">
        <span className="sr-only">You: </span>
        {text}
      </p>
    </div>
  );
}

function AssistantPart({
  part,
  open,
  busy,
  currentPlanCallId,
  planPinned,
  progress,
  handlers,
}: {
  part: Part;
  open: boolean;
  busy: boolean;
  currentPlanCallId?: string;
  planPinned: boolean;
  progress?: TripProgress;
  handlers: ChatHandlers;
}) {
  switch (part.type) {
    case "text":
      return part.text.trim() ? <Markdown>{part.text}</Markdown> : null;

    case "tool-lookupVisaRules": {
      if (part.state === "output-error") {
        return <ToolError text="The visa rules could not be looked up." />;
      }
      if (part.state !== "output-available") {
        return part.input?.destination ? (
          <Lookup destination={part.input.destination} />
        ) : null;
      }
      return <Lookup destination={part.output.destination} result={part.output} />;
    }

    case "tool-searchVisaKnowledge": {
      if (part.state === "output-error") {
        return <ToolError text="The stored official pages could not be searched." />;
      }
      if (part.state !== "output-available") return <Reading>Reading the official pages…</Reading>;
      const { found, results, sources } = part.output;
      const empty = results.filter((result) => !result.found).map((result) => result.destination);
      return (
        <Reading>
          {found
            ? `Read ${sources.length} official ${sources.length === 1 ? "page" : "pages"}${readAbout(results)}`
            : "Searched the official pages: nothing more on that"}
          {found && empty.length > 0 ? (
            <span className="font-normal text-(--ui-muted-foreground)">
              nothing on this for {empty.map(countryName).join(", ")}
            </span>
          ) : null}
        </Reading>
      );
    }

    case "tool-listVisaSources": {
      if (part.state === "output-error") {
        return <ToolError text="What Huss has stored could not be listed." />;
      }
      if (part.state !== "output-available") return <Reading>Checking what Huss has…</Reading>;
      const pages = part.output.countries.reduce((sum, country) => sum + country.pages.length, 0);
      return (
        <Reading>
          {pages > 0
            ? `Huss has ${pages} official ${pages === 1 ? "page" : "pages"} on ${part.output.countries.map((country) => countryName(country.destination)).join(", ")}`
            : `Huss has no official pages on ${part.output.countries.map((country) => countryName(country.destination)).join(", ")}`}
        </Reading>
      );
    }

    case "tool-readVisaSource": {
      if (part.state === "output-error") return <ToolError text="That page could not be read." />;
      if (part.state !== "output-available") return <Reading>Reading on…</Reading>;
      const [source] = part.output.sources;
      return <Reading>{source ? `Read more of “${source.title}”` : "That page is not stored"}</Reading>;
    }

    case "tool-openSourceLink": {
      if (part.state === "output-error") return <ToolError text="That link could not be opened." />;
      if (part.state !== "output-available") return <Reading>Opening a link from the official pages…</Reading>;
      const [source] = part.output.sources;
      return <Reading>{part.output.opened && source ? `Opened “${source.title}”` : "That link could not be opened"}</Reading>;
    }

    case "tool-offerDownloads": {
      if (part.state === "output-error") return <ToolError text="Those files could not be shown." />;
      if (part.state !== "output-available") return <Reading>Getting the files…</Reading>;
      return <DownloadsCard files={part.output.files} />;
    }

    case "tool-saveTravellerFacts": {
      if (part.state === "output-error") return <ToolError text="That could not be saved to your profile." />;
      if (part.state !== "output-available") return null;
      return (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 self-start rounded-2xl bg-(--ui-muted) px-3 py-1.5 text-sm font-bold">
          <UserRoundCheckIcon aria-hidden="true" className="size-4 shrink-0 text-(--hus-accent)" />
          {part.output.saved ? "Saved to your profile" : "Not saved to your profile"}
          <Link href="/profile" className="font-normal text-(--hus-accent) underline underline-offset-2">
            See your profile
          </Link>
        </p>
      );
    }

    case "tool-presentPlan": {
      if (part.state === "output-error") return <ToolError text="The plan could not be shown. Ask Huss to show it again." />;
      if (!part.input) return null;
      return (
        <PlanNote
          plan={part.input}
          streaming={part.state === "input-streaming"}
          current={part.toolCallId === currentPlanCallId}
          pinned={planPinned}
          progress={progress}
          onOpen={handlers.onOpenPlan}
        />
      );
    }

    case "tool-askQuestions": {
      if (part.state === "output-error") return <ToolError text="The questions could not be shown. Ask Huss to try again." />;
      const answered = part.state === "output-available";
      return (
        <QuestionsCard
          questions={part.input?.questions ?? []}
          streaming={part.state === "input-streaming"}
          answers={answered ? part.output : undefined}
          skipped={!answered && part.state !== "input-streaming" && !open}
          onAnswer={(answers) => handlers.onAnswerQuestions(part.toolCallId, answers)}
        />
      );
    }

    case "tool-draftEmail": {
      if (part.state === "output-error") return <ToolError text="The draft could not be shown. Ask Huss to write it again." />;
      if (!part.input) return null;
      return (
        <EmailDraftCard
          draft={part.input}
          streaming={part.state === "input-streaming"}
          onSent={busy ? undefined : handlers.onEmailSent}
        />
      );
    }

    case "tool-openFormGuide": {
      if (part.state === "output-error") {
        return <ToolError text="That form could not be opened." />;
      }
      if (part.state !== "output-available") {
        return (
          <p role="status" className="text-sm font-bold text-(--ui-muted-foreground)">
            Opening the form…
          </p>
        );
      }
      const guide = part.output;
      return <FormGuideCard guide={guide} onOpen={() => handlers.onOpenGuide(guide)} />;
    }

    default:
      return null;
  }
}

function Lookup({ destination, result }: { destination: string; result?: VisaLookup }) {
  return (
    <p className="flex flex-wrap items-center gap-2 self-start rounded-full bg-(--ui-muted) px-3 py-1.5 text-sm font-bold">
      <SearchCheckIcon aria-hidden="true" className="size-4 text-(--hus-accent)" />
      {!result ? (
        <>Checking the rules for {countryName(destination)}…</>
      ) : result.covered ? (
        <>
          Checked {countryFlag(destination)} {countryName(destination)}
          <RequirementBadge requirement={result.requirement} />
        </>
      ) : (
        <>
          {countryFlag(destination)} {countryName(destination)} isn&apos;t in our data yet
        </>
      )}
    </p>
  );
}

function withSources(parts: readonly Part[]): ({ kind: "part"; part: Part } | { kind: "sources"; parts: Part[] })[] {
  const reading = parts.filter((part) => isReading(part) && !("state" in part && part.state === "output-error"));
  const items: ({ kind: "part"; part: Part } | { kind: "sources"; parts: Part[] })[] = [];
  let placed = false;
  for (const part of parts) {
    if (reading.includes(part)) {
      if (!placed) items.push({ kind: "sources", parts: reading });
      placed = true;
    } else {
      items.push({ kind: "part", part });
    }
  }
  return items;
}

function readAbout(results: readonly { destination: string; found: boolean }[]) {
  const places = [...new Set(results.filter((result) => result.found).map((result) => result.destination))];
  return places.length > 0 && places.length <= 3 ? ` on ${places.map(countryName).join(", ")}` : "";
}

function withoutRepeats(parts: HusUIMessage["parts"]) {
  const seen = new Set<string>();
  return parts.filter((part, index) => {
    if (!part.type.startsWith("tool-") || !("state" in part)) return true;
    if (part.state === "output-error") {
      return !parts.slice(index + 1).some((later) => later.type === part.type && "state" in later && later.state !== "output-error");
    }
    if (part.state !== "output-available") return true;
    if (part.type === "tool-searchVisaKnowledge" && !part.output.found) {
      if (parts.some((other) => other.type === "tool-searchVisaKnowledge" && other.state === "output-available" && other.output.found)) return false;
    }
    let key: string;
    if (part.type === "tool-lookupVisaRules") {
      key = `${part.type}:${part.output.destination}:${part.output.covered ? part.output.requirement : "none"}`;
    } else if (part.type === "tool-searchVisaKnowledge") {
      const empty = part.output.results.filter((result) => !result.found).map((result) => result.destination);
      key = `${part.type}:${part.output.found}:${part.output.sources.length}:${readAbout(part.output.results)}:${empty.join(",")}`;
    } else if (part.type === "tool-readVisaSource" || part.type === "tool-openSourceLink") {
      const sources = part.output.sources.map((source) => source.id).sort().join(",");
      key = `${part.type}:${sources}:${"opened" in part.output ? part.output.opened : ""}`;
    } else {
      return true;
    }
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function Reading({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 self-start rounded-2xl bg-(--ui-muted) px-3 py-1.5 text-sm font-bold">
      <BookOpenTextIcon aria-hidden="true" className="size-4 shrink-0 text-(--hus-accent)" />
      {children}
    </p>
  );
}

function ToolError({ text }: { text: string }) {
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-2xl bg-(--hus-danger-surface) p-4 text-sm text-(--ui-destructive)"
    >
      <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {text}
    </p>
  );
}
