import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { claudeCodeChats } from "../server/claude-code.ts";

const at = (n: number) => `2026-01-0${n}T10:00:00.000Z`;
const LINES = [
  { type: "ai-title", aiTitle: "Guess" }, { type: "custom-title", customTitle: "Snake game" },
  { type: "user", uuid: "a", parentUuid: null, timestamp: at(1), message: { content: "Make a snake game" } },
  { type: "assistant", uuid: "b", parentUuid: "a", timestamp: at(1), message: { content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text: "On it." }] } },
  { type: "assistant", uuid: "c", parentUuid: "b", timestamp: at(1), message: { content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "SECRET" } }] } },
  { type: "user", uuid: "d", parentUuid: "c", timestamp: at(1), message: { content: [{ type: "tool_result", tool_use_id: "t", content: "SECRET" }] } },
  { type: "user", uuid: "x", parentUuid: "d", timestamp: at(1), message: { content: "a message that was rewound" } },
  { type: "attachment", uuid: "e", parentUuid: "d", timestamp: at(1), attachment: { type: "queued_command", commandMode: "prompt", prompt: "Use green" } },
  { type: "attachment", uuid: "e2", parentUuid: "e", timestamp: at(1), attachment: { type: "queued_command", commandMode: "task-notification", prompt: "SECRET" } },
  { type: "assistant", uuid: "f", parentUuid: "e2", timestamp: at(2), message: { content: [{ type: "text", text: "Green it is." }] } },
  { type: "system", subtype: "compact_boundary", uuid: "g", parentUuid: null, logicalParentUuid: "f" },
  { type: "user", uuid: "h", parentUuid: "g", isCompactSummary: true, timestamp: at(2), message: { content: "SECRET summary" } },
  { type: "user", uuid: "i", parentUuid: "h", timestamp: at(2), message: { content: "<command-name>/model</command-name>" } },
  { type: "user", uuid: "s", parentUuid: "i", isSidechain: true, timestamp: at(2), message: { content: "SECRET helper" } },
  { type: "user", uuid: "j", parentUuid: "i", timestamp: at(3), message: { content: [{ type: "text", text: "<system-reminder>SECRET</system-reminder>Add sound" }] } },
];

test("Claude Code chats keep what was said, across summaries, and leave out the rest", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-cc-"));
  assert.deepEqual(await claudeCodeChats(home), { chats: [], skipped: 0, older: 0 });
  const dir = path.join(home, "projects", "p");
  await fs.mkdir(path.join(dir, "one", "subagents"), { recursive: true });
  const text = LINES.map((l) => JSON.stringify(l)).join("\n");
  await fs.writeFile(path.join(dir, "one.jsonl"), `${text}\n{"type":"user","uuid":"half`);
  await fs.writeFile(path.join(dir, "empty.jsonl"), "{}");
  await fs.writeFile(path.join(dir, "one", "subagents", "z.jsonl"), text);
  const r = await claudeCodeChats(home);
  assert.equal(r.skipped, 1);
  assert.equal(r.chats.length, 1);
  const [c] = r.chats;
  assert.deepEqual([c.title, c.from, c.source, c.createdAt, c.updatedAt], ["Snake game", "Claude Code", "claude-code:one", at(1), at(3)]);
  assert.deepEqual(c.messages, [
    { role: "user", content: "Make a snake game" }, { role: "assistant", content: "On it." }, { role: "user", content: "Use green" },
    { role: "assistant", content: "Green it is." }, { role: "user", content: "Add sound" }]);
  await fs.rm(home, { recursive: true });
});
