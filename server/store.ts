import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { rewindArtifacts } from "./artifacts.ts";
import { addSpend, chatSize, cleanSaver, type Spend } from "./saver.ts";
import type { ServerConfig } from "./mcp.ts";
import { cleanTalk } from "../shared/talk.ts";
import { cleanMessages, type SharedChat } from "../shared/chats.ts";
import { cleanAppearance, DEFAULT_APPEARANCE, isTheme, saveLook, wear } from "../shared/look.ts";
import { infoOfArtifact, type Artifact, type ArtifactInfo } from "../shared/artifacts.ts";
import { cleanProfile, styleOf, type Profile } from "../shared/profile.ts";

/** The Claude models offered in the app, with prices in dollars per million tokens. Add a line to offer another. */
export const MODELS = [
  { id: "claude-opus-5-6", name: "Claude Opus 5.6", note: "Best for most work", fallbacks: true, price: { in: 4, out: 20, cached: 0.2 } },
  { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", note: "Capable, costs less", fallbacks: true, price: { in: 2, out: 10, cached: 0.1 } },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", note: "Fastest and cheapest", fallbacks: false, price: { in: 0.1, out: 0.5, cached: 0.01 } },
  { id: "claude-fable-5-2", name: "Claude Fable 5.2", note: "Most capable, costs the most", fallbacks: true, price: { in: 8, out: 40, cached: 0.2 } },
];

export const TONES = ["natural", "friendly", "formal", "playful", "blunt"] as const;
export const LENGTHS = ["natural", "short", "detailed"] as const;
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface Agent {
  id: string;
  name: string;
  icon: string;
  instructions: string;
  model: string;
  effort: Effort;
  tone: (typeof TONES)[number];
  length: (typeof LENGTHS)[number];
  /** Messages offered as buttons in an empty chat. */
  starters: string[];
  /** A theme for this agent's chats. Empty means the app's own theme. */
  theme: string;
  tools: { webSearch: boolean; webFetch: boolean; notes: boolean; files: boolean; code: boolean; /** May restyle the app. */ look: boolean; /** May use the connected MCP servers. */ servers: boolean; /** May make things that open beside the chat. */ artifacts: boolean; /** Keeps a short task list while it works. */ tasks: boolean };
  /** Names of drop-in tools (from the tools folder) this agent may use. */
  customTools: string[];
  /** The one folder the file tools can reach. Empty means no folder. */
  folder: string;
  createdAt: string;
}

export interface Note { id: string; text: string; createdAt: string }
export interface Prompt { id: string; name: string; text: string }
/** A file every chat with an agent can use. */
export interface Knowledge { id: string; name: string; type: string; data: string }
export interface Usage { input: number; output: number; dollars: number }

export interface Chat {
  id: string;
  agentId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  pinned?: boolean;
  /** Picked for this chat, in place of the agent's own. */
  model?: string;
  effort?: Effort;
  style?: string;
  artifacts?: Artifact[];
  usage?: Usage;
  container?: { id: string; expiresAt: string };
  /** A clean-up: this summary is sent in place of the messages before upTo. They stay readable in the app. */
  trim?: { upTo: number; summary: string };
  /** When the chat was last summarized, by a clean-up or by Claude itself. */
  compactedAt?: number;
  /** Tokens Claude read for the last reply, and how long it keeps them ready at a lower price. */
  context?: number;
  cacheUntil?: number;
  /** Where an imported chat came from. */
  imported?: { from: SharedChat["from"]; source: string; at: string };
}
export interface ChatInfo { id: string; agentId: string; title: string; updatedAt: string; pinned: boolean; source?: string; /** Tokens Claude reads when it continues, and what the chat has cost. */ size: number; dollars: number;
  model?: string; effort?: Effort; style?: string; artifacts?: ArtifactInfo[] }
const infoOf = (chat: Chat): ChatInfo => {
  const { id, agentId, title, updatedAt, pinned, imported, model, effort, style, artifacts } = chat;
  return { id, agentId, title, updatedAt, pinned: !!pinned, size: chatSize(chat), dollars: chat.usage?.dollars ?? 0, ...(imported?.source ? { source: imported.source } : {}),
    ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(style ? { style } : {}), ...(artifacts?.length ? { artifacts: artifacts.map(infoOfArtifact) } : {}) };
};

/** A chat as it goes into an export: words, pictures and files, without tool steps or thinking. */
export function shareChat(c: Chat): SharedChat {
  const messages = c.messages.map((m) => ({
    role: m.role, // cited answers arrive in pieces, so join them without gaps
    content: m.role === "assistant" && Array.isArray(m.content) ? m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("") : m.content,
  }));
  return { title: c.title, from: c.imported?.from ?? "Halftone", source: c.imported?.source || `halftone:${c.id}`, createdAt: c.createdAt, updatedAt: c.updatedAt, messages: cleanMessages(messages) };
}

const oneOf = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;
const text = (value: unknown, max: number, fallback = "") =>
  typeof value === "string" ? value.slice(0, max) : fallback;

/** Turns untrusted input (a form or an imported file) into a valid agent. */
export function cleanAgent(raw: unknown, base?: Agent): Agent {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const t = (r.tools ?? {}) as Record<string, unknown>;
  return {
    id: base?.id ?? randomUUID(),
    createdAt: base?.createdAt ?? new Date().toISOString(),
    name: text(r.name, 60).trim() || "Untitled agent",
    icon: [...text(r.icon, 16).trim()].slice(0, 2).join("") || "●",
    instructions: text(r.instructions, 50_000),
    model: oneOf(r.model, MODELS.map((m) => m.id), MODELS[0].id),
    effort: oneOf(r.effort, EFFORTS, "medium"),
    tone: oneOf(r.tone, TONES, "natural"),
    length: oneOf(r.length, LENGTHS, "natural"),
    starters: Array.isArray(r.starters) ? r.starters.map((x: unknown) => text(x, 300).trim()).filter(Boolean).slice(0, 6) : [],
    theme: isTheme(r.theme) ? r.theme : "",
    tools: {
      webSearch: t.webSearch === true, webFetch: t.webFetch === true,
      notes: t.notes === true, files: t.files === true, code: t.code === true, look: t.look !== false, servers: t.servers !== false, artifacts: t.artifacts !== false, tasks: t.tasks !== false,
    },
    customTools: Array.isArray(r.customTools)
      ? r.customTools.filter((n: unknown): n is string => typeof n === "string").slice(0, 100) : [],
    folder: text(r.folder, 1000).trim(),
  };
}

/** What goes in a shared agent file: no folder path, no notes, no chats. */
export function exportAgent(a: Agent) {
  const { id, createdAt, folder, ...shared } = a;
  return { halftone: 1, agent: shared };
}

export function importAgent(raw: unknown): Agent {
  const r = raw as { halftone?: unknown; agent?: unknown } | null;
  if (!r || typeof r !== "object" || r.halftone !== 1 || !r.agent || typeof r.agent !== "object")
    throw new Error("That file isn't a Halftone agent.");
  const agent = cleanAgent(r.agent);
  return { ...agent, folder: "", tools: { ...agent.tools, servers: false } }; // someone else's agent doesn't get your other apps until you say so
}

export function cleanPrompts(raw: unknown): Prompt[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 200).map((p) => ({ id: randomUUID(), name: text(p?.name, 60).trim(), text: text(p?.text, 20_000).trim() }))
    .filter((p) => p.name && p.text);
}

export type Picks = Pick<Chat, "model" | "effort" | "style">;
/** What was picked for one chat. Nothing, or something unknown, means the agent's own. */
export function cleanPicks(raw: any, profile: Profile): Picks {
  return {
    ...("model" in raw ? { model: MODELS.find((m) => m.id === raw.model)?.id } : {}),
    ...("effort" in raw ? { effort: EFFORTS.find((e) => e === raw.effort) } : {}),
    ...("style" in raw ? { style: styleOf(profile, String(raw.style))?.id } : {}),
  };
}

const ID = /^[0-9a-f-]{36}$/;

/** Everything the app remembers, as JSON files in one folder. */
export class Store {
  readonly dir: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(dir = process.env.HALFTONE_DATA || path.join(os.homedir(), ".halftone")) {
    this.dir = path.resolve(dir);
  }

  async init() {
    await fs.mkdir(path.join(this.dir, "chats"), { recursive: true, mode: 0o700 });
    await this.welcomeLook();
    if ((await this.read<Agent[]>("agents.json")) === undefined) {
      await this.write("agents.json", [cleanAgent({
        name: "Assistant", icon: "◐",
        instructions: "You are a helpful, plain-spoken assistant. Keep answers short unless asked for detail.",
        tools: { webSearch: true, webFetch: true, notes: true },
      })]);
    }
  }

  private async read<T>(file: string): Promise<T | undefined> {
    try {
      return JSON.parse(await fs.readFile(path.join(this.dir, file), "utf8")) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new Error(`Couldn't read ${path.join(this.dir, file)}: ${(e as Error).message}`);
    }
  }
  /** Writes to a temporary file first, so a crash can't leave half a file. */
  private async write(file: string, data: unknown, indent = 2) {
    const full = path.join(this.dir, file);
    const tmp = `${full}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, indent), { mode: 0o600 });
    await fs.rename(tmp, full);
  }
  /** Runs read-then-write changes one at a time, so none is lost. */
  private change<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  // API key
  async key() { return (await this.read<{ apiKey?: string }>("key.json"))?.apiKey; }
  setKey(apiKey: string) { return this.change(() => this.write("key.json", { apiKey })); }
  removeKey() { return this.change(() => fs.rm(path.join(this.dir, "key.json"), { force: true })); }

  // Appearance
  async appearance() { const raw = await this.read("appearance.json"); return raw === undefined ? DEFAULT_APPEARANCE : cleanAppearance(raw); }
  /** Version 2 came with a new look. Puts it on once, and keeps the one the person had among their own themes. */
  private welcomeLook() {
    return this.change(async () => {
      const raw = await this.read<{ version?: number }>("appearance.json");
      if (!raw || raw.version === 3) return;
      const before = cleanAppearance(raw);
      // Version 2 was Halftone 2.0, which started with Clay. Anything else there was the person's own choice.
      const next = raw.version === 2 ? (before.theme === "clay" && !before.wearing ? wear(before, "tide") : before)
        : before.mine.length < 40 ? wear(saveLook(before, "My look before 2.0"), "tide") : before;
      await this.write("appearance.json", { version: 3, ...next });
    });
  }
  setAppearance(raw: unknown) {
    return this.change(async () => {
      const a = cleanAppearance(raw);
      await this.write("appearance.json", { version: 3, ...a });
      return a;
    });
  }

  // The person's own background picture
  setBackground(picture: Buffer) { return this.change(() => fs.writeFile(path.join(this.dir, "background"), picture, { mode: 0o600 })); }
  background() { return fs.readFile(path.join(this.dir, "background")).catch(() => undefined); }
  removeBackground() { return this.change(() => fs.rm(path.join(this.dir, "background"), { force: true })); }

  // Saved prompts
  async prompts() { return (await this.read<Prompt[]>("prompts.json")) ?? []; }
  setPrompts(raw: unknown) {
    return this.change(async () => {
      const prompts = cleanPrompts(raw);
      await this.write("prompts.json", prompts);
      return prompts;
    });
  }

  // The person, and their writing styles
  async profile() { return cleanProfile(await this.read("profile.json")); }
  setProfile(raw: unknown) { return this.change(async () => { const p = cleanProfile(raw); await this.write("profile.json", p); return p; }); }

  // Files an agent always has at hand
  async knowledge(agentId: string) { return ID.test(agentId) ? (await this.read<Knowledge[]>(`knowledge-${agentId}.json`)) ?? [] : []; }
  changeKnowledge(agentId: string, fn: (all: Knowledge[]) => Knowledge[]) {
    return this.change(async () => { const all = fn(await this.knowledge(agentId)); await this.write(`knowledge-${agentId}.json`, all, 0); return all; });
  }

  // Token saver
  async saver() { return cleanSaver(await this.read("saver.json")); }
  setSaver(raw: unknown) {
    return this.change(async () => { const s = cleanSaver(raw); await this.write("saver.json", s); return s; });
  }
  async spends() { return (await this.read<Spend[]>("usage.json")) ?? []; }
  addSpend(s: Omit<Spend, "at">) {
    return this.change(async () => { const log = addSpend(await this.spends(), s); await this.write("usage.json", log, 0); return log; });
  }

  // Talking and reading aloud
  async talk() { return cleanTalk(await this.read("talk.json")); }
  setTalk(raw: unknown) { return this.change(async () => { const t = cleanTalk(raw); await this.write("talk.json", t); return t; }); }

  // MCP servers
  async servers() { return (await this.read<ServerConfig[]>("servers.json")) ?? []; }
  changeServers(fn: (all: ServerConfig[]) => ServerConfig[]) { return this.change(async () => this.write("servers.json", fn(await this.servers()))); }

  // Agents
  /** Cleaned on the way in, so agents saved by an older version gain the newer settings. */
  async agents() { return ((await this.read<Agent[]>("agents.json")) ?? []).map((a) => cleanAgent(a, a)); }
  async agent(id: string) { return (await this.agents()).find((a) => a.id === id); }
  addAgent(agent: Agent) {
    return this.change(async () => {
      await this.write("agents.json", [...(await this.agents()), agent]);
      return agent;
    });
  }
  updateAgent(id: string, raw: unknown) {
    return this.change(async () => {
      const all = await this.agents();
      const i = all.findIndex((a) => a.id === id);
      if (i < 0) return undefined;
      all[i] = cleanAgent(raw, all[i]);
      await this.write("agents.json", all);
      return all[i];
    });
  }
  async removeAgent(id: string) {
    for (const c of await this.chats()) if (c.agentId === id) await this.removeChat(c.id);
    return this.change(async () => {
      await this.write("agents.json", (await this.agents()).filter((a) => a.id !== id));
      const notes = await this.allNotes();
      delete notes[id];
      await this.write("notes.json", notes);
      if (ID.test(id)) await fs.rm(path.join(this.dir, `knowledge-${id}.json`), { force: true });
    });
  }

  // Notes
  private async allNotes() { return (await this.read<Record<string, Note[]>>("notes.json")) ?? {}; }
  async notes(agentId: string) { return (await this.allNotes())[agentId] ?? []; }
  addNote(agentId: string, body: string) {
    return this.change(async () => {
      const all = await this.allNotes();
      const note = { id: randomUUID().slice(0, 8), text: body.slice(0, 5000), createdAt: new Date().toISOString() };
      all[agentId] = [...(all[agentId] ?? []), note];
      await this.write("notes.json", all);
      return note;
    });
  }
  removeNote(agentId: string, noteId: string) {
    return this.change(async () => {
      const all = await this.allNotes();
      const before = all[agentId] ?? [];
      all[agentId] = before.filter((n) => n.id !== noteId);
      await this.write("notes.json", all);
      return all[agentId].length < before.length;
    });
  }

  // Chats
  /** Finds words in what was said, newest chats first. */
  async search(query: string, stopped: () => boolean): Promise<{ id: string; text: string }[]> {
    const q = query.toLowerCase().replace(/\s+/g, " ").trim(), hits: { id: string; text: string }[] = [];
    if (q.length < 2) return hits;
    for (const { id } of (await this.chats()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      if (stopped() || hits.length >= 20) break;
      for (const m of (await this.chat(id).catch(() => undefined))?.messages ?? []) {
        const said = (typeof m.content === "string" ? m.content : (m.content ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ")).replace(/\s+/g, " ");
        const at = said.toLowerCase().indexOf(q);
        if (at < 0) continue;
        hits.push({ id, text: `${at > 40 ? "…" : ""}${said.slice(Math.max(0, at - 40), at + 100)}` });
        break;
      }
    }
    return hits;
  }
  private infos?: Promise<Map<string, ChatInfo>>;
  /** What the chat list needs, read once and then kept up to date, so thousands of chats stay quick. */
  private chatInfos() {
    return (this.infos ??= (async () => {
      const files = (await fs.readdir(path.join(this.dir, "chats"))).filter((f) => f.endsWith(".json"));
      const all = new Map<string, ChatInfo>();
      for (let i = 0; i < files.length; i += 50)
        for (const c of await Promise.all(files.slice(i, i + 50).map((f) => this.read<Chat>(`chats/${f}`).catch(() => undefined)))) if (c) all.set(c.id, infoOf(c));
      return all;
    })().catch((e) => { this.infos = undefined; throw e; }));
  }
  async chats() {
    return [...(await this.chatInfos()).values()].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  }
  async chat(id: string) { return ID.test(id) ? this.read<Chat>(`chats/${id}.json`) : undefined; }
  async addChat(agentId: string, picks: Picks = {}): Promise<Chat> {
    const now = new Date().toISOString();
    const chat: Chat = { id: randomUUID(), agentId, title: "New chat", createdAt: now, updatedAt: now, messages: [], ...picks };
    await this.saveChat(chat);
    return chat;
  }
  /** Pass false for changes, like a new title, that shouldn't move the chat up the list. */
  async saveChat(chat: Chat, moved = true) {
    if (moved) chat.updatedAt = new Date().toISOString();
    await this.change(async () => {
      const infos = await this.chatInfos();
      await this.write(`chats/${chat.id}.json`, chat, 0); // compact, because long chats are saved often
      infos.set(chat.id, infoOf(chat));
    });
  }
  async importChat(agentId: string, c: SharedChat): Promise<ChatInfo> {
    const chat: Chat = {
      id: randomUUID(), agentId, title: c.title, createdAt: c.createdAt, updatedAt: c.updatedAt, messages: c.messages,
      imported: { from: c.from, source: c.source, at: new Date().toISOString() },
    };
    await this.saveChat(chat, false);
    return infoOf(chat);
  }
  /** A copy of a chat up to and including one of the person's messages, so they can take it another way. */
  async branchChat(chat: Chat, upTo: number): Promise<Chat> {
    const now = new Date().toISOString();
    const { container: _, usage: _u, pinned: _p, context: _c, cacheUntil: _t, trim, imported, ...rest } = structuredClone(chat);
    const copy: Chat = {
      ...rest, id: randomUUID(), createdAt: chat.createdAt, updatedAt: now, messages: rest.messages.slice(0, upTo),
      ...(trim && trim.upTo < upTo ? { trim } : {}), ...(imported ? { imported: { ...imported, source: "" } } : {}),
    };
    rewindArtifacts(copy, upTo);
    await this.saveChat(copy);
    return copy;
  }
  async removeChat(id: string) {
    if (!ID.test(id)) return;
    await this.change(async () => {
      const infos = await this.chatInfos();
      await fs.rm(path.join(this.dir, "chats", `${id}.json`), { force: true });
      infos.delete(id);
    });
  }
}
