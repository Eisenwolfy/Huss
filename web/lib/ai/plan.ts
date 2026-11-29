import type { Plan, TaskAction, TripProgress } from "./schemas";

export async function checkPlanActions(
  plan: Plan,
  can: { openForm: (formId: string) => Promise<boolean>; download: (url: string) => Promise<string | null> },
): Promise<{ plan: Plan; dropped: string[] }> {
  const dropped: string[] = [];
  const check = async (action: TaskAction | undefined, title: string): Promise<TaskAction | undefined> => {
    if (action?.kind === "form" && !(await can.openForm(action.formId))) {
      dropped.push(`"${title}": there is no form "${action.formId}" to open`);
      return undefined;
    }
    if (action?.kind === "download" || action?.kind === "link") {
      const url = await can.download(action.url);
      if (!url) {
        dropped.push(`"${title}": ${action.url} is not in Huss's stored pages`);
        return undefined;
      }
      return { ...action, url };
    }
    return action;
  };
  const steps = await Promise.all(
    plan.steps.map(async (step) => ({
      ...step,
      ...(step.tasks
        ? {
            tasks: await Promise.all(
              step.tasks.map(async ({ action, ...task }) => {
                const checked = await check(action, task.title);
                return checked ? { ...task, action: checked } : task;
              }),
            ),
          }
        : {}),
    })),
  );
  return { plan: { ...plan, steps }, dropped };
}

export function progressNote(progress: TripProgress, shown?: Plan): string {
  const known = new Set<string>();
  for (const step of shown?.steps ?? []) {
    if (step.status === "done") known.add(`${step.id}/`);
    for (const task of step.tasks ?? []) {
      if (task.done || step.status === "done") known.add(`${step.id}/${task.id}`);
    }
  }
  const items = Object.entries(progress)
    .filter(([key]) => !known.has(key))
    .map(([, item]) => item);
  if (items.length === 0) return "";
  const list = items.map((item) => `- ${item.title}${item.value ? ` (they entered: ${item.value})` : ""}`).join("\n");
  return `A note from the app, not typed by the person. Since the plan was last shown they ticked these tasks as done themselves:\n${list}\nCount them as done and do not ask about them. Do not announce it, thank them for it or say you marked anything: they did it. Do not show the plan again only because of this; mark them done the next time the plan changes for another reason.`;
}

export function profileNote(before: string, now: string): string {
  if (before === now) return "";
  return `A note from the app, not typed by the person. Their profile has changed since your last reply. It now reads:\n${now}\nUse this from here on. If it changes what a destination asks of them, look the rules up again and say what changed.`;
}

export function planGaps(plan: Plan): string {
  const open = plan.steps.filter((step) => step.status !== "done").flatMap((step) => (step.tasks ?? []).filter((task) => !task.done));
  const undated = open.filter((task) => !task.dueBy);
  const deadline = plan.deadline?.date;
  const late = deadline ? open.filter((task) => task.dueBy && task.dueBy > deadline && /hand|submit|apply|lodge/i.test(task.title)) : [];
  const notes: string[] = [];
  if (open.length > 0 && undated.length === open.length) {
    notes.push(
      `No task has a day to have it by${deadline ? "" : ", and the plan has no apply-by date"}. If you know when they travel, send the plan again now with a dueBy on every open task${deadline ? "" : " and, when something must be applied for, a deadline"}, worked back from their travel date. If you do not know when they travel, ask.`,
    );
  } else if (undated.length > 0) {
    notes.push(`These tasks have no day to have them by: ${undated.map((task) => task.title).join("; ")}. Give each a dueBy the next time you send the plan.`);
  }
  if (late.length > 0) {
    notes.push(`These are due after the apply-by date (${deadline}): ${late.map((task) => task.title).join("; ")}. Handing the application in is due on that date or before.`);
  }
  return notes.join(" ");
}
