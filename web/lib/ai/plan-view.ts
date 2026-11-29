import { taskKey, type PlanStepStatus, type TripProgress } from "./schemas";

export type PlanView = {
  title?: string;
  summary?: string;
  deadline?: { date?: string; reason?: string };
  steps?: readonly (PlanStepView | undefined)[];
};
export type PlanStepView = {
  id?: string;
  title?: string;
  detail?: string;
  status?: PlanStepStatus;
  tasks?: readonly (PlanTaskView | undefined)[];
  sourceIds?: readonly (string | undefined)[];
};
export type PlanTaskView = {
  id?: string;
  title?: string;
  doneWhen?: string;
  why?: string;
  effort?: string;
  dueBy?: string;
  done?: boolean;
  action?: {
    kind?: "form" | "download" | "link" | "ask" | "date";
    formId?: string;
    url?: string;
    label?: string;
    message?: string;
    question?: string;
    notBefore?: string;
    notAfter?: string;
    saves?: SavedDate;
  };
  sourceIds?: readonly (string | undefined)[];
};

export type SavedDate = { fact?: "passport_expiry" | "document_expiry"; passport?: string; issuer?: string; kind?: "visa" | "residence_permit" };

export const tasksOf = (step: PlanStepView) => (step.tasks ?? []).filter((task) => task?.id && task.title) as (PlanTaskView & { id: string; title: string })[];

export const isTicked = (step: PlanStepView, task: PlanTaskView, progress: TripProgress | undefined) =>
  Boolean(task.done || step.status === "done" || (step.id && task.id && progress?.[taskKey(step.id, task.id)]));

export function formatDay(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function stepDone(step: PlanStepView, progress: TripProgress | undefined) {
  if (step.status === "done") return true;
  const tasks = tasksOf(step);
  if (tasks.length === 0) return Boolean(step.id && progress?.[taskKey(step.id, "")]);
  return tasks.every((task) => isTicked(step, task, progress));
}

export function planProgress(plan: PlanView, progress: TripProgress | undefined) {
  let done = 0;
  let total = 0;
  for (const step of plan.steps ?? []) {
    if (!step?.title) continue;
    const tasks = tasksOf(step);
    if (tasks.length === 0) {
      total += 1;
      if (stepDone(step, progress)) done += 1;
      continue;
    }
    total += tasks.length;
    done += tasks.filter((task) => isTicked(step, task, progress)).length;
  }
  return { done, total };
}

export function nextThing(plan: PlanView, progress: TripProgress | undefined): { title: string; dueBy?: string } | null {
  for (const step of plan.steps ?? []) {
    if (!step?.title || stepDone(step, progress)) continue;
    const task = tasksOf(step).find((item) => !isTicked(step, item, progress));
    return task ? { title: task.title, dueBy: task.dueBy } : { title: step.title };
  }
  return null;
}

export function latestPlan(messages: unknown): PlanView | null {
  if (!Array.isArray(messages)) return null;
  for (const message of messages.toReversed()) {
    const parts: unknown = (message as { parts?: unknown } | null)?.parts;
    if (!Array.isArray(parts)) continue;
    for (const part of parts.toReversed() as { type?: string; state?: string; input?: PlanView; output?: { plan?: PlanView } }[]) {
      if (part?.type !== "tool-presentPlan" || !part.input || part.state === "output-error") continue;
      return (part.state === "output-available" && part.output?.plan) || part.input;
    }
  }
  return null;
}
