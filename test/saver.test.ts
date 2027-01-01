import assert from "node:assert/strict";
import { test } from "node:test";
import { addSpend, cleanSaver, costOf, cutAt, meterOf, overBudget, reportOf, sentMessages, sizeOf, spentOf, type Spend } from "../server/saver.ts";
import type { Chat } from "../server/store.ts";

const spend = { agentId: "a", model: "claude-opus-5-6", input: 10, cached: 0, output: 1, dollars: 1, saved: 0 };
const HOUR = 3_600_000;
const chatOf = (messages: any[], more: Partial<Chat> = {}): Chat => ({ id: "c", agentId: "a", title: "t", createdAt: "", updatedAt: "", messages, ...more });
const zero = { fiveHours: 0, week: 0 };

test("prices follow the cache: reading from it is cheap, an hour's storage costs more", () => {
  const u = (x: object) => ({ input_tokens: 0, output_tokens: 0, ...x }) as any;
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  near(costOf("claude-opus-5-6", u({ input_tokens: 1e6 })).dollars, 4);
  near(costOf("claude-opus-5-6", u({ cache_read_input_tokens: 1e6 })).dollars, 0.2);
  near(costOf("claude-opus-5-6", u({ cache_read_input_tokens: 1e6 })).saved, 3.8);
  near(costOf("claude-opus-5-6", u({ cache_creation_input_tokens: 1e6 })).dollars, 5);
  near(costOf("claude-opus-5-6", u({ cache_creation_input_tokens: 1e6, cache_creation: { ephemeral_1h_input_tokens: 1e6 } })).dollars, 8);
});

test("budgets count the last 5 hours and 7 days, and only stop you if you asked", () => {
  const now = Date.now();
  let log: Spend[] = [];
  for (const h of [40 * 24, 100, 6, 1, 1]) log = addSpend(log, spend, now - h * HOUR);
  assert.equal(log.length, 3 + 0 + (log.some((x) => x.at < now - 36 * 24 * HOUR) ? 1 : 0), "one slot is shared and old use is dropped");
  assert.deepEqual(spentOf(log, now), { fiveHours: 2, week: 4 });
  const s = cleanSaver({ fiveHours: 2, double: false, stop: true });
  assert.match(overBudget(s, spentOf(log, now))!, /5-hour/);
  assert.equal(overBudget({ ...s, stop: false }, spentOf(log, now)), undefined);
  const twice = { ...s, week: 10, double: true }; // 2 and 10 become 4 and 20
  assert.equal(overBudget(twice, { fiveHours: 3.99, week: 19.99 }), undefined);
  assert.match(overBudget(twice, { fiveHours: 4, week: 4 })!, /5-hour/);
  assert.match(overBudget(twice, { fiveHours: 0, week: 20 })!, /weekly/);
  const r = reportOf(log, now);
  assert.equal(r.days.length, 7);
  assert.equal(r.week.dollars, 4);
  assert.deepEqual(cleanSaver({ compactAt: 7, week: -1, cache: "x" }), { bar: true, compactAt: 150, cache: "5m", fiveHours: 5, week: 25, plan: true, double: true, stop: false });
});

test("quality drops as a chat fills up with old files and tool results", () => {
  const s = cleanSaver({});
  const talk = [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }];
  assert.equal(meterOf(chatOf(talk), s, zero).quality, 100);
  const file = { role: "user", content: [{ type: "document", title: "x", source: { type: "text", media_type: "text/plain", data: "word ".repeat(40_000) } }, { type: "text", text: "read it" }] };
  const old = meterOf(chatOf([file, talk[1], ...talk, ...talk]), s, zero);
  const fresh = meterOf(chatOf([...talk, file, talk[1]]), s, zero);
  assert.ok(old.quality < fresh.quality && old.canClean && fresh.canClean, `${old.quality} ${fresh.quality}`);
});

test("a clean-up keeps the last two questions word for word and never splits a tool call from its result", () => {
  const big = "word ".repeat(2000);
  const messages = [
    { role: "user", content: big }, { role: "assistant", content: "1" }, { role: "user", content: "two" },
    { role: "assistant", content: [{ type: "tool_use", id: "t", name: "x", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "r" }] },
    { role: "assistant", content: "2" }, { role: "user", content: "three" }, { role: "assistant", content: "3" }];
  assert.equal(cutAt(chatOf(messages)), 2);
  const sent = sentMessages(chatOf(messages, { trim: { upTo: 2, summary: "S" } }));
  assert.match(String(sent[0].content), /S$/);
  assert.deepEqual(sent.slice(1), messages.slice(2));
  assert.equal(cutAt(chatOf(messages.slice(2))), 0, "short chats are left alone");
  assert.equal(cutAt(chatOf([...messages.slice(2, 6), messages[0], messages[1]])), 6, "when the newest part is the big one, all of it is summed up");
  assert.equal(cutAt(chatOf([messages[0]])), 0, "a question without an answer is never cut");
});

test("work done in several steps is priced in full but doesn't make the chat look bigger", () => {
  const step = (type: string, n: number) => ({ type, input_tokens: n, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, cache_creation: null });
  const u = { input_tokens: 3000, output_tokens: 20, iterations: [step("compaction", 50_000), step("message", 1000), step("message", 2000)] } as any;
  assert.equal(sizeOf(u), 2010);
  assert.equal(costOf("claude-opus-5-6", u).input, 53_000);
});
