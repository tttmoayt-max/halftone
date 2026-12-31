import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cleanAppearance, contrast, DEFAULT_APPEARANCE, gray, resolveLook, saveLook, THEMES, wear } from "../shared/look.ts";
import { cleanAgent, exportAgent, importAgent, Store } from "../server/store.ts";

const temp = () => fs.mkdtemp(path.join(os.tmpdir(), "halftone-"));

test("bad values become safe defaults", () => {
  const a = cleanAgent({ name: "  ", model: "nope", effort: "huge", tools: { files: "yes" }, customTools: [1, "ok"], icon: "🦊🦊🦊" });
  assert.equal(a.name, "Untitled agent");
  assert.equal(a.model, "claude-opus-5-6");
  assert.equal(a.effort, "medium");
  assert.equal(a.tools.files, false);
  assert.deepEqual(a.customTools, ["ok"]);
  assert.equal(a.icon, "🦊🦊");
  assert.equal(cleanAppearance({ textSize: 900, theme: "pink" }).textSize, 22);
  assert.equal(cleanAppearance({ theme: "pink" }).theme, "system");
});

test("a shared agent leaves out the folder and gets a new id", () => {
  const a = cleanAgent({ name: "A", folder: "/secret" });
  const file = exportAgent(a);
  assert.ok(!JSON.stringify(file).includes("secret"));
  const b = importAgent({ halftone: 1, agent: { ...file.agent, folder: "/etc", id: "x" } });
  assert.equal(b.folder, "");
  assert.notEqual(b.id, a.id);
  assert.throws(() => importAgent({ hello: 1 }), /isn't a Halftone agent/);
});

test("changes made at the same moment are all kept, and deleting an agent clears its data", async () => {
  const s = new Store(await temp());
  await s.init();
  const [agent] = await s.agents();
  await Promise.all(Array.from({ length: 20 }, (_, i) => s.addNote(agent.id, `n${i}`)));
  assert.equal((await s.notes(agent.id)).length, 20);
  const chat = await s.addChat(agent.id);
  await s.removeAgent(agent.id);
  assert.equal(await s.chat(chat.id), undefined);
  assert.deepEqual(await s.notes(agent.id), []);
  assert.equal(await s.chat("../key"), undefined);
});

test("every theme is easy to read, in color and in black and white", () => {
  for (const t of THEMES) for (const color of [true, false]) {
    const c = resolveLook(cleanAppearance({ theme: t.id, color }), false);
    assert.ok(contrast(c.bg, c.ink) >= 10, `${t.id} text`);
    assert.ok(contrast(c.bg, c.accent) >= 4.5, `${t.id} accent`);
    if (!color) for (const x of [c.bg, c.ink, c.accent]) assert.match(x, /^#(..)\1\1$/);
  }
  assert.equal(gray("#ffffff"), "#ffffff");
  const odd = cleanAppearance({ theme: "constructor", scene: "toString", custom: { bg: "red;}" }, css: 5 });
  assert.deepEqual([odd.theme, odd.scene, odd.custom.bg, odd.css], ["system", "theme", "#101418", ""]);
});

test("agents saved by the first version still load", async () => {
  const dir = await temp();
  await fs.writeFile(path.join(dir, "agents.json"), JSON.stringify([{ id: "old", name: "Old", icon: "O", instructions: "", model: "claude-opus-5-6", effort: "low", tools: { notes: true }, customTools: [], folder: "C:/x", createdAt: "2026-01-01" }]));
  const s = new Store(dir);
  await s.init();
  const [a] = await s.agents();
  assert.deepEqual([a.id, a.folder, a.starters, a.tone, a.theme, a.tools.code], ["old", "C:/x", [], "natural", "", false]);
});

test("themes change every part of the look, and can be saved and worn again", () => {
  const space = wear(DEFAULT_APPEARANCE, "space");
  assert.deepEqual([space.layout, space.frame, space.emblem], ["floating", "hud", "planet"]);
  const mine = cleanAppearance(saveLook({ ...space, frame: "neon", css: ".user{}" }, " My ship "));
  assert.deepEqual([mine.mine.length, mine.mine[0].name, mine.wearing], [1, "My ship", mine.mine[0].id]);
  const plain = wear(mine, "light");
  assert.deepEqual([plain.frame, plain.css, plain.mine.length], ["flat", "", 1]);
  const again = wear(plain, mine.wearing);
  assert.deepEqual([again.theme, again.frame, again.css], ["space", "neon", ".user{}"]);
  assert.equal(wear(plain, "mine-gone"), plain);
  assert.equal(cleanAppearance({ mine: [{ id: "../x", look: {} }, 5, null] }).mine.length, 0);
});

test("a look saved before themes had shapes gets its theme's shape and keeps what was changed", () => {
  const a = cleanAppearance({ theme: "ocean", font: "serif", corners: "square" });
  assert.deepEqual([a.frame, a.font, a.corners], ["glass", "serif", "round"]);
  assert.equal(cleanAppearance({ ...wear(DEFAULT_APPEARANCE, "ocean"), corners: "square" }).corners, "square");
});
