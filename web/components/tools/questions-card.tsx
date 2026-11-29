"use client";

import { useState, useSyncExternalStore } from "react";
import { ArrowLeftIcon, CheckIcon, XIcon } from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import {
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
} from "@ui-sdk/react/combobox";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress";
import { Textarea } from "@ui-sdk/react/textarea";
import type { Answers, QuestionKind } from "@/lib/ai/schemas";
import { countries, countryFlag, countryName } from "@/lib/countries";

export type QuestionView = {
  id?: string;
  kind?: QuestionKind;
  question?: string;
  help?: string;
  options?: readonly (
    { id?: string; label?: string; description?: string } | undefined
  )[];
  allowMultiple?: boolean;
  unit?: string;
  dateRange?: "future" | "past" | "any";
  notBefore?: string;
  notAfter?: string;
  after?: string;
  minDays?: number;
  maxDays?: number;
  format?: "email" | "phone";
  min?: number;
  max?: number;
};

export type Draft = { picked: string[]; text: string; end?: string };
const emptyDraft: Draft = { picked: [], text: "" };

type CompleteQuestion = QuestionView & { id: string; question: string };

const isOneCountry = (question: QuestionView) =>
  question.kind === "country" ||
  (question.kind === "countries" && question.allowMultiple === false);

const TEXT_LIMIT = 1000;
const OTHER_LIMIT = 200;
const EMAIL_LIMIT = 254;
const PHONE_LIMIT = 40;
const EARLIEST_DAY = "1900-01-01";
const YEARS_AHEAD = 10;
const DAY_MS = 86_400_000;
const LONGEST_SPAN = 100_000;

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const neverChanges = () => () => {};
function useToday() {
  return useSyncExternalStore(
    neverChanges,
    () => dayOf(new Date()),
    () => null,
  );
}

export function dateBounds(range: QuestionView["dateRange"], today: string) {
  const ahead = `${Number(today.slice(0, 4)) + YEARS_AHEAD}${today.slice(4)}`;
  const latest = ahead.endsWith("-02-29") ? `${ahead.slice(0, 8)}28` : ahead;
  if (range === "future") return { min: today, max: latest };
  if (range === "past") return { min: EARLIEST_DAY, max: today };
  return { min: EARLIEST_DAY, max: latest };
}

const stamp = (day: string) => Date.parse(`${day}T00:00:00Z`);

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const time = stamp(value);
  return (
    !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}

const addDays = (day: string, days: number) =>
  new Date(stamp(day) + days * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (first: string, last: string) =>
  Math.round((stamp(last) - stamp(first)) / DAY_MS);
const count = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;

type DateWindow = {
  min: string;
  max: string;
  minFrom: "earlier" | "limit" | "today" | "outer";
  maxFrom: "limit" | "today" | "outer";
};

export function dateWindow(
  question: QuestionView,
  today: string,
  earlier: Record<string, Draft> = {},
): DateWindow {
  const outer = dateBounds(question.dateRange, today);
  const outerMaxFrom = question.dateRange === "past" ? "today" : "outer";
  const allowed: DateWindow = {
    ...outer,
    minFrom: question.dateRange === "future" ? "today" : "outer",
    maxFrom: outerMaxFrom,
  };

  const { notBefore, notAfter } = question;
  const apart = isDay(notBefore) && isDay(notAfter) && notBefore > notAfter;
  if (!apart && isDay(notBefore)) {
    if (notBefore > allowed.min && notBefore <= allowed.max) {
      allowed.min = notBefore;
      allowed.minFrom = "limit";
    }
  }
  if (!apart && isDay(notAfter)) {
    if (notAfter < allowed.max && notAfter >= allowed.min) {
      allowed.max = notAfter;
      allowed.maxFrom = "limit";
    }
  }

  const given =
    question.kind === "date" && question.after && question.after !== question.id
      ? earlier[question.after]?.text.trim()
      : undefined;
  if (isDay(given) && given > allowed.min && given <= outer.max) {
    if (given > allowed.max) {
      allowed.max = outer.max;
      allowed.maxFrom = outerMaxFrom;
    }
    allowed.min = given;
    allowed.minFrom = "earlier";
  }
  return allowed;
}

function outsideWindow(day: string, allowed: DateWindow) {
  const { min, max, minFrom, maxFrom } = allowed;
  const between = `Pick a date between ${readableDay(min)} and ${readableDay(max)}.`;
  if (day < min) {
    if (minFrom === "earlier") {
      return `This can't be before the date you gave earlier, ${readableDay(min)}. Pick that day or later.`;
    }
    if (minFrom === "limit") return `Pick ${readableDay(min)} or later.`;
    if (minFrom === "today")
      return "That date has passed. Pick today or later.";
    return maxFrom === "today"
      ? `Pick a date after ${readableDay(min)}.`
      : between;
  }
  if (day > max) {
    if (maxFrom === "limit") return `Pick ${readableDay(max)} or earlier.`;
    if (maxFrom === "today") return "Pick today or earlier.";
    return minFrom === "outer"
      ? between
      : `Pick a date before ${readableDay(max)}.`;
  }
  return null;
}

function spanLimits(question: QuestionView, allowed: DateWindow | null) {
  const whole = (value: unknown): value is number =>
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= LONGEST_SPAN;
  let least = whole(question.minDays) ? question.minDays : 0;
  let most = whole(question.maxDays) ? question.maxDays : undefined;
  if (most !== undefined && least > most) {
    least = 0;
    most = undefined;
  }
  if (allowed && daysBetween(allowed.min, allowed.max) < least) least = 0;
  return { least, most };
}

export function rangeBounds(
  question: QuestionView,
  first: string,
  today: string,
) {
  const allowed = dateWindow(question, today);
  const { least, most } = spanLimits(question, allowed);
  const firstMax = addDays(allowed.max, -least);
  const from =
    isDay(first) && first >= allowed.min && first <= firstMax ? first : null;
  const furthest = from && most !== undefined ? addDays(from, most) : null;
  return {
    first: { min: allowed.min, max: firstMax },
    last: {
      min: addDays(from ?? allowed.min, least),
      max: furthest && furthest < allowed.max ? furthest : allowed.max,
    },
  };
}

export function rangeProblem(
  question: QuestionView,
  draft: Draft,
  today: string | null,
): { on: "first" | "last"; message: string } | null {
  const first = draft.text.trim();
  const last = (draft.end ?? "").trim();
  if (!first && !last) return null;
  if (first && !isDay(first)) {
    return { on: "first", message: "That isn't a date." };
  }
  if (last && !isDay(last)) {
    return { on: "last", message: "That isn't a date." };
  }
  if (!first) return { on: "first", message: "Add your first day too." };

  const allowed = today ? dateWindow(question, today) : null;
  const { least, most } = spanLimits(question, allowed);
  if (allowed) {
    const outside = outsideWindow(first, allowed);
    if (outside) return { on: "first", message: outside };
    const firstMax = addDays(allowed.max, -least);
    if (first > firstMax) {
      return {
        on: "first",
        message: `Your first day has to be ${readableDay(firstMax)} or earlier, to leave room for ${count(least)}.`,
      };
    }
  }
  if (!last) return { on: "last", message: "Add your last day too." };
  if (last < first) {
    return {
      on: "last",
      message: `Your last day can't be before your first day, ${readableDay(first)}.`,
    };
  }

  const days = daysBetween(first, last);
  if (days < least) {
    return {
      on: "last",
      message: `Your last day has to be at least ${count(least)} after your first: ${readableDay(addDays(first, least))} or later.`,
    };
  }
  if (most !== undefined && days > most) {
    return {
      on: "last",
      message: `That is ${count(days)}, and the most is ${count(most)}. Pick ${readableDay(addDays(first, most))} or earlier.`,
    };
  }
  const outside = allowed ? outsideWindow(last, allowed) : null;
  return outside ? { on: "last", message: outside } : null;
}

const EMAIL =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function isEmail(text: string) {
  if (text.length > EMAIL_LIMIT || !EMAIL.test(text)) return false;
  const name = text.slice(0, text.lastIndexOf("@"));
  const ending = text.slice(text.lastIndexOf(".") + 1);
  return (
    !name.startsWith(".") &&
    !name.endsWith(".") &&
    !name.includes("..") &&
    ending.length >= 2
  );
}

function isPhone(text: string) {
  const digits = text.replace(/\D/g, "").length;
  return /^\(?\+?[\d\s().\-/]+$/.test(text) && digits >= 6 && digits <= 17;
}

function numberBounds(question: QuestionView) {
  const min = question.min ?? 0;
  const max = question.max ?? 999;
  return min <= max ? { min, max } : { min: 0, max: 999 };
}

function readableDay(day: string) {
  return new Date(stamp(day)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function problemWith(
  question: QuestionView,
  draft: Draft,
  today: string | null,
  earlier: Record<string, Draft> = {},
) {
  const text = draft.text.trim();
  switch (question.kind) {
    case "date": {
      if (!text) return null;
      if (!isDay(text)) return "That isn't a date.";
      if (!today) return null;
      return outsideWindow(text, dateWindow(question, today, earlier));
    }
    case "date_range":
      return rangeProblem(question, draft, today)?.message ?? null;
    case "number": {
      if (!text) return null;
      if (!/^-?\d+$/.test(text)) return "Enter a whole number.";
      const { min, max } = numberBounds(question);
      const value = Number(text);
      return value < min || value > max
        ? `Enter a number from ${min} to ${max}.`
        : null;
    }
    case "choice":
      return text.length > OTHER_LIMIT
        ? `Keep it under ${OTHER_LIMIT} characters.`
        : null;
    case "country":
    case "countries":
      return null;
    default:
      if (!text) return null;
      if (question.format === "email") {
        return isEmail(text)
          ? null
          : "That doesn't look like an email address. Write it like name@example.com.";
      }
      if (question.format === "phone") {
        return isPhone(text)
          ? null
          : "That doesn't look like a phone number. Enter the digits, with the country code if you can, like +44 20 7946 0958.";
      }
      return text.length > TEXT_LIMIT
        ? `Keep it under ${TEXT_LIMIT} characters.`
        : null;
  }
}

function datesBefore(
  list: readonly QuestionView[],
  index: number,
  drafts: Record<string, Draft>,
) {
  const earlier: Record<string, Draft> = {};
  for (const item of list.slice(0, index)) {
    if (item.kind === "date" && item.id && drafts[item.id]) {
      earlier[item.id] = drafts[item.id];
    }
  }
  return earlier;
}

export function problemsIn(
  list: readonly QuestionView[],
  drafts: Record<string, Draft>,
  today: string | null,
) {
  return list.map((item, index) =>
    problemWith(
      item,
      (item.id ? drafts[item.id] : undefined) ?? emptyDraft,
      today,
      datesBefore(list, index, drafts),
    ),
  );
}

function inWords(question: QuestionView, draft: Draft) {
  const text = draft.text.trim();
  switch (question.kind) {
    case "choice": {
      const labels = draft.picked.map(
        (id) =>
          question.options?.find((option) => option?.id === id)?.label ?? id,
      );
      return [...labels, ...(text ? [text] : [])].join(", ");
    }
    case "country":
    case "countries":
      return draft.picked.map(countryName).join(", ");
    case "number":
      return text ? `${text}${question.unit ? ` ${question.unit}` : ""}` : "";
    case "date_range": {
      const last = (draft.end ?? "").trim();
      if (!isDay(text) || !isDay(last)) return "";
      return `${text} to ${last} (${count(daysBetween(text, last) + 1)})`;
    }
    default:
      return text;
  }
}

export function QuestionsCard({
  questions,
  answers,
  streaming = false,
  skipped = false,
  onAnswer,
}: {
  questions: readonly (QuestionView | undefined)[];
  answers?: Answers;
  streaming?: boolean;
  skipped?: boolean;
  onAnswer?: (answers: Answers) => void;
}) {
  const [step, setStep] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const today = useToday();

  const list = questions.filter((question): question is CompleteQuestion =>
    Boolean(question?.id && question.question),
  );

  if (answers || skipped) {
    return <Answered questions={list} answers={answers} />;
  }
  if (streaming || list.length === 0) {
    return (
      <p
        role="status"
        className="text-sm font-bold text-(--ui-muted-foreground)"
      >
        Thinking of what to ask…
      </p>
    );
  }

  const index = Math.min(step, list.length - 1);
  const question = list[index];
  const draft = drafts[question.id] ?? emptyDraft;
  const earlier = datesBefore(list, index, drafts);
  const problem = problemWith(question, draft, today, earlier);
  const answered = inWords(question, draft) !== "" && !problem;
  const last = index === list.length - 1;
  const mayBeEmpty = !problem && (question.kind === "text" || question.kind === "countries") && inWords(question, draft) === "";

  const update = (change: Partial<Draft>) =>
    setDrafts((current) => ({
      ...current,
      [question.id]: { ...draft, ...change },
    }));

  function advance(latest: Record<string, Draft> = drafts) {
    if (!last) return setStep(index + 1);
    const wrong = problemsIn(list, latest, dayOf(new Date())).findIndex(
      Boolean,
    );
    if (wrong !== -1) return setStep(wrong);
    onAnswer?.({
      answers: list.map((item) => {
        const words = inWords(item, latest[item.id] ?? emptyDraft);
        return words
          ? { id: item.id, answer: words }
          : { id: item.id, answer: "", skipped: true };
      }),
    });
  }

  function skip() {
    const next = { ...drafts };
    delete next[question.id];
    setDrafts(next);
    advance(next);
  }

  function pickOne(id: string) {
    const next = { ...drafts, [question.id]: { picked: [id], text: "" } };
    setDrafts(next);
    advance(next);
  }

  return (
    <section
      aria-label={`Question ${index + 1} of ${list.length}`}
      className="hus-card hus-rise flex flex-col gap-5 p-5"
    >
      {list.length > 1 ? (
        <div className="flex items-center gap-3">
          <Progress
            value={index}
            max={list.length}
            aria-label="Questions answered"
            className="min-w-0 flex-1"
          >
            <ProgressTrack className="h-3 w-full overflow-hidden rounded-full bg-(--ui-muted)">
              <ProgressIndicator className="h-full rounded-full bg-(--hus-success-bright) transition-[width] duration-300" />
            </ProgressTrack>
          </Progress>
          <p className="text-xs font-extrabold text-(--ui-muted-foreground)">
            {index + 1} / {list.length}
          </p>
        </div>
      ) : null}

      <form
        key={question.id}
        className="hus-rise flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (answered) advance();
          else if (mayBeEmpty) skip();
        }}
      >
        <div className="flex flex-col gap-1">
          <h3 className="text-xl font-extrabold">{question.question}</h3>
          {question.help ? (
            <p className="text-sm text-(--ui-muted-foreground)">
              {question.help}
            </p>
          ) : null}
        </div>

        <Answer
          question={question}
          draft={draft}
          problem={problem}
          today={today}
          earlier={earlier}
          onChange={update}
          onPickOne={pickOne}
        />

        <div className="flex flex-wrap items-center gap-2">
          {index > 0 ? (
            <Button
              data-variant="ghost"
              aria-label="Previous question"
              onClick={() => setStep(index - 1)}
            >
              <ArrowLeftIcon aria-hidden="true" className="size-4" />
            </Button>
          ) : null}
          <Button
            data-variant="ghost"
            onClick={skip}
            className="text-(--ui-muted-foreground)"
          >
            Skip
          </Button>
          <Button
            type="submit"
            data-variant="solid"
            disabled={!answered && !mayBeEmpty}
            focusableWhenDisabled
            className="ms-auto min-w-32"
          >
            {last ? "Send" : "Continue"}
          </Button>
        </div>
      </form>
    </section>
  );
}

const tile =
  "hus-tile flex h-auto cursor-pointer items-center gap-3 px-4 py-3 text-start outline-offset-2 data-highlighted:bg-(--ui-muted) data-selected:border-(--hus-accent) data-selected:bg-(--hus-accent-surface) data-selected:shadow-[0_3px_0_var(--hus-accent)]";

function Answer({
  question,
  draft,
  problem,
  today,
  earlier,
  onChange,
  onPickOne,
}: {
  question: CompleteQuestion;
  draft: Draft;
  problem: string | null;
  today: string | null;
  earlier: Record<string, Draft>;
  onChange: (change: Partial<Draft>) => void;
  onPickOne: (id: string) => void;
}) {
  const [listOpen, setListOpen] = useState(false);
  switch (question.kind) {
    case "choice": {
      const options = (question.options ?? []).flatMap((option) =>
        option?.id && option.label
          ? [{ ...option, id: option.id, label: option.label }]
          : [],
      );
      const multiple = Boolean(question.allowMultiple);
      const items = options.map((option) => (
        <ListboxItem key={option.id} value={option.id} className={tile}>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-extrabold">{option.label}</span>
            {option.description ? (
              <span className="text-sm text-(--ui-muted-foreground)">
                {option.description}
              </span>
            ) : null}
          </span>
          {draft.picked.includes(option.id) ? (
            <span
              aria-hidden="true"
              className="hus-pop flex size-6 shrink-0 items-center justify-center rounded-full bg-(--hus-accent) text-(--ui-primary-foreground)"
            >
              <CheckIcon className="size-4" strokeWidth={3.5} />
            </span>
          ) : null}
        </ListboxItem>
      ));
      return (
        <div className="flex flex-col gap-3">
          {multiple ? (
            <Listbox
              aria-label={question.question}
              multiple
              activation="manual"
              value={draft.picked}
              onValueChange={(value) => onChange({ picked: value })}
              className="flex w-full flex-col gap-2.5 rounded-none border-0 bg-transparent p-0"
            >
              {items}
            </Listbox>
          ) : (
            <Listbox
              aria-label={question.question}
              activation="manual"
              value={draft.picked[0] ?? null}
              onValueChange={(value) => value && onPickOne(value)}
              className="flex w-full flex-col gap-2.5 rounded-none border-0 bg-transparent p-0"
            >
              {items}
            </Listbox>
          )}
          <Field invalid={Boolean(problem)}>
            <FieldLabel className="text-sm text-(--ui-muted-foreground)">
              Something else?
            </FieldLabel>
            <Input
              value={draft.text}
              onValueChange={(text) => onChange({ text })}
              placeholder="Type your own answer"
              maxLength={OTHER_LIMIT}
              className="h-12"
            />
            <FieldError
              match
              className="text-sm font-bold text-(--ui-destructive)"
            >
              {problem}
            </FieldError>
          </Field>
        </div>
      );
    }

    case "number": {
      const { min, max } = numberBounds(question);
      return (
        <Field invalid={Boolean(problem)}>
          <FieldLabel className="sr-only">{question.question}</FieldLabel>
          <div className="flex items-center gap-3">
            <Input
              type="number"
              inputMode="numeric"
              min={min}
              max={max}
              step={1}
              value={draft.text}
              onValueChange={(text) => onChange({ text })}
              className="h-12 w-32 text-center text-lg font-extrabold"
            />
            {question.unit ? (
              <span className="font-bold">{question.unit}</span>
            ) : null}
          </div>
          <FieldError
            match
            className="text-sm font-bold text-(--ui-destructive)"
          >
            {problem}
          </FieldError>
        </Field>
      );
    }

    case "date": {
      const { min, max } = today
        ? dateWindow(question, today, earlier)
        : { min: undefined, max: undefined };
      return (
        <Field invalid={Boolean(problem)}>
          <FieldLabel className="sr-only">{question.question}</FieldLabel>
          <Input
            type="date"
            min={min}
            max={max}
            value={draft.text}
            onValueChange={(text) => onChange({ text })}
            className="h-12 w-56 text-base"
          />
          <FieldError
            match
            className="text-sm font-bold text-(--ui-destructive)"
          >
            {problem}
          </FieldError>
        </Field>
      );
    }

    case "date_range": {
      const bounds = today ? rangeBounds(question, draft.text, today) : null;
      const wrong = rangeProblem(question, draft, today);
      const days = [
        {
          on: "first",
          label: "First day",
          value: draft.text,
          change: (text: string) => onChange({ text }),
        },
        {
          on: "last",
          label: "Last day",
          value: draft.end ?? "",
          change: (end: string) => onChange({ end }),
        },
      ] as const;
      return (
        <FieldSet>
          <FieldLegend className="sr-only">{question.question}</FieldLegend>
          <FieldGroup className="mt-0 flex-row flex-wrap gap-3">
            {days.map((day) => (
              <Field
                key={day.on}
                invalid={wrong?.on === day.on}
                className="min-w-48 flex-1"
              >
                <FieldLabel className="text-sm text-(--ui-muted-foreground)">
                  {day.label}
                </FieldLabel>
                <Input
                  type="date"
                  min={bounds?.[day.on].min}
                  max={bounds?.[day.on].max}
                  value={day.value}
                  onValueChange={day.change}
                  className="h-12 w-full text-base"
                />
                <FieldError
                  match
                  className="text-sm font-bold text-(--ui-destructive)"
                >
                  {wrong?.on === day.on ? wrong.message : null}
                </FieldError>
              </Field>
            ))}
          </FieldGroup>
        </FieldSet>
      );
    }

    case "country":
    case "countries":
      if (isOneCountry(question)) {
        return (
          <Field>
            <FieldLabel className="sr-only">{question.question}</FieldLabel>
            <Combobox
              value={draft.picked[0] ?? null}
              onValueChange={(value) =>
                onChange({ picked: typeof value === "string" ? [value] : [] })
              }
              itemToLabel={(code) => countryName(String(code))}
              autoHighlight
            >
              <ComboboxInput
                placeholder="Search a country"
                autoComplete="off"
                className="h-12 w-full text-base"
              />
              <CountryOptions />
            </Combobox>
          </Field>
        );
      }
      return (
        <Field>
          <FieldLabel className="sr-only">{question.question}</FieldLabel>
          <Combobox
            multiple
            value={draft.picked}
            open={listOpen}
            onOpenChange={setListOpen}
            onValueChange={(value) => {
              onChange({
                picked: Array.isArray(value) ? value.map(String) : [],
              });
              setListOpen(false);
            }}
            itemToLabel={(code) => countryName(String(code))}
            autoHighlight
          >
            <ComboboxChips>
              <ComboboxValue>
                {(state) =>
                  (state.value as string[]).map((code) => (
                    <ComboboxChip key={code} value={code}>
                      <span aria-hidden="true">{countryFlag(code)}</span>
                      {countryName(code)}
                      <ComboboxChipRemove
                        aria-label={`Remove ${countryName(code)}`}
                      >
                        <XIcon aria-hidden="true" />
                      </ComboboxChipRemove>
                    </ComboboxChip>
                  ))
                }
              </ComboboxValue>
              <ComboboxInput
                placeholder="Search a country"
                autoComplete="off"
              />
            </ComboboxChips>
            <CountryOptions />
          </Combobox>
        </Field>
      );

    default:
      if (question.format === "email" || question.format === "phone") {
        const email = question.format === "email";
        return (
          <Field invalid={Boolean(problem)}>
            <FieldLabel className="sr-only">{question.question}</FieldLabel>
            <Input
              type={email ? "email" : "tel"}
              inputMode={email ? "email" : "tel"}
              autoComplete={email ? "email" : "tel"}
              value={draft.text}
              onValueChange={(text) => onChange({ text })}
              placeholder={email ? "name@example.com" : "+44 20 7946 0958"}
              maxLength={email ? EMAIL_LIMIT : PHONE_LIMIT}
              className="h-12 w-full text-base"
            />
            <FieldError
              match
              className="text-sm font-bold text-(--ui-destructive)"
            >
              {problem}
            </FieldError>
          </Field>
        );
      }
      return (
        <Field invalid={Boolean(problem)}>
          <FieldLabel className="sr-only">{question.question}</FieldLabel>
          <Textarea
            autoResize
            value={draft.text}
            onValueChange={(text) => onChange({ text })}
            placeholder="Type your answer"
            maxLength={TEXT_LIMIT}
            className="max-h-48 min-h-24"
          />
          <FieldError
            match
            className="text-sm font-bold text-(--ui-destructive)"
          >
            {problem}
          </FieldError>
        </Field>
      );
  }
}

function CountryOptions() {
  return (
    <ComboboxContent
      sideOffset={6}
      className="max-h-64 w-(--anchor-width) overflow-y-auto rounded-2xl border-2 border-(--hus-line) bg-(--ui-background) p-1.5"
    >
      <ComboboxEmpty className="text-sm text-(--ui-muted-foreground) not-empty:px-3 not-empty:py-2">
        No country by that name.
      </ComboboxEmpty>
      <ComboboxList>
        {countries.map((country) => (
          <ComboboxItem
            key={country.code}
            value={country.code}
            label={country.name}
            className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold data-highlighted:bg-(--ui-muted) data-selected:text-(--hus-accent)"
          >
            <span aria-hidden="true">{country.flag}</span>
            {country.name}
          </ComboboxItem>
        ))}
      </ComboboxList>
    </ComboboxContent>
  );
}

function Answered({
  questions,
  answers,
}: {
  questions: readonly CompleteQuestion[];
  answers?: Answers;
}) {
  return (
    <section
      aria-label="Your answers"
      className="hus-card flex flex-col gap-3 p-5"
    >
      <dl className="flex flex-col gap-3">
        {questions.map((question) => {
          const given = answers?.answers.find(
            (answer) => answer.id === question.id,
          );
          const text = given && !given.skipped ? given.answer : null;
          return (
            <div key={question.id} className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${
                  text
                    ? "bg-(--hus-success-bright) text-(--hus-paper)"
                    : "bg-(--ui-muted) text-(--ui-muted-foreground)"
                }`}
              >
                {text ? (
                  <CheckIcon className="size-4" strokeWidth={3.5} />
                ) : (
                  "–"
                )}
              </span>
              <div className="min-w-0">
                <dt className="text-sm text-(--ui-muted-foreground)">
                  {question.question}
                </dt>
                <dd className="font-extrabold">{text ? text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (day) => readableDay(day)) : "Not answered"}</dd>
              </div>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
