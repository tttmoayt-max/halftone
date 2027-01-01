import assert from "node:assert/strict";
import { test } from "node:test";
import { contextOf, type Count } from "../server/context.ts";
import { cleanSaver } from "../server/saver.ts";
import { cleanAgent, type Chat } from "../server/store.ts";
import type { Tool } from "../server/tools.ts";

const agent = { ...cleanAgent({ name: "T", instructions: "Be kind.", tools: { look: false, webSearch: true }, customTools: ["dice"] }), id: "a" } as any;
const tool = (name: string, server?: string): Tool => ({ name, description: `Does ${name}`, input_schema: { type: "object" }, run: () => "", server });
const chatOf = (messages: any[], more: Partial<Chat> = {}): Chat => ({ id: "c", agentId: "a", title: "t", createdAt: "2026-01-01", updatedAt: "", messages, ...more });
const count: Count = async (x) => 10 + (x.system ? 300 : 0) + (x.tools?.length ?? 0) * 100;
const saver = cleanSaver({ compactAt: 200 });
const talk = [
  { role: "user", content: [{ type: "document", title: "plan.txt", source: { type: "text", media_type: "text/plain", data: "word ".repeat(800) } }, { type: "text", text: "read it" }] },
  { role: "assistant", content: [{ type: "tool_use", id: "1", name: "dice", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "six ".repeat(300) }] },
  { role: "assistant", content: "word ".repeat(100) }];

test("the parts of a chat add up to what Claude reported", async () => {
  const v = await contextOf({ agent, chat: chatOf(talk, { context: 5000, compactedAt: 7 }), tools: [tool("read_file"), tool("dice"), tool("pics__look", "pics")], notes: ["Likes tea"], saver, count });
  const part = (k: string) => v.parts.find((p) => p.key === k);
  assert.deepEqual([v.total, v.limit, v.measured, v.compactedAt], [5000, 200_000, true, 7]);
  assert.equal(v.parts.reduce((n, p) => n + p.tokens, 0), 5000);
  assert.deepEqual([part("prompt")!.tokens, part("servers")!.tokens, part("own")!.tokens, part("tools")!.tokens], [300, 100, 100, 200]);
  assert.deepEqual(part("tools")!.items!.map((x) => [x.name, x.tokens]).sort(), [["read_file", 100], ["web_search", 100]], "Anthropic's own tools are measured one by one");
  assert.equal(part("files")!.items![0].name, "plan.txt");
  assert.equal(part("results")!.items![0].name, "dice");
  for (const p of v.parts) if (p.items?.length) assert.equal(p.items.reduce((n, x) => n + x.tokens, 0), p.tokens, p.key);
  assert.equal(v.later[0].key, "notes");
});

test("tools Claude looks up when needed aren't counted, a new chat starts with the fixed parts, and no connection means estimates", async () => {
  const many = Array.from({ length: 12 }, (_, i) => tool(`pics__${i}`, "pics"));
  const v = await contextOf({ agent, chat: chatOf([]), tools: many, notes: [], saver, count });
  assert.deepEqual([v.later[0].tokens, v.later[0].items.length, v.total], [1200, 12, 300 + 200]); // web search and the tool search itself
  assert.equal(v.parts[0].tokens, 0);
  const off = await contextOf({ agent, chat: chatOf(talk), tools: [], notes: [], saver, count: async () => { throw new Error("offline"); } });
  assert.ok(!off.measured && off.total > 1000 && off.total === off.parts.reduce((n, p) => n + p.tokens, 0));
  const shortened = await contextOf({ agent, chat: chatOf(talk, { trim: { upTo: 4, summary: "They like tea." } }), tools: [], notes: [], saver, count });
  assert.ok(shortened.parts.some((p) => p.key === "summary") && !shortened.parts.some((p) => p.key === "files"));
});
