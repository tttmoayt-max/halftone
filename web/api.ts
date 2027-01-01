import type { Item, LiveEvent } from "../server/agent.ts";
import type { Agent, ChatInfo, Effort, Note, Prompt, Usage } from "../server/store.ts";
import type { Meter, Report, SaverSettings, Spent } from "../server/saver.ts";
import type { Appearance } from "../shared/look.ts";
import type { Talk } from "../shared/talk.ts";
import type { Upload } from "./files.ts";

export type { Meter, Report, SaverSettings, Spent, Agent, Appearance, ChatInfo, Item, Note, Prompt, Usage };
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
  saver: SaverSettings;
  spent: Spent;
  talk: Talk;
  /** Whether reading aloud can use a chosen speaker on this computer. */
  canSpeak: boolean;
  /** Names of the MCP servers that are on. */
  servers: string[];
  customTools: { name: string; description: string; asks: boolean }[];
  problems: string[];
  dataDir: string;
}

export async function request(method: string, path: string, body?: unknown) {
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
  approval?: { id: string; name: string; preview: string; always?: boolean };
  error?: string;
  usage?: Usage;
  meter?: Meter;
  /** While /compact runs, and how it went. */
  compacting?: boolean;
  compacted?: { text: string; bad?: boolean };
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
let later = 0, drawCost = 0;
const changed = () => { clearTimeout(later); later = 0; listeners.forEach((fn) => fn()); };
/** Words arrive faster than anyone reads, so draw them in small groups, and in bigger ones when an answer is long and slow to draw. */
const changedSoon = () => { later ||= window.setTimeout(changed, Math.min(400, Math.max(40, drawCost * 5))); };
/** Told how long the newest answer took to draw. */
export const setDrawCost = (ms: number) => { drawCost = ms; };

export async function openChat(id: string) {
  if (live.get(id)?.running || live.get(id)?.compacting) return;
  const chat = await call<{ items: Item[]; usage?: Usage; meter: Meter }>("GET", `chats/${id}`);
  if (live.get(id)?.running || live.get(id)?.compacting) return;
  live.set(id, { items: chat.items, running: false, usage: chat.usage, meter: chat.meter });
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
    case "meter": l.meter = e.meter; break;
    case "result": {
      const t = l.items.find((i) => i.kind === "tool" && i.id === e.id);
      if (t?.kind === "tool") { t.status = e.ok ? "done" : "failed"; t.result = e.text; t.pictures = e.pictures; }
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
  const l: Live = { items: [...items, user], running: true, usage: before?.usage, meter: before?.meter };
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
      if (l.approval) changed(); else changedSoon();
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

export async function answer(id: string, allow: boolean, all = false) {
  const l = live.get(id);
  if (!l?.approval) return;
  const { id: approval } = l.approval;
  l.approval = undefined;
  changed();
  await call("POST", `approvals/${approval}`, { allow, all });
}

/** What /compact does: Claude sums up the older part of a chat, so less is sent from then on. */
export async function compactChat(id: string, focus = "") {
  const l = live.get(id);
  if (!l || l.running || l.compacting) return;
  l.compacting = true; l.compacted = l.error = undefined;
  changed();
  let next: Live = l;
  try {
    const r = await call<{ before: number; after: number; meter: Meter; usage?: Usage; items: Item[] }>("POST", `chats/${id}/clean`, { focus });
    next = { items: r.items, running: false, usage: r.usage, meter: r.meter, compacted: { text: `Cleaned up: ${short(r.before)} down to ${short(r.after)} tokens.` } };
  } catch (e) { l.compacted = { text: (e as Error).message, bad: true }; }
  next.compacting = false;
  live.set(id, next);
  changed();
}
export const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));
