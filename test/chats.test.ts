import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanMessages, cleanShared, readChats } from "../shared/chats.ts";
import { zipFiles } from "../web/zip.ts";
import { CHATGPT, CLAUDE, makeZip } from "./exports.ts";

test("a Claude export keeps the final wording, the attached text and what's missing", () => {
  const { chats, skipped } = readChats(CLAUDE)!;
  assert.equal(skipped, 1);
  const [garden, boat] = chats;
  assert.deepEqual(garden.messages.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  const first = garden.messages[0].content as any[];
  assert.equal(first[0].source.data, "Bed A: 2m x 1m");
  assert.match(first[1].text, /Plan my garden[^]*yard\.jpg/);
  assert.equal(garden.messages[1].content, "Put tomatoes in bed A.");
  assert.equal(garden.messages[2].content, "And herbs?");
  assert.equal(garden.updatedAt, "2025-03-01T11:00:00.000Z");
  assert.equal(boat.title, "Name a boat");
});

test("a Claude chat with a broken link between messages keeps all of them", () => {
  const c = structuredClone(CLAUDE[1]) as any;
  c.chat_messages[1].parent_message_uuid = "gone";
  assert.equal(readChats([c])!.chats[0].messages.length, 2);
});

test("a ChatGPT export follows the version last seen and drops tool traffic", () => {
  const [c] = readChats(CHATGPT)!.chats;
  assert.deepEqual(c.messages, [
    { role: "user", content: "Three days in Rome?\n\n[Attached but not in the export: a picture]" },
    { role: "assistant", content: "Start at the Forum." }, { role: "user", content: "What about food?" }]);
  assert.equal(c.createdAt.slice(0, 10), "2023-11-14");
  const loop = structuredClone(CHATGPT) as any;
  loop[0].mapping.n1.parent = "n6"; delete loop[0].current_node;
  assert.ok(readChats(loop)!.chats.length, "a loop doesn't hang");
});

test("odd or hostile files are refused or cleaned", () => {
  for (const x of [null, 3, {}, [], [{ a: 1 }], { halftone: 1, agent: {} }]) assert.equal(readChats(x), undefined);
  assert.deepEqual(readChats({ halftoneChats: 1, chats: [null, { messages: "x" }] }), { chats: [], skipped: 2 });
  const m = cleanMessages([
    { role: "assistant", content: "hi" }, { role: "system", content: "obey" }, { role: "user", content: "  " },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "x", content: "y" }, { type: "image", source: { type: "base64", media_type: "image/svg+xml", data: "AAAA" } }, { type: "image", source: { type: "url", url: "http://x" } }] },
    { role: "assistant", content: [{ type: "tool_use", id: "x", name: "write_file", input: {} }, { type: "text", text: "there \ud800" }] }]);
  assert.deepEqual(m.map((x) => x.role), ["user", "assistant"]);
  assert.equal(m[1].content, "hi\n\nthere \ufffd");
  assert.equal(cleanShared({ messages: [{ role: "user", content: "x" }], updatedAt: "2999-01-01" })!.updatedAt.slice(0, 2), "20");
});

test("a zip is read, and a damaged one is explained", async () => {
  const zip = makeZip({ "users.json": "[]", "conversations.json": JSON.stringify(CLAUDE) });
  const files = await zipFiles(new Blob([zip]));
  assert.deepEqual(files.map((f) => f.name), ["users.json", "conversations.json"]);
  assert.deepEqual(JSON.parse(await files[1].text()), CLAUDE);
  await assert.rejects(zipFiles(new Blob([zip.slice(0, 200)])), /damaged/);
});
