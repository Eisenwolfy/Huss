"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { TriangleAlertIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { taskKey, type Answers, type TripProgress } from "@/lib/ai/schemas";
import type { HusUIMessage } from "@/lib/ai/tools";
import { Composer } from "@/components/chat/composer";
import { MessageList, type ChatHandlers } from "@/components/chat/message-list";
import { FormGuide } from "@/components/document/form-guide";
import { CountryCard } from "@/components/map/country-card";
import { WorldMap } from "@/components/map/world-map";
import { Globe, GlobeSays } from "@/components/shell/globe";
import { RouteLine } from "@/components/shell/route-line";
import { SourceList, SourcesProvider } from "@/components/sources/sources";
import { EmailDraftCard } from "@/components/tools/email-draft-card";
import { FormGuideCard } from "@/components/tools/form-guide-card";
import { NextUp, PlanCard, PlanNote, type PlanActions } from "@/components/tools/plan-card";
import { QuestionsCard } from "@/components/tools/questions-card";
import {
  mockConversation,
  mockEmail,
  mockEmailQuestion,
  mockPlan,
  mockQuestions,
  mockSources,
  mockFormGuide,
  mockResolvedRules,
  mockTravelData,
  mockTravelDatesQuestion,
  mockTraveller,
} from "./data";

const sections = [
  ["style", "Style"],
  ["setup", "Trip setup"],
  ["map", "Map"],
  ["conversation", "Conversation"],
  ["questions", "Questions"],
  ["plan", "Plan"],
  ["email", "Email drafts"],
  ["form", "Guided form"],
  ["sources", "Sources"],
  ["states", "Chat states"],
] as const;

export function MockGallery() {
  return (
    <SourcesProvider sources={mockSources}>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-16 px-4 py-10 sm:px-6">
        <header className="flex flex-col gap-4">
          <p className="self-start rounded-full bg-(--hus-warning-surface) px-3 py-1 text-xs font-extrabold text-(--hus-warning)">
            Mock data. Nothing here talks to the assistant, the database or a mail server.
          </p>
          <h1 className="hus-display text-5xl">Interface mockups</h1>
          <p className="max-w-2xl text-(--ui-muted-foreground)">
            Every piece of the trip interface, in each of its states. These are the same
            components the real app renders, fed with invented data.
          </p>
          <nav aria-label="Sections">
            <ul className="flex flex-wrap gap-2">
              {sections.map(([id, label]) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="inline-block rounded-full border-2 border-(--hus-line) px-3 py-1 text-sm font-bold no-underline hover:bg-(--ui-muted)"
                  >
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </header>

        <Section id="style" title="Style" note="Chunky, bright and friendly. Buttons press down.">
          <Grid>
            <Labeled label="Buttons">
              <Frame className="flex flex-wrap items-center gap-3">
                <Button data-variant="solid">Continue</Button>
                <Button>Secondary</Button>
                <Button data-variant="ghost">Quiet</Button>
                <Button data-variant="solid" disabled>
                  Not yet
                </Button>
              </Frame>
            </Labeled>
            <Labeled label="The globe">
              <Frame className="flex flex-col gap-4">
                <GlobeSays>Which passport do you travel with?</GlobeSays>
                <div className="flex items-end gap-4">
                  <Globe className="size-10" />
                  <Globe className="size-16" />
                  <Globe className="size-24" />
                </div>
              </Frame>
            </Labeled>
          </Grid>
        </Section>

        <Section
          id="setup"
          title="Trip setup"
          note="Two full-screen steps: your passport, then the map. It opens on its own page."
        >
          <Frame className="flex flex-wrap items-center gap-4">
            <Button data-variant="solid" render={<Link href="/mock/new-trip" />}>
              Open the trip setup
            </Button>
            <RouteLine from="UA" to={["JP", "KR"]} className="text-lg font-extrabold" />
          </Frame>
        </Section>

        <Section
          id="map"
          title="Map"
          note="Coloured by what each country asks of the traveller's passport. Grey means no data yet. Drag, scroll or pinch to move; press a country to see it."
        >
          <MapDemo />
        </Section>

        <Section
          id="conversation"
          title="Conversation"
          note="A working thread. The plan sits beside it, and the email is a draft the user sends themselves."
        >
          <LiveConversation />
        </Section>

        <Section
          id="questions"
          title="Questions"
          note="Huss asks what it needs one question at a time: options, dates, numbers, countries."
        >
          <Grid>
            <Labeled label="A set of questions (try it)">
              <StatefulQuestions />
            </Labeled>
            <Labeled label="Countries, on its own">
              <QuestionsCard questions={mockQuestions.slice(3, 4)} onAnswer={() => {}} />
            </Labeled>
            <Labeled label="One country">
              <QuestionsCard
                questions={[
                  {
                    id: "home",
                    kind: "country",
                    question: "Which country do you currently live in?",
                    help: "It decides which consulate you apply at.",
                  },
                ]}
                onAnswer={() => {}}
              />
            </Labeled>
            <Labeled label="Travel dates, as one question">
              <QuestionsCard questions={[mockTravelDatesQuestion]} onAnswer={() => {}} />
            </Labeled>
            <Labeled label="An email address">
              <QuestionsCard questions={[mockEmailQuestion]} onAnswer={() => {}} />
            </Labeled>
            <Labeled label="Free text, on its own">
              <QuestionsCard
                questions={[{ id: "notes", kind: "text", question: "Anything else I should know?" }]}
                onAnswer={() => {}}
              />
            </Labeled>
            <Labeled label="Answered">
              <QuestionsCard
                questions={mockQuestions.slice(0, 3)}
                answers={{
                  answers: [
                    { id: "purpose", answer: "Tourism" },
                    { id: "arrive", answer: "2027-03-12" },
                    { id: "days", answer: "", skipped: true },
                  ],
                }}
              />
            </Labeled>
          </Grid>
        </Section>

        <Section
          id="plan"
          title="Plan"
          note="The steps stay pinned beside the conversation (a sheet on small screens). The conversation only carries a short note."
        >
          <Grid>
            <Labeled label="Pinned plan">
              <MockPlan />
            </Labeled>
            <Labeled label="In the conversation">
              <div className="flex flex-col gap-4">
                <PlanNote plan={mockPlan} onOpen={() => {}} />
                <PlanNote plan={mockPlan} current={false} />
                <PlanNote
                  streaming
                  plan={{ title: mockPlan.title, steps: [mockPlan.steps[0]] }}
                  onOpen={() => {}}
                />
              </div>
            </Labeled>
            <Labeled label="While Huss is still writing it">
              <PlanCard
                streaming
                plan={{
                  title: mockPlan.title,
                  steps: [mockPlan.steps[0], { id: "appointment", title: "Book a consul" }],
                }}
              />
            </Labeled>
          </Grid>
        </Section>

        <Section
          id="email"
          title="Email drafts"
          note="Huss never sends email and has no access to anyone's mailbox. Huss writes a draft; the user fills in the blanks, opens it in their own mail app and sends it."
        >
          <Grid>
            <Labeled label="A draft with blanks to fill (try it)">
              <EmailDraftCard draft={mockEmail} onSent={() => {}} />
            </Labeled>
            <Labeled label="No confirmed address, nothing to fill">
              <EmailDraftCard
                draft={{
                  subject: "Question about visa processing times",
                  body: "Dear Sir or Madam,\n\nHow long does a visitor visa take at the moment?\n\nKind regards,\nOlena Ivanova",
                  purpose: "The published wait is a range. The consulate can tell you today's.",
                  sourceIds: [],
                }}
                onSent={() => {}}
              />
            </Labeled>
            <Labeled label="While Huss is still writing it">
              <EmailDraftCard
                streaming
                draft={{ to: mockEmail.to, subject: mockEmail.subject, body: "Dear Sir or Madam,\n\nI plan to" }}
              />
            </Labeled>
          </Grid>
        </Section>

        <Section
          id="form"
          title="Guided form"
          note="The document on one side, the field to fill highlighted on it, and what to write on the other."
        >
          <Labeled label="How it appears in the conversation">
            <div className="max-w-2xl">
              <FormGuideCard guide={mockFormGuide} onOpen={() => {}} />
            </div>
          </Labeled>
          <Labeled label="The guide">
            <div className="h-[46rem] overflow-hidden rounded-3xl border-2 border-(--hus-line)">
              <FormGuide guide={mockFormGuide} onAskForHelp={() => {}} />
            </div>
          </Labeled>
        </Section>

        <Section
          id="sources"
          title="Sources"
          note="A source appears only when a tool result supplied it. Anything else is marked unverified."
        >
          <Grid>
            <Labeled label="Verified sources">
              <Frame>
                <SourceList
                  ids={["mock-visa-rule", "mock-appointment-rule"]}
                  context="the appointment step"
                />
              </Frame>
            </Labeled>
            <Labeled label="An ID the assistant invented">
              <Frame>
                <SourceList ids={["an-id-the-model-made-up"]} context="the itinerary step" />
              </Frame>
            </Labeled>
          </Grid>
        </Section>

        <Section id="states" title="Chat states" note="Starting, waiting, failing and typing.">
          <Grid>
            <Labeled label="A new trip: Huss speaks first">
              <Frame>
                <MessageList
                  messages={[kickoffMessage]}
                  busy
                  handlers={noopHandlers}
                />
              </Frame>
            </Labeled>
            <Labeled label="Waiting for a reply">
              <Frame>
                <MessageList
                  messages={mockConversation.slice(0, 1)}
                  busy
                  handlers={noopHandlers}
                />
              </Frame>
            </Labeled>
            <Labeled label="The reply failed">
              <Frame>
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-3 rounded-2xl bg-(--hus-danger-surface) p-4 text-sm text-(--ui-destructive)"
                >
                  <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
                  <p className="min-w-0 flex-1">
                    Something went wrong and the reply did not arrive.
                  </p>
                  <Button>Try again</Button>
                </div>
              </Frame>
            </Labeled>
            <Labeled label="Message box">
              <div className="flex flex-col gap-3">
                <Composer busy={false} onSend={() => {}} />
                <Composer busy onSend={() => {}} onStop={() => {}} />
              </div>
            </Labeled>
          </Grid>
        </Section>
      </div>
    </SourcesProvider>
  );
}

const kickoffMessage: HusUIMessage = {
  id: "kickoff",
  role: "user",
  metadata: { kickoff: true },
  parts: [{ type: "text", text: "I've just set up this trip." }],
};

const noopHandlers: ChatHandlers = {
  onAnswerQuestions: () => {},
  onEmailSent: () => {},
  onOpenGuide: () => {},
  onOpenPlan: () => {},
};

function LiveConversation() {
  const [note, setNote] = useState("");

  const handlers: ChatHandlers = {
    onAnswerQuestions: () => {},
    onEmailSent: (email) => setNote(`Would send: “I've sent the email to ${email.to}: "${email.subject}"”`),
    onOpenGuide: () => {},
    onOpenPlan: () => setNote("On a small screen this opens the plan as a sheet."),
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Frame>
        <MessageList
          messages={mockConversation}
          busy={false}
          currentPlanCallId="call-plan"
          handlers={handlers}
        />
      </Frame>
      <div className="flex flex-col gap-3 text-sm text-(--ui-muted-foreground)">
        <MockPlan onNote={setNote} />
        {note ? (
          <p role="status" className="rounded-2xl bg-(--ui-muted) p-3 text-(--ui-foreground)">
            {note}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function StatefulQuestions() {
  const [answers, setAnswers] = useState<Answers>();
  const [version, setVersion] = useState(0);
  return (
    <div className="flex flex-col gap-3">
      <QuestionsCard
        key={version}
        questions={mockQuestions}
        answers={answers}
        onAnswer={setAnswers}
      />
      {answers ? (
        <ResetButton
          onReset={() => {
            setAnswers(undefined);
            setVersion((current) => current + 1);
          }}
        />
      ) : null}
    </div>
  );
}

function MockPlan({ onNote = () => {} }: { onNote?: (note: string) => void }) {
  const [progress, setProgress] = useState<TripProgress>({});
  const actions: PlanActions = {
    progress,
    today: "2026-11-28",
    onStepDone: (step) => onNote(`Would send: “I've finished step ${step.number}: ${step.title}”`),
    onTick: (stepId, task, done, value) =>
      setProgress((current) => {
        const next = { ...current };
        if (done) next[taskKey(stepId, task.id)] = { title: task.title, ...(value ? { value } : {}) };
        else delete next[taskKey(stepId, task.id)];
        return next;
      }),
    onOpenForm: (formId) => onNote(`Would open the form “${formId}” beside the conversation.`),
    onAsk: (message) => onNote(`Would send: “${message}”`),
    onStuck: (task) => onNote(`Would send: “I can't get this: ${task.title}. What are my options?”`),
  };
  return (
    <div className="flex flex-col gap-4">
      <NextUp plan={mockPlan} actions={actions} onOpenPlan={() => onNote("Would open the plan.")} />
      <PlanCard plan={mockPlan} actions={actions} />
    </div>
  );
}

function MapDemo() {
  const [focused, setFocused] = useState<string | null>("JP");
  const [selected, setSelected] = useState<string[]>(["TR", "JP"]);
  const { passports } = mockTraveller;
  const rules = mockResolvedRules;

  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <Frame>
        {focused ? (
          <CountryCard
            key={focused}
            code={focused}
            passports={passports}
            rule={rules[focused]}
            policy={mockTravelData.policies.mock}
            selected={selected.includes(focused)}
            full={selected.length >= 5}
            onToggle={() =>
              setSelected((current) =>
                current.includes(focused)
                  ? current.filter((code) => code !== focused)
                  : [...current, focused],
              )
            }
          />
        ) : null}
      </Frame>
      <div className="h-[32rem] overflow-hidden rounded-3xl border-2 border-(--hus-line)">
        <WorldMap
          homes={passports}
          rules={rules}
          focused={focused}
          selected={selected}
          only={null}
          onFocus={setFocused}
        />
      </div>
    </div>
  );
}

function ResetButton({ onReset }: { onReset: () => void }) {
  return (
    <div>
      <Button onClick={onReset}>Reset this example</Button>
    </div>
  );
}

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-6 flex-col gap-6">
      <div className="flex flex-col gap-1 border-b-2 border-(--hus-line) pb-3">
        <h2 id={`${id}-title`} className="hus-display text-3xl">
          {title}
        </h2>
        <p className="text-sm text-(--ui-muted-foreground)">{note}</p>
      </div>
      {children}
    </section>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid items-start gap-x-6 gap-y-8 lg:grid-cols-2">{children}</div>;
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-xs font-extrabold tracking-wider text-(--ui-muted-foreground) uppercase">
        {label}
      </h3>
      {children}
    </div>
  );
}

function Frame({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`hus-card p-5 sm:p-6 ${className}`}>{children}</div>;
}
