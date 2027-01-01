// The token saver: how full and cluttered a chat is, what it costs, and the budgets the person sets.
import type Anthropic from "@anthropic-ai/sdk";
import { limitsOf } from "../shared/limits.ts";
import { MODELS, type Chat } from "./store.ts";

type Param = Anthropic.Beta.BetaMessageParam;

export const COMPACT_AT = [50, 100, 150, 200, 400] as const;
export interface SaverSettings {
  bar: boolean;
  /** Claude summarizes a chat by itself at this many thousand tokens. */
  compactAt: (typeof COMPACT_AT)[number];
  cache: "5m" | "1h";
  /** Budgets in dollars. */
  fiveHours: number; week: number;
  /** Show the limits of the person's Claude plan, as Claude Code reports them. */
  plan: boolean;
  /** Allow twice both budgets. */
  double: boolean;
  /** Refuse new messages once a budget is used up. */
  stop: boolean;
}
export function cleanSaver(raw: unknown): SaverSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const money = (v: unknown, or: number) => (typeof v === "number" && v >= 0.01 && v <= 10_000 ? Math.round(v * 100) / 100 : or);
  return {
    bar: r.bar !== false, compactAt: COMPACT_AT.find((n) => n === r.compactAt) ?? 150, cache: r.cache === "1h" ? "1h" : "5m",
    fiveHours: money(r.fiveHours, 5), week: money(r.week, 25), plan: r.plan !== false, double: r.double !== false, stop: r.stop === true,
  };
}

/** Use in one ten-minute stretch, by one agent with one model. */
export interface Spend { at: number; agentId: string; model: string; input: number; cached: number; output: number; dollars: number; saved: number }
export interface Spent { fiveHours: number; week: number }
const HOUR = 3_600_000, SLOT = HOUR / 6, DAY = 24 * HOUR;

/** What one reply cost, and what the cache took off the price. Leaves out web search fees. */
export function costOf(model: string, usage: Anthropic.Beta.BetaUsage) {
  // When Claude summarizes a long chat by itself, that work is only listed under iterations.
  const extra = (usage.iterations ?? []).filter((i) => i.type === "compaction").map((i) => costOne(model, i));
  return extra.reduce((a, b) => ({ input: a.input + b.input, cached: a.cached + b.cached, output: a.output + b.output, dollars: a.dollars + b.dollars, saved: a.saved + b.saved }), costOne(model, usage));
}
/** How much Claude read and wrote in its last step. A reply with web searches has several steps, and their total says nothing about the chat's size. */
export function sizeOf(usage: Anthropic.Beta.BetaUsage): number {
  const last = (usage.iterations ?? []).findLast((i) => i.type === "message" || i.type === "fallback_message") ?? usage;
  return last.input_tokens + (last.cache_read_input_tokens ?? 0) + (last.cache_creation_input_tokens ?? 0) + last.output_tokens;
}
type Counted = Pick<Anthropic.Beta.BetaUsage, "input_tokens" | "output_tokens" | "cache_read_input_tokens" | "cache_creation_input_tokens" | "cache_creation">;
function costOne(model: string, u: Counted) {
  const price = (MODELS.find((m) => m.id === model) ?? MODELS[0]).price;
  const cached = u.cache_read_input_tokens ?? 0, stored = u.cache_creation_input_tokens ?? 0;
  const hour = Math.min(stored, u.cache_creation?.ephemeral_1h_input_tokens ?? 0);
  const input = u.input_tokens + cached + stored;
  const rate = (model === "claude-haiku-5-5" && input > 100_000 ? 5 : 1) / 1e6; // Haiku costs more for long chats
  const read = u.input_tokens * price.in + (stored - hour) * price.in * 1.25 + hour * price.in * 2 + cached * price.cached;
  return { input, cached, output: u.output_tokens, dollars: rate * (read + u.output_tokens * price.out), saved: rate * (input * price.in - read) };
}

export function addSpend(log: Spend[], s: Omit<Spend, "at">, now = Date.now()): Spend[] {
  const at = Math.floor(now / SLOT) * SLOT;
  const kept = log.filter((x) => x.at > now - 35 * DAY);
  const same = kept.find((x) => x.at === at && x.agentId === s.agentId && x.model === s.model);
  if (same) for (const k of ["input", "cached", "output", "dollars", "saved"] as const) same[k] += s[k];
  else kept.push({ at, ...s });
  return kept;
}
const total = (log: Spend[], since: number) => log.reduce((n, x) => (x.at + SLOT > since ? n + x.dollars : n), 0);
export const spentOf = (log: Spend[], now = Date.now()): Spent => ({ fiveHours: total(log, now - 5 * HOUR), week: total(log, now - 7 * DAY) });
export function overBudget(s: SaverSettings, spent: Spent): string | undefined {
  if (!s.stop) return undefined;
  const limits = limitsOf(s);
  const which = spent.fiveHours >= limits.fiveHours ? "5-hour" : spent.week >= limits.week ? "weekly" : "";
  return which ? `You've used up your ${which} budget. Raise it in the token saver's menu to keep going.` : undefined;
}

export interface Report {
  days: { day: string; dollars: number; tokens: number }[];
  week: { dollars: number; saved: number; input: number; cached: number; output: number };
  agents: { id: string; dollars: number; tokens: number }[];
  models: { id: string; dollars: number; tokens: number }[];
}
export function reportOf(log: Spend[], now = Date.now()): Report {
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 6);
  const recent = log.filter((x) => x.at >= start.getTime());
  const days = Array.from({ length: 7 }, (_, i) => {
    const from = new Date(start), to = new Date(start);
    from.setDate(start.getDate() + i); to.setDate(start.getDate() + i + 1);
    const on = recent.filter((x) => x.at >= from.getTime() && x.at < to.getTime());
    return { day: from.toISOString(), dollars: on.reduce((n, x) => n + x.dollars, 0), tokens: on.reduce((n, x) => n + x.input + x.output, 0) };
  });
  const by = (key: "agentId" | "model") => {
    const all = new Map<string, { id: string; dollars: number; tokens: number }>();
    for (const x of recent) {
      const row = all.get(x[key]) ?? { id: x[key], dollars: 0, tokens: 0 };
      row.dollars += x.dollars; row.tokens += x.input + x.output;
      all.set(x[key], row);
    }
    return [...all.values()].sort((a, b) => b.dollars - a.dollars).slice(0, 8);
  };
  const sum = (k: "dollars" | "saved" | "input" | "cached" | "output") => recent.reduce((n, x) => n + x[k], 0);
  return { days, week: { dollars: sum("dollars"), saved: sum("saved"), input: sum("input"), cached: sum("cached"), output: sum("output") }, agents: by("agentId"), models: by("model") };
}

/** A rough count of tokens. Claude reports the exact number with each reply. */
function weigh(x: any): number {
  if (typeof x === "string") return Math.ceil(x.length / 3.6);
  if (Array.isArray(x)) return x.reduce((n, y) => n + weigh(y), 0);
  if (!x || typeof x !== "object") return 0;
  if (x.type === "image") return 1600;
  if (x.type === "document" && x.source?.type === "base64") return 4000;
  if (x.type === "thinking") return 0; // earlier thinking isn't counted again
  return Object.entries(x).reduce((n, [k, v]) => (k === "encrypted_content" || k === "signature" ? n : n + weigh(v)), 0);
}

const isQuestion = (m: Param) => m.role === "user" && !(Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result"));
const isCompacted = (m: Param) => Array.isArray(m.content) && m.content.some((b) => b.type === "compaction" && b.content);

/** The conversation as Claude gets it: after a clean-up, a summary stands in for the older part. */
export function sentMessages(chat: Chat): Param[] {
  if (!chat.trim || chat.trim.upTo > chat.messages.length) return chat.messages;
  return [{ role: "user", content: `[This is a summary of the earlier part of our chat, which was shortened to save tokens.]\n\n${chat.trim.summary}` }, ...chat.messages.slice(chat.trim.upTo)];
}
/** The messages Claude still reads: anything before its own latest summary is skipped. */
export function heldMessages(chat: Chat): Param[] {
  const sent = sentMessages(chat);
  return sent.slice(Math.max(0, sent.findLastIndex(isCompacted)));
}
const askedAt = (chat: Chat) => {
  const from = chat.trim && chat.trim.upTo <= chat.messages.length ? chat.trim.upTo : 0;
  return { from, asked: chat.messages.flatMap((m, i) => (i > from && isQuestion(m) ? [i] : [])) };
};
/** Where a clean-up cuts, or 0 if the chat is already short. The last two questions stay word for word, unless they are most of the chat. */
export function cutAt(chat: Chat): number {
  const { from, asked } = askedAt(chat);
  const sizes = chat.messages.map((m, i) => (i < from ? 0 : weigh(m.content)));
  const all = sizes.reduce((a, b) => a + b, 0);
  const cuts = [asked.at(-2), asked.at(-1), chat.messages.at(-1)?.role === "assistant" ? chat.messages.length : undefined];
  return cuts.find((c) => { const old = c ? sizes.slice(0, c).reduce((a, b) => a + b, 0) : 0; return old >= 1000 && old >= all / 2; }) ?? 0;
}

export interface Meter {
  /** Tokens Claude reads with the next message, and the point where it summarizes the chat by itself. */
  context: number; limit: number;
  /** 0 to 100: lower as a chat fills up and old files and tool results pile up in it. */
  quality: number;
  clutter: number;
  cacheUntil: number;
  canClean: boolean;
  spent: Spent;
}
export function meterOf(chat: Chat, s: SaverSettings, spent: Spent): Meter {
  const sent = heldMessages(chat);
  const { asked } = askedAt(chat), recent = new Set(chat.messages.slice(asked.at(-2) ?? asked.at(-1) ?? 0));
  const context = chat.context ?? weigh(sent), limit = s.compactAt * 1000;
  let bulky = 0, all = 0;
  for (const m of sent) for (const b of typeof m.content === "string" ? [m.content] : m.content ?? []) {
    const n = weigh(b);
    all += n;
    if (typeof b !== "string" && !recent.has(m) && (b.type?.endsWith("tool_result") || b.type === "document" || b.type === "image")) bulky += n;
  }
  const clutter = all ? bulky / all : 0;
  const quality = Math.round(100 - 45 * Math.min(1, context / limit) - 20 * clutter * Math.min(1, context / 20_000));
  return { context, limit, quality, clutter, cacheUntil: chat.cacheUntil ?? 0, canClean: cutAt(chat) > 0, spent };
}
/** How many tokens Claude reads when this chat continues. Rough until Claude has answered in it. */
export const chatSize = (chat: Chat) => chat.context ?? weigh(sentMessages(chat));
export { weigh };
