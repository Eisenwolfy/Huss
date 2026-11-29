"use client";

import { useState } from "react";
import {
  CalendarClockIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  DownloadIcon,
  ExternalLinkIcon,
  ListChecksIcon,
  SparklesIcon,
} from "lucide-react";
import { Button } from "@ui-sdk/react/button";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { DateInput } from "@ui-sdk/react/date-input";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { type PlanStepStatus, type TripProgress } from "@/lib/ai/schemas";
import { formatDay, isTicked, nextThing, planProgress, stepDone, tasksOf, type PlanStepView, type PlanTaskView, type PlanView, type SavedDate } from "@/lib/ai/plan-view";
import { SourceList } from "@/components/sources/sources";
import { downloadHref } from "./downloads-card";

export { planProgress } from "@/lib/ai/plan-view";
export type { PlanStepView, PlanTaskView, PlanView, SavedDate } from "@/lib/ai/plan-view";

export type PlanActions = {
  progress: TripProgress;
  today: string;
  onStepDone: (step: { id: string; title: string; number: number }) => void;
  onTick: (stepId: string, task: { id: string; title: string }, done: boolean, value?: string) => void;
  onOpenForm: (formId: string) => void;
  onAsk: (message: string) => void;
  onStuck: (task: { title: string }) => void;
  knownDate?: (saves: SavedDate) => string | undefined;
  onDateGiven?: (saves: SavedDate, date: string) => void;
};

const statusLabel: Record<PlanStepStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  blocked: "Blocked",
};

function Due({ date, today, done }: { date: string; today: string; done: boolean }) {
  const late = !done && date < today;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap ${
        late ? "bg-(--hus-danger-surface) text-(--ui-destructive)" : "bg-(--ui-muted) text-(--ui-muted-foreground)"
      }`}
    >
      <CalendarClockIcon aria-hidden="true" className="size-3" />
      {late ? "was due" : "by"} {formatDay(date)}
    </span>
  );
}

function TaskActions({
  stepId,
  task,
  actions,
  withStuck = true,
  asking: askingProp,
  onAskingChange,
  extra,
}: {
  stepId: string;
  task: PlanTaskView & { id: string; title: string };
  actions: PlanActions;
  withStuck?: boolean;
  asking?: boolean;
  onAskingChange?: (asking: boolean) => void;
  extra?: React.ReactNode;
}) {
  const { action } = task;
  const [askingOwn, setAskingOwn] = useState(false);
  const asking = askingProp ?? askingOwn;
  const setAsking = onAskingChange ?? setAskingOwn;
  const known = action?.kind === "date" && action.saves ? actions.knownDate?.(action.saves) : undefined;
  const [typed, setDate] = useState<string | null>(null);
  const date = typed ?? known ?? null;
  const tooEarly = Boolean(date && action?.notBefore && date < action.notBefore);
  const tooLate = Boolean(date && action?.notAfter && date > action.notAfter);

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-2">
      <div className={`flex min-w-0 items-center gap-2 ${extra ? "" : "flex-wrap"}`}>
        {action?.kind === "form" && action.formId ? (
          <Button data-variant="solid" onClick={() => actions.onOpenForm(action.formId!)} className="h-auto min-h-10 max-w-full py-1.5 text-start whitespace-normal">
            Fill it in with me
          </Button>
        ) : action?.kind === "download" && action.url ? (
          <Button data-variant="solid" render={<a href={downloadHref(action.url)} download />} className="h-auto min-h-10 max-w-full py-1.5 text-start whitespace-normal">
            <DownloadIcon aria-hidden="true" className="size-4 shrink-0" />
            {action.label || "Download"}
          </Button>
        ) : action?.kind === "link" && action.url && action.label ? (
          <Button data-variant="solid" render={<a href={action.url} target="_blank" rel="noreferrer" />} className="h-auto min-h-10 max-w-full py-1.5 text-start whitespace-normal">
            <ExternalLinkIcon aria-hidden="true" className="size-4 shrink-0" />
            {action.label}
          </Button>
        ) : action?.kind === "ask" && action.label && action.message ? (
          <Button data-variant="solid" onClick={() => actions.onAsk(action.message!)} className="h-auto min-h-10 max-w-full py-1.5 text-start whitespace-normal">
            <SparklesIcon aria-hidden="true" className="size-4 shrink-0" />
            {action.label}
          </Button>
        ) : action?.kind === "date" && action.label && action.question ? (
          <Button data-variant="solid" aria-expanded={asking} onClick={() => setAsking(!asking)} className="h-auto min-h-10 max-w-full py-1.5 text-start whitespace-normal">
            {action.label}
          </Button>
        ) : (
          <Button
            data-variant="solid"
            onClick={() => actions.onAsk(`Help me with this task: "${task.title}". What exactly do I do, and where?`)}
            className="h-auto min-h-10 max-w-full py-1.5 text-start whitespace-normal"
          >
            <SparklesIcon aria-hidden="true" className="size-4 shrink-0" />
            Help me with this
          </Button>
        )}
        {extra}
        {withStuck ? (
          <Button data-variant="ghost" onClick={() => actions.onStuck(task)} className="h-auto py-1.5 text-sm">
            I can&apos;t get this
          </Button>
        ) : null}
      </div>
      {asking && action?.kind === "date" ? (
        <div className="flex flex-col gap-2 rounded-2xl bg-(--ui-muted) p-3 text-sm">
          <Field className="flex flex-wrap items-center gap-2">
            <FieldLabel className="font-bold">{action.question}</FieldLabel>
            <DateInput value={date} onValueChange={setDate} />
          </Field>
          {known && date === known ? (
            <p className="text-xs text-(--ui-muted-foreground)">From your profile. Change it here if it is out of date.</p>
          ) : null}
          {date ? (
            tooEarly || tooLate ? (
              <div className="flex flex-wrap items-center gap-2">
                <p role="status" className="font-bold text-(--ui-destructive)">
                  {formatDay(date)} is too {tooEarly ? "early" : "late"}: it has to be {formatDay((tooEarly ? action.notBefore : action.notAfter)!)} or{" "}
                  {tooEarly ? "later" : "earlier"}.
                </p>
                <Button
                  onClick={() =>
                    actions.onAsk(`${action.question} ${formatDay(date)}. That is too ${tooEarly ? "early" : "late"} for "${task.title}". What do I do now?`)
                  }
                >
                  Ask Huss what to do
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <p role="status" className="font-bold text-(--hus-success)">
                  {formatDay(date)} is fine.
                </p>
                <Button
                  data-variant="solid"
                  onClick={() => {
                    if (action.saves && date !== known) actions.onDateGiven?.(action.saves, date);
                    actions.onTick(stepId, task, true, formatDay(date));
                    setAsking(false);
                  }}
                >
                  <CheckIcon aria-hidden="true" className="size-4" />
                  Tick it off
                </Button>
              </div>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function PlanCard({
  plan,
  streaming = false,
  flat = false,
  actions,
}: {
  plan: PlanView;
  streaming?: boolean;
  flat?: boolean;
  actions?: PlanActions;
}) {
  const steps = (plan.steps ?? []).filter((step) => step?.title) as PlanStepView[];
  const progress = actions?.progress;
  const count = planProgress(plan, progress);
  const nextIndex = steps.findIndex((step) => !stepDone(step, progress));

  return (
    <section
      aria-label={plan.title ? `Plan: ${plan.title}` : "Plan"}
      className={`flex flex-col gap-5 ${flat ? "px-3 pb-3" : "hus-card hus-rise p-5"}`}
    >
      <header className="flex flex-col gap-1">
        <p className="hus-eyebrow flex items-center gap-1.5">
          <ListChecksIcon aria-hidden="true" className="size-4" />
          Your plan
        </p>
        <h3 className="hus-display text-xl">
          {plan.title ?? "Putting your plan together…"}
        </h3>
        {plan.summary ? (
          <p className="text-sm text-(--ui-muted-foreground)">{plan.summary}</p>
        ) : null}
        {plan.deadline?.date ? (
          <p className="mt-1 rounded-2xl bg-(--hus-accent-surface) px-3 py-2 text-sm">
            <strong>Apply by {formatDay(plan.deadline.date)}.</strong> {plan.deadline.reason}
          </p>
        ) : null}
      </header>

      {steps.length > 0 ? (
        <Progress
          value={count.done}
          max={Math.max(count.total, 1)}
          aria-label="Plan progress"
          className="flex min-w-0 flex-col gap-1.5"
        >
          <p className="text-xs text-(--ui-muted-foreground)">
            {count.done} of {count.total} done
            {streaming ? " · still writing…" : ""}
          </p>
          <ProgressTrack className="h-3.5 w-full overflow-hidden rounded-full bg-(--ui-muted)">
            <ProgressIndicator className="h-full rounded-full bg-(--hus-success-bright) transition-[width] duration-500" />
          </ProgressTrack>
        </Progress>
      ) : null}

      <ol className="flex flex-col">
        {steps.map((step, index) => {
          const status = stepDone(step, progress) ? "done" : (step.status ?? "todo");
          const isNext = index === nextIndex;
          const tasks = tasksOf(step);
          const ticked = tasks.filter((task) => isTicked(step, task, progress)).length;
          const live = isNext && actions && step.id && !streaming ? actions : undefined;
          return (
            <li
              key={step.id ?? index}
              className="relative flex gap-3 pb-5 last:pb-0"
              aria-current={isNext ? "step" : undefined}
            >
              {index < steps.length - 1 ? (
                <span
                  aria-hidden="true"
                  className="absolute start-[0.6875rem] top-7 bottom-0 w-px bg-(--ui-border)"
                />
              ) : null}
              <StatusIcon status={status} />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <h4
                    className={`font-extrabold ${status === "done" ? "text-(--ui-muted-foreground) line-through" : ""}`}
                  >
                    <span className="text-(--ui-muted-foreground)">{index + 1}. </span>
                    {step.title}
                  </h4>
                  <span className="text-xs text-(--ui-muted-foreground)">
                    {tasks.length && status !== "done" ? `${ticked} of ${tasks.length} done` : statusLabel[status]}
                  </span>
                </div>
                {step.detail && status !== "done" ? (
                  <p className="text-sm whitespace-pre-line text-(--ui-foreground)">
                    {step.detail}
                  </p>
                ) : null}

                {tasks.length && status !== "done" ? (
                  <ul aria-label={`What step ${index + 1} takes`} className="flex flex-col gap-2">
                    {tasks.map((task) => {
                      const isDone = isTicked(step, task, progress);
                      return (
                        <li
                          key={task.id}
                          className={`flex flex-col gap-2 rounded-2xl border-2 p-3 ${
                            isDone ? "border-transparent bg-(--ui-muted)" : "border-(--hus-line)"
                          }`}
                        >
                          <div className="flex flex-col gap-1.5">
                            <label data-slot="label" className="-m-1 flex min-w-0 cursor-pointer items-start gap-2.5 p-1 text-sm font-bold">
                              <Checkbox
                                aria-label={task.title}
                                className={`mt-0.5 size-5 shrink-0 ${isNext ? "" : "hidden"}`}
                                checked={isDone}
                                disabled={!live || Boolean(task.done)}
                                onCheckedChange={(checked) => live?.onTick(step.id!, task, checked === true)}
                              >
                                <CheckboxIndicator>
                                  <CheckIcon aria-hidden="true" />
                                </CheckboxIndicator>
                              </Checkbox>
                              {isNext ? null : (
                                <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-(--ui-muted-foreground)" />
                              )}
                              <span className={`min-w-0 break-words ${isDone ? "text-(--ui-muted-foreground) line-through" : ""}`}>
                                {task.title}
                              </span>
                            </label>
                            {task.dueBy && !isDone ? (
                              <div>
                                <Due date={task.dueBy} today={actions?.today ?? ""} done={isDone} />
                              </div>
                            ) : null}
                          </div>
                          {!isDone && isNext ? (
                            <>
                              {task.doneWhen ? (
                                <p className="text-sm break-words">
                                  <span className="font-bold">Done when: </span>
                                  {task.doneWhen}
                                </p>
                              ) : null}
                              {task.effort || task.why ? (
                                <p className="text-xs break-words text-(--ui-muted-foreground)">
                                  {[task.effort, task.why].filter(Boolean).join(" · ")}
                                </p>
                              ) : null}
                              {live ? <TaskActions stepId={step.id!} task={task} actions={live} /> : null}
                              {!streaming ? <SourceList ids={task.sourceIds} context={task.title} quiet /> : null}
                            </>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}

                {status !== "done" && !streaming ? (
                  <SourceList ids={step.sourceIds} context={`step ${index + 1}`} quiet={tasks.some((task) => task.sourceIds?.some(Boolean))} />
                ) : null}
                {live && step.title && tasks.length === 0 ? (
                  <div>
                    <Button
                      data-variant="solid"
                      className="h-auto min-h-10 max-w-full py-1.5 whitespace-normal"
                      onClick={() => live.onStepDone({ id: step.id!, title: step.title!, number: index + 1 })}
                    >
                      <CheckIcon aria-hidden="true" className="size-4" />
                      I&apos;ve done step {index + 1}
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function NextUp({
  plan,
  actions,
  onOpenPlan,
  className = "",
}: {
  plan: PlanView;
  actions: PlanActions;
  onOpenPlan: () => void;
  className?: string;
}) {
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const steps = (plan.steps ?? []).filter((step) => step?.title) as PlanStepView[];
  const index = steps.findIndex((step) => !stepDone(step, actions.progress));
  const step = steps[index];
  if (!step?.id || !step.title) return null;
  const task = tasksOf(step).find((item) => !isTicked(step, item, actions.progress));
  const here = `${step.id}/${task?.id ?? ""}`;
  const asking = askingFor === here;
  const title = task?.title ?? step.title;
  const asksDate = Boolean(task?.action?.kind === "date" && task.action.label && task.action.question);
  const tick = () => {
    if (!task) actions.onStepDone({ id: step.id!, title: step.title!, number: index + 1 });
    else if (asksDate) setAskingFor(asking ? null : here);
    else actions.onTick(step.id!, task, true);
  };
  const details = [task?.effort, task?.why].filter(Boolean).join(" · ");
  const tickButton = (
    <Tooltip>
      <TooltipTrigger
        render={<Button />}
        aria-label={`Mark as done: ${title}`}
        aria-expanded={asksDate ? asking : undefined}
        onClick={tick}
        className="min-h-10 shrink-0 px-3 text-(--hus-success)"
      >
        <CheckIcon aria-hidden="true" className="size-5" strokeWidth={3} />
      </TooltipTrigger>
      <TooltipContent>Mark as done</TooltipContent>
    </Tooltip>
  );

  return (
    <section aria-label="What to do now" className={`hus-card overflow-hidden ${className}`}>
      <div className="flex flex-col gap-1 px-4 pt-3 pb-4">
        <p className="text-xs leading-6 text-(--ui-muted-foreground)">
          <span className="hus-eyebrow me-2">Now</span>
          <span className="me-2">
            Step {index + 1} of {steps.length} · {step.title}
          </span>
          {task?.dueBy ? <Due date={task.dueBy} today={actions.today} done={false} /> : null}
        </p>
        <p className="font-extrabold break-words">{title}</p>
        <div className="pt-2">
          {task ? (
            <TaskActions
              stepId={step.id}
              task={task}
              actions={actions}
              withStuck={false}
              asking={asking}
              onAskingChange={(next) => setAskingFor(next ? here : null)}
              extra={tickButton}
            />
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <Button
                data-variant="solid"
                onClick={() => actions.onAsk(`Help me with this step: "${step.title}". What exactly do I do, and where?`)}
                className="h-auto min-h-10 max-w-full py-1.5 text-start whitespace-normal"
              >
                <SparklesIcon aria-hidden="true" className="size-4 shrink-0" />
                Help me with this
              </Button>
              {tickButton}
            </div>
          )}
        </div>
      </div>
      <Collapsible key={here}>
        <div className="flex items-center justify-between gap-2 border-t-2 border-(--hus-line) px-2 py-1">
          <CollapsibleTrigger
            data-variant="ghost"
            className="h-auto gap-1.5 py-1.5 text-sm [--press:0px] [&[data-panel-open]>svg]:rotate-180"
          >
            Details
            <ChevronDownIcon aria-hidden="true" className="size-4 transition-transform" />
          </CollapsibleTrigger>
          <Button data-variant="ghost" onClick={onOpenPlan} className="h-auto gap-1.5 py-1.5 text-sm">
            <ListChecksIcon aria-hidden="true" className="size-4" />
            Whole plan
          </Button>
        </div>
        <CollapsiblePanel>
          <div className="flex flex-col gap-3 px-4 pt-1 pb-4 text-sm">
            {task?.doneWhen ? (
              <div className="flex gap-2.5 rounded-2xl bg-(--hus-success-surface) p-3">
                <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--hus-success)" />
                <p className="min-w-0 break-words">
                  <span className="block font-extrabold">Done when</span>
                  {task.doneWhen}
                </p>
              </div>
            ) : null}
            {details ? <p className="break-words text-(--ui-muted-foreground)">{details}</p> : null}
            <div className="flex flex-wrap items-center gap-x-1">
              <span className="text-(--ui-muted-foreground)">Stuck?</span>
              <Button data-variant="ghost" onClick={() => actions.onStuck({ title })} className="h-auto px-2 py-1 text-sm">
                I can&apos;t get this
              </Button>
            </div>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

export function PlanNote({
  plan,
  progress,
  streaming = false,
  current = true,
  pinned = false,
  onOpen,
}: {
  plan: PlanView;
  progress?: TripProgress;
  streaming?: boolean;
  current?: boolean;
  pinned?: boolean;
  onOpen?: () => void;
}) {
  const steps = (plan.steps ?? []).filter((step) => step?.title) as PlanStepView[];
  const count = planProgress(plan, progress);
  const next = nextThing(plan, progress);

  if (!current) {
    return (
      <p className="flex items-center gap-2 self-start rounded-full bg-(--ui-muted) px-3 py-1.5 text-sm font-bold text-(--ui-muted-foreground)">
        <ListChecksIcon aria-hidden="true" className="size-4" />
        Updated the plan
      </p>
    );
  }

  return (
    <section
      aria-label={plan.title ? `Plan: ${plan.title}` : "Plan"}
      className="hus-card hus-rise flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5"
    >
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
        <p className="hus-eyebrow flex items-center gap-1.5">
          <ListChecksIcon aria-hidden="true" className="size-4" />
          {streaming ? "Writing your plan…" : "Your plan"}
        </p>
        <p className="font-extrabold wrap-anywhere">{plan.title ?? "Putting your plan together…"}</p>
        {steps.length > 0 ? (
          <Progress
            value={count.done}
            max={Math.max(count.total, 1)}
            aria-label="Plan progress"
            className="flex min-w-0 items-center gap-2.5"
          >
            <ProgressTrack className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-(--ui-muted)">
              <ProgressIndicator className="h-full rounded-full bg-(--hus-success-bright) transition-[width] duration-500" />
            </ProgressTrack>
            <span className="text-xs font-bold whitespace-nowrap text-(--ui-muted-foreground)">
              {count.done} of {count.total} done
            </span>
          </Progress>
        ) : null}
        {!streaming && steps.length > 0 ? (
          <p className="text-sm text-(--ui-muted-foreground)">
            {next ? (
              <>
                Next: <span className="font-bold text-(--ui-foreground)">{next.title}</span>
              </>
            ) : (
              "Everything is done."
            )}
          </p>
        ) : null}
      </div>
      {onOpen ? (
        <Button onClick={onOpen} className={pinned ? "xl:hidden" : ""}>
          See the steps
        </Button>
      ) : null}
    </section>
  );
}

function StatusIcon({ status }: { status: PlanStepStatus }) {
  const base = "relative z-10 mt-0.5 flex size-[1.4375rem] shrink-0 items-center justify-center rounded-full";
  switch (status) {
    case "done":
      return (
        <span aria-hidden="true" className={`${base} hus-pop bg-(--hus-success-bright) text-(--hus-paper)`}>
          <CheckIcon className="size-3.5" strokeWidth={3} />
        </span>
      );
    case "in_progress":
      return (
        <span aria-hidden="true" className={`${base} bg-(--ui-background) text-(--hus-accent)`}>
          <CircleDotIcon className="size-[1.4375rem]" />
        </span>
      );
    case "blocked":
      return (
        <span aria-hidden="true" className={`${base} bg-(--ui-background) text-(--ui-destructive)`}>
          <CircleAlertIcon className="size-[1.4375rem]" />
        </span>
      );
    default:
      return (
        <span aria-hidden="true" className={`${base} bg-(--ui-background) text-(--ui-muted-foreground)`}>
          <CircleDashedIcon className="size-[1.4375rem]" />
        </span>
      );
  }
}
