"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithToolCalls,
} from "ai";
import { ArrowLeftIcon, ListChecksIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@ui-sdk/react/drawer";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";
import {
  KICKOFF_TEXT,
  sourceSchema,
  taskKey,
  type FormGuide as FormGuideData,
  type Source,
  type TripProgress,
} from "@/lib/ai/schemas";
import type { ExpiryFact } from "@/app/actions/profile";
import type { HusUIMessage } from "@/lib/ai/tools";
import type { TravellerProfile } from "@/lib/visa/profile";
import { FormGuide } from "@/components/document/form-guide";
import { Globe } from "@/components/shell/globe";
import { RouteLine } from "@/components/shell/route-line";
import { SourcesProvider } from "@/components/sources/sources";
import { NextUp, PlanCard, planProgress, type PlanActions, type SavedDate } from "@/components/tools/plan-card";
import { Composer } from "./composer";
import { MessageList, type ChatHandlers } from "./message-list";

type JourneySummary = { id: string; nationality: string; destinations: string[] };

export function Workspace({
  journey,
  initialMessages,
  initialProgress = {},
  tickTask,
  loadFormGuide,
  traveller,
  rememberExpiry,
}: {
  journey: JourneySummary;
  initialMessages: HusUIMessage[];
  initialProgress?: TripProgress;
  tickTask?: (input: { journeyId: string; key: string; done: { title: string; value?: string } | null }) => Promise<void>;
  loadFormGuide?: (id: string) => Promise<FormGuideData | null>;
  traveller?: TravellerProfile;
  rememberExpiry?: (fact: ExpiryFact) => Promise<boolean>;
}) {
  const [transport] = useState(() => new DefaultChatTransport({ api: "/api/chat" }));
  const { messages, sendMessage, addToolOutput, status, stop, error, regenerate } =
    useChat<HusUIMessage>({
      id: journey.id,
      messages: initialMessages,
      transport,
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    });

  const kickedOff = useRef(false);
  const messageCount = useRef(messages.length);
  useEffect(() => {
    messageCount.current = messages.length;
  });
  useEffect(() => {
    // a timer the cleanup cancels, so React's double mount in dev doesn't send the kickoff twice
    const timer = setTimeout(() => {
      if (kickedOff.current || messageCount.current > 0) return;
      kickedOff.current = true;
      void sendMessage({ text: KICKOFF_TEXT, metadata: { kickoff: true } });
    }, 0);
    return () => clearTimeout(timer);
  }, [sendMessage]);

  const busy = status === "submitted" || status === "streaming";
  const [stoppedId, setStoppedId] = useState<string | null>(null);
  const wasStopped = !busy && !error && stoppedId !== null && messages.at(-1)?.id === stoppedId && messages.at(-1)?.role === "assistant";
  const unanswered = !busy && !error && messages.at(-1)?.role === "user";
  const plan = findCurrentPlan(messages);
  const latestGuide = findLatestGuide(messages);
  const sources = useMemo(() => collectSources(messages), [messages]);

  const [guide, setGuide] = useState<FormGuideData | null>(null);
  const [seenGuideCall, setSeenGuideCall] = useState(latestGuide?.toolCallId);
  const [narrowView, setNarrowView] = useState<"chat" | "form">("chat");
  const [planOpen, setPlanOpen] = useState(false);

  if (latestGuide && latestGuide.toolCallId !== seenGuideCall) {
    setSeenGuideCall(latestGuide.toolCallId);
    setGuide(latestGuide.guide);
    setNarrowView("form");
  }

  const handlers: ChatHandlers = {
    onAnswerQuestions: (toolCallId, answers) =>
      void addToolOutput({ tool: "askQuestions", toolCallId, output: answers }),
    onEmailSent: (email) =>
      void sendMessage({
        text: `I've sent the email${email.to ? ` to ${email.to}` : ""}: "${email.subject}"`,
      }),
    onOpenGuide: (opened) => {
      setGuide(opened);
      setNarrowView("form");
    },
    onOpenPlan: () => setPlanOpen(true),
  };
  const say = (text: string) => {
    setPlanOpen(false);
    void sendMessage({ text });
  };
  const [progress, setProgress] = useState(initialProgress);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const [givenDates, setGivenDates] = useState<Record<string, string>>({});
  const dateKey = (saves: SavedDate) =>
    saves.fact === "passport_expiry" ? `passport:${saves.passport}` : `document:${saves.issuer}:${saves.kind}`;
  const planActions: PlanActions = {
    knownDate: (saves) =>
      givenDates[dateKey(saves)] ??
      (saves.fact === "passport_expiry"
        ? traveller?.passportDetails?.[saves.passport ?? ""]?.validUntil
        : traveller?.held?.find((document) => document.issuer === saves.issuer && document.kind === saves.kind)?.validUntil),
    onDateGiven: (saves, date) => {
      setGivenDates((current) => ({ ...current, [dateKey(saves)]: date }));
      const fact: ExpiryFact | null =
        saves.fact === "passport_expiry" && saves.passport
          ? { fact: "passport_expiry", passport: saves.passport, date }
          : saves.fact === "document_expiry" && saves.issuer && saves.kind
            ? { fact: "document_expiry", issuer: saves.issuer, kind: saves.kind, date }
            : null;
      if (fact) void rememberExpiry?.(fact).catch(() => false);
    },
    progress,
    today,
    onStepDone: (step) => planActions.onTick(step.id, { id: "", title: step.title }, true),
    onTick: (stepId, task, done, value) => {
      const key = taskKey(stepId, task.id);
      const entry = done ? { title: task.title, ...(value ? { value } : {}) } : null;
      const before = progress[key];
      const put = (value: TripProgress[string] | null | undefined) =>
        setProgress((current) => {
          const next = { ...current };
          if (value) next[key] = value;
          else delete next[key];
          return next;
        });
      put(entry);
      tickTask?.({ journeyId: journey.id, key, done: entry }).catch(() => put(before));
    },
    onOpenForm: (formId) => {
      setPlanOpen(false);
      void (async () => {
        const opened = await loadFormGuide?.(formId).catch(() => null);
        if (opened) handlers.onOpenGuide(opened);
        else say("Please open the form for this step.");
      })();
    },
    onAsk: say,
    onStuck: (task) => say(`I can't get this: ${task.title}. What are my options?`),
  };
  const planCount = plan ? planProgress(plan.plan, progress) : { done: 0, total: 0 };
  const awaitingAnswer = messages.at(-1)?.parts.some((part) => part.type === "tool-askQuestions" && part.state === "input-available") ?? false;

  return (
    <SourcesProvider sources={sources}>
      <div className="flex h-dvh flex-col">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b-2 border-(--hus-line) px-3 py-2.5">
          <Button data-variant="ghost" render={<Link href="/dashboard" />} aria-label="Back to your trips">
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
          </Button>
          <h1 className="min-w-0 flex-1 font-extrabold">
            <RouteLine from={traveller?.passports.length ? traveller.passports : journey.nationality} to={journey.destinations} />
          </h1>
          {plan ? (
            <Button onClick={() => setPlanOpen(true)} className={guide ? "" : "xl:hidden"}>
              <ListChecksIcon aria-hidden="true" className="size-4" />
              Plan
              {planCount.total > 0 ? (
                <span className="text-(--ui-muted-foreground)">
                  {planCount.done}/{planCount.total}
                </span>
              ) : null}
            </Button>
          ) : null}
          {guide ? (
            <SegmentedControl
              aria-label="Show"
              value={narrowView}
              onValueChange={(value) => setNarrowView(value === "form" ? "form" : "chat")}
              className="lg:hidden"
            >
              <SegmentedControlItem value="chat">Conversation</SegmentedControlItem>
              <SegmentedControlItem value="form">Form</SegmentedControlItem>
            </SegmentedControl>
          ) : null}
        </header>

        <div className="flex min-h-0 flex-1">
          {guide ? (
            <section
              aria-label="Form guide"
              className={`min-w-0 flex-[2] border-e-2 border-(--hus-line) ${
                narrowView === "form" ? "" : "hidden lg:block"
              }`}
            >
              <FormGuide
                key={guide.id}
                guide={guide}
                onClose={() => {
                  setGuide(null);
                  setNarrowView("chat");
                }}
                onAskForHelp={(field, number) => {
                  setNarrowView("chat");
                  void sendMessage({
                    text: `I need help with field ${number}, "${field.label}", of the ${guide.title}.`,
                  });
                }}
              />
            </section>
          ) : null}

          <section
            aria-label="Conversation with your guide"
            className={`min-w-0 flex-1 flex-col ${
              guide && narrowView === "form" ? "hidden lg:flex" : "flex"
            }`}
          >
            <ScrollToLatest watch={messages} follow={messages.at(-1)?.role === "user" ? messages.at(-1)!.id : ""}>
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-7 px-4 py-8">
                <MessageList
                  messages={messages}
                  busy={busy}
                  currentPlanCallId={plan?.toolCallId}
                  planPinned={!guide}
                  progress={progress}
                  handlers={handlers}
                />
                {plan && !plan.streaming && !busy && !awaitingAnswer && !error && !unanswered && messages.at(-1)?.role === "assistant" ? (
                  <div className="hus-rise flex items-start gap-3">
                    <Globe className="mt-1 size-9" />
                    <NextUp plan={plan.plan} actions={planActions} onOpenPlan={() => setPlanOpen(true)} className="min-w-0 flex-1" />
                  </div>
                ) : null}
                {error || unanswered ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center gap-3 rounded-2xl bg-(--hus-danger-surface) p-4 text-sm text-(--ui-destructive)"
                  >
                    <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
                    <p className="min-w-0 flex-1">
                      {error
                        ? describeError(error)
                        : messages.at(-1)?.metadata?.kickoff
                          ? "Huss didn't get started."
                          : "Your last message did not get a reply."}
                    </p>
                    <Button onClick={() => void regenerate()}>Try again</Button>
                  </div>
                ) : null}
                {wasStopped ? (
                  <p role="status" className="mt-3 text-sm text-(--ui-muted-foreground)">
                    You stopped this reply. Send a message to carry on.
                  </p>
                ) : null}
              </div>
            </ScrollToLatest>
            <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 pb-4">
              <Composer
                busy={busy}
                onSend={(text) => void sendMessage({ text })}
                onStop={() => {
                  setStoppedId(messages.at(-1)?.id ?? null);
                  void stop();
                }}
              />
              <p className="text-center text-xs text-(--ui-muted-foreground)">
                General guidance, not legal advice. Confirm the details with the embassy or
                consulate before you act.
              </p>
            </div>
          </section>

          {plan && !guide ? (
            <aside
              aria-label="Your plan, pinned"
              className="hidden w-[26rem] shrink-0 overflow-y-auto border-s-2 border-(--hus-line) p-5 xl:block"
            >
              <PlanCard
                plan={plan.plan}
                streaming={plan.streaming}
                actions={busy ? undefined : planActions}
              />
            </aside>
          ) : null}
        </div>

        {plan ? (
          <Drawer open={planOpen} onOpenChange={setPlanOpen}>
            <DrawerBackdrop className="bg-(--hus-ink)/40" />
            <DrawerContent className="mx-auto max-w-2xl gap-0 rounded-t-3xl border-2 border-(--hus-line) p-3 pt-2">
              <div className="flex items-center justify-between gap-3 px-2">
                <DrawerTitle className="sr-only">Your plan</DrawerTitle>
                <DrawerClose data-variant="ghost" aria-label="Close the plan" className="ms-auto">
                  <XIcon aria-hidden="true" className="size-4" />
                </DrawerClose>
              </div>
              {/* scrolling inside the sheet, not the sheet itself, so its drag-gap block can't cover the plan */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <PlanCard
                  plan={plan.plan}
                  streaming={plan.streaming}
                  flat
                  actions={busy ? undefined : planActions}
                />
              </div>
            </DrawerContent>
          </Drawer>
        ) : null}
      </div>
    </SourcesProvider>
  );
}

function ScrollToLatest({
  watch,
  follow,
  children,
}: {
  watch: unknown;
  follow: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    pinned.current = true;
  }, [follow]);

  const lastTop = useRef(0);
  const toEnd = (element: HTMLDivElement) => {
    element.scrollTop = element.scrollHeight;
    lastTop.current = element.scrollTop;
  };

  useEffect(() => {
    const element = ref.current;
    if (element && pinned.current) toEnd(element);
  }, [watch, follow]);

  useEffect(() => {
    const element = ref.current;
    if (!element || !inner.current) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) toEnd(element);
    });
    observer.observe(element);
    observer.observe(inner.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      onScroll={(event) => {
        const element = event.currentTarget;
        const top = element.scrollTop;
        if (element.scrollHeight - top - element.clientHeight < 80) pinned.current = true;
        else if (top < lastTop.current - 4) pinned.current = false;
        lastTop.current = top;
      }}
      className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
    >
      <div ref={inner}>{children}</div>
    </div>
  );
}

function findCurrentPlan(messages: readonly HusUIMessage[]) {
  for (const message of messages.toReversed()) {
    for (const part of message.parts.toReversed()) {
      if (part.type === "tool-presentPlan" && part.input && part.state !== "output-error") {
        return {
          toolCallId: part.toolCallId,
          plan: (part.state === "output-available" && part.output.plan) || part.input,
          streaming: part.state === "input-streaming",
        };
      }
    }
  }
  return null;
}

function findLatestGuide(messages: readonly HusUIMessage[]) {
  for (const message of messages.toReversed()) {
    for (const part of message.parts.toReversed()) {
      if (part.type === "tool-openFormGuide" && part.state === "output-available") {
        return { toolCallId: part.toolCallId, guide: part.output };
      }
    }
  }
  return null;
}

const sourcesShape = sourceSchema.array();

function collectSources(messages: readonly HusUIMessage[]) {
  const found: Source[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (!("output" in part) || typeof part.output !== "object" || !part.output) continue;
      const parsed = sourcesShape.safeParse((part.output as { sources?: unknown }).sources);
      if (parsed.success) found.push(...parsed.data);
    }
  }
  return found;
}

function describeError(error: Error) {
  try {
    const parsed: unknown = JSON.parse(error.message);
    if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string") {
      return parsed.error;
    }
  } catch {
  }
  return "Something went wrong and the reply did not arrive.";
}
