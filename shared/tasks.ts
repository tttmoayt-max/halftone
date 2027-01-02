// The short task list an agent keeps while it works, shown in place of everything it does.

export const TASK_TOOL = "task_list";
export interface Task { text: string; status: "pending" | "in_progress" | "completed" }
export interface Tasks { intro: string; steps: Task[] }

/** Reads a list from a tool call. Nothing comes back if it isn't one. */
export function tasksFrom(input: unknown): Tasks | undefined {
  const r = (input && typeof input === "object" ? input : {}) as { intro?: unknown; steps?: unknown };
  const steps = (Array.isArray(r.steps) ? r.steps : []).slice(0, 12).flatMap((s: any): Task[] => {
    const text = typeof s?.text === "string" ? s.text.trim().slice(0, 200) : "";
    return text ? [{ text, status: s.status === "completed" || s.status === "in_progress" ? s.status : "pending" }] : [];
  });
  return steps.length ? { intro: typeof r.intro === "string" ? r.intro.trim().slice(0, 300) : "", steps } : undefined;
}

type Shown = { kind: string; name?: string; input?: unknown };
/** For each answer with a list: where its card goes (the first time it was written) and how the list looks now. */
export function taskCards(items: Shown[], running: boolean): Map<number, Tasks> {
  const cards = new Map<number, Tasks>();
  let first = -1, answered = false;
  const close = (live: boolean) => {
    const t = cards.get(first);
    // The last step is usually still open when the answer is given, because the answer is that step.
    if (t && !live && answered) cards.set(first, { ...t, steps: t.steps.map((s) => (s.status === "in_progress" ? { ...s, status: "completed" } : s)) });
    first = -1; answered = false;
  };
  items.forEach((item, i) => {
    if (item.kind === "user") return close(false);
    if (item.kind === "text") answered = true;
    if (item.kind !== "tool") return;
    answered = false;
    const t = item.name === TASK_TOOL ? tasksFrom(item.input) : undefined;
    if (!t) return;
    if (first < 0) first = i;
    cards.set(first, { intro: t.intro || cards.get(first)?.intro || "", steps: t.steps });
  });
  close(running);
  return cards;
}
