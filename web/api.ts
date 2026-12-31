import type { Item, LiveEvent } from "../server/agent.ts";
import type { Agent, Effort, Note, Prompt, Usage } from "../server/store.ts";
import type { Appearance } from "../shared/look.ts";
import type { Upload } from "./files.ts";

export type { Agent, Appearance, Item, Note, Prompt, Usage };
export interface ChatInfo { id: string; agentId: string; title: string; updatedAt: string; pinned: boolean }
export interface AppState {
  key: { saved: boolean; end?: string };
  appearance: Appearance;
  agents: Agent[];
  chats: ChatInfo[];
  models: { id: string; name: string; note: string }[];
  efforts: Effort[];
  tones: Agent["tone"][];
  lengths: Agent["length"][];
  prompts: Prompt[];
  customTools: { name: string; description: string; asks: boolean }[];
  problems: string[];
  dataDir: string;
}

async function request(method: string, path: string, body?: unknown) {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("Halftone isn't running. Start it again, then reload this page.");
  }
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? "Something went wrong.");
  return res;
}
export const call = async <T = unknown>(method: string, path: string, body?: unknown): Promise<T> =>
  (await request(method, path, body)).json();

/** One chat's conversation, kept here so it carries on while you look at another chat. */
export interface Live {
  items: Item[];
  running: boolean;
  approval?: { id: string; name: string; preview: string };
  error?: string;
  usage?: Usage;
}
const live = new Map<string, Live>();
const listeners = new Set<() => void>();
export const watchLive = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const getLive = (id: string) => live.get(id);
export const anyRunning = () => [...live.values()].some((l) => l.running);
let onMoment: (kind: "done" | "ask") => void = () => {};
/** Told when an answer finishes or an agent needs a decision. */
let onLook: (a: Appearance) => void = () => {};
/** Told when an agent restyles the app. */
export const setOnLook = (fn: typeof onLook) => { onLook = fn; };
export const setOnMoment = (fn: typeof onMoment) => { onMoment = fn; };
const changed = () => listeners.forEach((fn) => fn());

export async function openChat(id: string) {
  if (live.get(id)?.running) return;
  const chat = await call<{ items: Item[]; usage?: Usage }>("GET", `chats/${id}`);
  if (live.get(id)?.running) return;
  live.set(id, { items: chat.items, running: false, usage: chat.usage });
  changed();
}
export function forgetChat(id: string) { live.delete(id); }

function apply(l: Live, e: LiveEvent) {
  const last = l.items.at(-1);
  switch (e.type) {
    case "text": case "thinking":
      if (last?.kind === e.type) last.text += e.text;
      else l.items.push({ kind: e.type, text: e.text });
      break;
    case "notice": l.items.push({ kind: "notice", text: e.text }); break;
    case "tool": l.items.push({ kind: "tool", id: e.id, name: e.name, input: e.input, status: "running" }); break;
    case "approval": l.approval = e; onMoment("ask"); break;
    case "look": onLook(e.appearance); break;
    case "usage": l.usage = e.usage; break;
    case "result": {
      const t = l.items.find((i) => i.kind === "tool" && i.id === e.id);
      if (t?.kind === "tool") { t.status = e.ok ? "done" : "failed"; t.result = e.text; }
      l.approval = undefined;
      break;
    }
    case "error": l.error = e.text; break;
  }
}

export interface Outgoing { text?: string; files?: Upload[]; /** Replace the last message and its answer. */ retry?: boolean }

export async function sendMessage(id: string, m: Outgoing) {
  const before = live.get(id);
  let items = [...(before?.items ?? [])];
  let user: Item = { kind: "user", text: m.text ?? "", files: m.files?.map((f) => ({ name: f.name, src: f.src, type: f.src ? "image" : f.type === "application/pdf" ? "pdf" : "text" })) };
  if (m.retry) {
    const i = items.findLastIndex((x) => x.kind === "user");
    user = { ...items[i], ...(m.text ? { text: m.text } : {}) } as Item;
    items = items.slice(0, i);
  }
  const l: Live = { items: [...items, user], running: true, usage: before?.usage };
  live.set(id, l);
  changed();
  let finished = false;
  try {
    const res = await request("POST", `chats/${id}/messages`, { text: m.text, retry: m.retry, files: m.files?.map(({ name, type, data }) => ({ name, type, data })) });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + value).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        const e = JSON.parse(line) as LiveEvent;
        if (e.type === "done") finished = true;
        else apply(l, e);
      }
      changed();
    }
    if (!finished) l.error ??= "The connection to Halftone was lost before the agent finished.";
  } catch (e) {
    l.error = finished ? undefined : (e as Error).message;
  }
  l.running = false;
  if (finished) onMoment("done");
  l.approval = undefined;
  for (const i of l.items) if (i.kind === "tool" && i.status === "running") i.status = "failed";
  changed();
}

export async function answer(id: string, allow: boolean) {
  const l = live.get(id);
  if (!l?.approval) return;
  const { id: approval } = l.approval;
  l.approval = undefined;
  changed();
  await call("POST", `approvals/${approval}`, { allow });
}
