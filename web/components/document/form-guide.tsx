"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  CircleHelpIcon,
  LightbulbIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress";
import type { FormField, FormGuide as FormGuideData } from "@/lib/ai/schemas";
import { SourceList, SourcesProvider } from "@/components/sources/sources";
import { DocumentViewer, type DocumentHighlight } from "./document-viewer";

const progressKey = (guide: FormGuideData) =>
  `hus:form:${typeof location === "undefined" ? "" : location.pathname}:${guide.id}`;

function readProgress(guide: FormGuideData): { index: number; done: string[] } {
  try {
    const stored = JSON.parse(localStorage.getItem(progressKey(guide)) ?? "null") as { index?: unknown; done?: unknown } | null;
    const ids = new Set(guide.fields.map((field) => field.id));
    const index = typeof stored?.index === "number" && stored.index >= 0 && stored.index < guide.fields.length ? stored.index : 0;
    const done = Array.isArray(stored?.done) ? stored.done.filter((id): id is string => typeof id === "string" && ids.has(id)) : [];
    return { index, done };
  } catch {
    return { index: 0, done: [] };
  }
}

export function FormGuide({
  guide,
  onAskForHelp,
  onClose,
}: {
  guide: FormGuideData;
  onAskForHelp?: (field: FormField, number: number) => void;
  onClose?: () => void;
}) {
  const [saved] = useState(() => readProgress(guide));
  const [index, setIndex] = useState(saved.index);
  const [page, setPage] = useState(guide.fields[saved.index].page);
  const [done, setDone] = useState<ReadonlySet<string>>(new Set(saved.done));
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    try {
      localStorage.setItem(progressKey(guide), JSON.stringify({ index, done: [...done] }));
    } catch {
    }
  }, [guide, index, done]);
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const field = guide.fields[index];
  const total = guide.fields.length;
  const finished = done.size === total;

  const highlights = useMemo<DocumentHighlight[]>(
    () =>
      guide.fields.map((item, position) => ({
        id: item.id,
        page: item.page,
        box: item.box,
        number: position + 1,
        state: position === index ? "active" : done.has(item.id) ? "done" : "todo",
      })),
    [guide.fields, index, done],
  );

  function goTo(position: number) {
    setIndex(position);
    setPage(guide.fields[position].page);
    panel.current?.scrollTo({ top: 0 });
  }

  function completeCurrent() {
    setDone((current) => new Set(current).add(field.id));
    if (index < total - 1) goTo(index + 1);
  }

  return (
    <SourcesProvider sources={guide.sources}>
      <div className="@container h-full min-h-0">
        <div className="flex h-full min-h-0 flex-col @4xl:flex-row">
          <div className="min-h-80 flex-1 @4xl:min-h-0">
            <DocumentViewer
              url={guide.documentUrl}
              title={guide.title}
              page={page}
              onPageChange={setPage}
              highlights={highlights}
              onSelectHighlight={(id) =>
                goTo(guide.fields.findIndex((item) => item.id === id))
              }
            />
          </div>

          <aside
            ref={panel}
            aria-label={`Guide to ${guide.title}`}
            className="flex max-h-[55%] shrink-0 flex-col gap-5 overflow-y-auto border-t border-(--ui-border) bg-(--ui-background) p-4 @4xl:max-h-none @4xl:w-96 @4xl:border-s @4xl:border-t-0"
          >
            <header className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <h2 className="hus-display text-xl">{guide.title}</h2>
                <p className="text-sm text-(--ui-muted-foreground)">{guide.issuer}</p>
              </div>
              {onClose ? (
                <Button data-variant="ghost" aria-label="Close form guide" onClick={onClose}>
                  <XIcon aria-hidden="true" className="size-4" />
                </Button>
              ) : null}
            </header>

            <Progress
              value={done.size}
              max={total}
              aria-label="Fields done"
              className="flex min-w-0 flex-col gap-1.5"
            >
              <p className="text-xs text-(--ui-muted-foreground)">
                {done.size} of {total} fields done
              </p>
              <ProgressTrack className="h-3.5 w-full overflow-hidden rounded-full bg-(--ui-muted)">
                <ProgressIndicator className="h-full rounded-full bg-(--hus-success-bright) transition-[width] duration-500" />
              </ProgressTrack>
            </Progress>

            <section
              aria-label={`Field ${index + 1}: ${field.label}`}
              className="flex flex-col gap-4 rounded-[1.25rem] border-2 border-(--hus-accent) p-5"
            >
              <div className="flex flex-col gap-1">
                <p className="hus-eyebrow">
                  Field {index + 1} of {total} · page {field.page}
                </p>
                <h3 className="hus-display text-xl">{field.label}</h3>
              </div>

              <p className="text-sm leading-relaxed">{field.instruction}</p>

              {field.example ? (
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-medium text-(--ui-muted-foreground)">Example</p>
                  <p className="rounded-xl bg-(--ui-muted) px-3 py-2 font-mono text-sm">
                    {field.example}
                  </p>
                </div>
              ) : null}

              {field.tips?.length ? (
                <ul className="flex flex-col gap-1.5">
                  {field.tips.map((tip) => (
                    <li key={tip} className="flex items-start gap-2 text-sm">
                      <LightbulbIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-(--hus-warning)"
                      />
                      {tip}
                    </li>
                  ))}
                </ul>
              ) : null}

              <SourceList ids={field.sourceIds} context={`field ${index + 1}`} />

              <Field>
                <FieldLabel>Draft your answer</FieldLabel>
                <Input
                  value={answers[field.id] ?? ""}
                  onValueChange={(value) =>
                    setAnswers((current) => ({ ...current, [field.id]: value }))
                  }
                  autoComplete="off"
                />
                <FieldDescription>
                  Optional. It stays on this page and is not saved or sent. Copy it onto the form
                  yourself.
                </FieldDescription>
              </Field>

              <div className="flex flex-wrap gap-2">
                <Button data-variant="solid" onClick={completeCurrent}>
                  <CheckIcon aria-hidden="true" className="size-4" />
                  {index < total - 1 ? "Done, next field" : "Done"}
                </Button>
                <Button disabled={index === 0} onClick={() => goTo(index - 1)}>
                  <ArrowLeftIcon aria-hidden="true" className="size-4" />
                  Back
                </Button>
                <Button disabled={index === total - 1} onClick={() => goTo(index + 1)}>
                  Skip
                  <ArrowRightIcon aria-hidden="true" className="size-4" />
                </Button>
              </div>

              {onAskForHelp ? (
                <Button onClick={() => onAskForHelp(field, index + 1)} className="self-start">
                  <CircleHelpIcon aria-hidden="true" className="size-4" />
                  Ask about this field
                </Button>
              ) : null}
            </section>

            {finished ? (
              <p
                role="status"
                className="rounded-2xl bg-(--hus-success-surface) p-4 text-sm text-(--hus-success)"
              >
                <strong>All fields done.</strong> Read the whole form once more before you
                sign and submit it.
              </p>
            ) : null}

            <nav aria-label="All fields">
              <ol className="flex flex-col gap-1">
                {guide.fields.map((item, position) => {
                  const isDone = done.has(item.id);
                  return (
                    <li key={item.id}>
                      <Button
                        data-variant="ghost"
                        aria-current={position === index ? "step" : undefined}
                        onClick={() => goTo(position)}
                        className={`h-auto w-full justify-start gap-2.5 px-2 py-1.5 text-start font-bold whitespace-normal ${
                          position === index ? "bg-(--hus-accent-surface)" : ""
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-semibold ${
                            isDone
                              ? "bg-(--hus-success-bright) text-(--hus-paper)"
                              : "bg-(--ui-muted) text-(--ui-foreground)"
                          }`}
                        >
                          {isDone ? <CheckIcon className="size-3" strokeWidth={3} /> : position + 1}
                        </span>
                        <span>
                          <span className="sr-only">Go to field {position + 1}: </span>
                          {item.label}
                          {isDone ? <span className="sr-only"> (done)</span> : null}
                        </span>
                      </Button>
                    </li>
                  );
                })}
              </ol>
            </nav>
          </aside>
        </div>
      </div>
    </SourcesProvider>
  );
}
