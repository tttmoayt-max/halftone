// What fills up a chat: how much of every message to Claude is talk, files, tools and instructions.
import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { requestFor, serverGuides, systemPrompt, type Extras } from "./agent.ts";
import { heldMessages, weigh, type SaverSettings } from "./saver.ts";
import type { Agent, Chat } from "./store.ts";
import type { Tool } from "./tools.ts";

export interface ContextItem { name: string; tokens: number }
export type PartKey = "messages" | "files" | "results" | "summary" | "servers" | "tools" | "own" | "prompt" | "guides";
export interface ContextPart { key: PartKey; tokens: number; items?: ContextItem[] }
export interface ContextView {
  total: number; limit: number;
  parts: ContextPart[];
  /** Not sent until Claude looks it up. */
  later: { key: "servers" | "notes"; tokens: number; items: ContextItem[] }[];
  compactedAt?: number;
  /** False if Anthropic couldn't be asked for the size of the instructions and tools. */
  measured: boolean;
}
type Request = ReturnType<typeof requestFor>;
type Tools = NonNullable<Request["tools"]>;
export type Count = (x: { model: string; system?: string; tools?: Tools }) => Promise<number>;

/** Asks Anthropic how big something is, which is free. Each answer is kept, since the same tools always weigh the same. */
const known = new Map<string, Promise<number>>();
export const counterFor = (client: Anthropic): Count => ({ model, system, tools }) => {
  const ask = { model, ...(system ? { system } : {}), ...(tools?.length ? { tools } : {}), messages: [{ role: "user" as const, content: "hi" }] };
  const id = createHash("sha256").update(JSON.stringify(ask)).digest("hex");
  let n = known.get(id);
  if (!n) {
    if (known.size > 300) known.clear();
    n = client.beta.messages.countTokens(ask, { timeout: 10_000, maxRetries: 1 }).then((r) => r.input_tokens);
    known.set(id, n);
    n.catch(() => known.delete(id));
  }
  return n;
};

/** Shares out a total in proportion, so the pieces always add up to it. */
function shareOut(total: number, sizes: number[]): number[] {
  const all = sizes.reduce((a, b) => a + b, 0);
  let given = 0, seen = 0;
  return sizes.map((s) => { seen += s; const upTo = all ? Math.round((total * seen) / all) : 0, mine = upTo - given; given = upTo; return mine; });
}

/** What the messages are made of, roughly. */
function sortMessages(chat: Chat, always: { name: string; type: string; data: string }[] = []) {
  const size = { messages: 0, files: 0, results: 0, summary: 0 }, files: ContextItem[] = [], results = new Map<string, number>(), names = new Map<string, string>();
  for (const f of always) { const n = weigh(f.type === "text/plain" ? f.data : { type: f.type === "application/pdf" ? "document" : "image", source: { type: "base64" } }); size.files += n; files.push({ name: f.name, tokens: n }); }
  for (const [i, m] of heldMessages(chat).entries()) {
    if (i === 0 && chat.trim && typeof m.content === "string" && m.content.endsWith(chat.trim.summary)) { size.summary += weigh(m.content); continue; }
    for (const b of (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content ?? []) as any[]) {
      const n = weigh(b);
      if (b.type === "tool_use" || b.type === "server_tool_use") names.set(b.id, b.name);
      if (b.type === "compaction") size.summary += n;
      else if (b.type === "document" || b.type === "image") { size.files += n; files.push({ name: b.title ?? (b.type === "image" ? "Picture" : "File"), tokens: n }); }
      else if (b.type?.endsWith("tool_result")) { size.results += n; const name = names.get(b.tool_use_id) ?? "Tool"; results.set(name, (results.get(name) ?? 0) + n); }
      else size.messages += n;
    }
  }
  return { size, files, results: [...results].map(([name, tokens]) => ({ name, tokens })) };
}

export async function contextOf(o: { agent: Agent; chat: Chat; tools: Tool[]; notes: string[]; saver: SaverSettings; extras?: Extras; count?: Count }): Promise<ContextView> {
  const { chat, saver } = o;
  const request = requestFor(o.agent, chat, o.tools, saver, o.extras), all = request.tools as Tools, model = String(request.model);
  const from = new Map(o.tools.map((t) => [t.name, t.server]));
  const group = { servers: [] as Tools, later: [] as Tools, own: [] as Tools, tools: [] as Tools };
  for (const t of all) {
    const name = (t as { name: string }).name, { defer_loading: wait, ...plain } = t as { defer_loading?: boolean } & Tools[number];
    group[wait ? "later" : from.get(name) ? "servers" : o.agent.customTools.includes(name) ? "own" : "tools"].push(plain as Tools[number]);
  }
  let measured = !!o.count;
  /** Tools that run at Anthropic, like web search, come with instructions of their own that only Anthropic can measure. */
  const theirs = new Map<Tools[number], number>();
  const system = systemPrompt(o.agent, chat, o.extras), guides = serverGuides(o.tools);
  let size = { prompt: weigh(system), guides: weigh(guides), servers: weigh(group.servers), later: weigh(group.later), own: weigh(group.own), tools: weigh(group.tools) };
  if (o.count) try {
    const count = o.count, base = await count({ model });
    const of = async (x: { system?: string; tools?: Tools }) => (x.system || x.tools?.length ? Math.max(0, (await count({ model, ...x })) - base) : 0);
    const [prompt, advice, servers, later, own, tools] = await Promise.all([of({ system }), of({ system: guides }), ...(["servers", "later", "own", "tools"] as const).map((k) => of({ tools: group[k] }))]);
    await Promise.all(group.tools.filter((t) => !("input_schema" in t)).map(async (t) => { theirs.set(t, await of({ tools: [t] })); }));
    size = { prompt, guides: advice, servers, later, own, tools };
  } catch { measured = false; }

  const sizesOf = (tokens: number, tools: Tools) => {
    const rest = tools.reduce((n, t) => n + (theirs.has(t) ? 0 : weigh(t)), 0), left = Math.max(0, tokens - tools.reduce((n, t) => n + (theirs.get(t) ?? 0), 0));
    return tools.map((t) => theirs.get(t) ?? (rest ? (weigh(t) * left) / rest : 0));
  };
  const list = (tokens: number, tools: Tools): ContextItem[] => {
    const shares = shareOut(tokens, sizesOf(tokens, tools));
    return tools.map((t, i) => ({ name: (t as { name: string }).name, tokens: shares[i] })).sort((a, b) => b.tokens - a.tokens);
  };
  const talk = sortMessages(chat, o.extras?.files), kinds = ["messages", "files", "results", "summary"] as const;
  const fixed = size.prompt + size.guides + size.servers + size.own + size.tools, guess = kinds.reduce((n, k) => n + talk.size[k], 0);
  // Claude reports the whole with each reply, so the messages are what's left. If tools were switched on since then, that no longer fits.
  const left = (chat.context ?? 0) - fixed, spoken = !guess ? 0 : left >= guess / 2 ? left : guess;
  const shares = shareOut(spoken, kinds.map((k) => talk.size[k]));
  const scaled = (items: ContextItem[], k: "files" | "results") => { const s = shareOut(shares[kinds.indexOf(k)], items.map((x) => x.tokens)); return items.map((x, i) => ({ ...x, tokens: s[i] })).sort((a, b) => b.tokens - a.tokens); };
  const parts: ContextPart[] = [
    { key: "messages", tokens: shares[0] },
    { key: "files", tokens: shares[1], items: scaled(talk.files, "files") },
    { key: "results", tokens: shares[2], items: scaled(talk.results, "results") },
    { key: "summary", tokens: shares[3] },
    { key: "servers", tokens: size.servers, items: list(size.servers, group.servers) },
    { key: "tools", tokens: size.tools, items: list(size.tools, group.tools) },
    { key: "own", tokens: size.own, items: list(size.own, group.own) },
    { key: "prompt", tokens: size.prompt },
    { key: "guides", tokens: size.guides },
  ];
  const notes = o.notes.map((name) => ({ name, tokens: weigh(name) }));
  return {
    total: fixed + spoken, limit: saver.compactAt * 1000, measured,
    parts: parts.filter((p) => p.tokens > 0 || p.key === "messages"),
    later: [
      ...(group.later.length ? [{ key: "servers" as const, tokens: size.later, items: list(size.later, group.later) }] : []),
      ...(notes.length ? [{ key: "notes" as const, tokens: notes.reduce((n, x) => n + x.tokens, 0), items: notes }] : []),
    ],
    ...(chat.compactedAt ? { compactedAt: chat.compactedAt } : {}),
  };
}
