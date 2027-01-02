// What shows while an agent works: its task list, or a single line.
import { useEffect, useState } from "preact/hooks";
import type { Tasks } from "../shared/tasks.ts";
import { Icon } from "./icons.tsx";

const SAY = { completed: "Done", in_progress: "Working on it", pending: "To do" };
const Mark = ({ state }: { state: string }) => <span class={`task-mark ${state}`}>{state === "completed" && <Icon name="check" size={13} />}</span>;

/** `live` while the agent is still at it. */
export const TaskCard = ({ tasks, live }: { tasks: Tasks; live: boolean }) => (
  <section class="tasks" aria-label="Task list">
    {tasks.intro && <p>{tasks.intro}</p>}
    <ul>{tasks.steps.map((s, i) => <li key={i} class={s.status}><Mark state={s.status === "in_progress" && live ? "in_progress spin" : s.status} /><span>{s.text}</span><span class="unseen">{SAY[s.status]}</span></li>)}</ul>
  </section>
);

const time = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
export function Clock({ since }: { since?: number }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  return since ? <small class="clock">{time(Math.max(0, Math.floor((Date.now() - since) / 1000)))}</small> : null;
}
/** For answers without a list. */
export const WorkingCard = ({ text, since }: { text: string; since?: number }) => (
  <section class="tasks" role="status" aria-label={text}><ul><li class="in_progress"><Mark state="in_progress spin" /><span>{text}</span><Clock since={since} /></li></ul></section>
);
