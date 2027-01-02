import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createApp } from "../server/app.ts";
import { Store } from "../server/store.ts";
import { readChats } from "../shared/chats.ts";
import { CLAUDE } from "./exports.ts";
import { startMock, type Reply } from "./mock-api.ts";

let script: (body: any) => Reply = () => ({ content: [{ type: "text", text: "hi" }] });
const mock = await startMock((b) => script(b));
process.env.HALFTONE_API_URL = mock.url;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-"));
const folder = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-work-"));
const store = new Store(dir);
await store.init();
await store.setProfile({ titles: false }); // so the last request is always the answer
const app = createApp({ store, custom: [], problems: [], publicDir: dir });
await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
const port = (app.address() as AddressInfo).port;
after(() => { app.closeAllConnections(); app.close(); mock.close(); });

const call = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${port}/api/${url}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
const json = async (r: Promise<Response>) => (await r).json() as Promise<any>;

async function newChat(agent: object = {}) {
  const a = await json(call("POST", "agents", { name: "T", tools: { files: true, notes: true }, folder, ...agent }));
  return { a, c: await json(call("POST", "chats", { agentId: a.id })) };
}
/** Sends a message and calls onEvent for each event as it arrives. */
async function say(chatId: string, text: string, onEvent: (e: any) => unknown = () => {}) {
  const res = await call("POST", `chats/${chatId}/messages`, { text });
  const events: any[] = [];
  let rest = "";
  for await (const part of res.body!.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + part).split("\n");
    rest = lines.pop()!;
    for (const l of lines) { const e = JSON.parse(l); events.push(e); await onEvent(e); }
  }
  return events;
}
const writeThenTalk = (body: any): Reply => Array.isArray(body.messages.at(-1).content)
  ? { content: [{ type: "text", text: "finished" }] }
  : { stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name: "write_file", input: { path: "x.txt", content: "new" } }] };

test("a wrong key is refused, a good one is saved, and the key is never sent back", async () => {
  const bad = await call("PUT", "key", { key: "wrong" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json() as any).error, /didn't accept your API key/);
  assert.equal((await call("PUT", "key", { key: " test-key " })).status, 200);
  const text = await (await call("GET", "state")).text();
  assert.ok(!text.includes("test-key"));
  assert.ok(text.includes('"end":"-key"'));
});

test("other websites can't use the server", async () => {
  assert.equal((await call("GET", "state", undefined, { origin: "https://evil.example" })).status, 403);
  assert.equal((await call("GET", "state", undefined, { "sec-fetch-site": "cross-site" })).status, 403);
  const status = await new Promise((r) => http.get({ port, host: "127.0.0.1", path: "/api/state", headers: { host: "evil.example" } }, (res) => { res.resume(); r(res.statusCode); }));
  assert.equal(status, 403);
  const plain = await fetch(`http://127.0.0.1:${port}/api/import`, { method: "POST", body: "{}" });
  assert.equal(plain.status, 415);
  const file = await fetch(`http://127.0.0.1:${port}/..%2fkey.json`);
  assert.notEqual(file.status, 200);
});

test("allowing a change writes the file, and refusing doesn't", async () => {
  script = writeThenTalk;
  for (const allow of [false, true]) {
    await fs.rm(path.join(folder, "x.txt"), { force: true });
    const { c } = await newChat();
    const events = await say(c.id, "go", async (e) => {
      if (e.type !== "approval") return;
      await assert.rejects(fs.stat(path.join(folder, "x.txt")), "nothing is written before the answer");
      await call("POST", `approvals/${e.id}`, { allow });
    });
    assert.equal(events.find((e) => e.type === "result").ok, allow);
    assert.equal(events.at(-1).type, "done");
    assert.equal(await fs.readFile(path.join(folder, "x.txt"), "utf8").catch(() => null), allow ? "new" : null);
    const saved = await json(call("GET", `chats/${c.id}`));
    assert.deepEqual(saved.items.map((i: any) => i.kind), ["user", "tool", "text"]);
  }
});

test("stopping while an approval waits leaves a chat that still works", async () => {
  script = writeThenTalk;
  const { c } = await newChat();
  await say(c.id, "go", (e) => e.type === "approval" && call("POST", `chats/${c.id}/stop`));
  const { messages } = (await store.chat(c.id))!;
  assert.equal((messages.at(-1) as any).content[0].is_error, true);
  script = () => ({ content: [{ type: "text", text: "back" }] });
  assert.ok((await say(c.id, "again")).some((e) => e.text === "back"));
});

test("stopping mid-answer keeps the words that arrived", async () => {
  script = () => ({ delay: 20, content: [{ type: "text", text: "word ".repeat(500) }] });
  const { c } = await newChat();
  let sent = false;
  await say(c.id, "go", (e) => { if (e.type === "text" && !sent) { sent = true; return call("POST", `chats/${c.id}/stop`); } });
  const last = (await store.chat(c.id))!.messages.at(-1)!;
  assert.equal(last.role, "assistant");
  assert.match(String(last.content), /^word/);
});

test("requests carry the agent's settings, and edits apply to the next message", async () => {
  script = () => ({ content: [{ type: "thinking", thinking: "hmm", signature: "" }, { type: "text", text: "ok" }] });
  const { a, c } = await newChat({ instructions: "Be brief", effort: "low" });
  await say(c.id, "one");
  const first = mock.requests.at(-1);
  assert.equal(first.output_config.effort, "low");
  assert.match(first.system, /Be brief/);
  assert.equal(first.fallbacks, "default");
  assert.equal(first.thinking.block_binding.prefix_mismatch_behavior, "drop_block");
  await call("PUT", `agents/${a.id}`, { ...a, instructions: "Be loud", model: "claude-haiku-5-5" });
  await say(c.id, "two");
  const second = mock.requests.at(-1);
  assert.match(second.system, /Be loud/);
  assert.equal(second.model, "claude-haiku-5-5");
  assert.equal(second.fallbacks, undefined, "Haiku has no server-side fallback");
  assert.equal(second.messages[1].content[0].signature, "sig", "thinking goes back unchanged");
});

test("cut-off tool calls never run, and refusals and a revoked key are explained", async () => {
  script = () => ({ stop_reason: "max_tokens", content: [{ type: "tool_use", id: "t", name: "save_note", input: { text: "half" } }] });
  const { a, c } = await newChat();
  assert.ok((await say(c.id, "go")).some((e) => e.type === "notice" && /length limit/.test(e.text)));
  assert.deepEqual(await store.notes(a.id), []);
  script = () => ({ stop_reason: "refusal", content: [] });
  assert.ok((await say(c.id, "go")).some((e) => e.type === "notice" && /declined/.test(e.text)));
  await store.setKey("revoked");
  assert.ok((await say(c.id, "go")).some((e) => e.type === "error" && /API key/.test(e.text)));
  await store.setKey("test-key");
});

test("trying again replaces the last answer, and an edit replaces the last message but keeps its files", async () => {
  script = () => ({ content: [{ type: "text", text: "first" }] });
  const { c } = await newChat();
  const files = [{ name: "a.txt", type: "text/plain", data: "hello" }, { name: "p.png", type: "image/png", data: "iVBORw0KGgo=" }];
  const res = await call("POST", `chats/${c.id}/messages`, { text: "look", files });
  await res.text();
  script = () => ({ content: [{ type: "text", text: "second" }] });
  await (await call("POST", `chats/${c.id}/messages`, { retry: true })).text();
  let { items, usage } = await json(call("GET", `chats/${c.id}`));
  assert.deepEqual(items.map((i: any) => i.text), ["look", "second"]);
  assert.deepEqual(items[0].files.map((f: any) => f.type), ["text", "image"]);
  assert.ok(usage.output > 0 && usage.dollars > 0);
  await (await call("POST", `chats/${c.id}/messages`, { retry: true, text: "look closer" })).text();
  const sent = mock.requests.at(-1).messages;
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].content.map((b: any) => b.type), ["document", "image", "text"]);
  assert.equal(sent[0].content[2].text, "look closer");
  assert.equal((await call("POST", `chats/${c.id}/messages`, { text: "x", files: [{ name: "a.exe", type: "application/x-msdownload", data: "AAAA" }] })).status, 400);
  assert.equal((await call("POST", `chats/${c.id}/messages`, { text: " " })).status, 400);
});

test("a chat can be renamed and pinned while the agent is working", async () => {
  script = () => ({ delay: 15, content: [{ type: "text", text: "word ".repeat(20) }] });
  const { c } = await newChat();
  let done = false;
  await say(c.id, "go", (e) => { if (e.type === "text" && !done) { done = true; return call("PUT", `chats/${c.id}`, { title: "Mine", pinned: true }); } });
  const saved = (await store.chat(c.id))!;
  assert.deepEqual([saved.title, saved.pinned, saved.messages.length], ["Mine", true, 2]);
});

test("tone, code tool, prompts and background pictures work", async () => {
  script = () => ({ content: [{ type: "text", text: "ok" }] });
  const { c } = await newChat({ tone: "blunt", length: "short", tools: { code: true } });
  await say(c.id, "hi");
  const sent = mock.requests.at(-1);
  assert.match(sent.system, /blunt/);
  assert.ok(sent.tools.some((t: any) => t.name === "code_execution"));
  assert.equal((await json(call("PUT", "prompts", { prompts: [{ name: "A", text: "Do it" }, { name: "", text: "x" }] }))).length, 1);
  assert.equal((await call("PUT", "background", { data: Buffer.from("<svg onload=alert(1)>").toString("base64") })).status, 400);
  assert.equal((await call("PUT", "background", { data: "iVBORw0KGgo=" })).status, 200);
  assert.equal((await call("GET", "background")).headers.get("content-type"), "image/png");
});

test("an imported chat carries on with everything before it, and can be exported and brought in again", async () => {
  script = () => ({ content: [{ type: "text", text: "Rosemary too." }] });
  const { a } = await newChat();
  const { chats } = readChats(CLAUDE)!;
  const added = await json(call("POST", "import-chats", { agentId: a.id, chats }));
  assert.equal(added.length, 2);
  assert.equal(added[0].updatedAt, "2025-03-01T11:00:00.000Z");
  const [{ id }] = added;
  await say(id, "More herbs?");
  const sent = mock.requests.at(-1);
  assert.deepEqual(sent.messages.map((m: any) => m.role), ["user", "assistant", "user", "assistant", "user"]);
  assert.equal(sent.messages.at(-1).content, "More herbs?");
  assert.match(sent.system, /moved this chat here from Claude/);
  const out = await json(call("GET", `chats/${id}/export`));
  assert.equal(out.source, "claude:c1");
  assert.equal(out.messages.length, 6);
  const [again] = await json(call("POST", "import-chats", { agentId: a.id, chats: readChats({ halftoneChats: 1, chats: [out] })!.chats }));
  const items = (cid: string) => json(call("GET", `chats/${cid}`)).then((c) => c.items);
  assert.deepEqual(await items(again.id), await items(id));
  assert.equal((await call("POST", "import-chats", { agentId: a.id, chats: [{}] })).status, 400);
  assert.equal((await call("POST", "import-chats", { agentId: "nope", chats })).status, 404);
});

test("exports leave out tool steps, and the chat list stays right after a restart", async () => {
  script = writeThenTalk;
  const { c } = await newChat();
  await say(c.id, "go", (e) => e.type === "approval" && call("POST", `approvals/${e.id}`, { allow: true }));
  assert.deepEqual((await json(call("GET", `chats/${c.id}/export`))).messages, [{ role: "user", content: "go" }, { role: "assistant", content: "finished" }]);
  const list = await store.chats();
  assert.deepEqual(await new Store(dir).chats(), list);
  await store.removeChat(c.id);
  assert.equal((await store.chats()).length, list.length - 1);
});

test("cleaning up a chat sends a summary from then on, keeps the history, and is counted", async () => {
  script = (b) => ({ content: [{ type: "text", text: String(b.messages.at(-1).content).startsWith("This chat is being shortened") ? "SUMMARY" : "ok" }] });
  const { a, c } = await newChat();
  assert.equal((await call("POST", `chats/${c.id}/clean`, {})).status, 400, "nothing to clean yet");
  for (const text of ["first " + "words ".repeat(3000), "second", "third"]) await say(c.id, text);
  const r = await json(call("POST", `chats/${c.id}/clean`, { focus: "the recipe" }));
  assert.match(mock.requests.at(-1).messages.at(-1).content, /Most of all, keep: the recipe$/);
  assert.ok(r.after < r.before / 2, `${r.before} to ${r.after}`);
  assert.equal(r.items.filter((i: any) => i.kind === "user").length, 3);
  assert.ok(r.items.some((i: any) => i.kind === "notice"));
  const events = await say(c.id, "fourth");
  const sent = mock.requests.at(-1).messages;
  assert.match(sent[0].content, /SUMMARY/);
  assert.deepEqual([sent[1].content, sent.at(-1).content], ["second", "fourth"]);
  const { meter } = events.find((e) => e.type === "meter");
  assert.ok(meter.context > 0 && meter.cacheUntil > Date.now() && meter.spent.week > 0);
  assert.ok((await json(call("GET", "usage"))).agents.some((x: any) => x.id === a.id));
  const fills = await json(call("GET", `chats/${c.id}/context`)), fresh = await json(call("GET", `agents/${a.id}/context`));
  assert.ok(fills.measured && fills.compactedAt > Date.now() - 60_000 && fills.parts.some((p: any) => p.key === "summary"));
  assert.ok(fresh.total > 0 && fresh.parts[0].tokens === 0);
  script = () => ({ content: [] });
  for (let i = 0; i < 2; i++) await call("POST", `chats/${c.id}/messages`, { text: "more ".repeat(3000) }).then((x) => x.text());
  const before = (await store.chat(c.id))!.trim;
  assert.equal((await call("POST", `chats/${c.id}/clean`, {})).status, 400, "an empty summary changes nothing");
  assert.deepEqual((await store.chat(c.id))!.trim, before);
});

test("the saver's settings reach Claude, and a used-up budget stops new messages when asked", async () => {
  script = () => ({ content: [{ type: "text", text: "ok" }] });
  const { c } = await newChat();
  await call("PUT", "saver", { compactAt: 50, cache: "1h", fiveHours: 0.01, week: 1000, stop: false });
  await say(c.id, "hi " + "x ".repeat(9000));
  const sent = mock.requests.at(-1);
  assert.equal(sent.cache_control.ttl, "1h");
  assert.equal(sent.context_management.edits[0].trigger.value, 50_000);
  await call("PUT", "saver", { fiveHours: 0.01, stop: true });
  assert.equal((await call("POST", `chats/${c.id}/messages`, { text: "again" })).status, 402);
  await call("PUT", "saver", {});
});
