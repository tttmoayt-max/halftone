import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkInput, fileTools, loadCustomTools, lookTools, safePath } from "../server/tools.ts";
import { Store } from "../server/store.ts";

async function setup() {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "halftone-")));
  const folder = path.join(base, "work"), priv = path.join(folder, "private"), outside = path.join(base, "work-other");
  for (const d of [folder, priv, outside]) await fs.mkdir(d);
  await fs.writeFile(path.join(outside, "secret.txt"), "secret");
  await fs.writeFile(path.join(priv, "key.json"), "key");
  const signal = new AbortController().signal;
  const tools = Object.fromEntries(fileTools(folder, priv).map((t) => [t.name, t]));
  return { folder, priv, outside, tools, run: (name: string, input: object) => tools[name].run(input, { signal }) };
}

test("paths can't leave the folder or reach Halftone's own data", async () => {
  const { folder, priv, outside } = await setup();
  for (const p of ["..", "../work-other/secret.txt", path.join(outside, "secret.txt"), "a/../../work-other/secret.txt", "../new.txt"])
    await assert.rejects(safePath(folder, p, priv), /outside/, p);
  await assert.rejects(safePath(folder, "private/key.json", priv), /off limits/);
  await fs.symlink(outside, path.join(folder, "link"), "junction");
  await assert.rejects(safePath(folder, "link/secret.txt", priv), /outside/);
  await assert.rejects(safePath(folder, "link/new.txt", priv), /outside/);
  await assert.rejects(safePath("", "a", priv), /No folder/);
  assert.equal(await safePath(folder, "new/deep/file.txt", priv), path.join(folder, "new", "deep", "file.txt"));
  if (process.platform === "win32") await assert.rejects(safePath(folder, "a.txt:hidden", priv), /isn't allowed/);
});

test("files can be written, read and edited, and unclear edits are refused", async () => {
  const { tools, run } = await setup();
  assert.match(await tools.write_file.preview!({ path: "n/a.txt", content: "one two" }), /^Create/);
  await run("write_file", { path: "n/a.txt", content: "one two one $& x" });
  assert.match(await tools.write_file.preview!({ path: "n/a.txt", content: "" }), /^Replace all/);
  await assert.rejects(async () => run("edit_file", { path: "n/a.txt", old_text: "one", new_text: "1" }), /appears 2 times/);
  await run("edit_file", { path: "n/a.txt", old_text: "two", new_text: "$&" });
  assert.equal(await run("read_file", { path: "n/a.txt" }), "one $& one $& x");
  assert.match(String(await run("list_files", { path: "." })), /n\//);
  assert.equal(tools.write_file.needsApproval && tools.edit_file.needsApproval, true);
});

test("custom tools load, broken ones are reported, and they ask by default", async () => {
  const real = await loadCustomTools(path.resolve(import.meta.dirname, "../tools"));
  assert.deepEqual(real.problems, []);
  assert.equal(real.tools[0].name, "roll_dice");
  assert.match(checkInput(real.tools[0], { count: 0, sides: 6 })!, /Invalid/);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-"));
  const tool = (name: string) => `export default { name: "${name}", description: "d", input_schema: { type: "object" }, run: () => "x" }`;
  await fs.writeFile(path.join(dir, "a.mjs"), tool("mine"));
  await fs.writeFile(path.join(dir, "b.mjs"), tool("write_file"));
  await fs.writeFile(path.join(dir, "c.mjs"), "export default 5");
  const got = await loadCustomTools(dir);
  assert.deepEqual(got.tools.map((t) => [t.name, t.needsApproval]), [["mine", true]]);
  assert.equal(got.problems.length, 2);
});

test("agents can restyle the app within limits, and CSS needs approval", async () => {
  const store = new Store(await fs.mkdtemp(path.join(os.tmpdir(), "halftone-look-")));
  await store.init();
  const [agent] = await store.agents();
  await store.updateAgent(agent.id, { ...agent, theme: "snow" });
  let seen = "";
  const [change, css] = lookTools(store, agent.id, (a) => { seen = a.theme; });
  const input = { theme: "space", colors: { bg: "#100018", ink: "#ffffff", accent: "#88ff00" }, frame: "neon", save_as: "Ship" };
  assert.equal(checkInput(change, input), undefined);
  await change.run(input, { signal: new AbortController().signal });
  const a = await store.appearance();
  assert.deepEqual([seen, a.frame, a.emblem, a.scene, a.custom.accent, a.mine[0].name], ["custom", "neon", "planet", "stars", "#88ff00", "Ship"]);
  assert.equal((await store.agent(agent.id))?.theme, ""); // so the change shows in this agent's own chat
  await assert.rejects(async () => change.run({ colors: { bg: "#777777", ink: "#888888", accent: "#000000" } }, { signal: new AbortController().signal }), /hard to read/);
  assert.ok(checkInput(change, { frame: "url(x)" }));
  assert.ok(checkInput(change, { css: "x" }));
  assert.deepEqual([change.needsApproval, css.needsApproval], [false, true]);
});
