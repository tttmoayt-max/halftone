import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Backups, Cloud, Editor, glob, projectTools, type Cm } from "../server/unity-project.ts";

const make = async (files: Record<string, string>) => {
  const at = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-project-")), root = path.join(at, "Maze");
  for (const [f, s] of Object.entries(files)) { await fs.mkdir(path.dirname(path.join(root, f)), { recursive: true }); await fs.writeFile(path.join(root, f), s); }
  const read = (f: string) => fs.readFile(path.join(root, f), "utf8").catch(() => undefined);
  return { root, data: path.join(at, "data"), read, write: (f: string, s: string) => fs.writeFile(path.join(root, f), s) };
};
const kit = (p: { root: string; data: string }, ask: "always" | "changes" | "never" = "changes", cm?: Cm) => {
  let backups = 0;
  const all = projectTools({ server: "Unity", pre: "Unity__", ask, dataDir: p.data, projects: async () => [{ path: p.root, name: "Maze" }], before: async () => { backups++; return ""; }, cm: cm && (() => cm) });
  const get = (n: string) => all.find((t) => t.name === `Unity__${n}`)!;
  return { get, run: async (n: string, i: any = {}) => String(await get(n).run(i, { signal: new AbortController().signal } as any)), backups: () => backups };
};

test("Unity project: files are found, searched, read and edited, with Windows line endings kept", async () => {
  const p = await make({ "Assets/Scripts/Player.cs": "class Player {\r\n  int speed = 1;\r\n}\r\n", "Assets/Scripts/Player.cs.meta": "guid: 1", "Assets/Main.unity": "speed: 9", "Library/x.cs": "speed" });
  const k = kit(p);
  assert.match(await k.run("project_find", { pattern: "*play*" }), /^Assets\/Scripts\/Player\.cs \(\d+ bytes\)$/);
  assert.equal(await k.run("project_search", { text: "SPEED" }), "Assets/Scripts/Player.cs:2: int speed = 1;");
  assert.match(await k.run("project_search", { text: "speed", files: "*.unity" }), /^Assets\/Main\.unity:1/);
  assert.match(await k.run("project_read", { path: "Assets/Scripts/Player.cs", from: 2, lines: 1 }), /^2\t {2}int speed = 1;\n\(4 lines in all; the next part starts at 3\)$/);
  await k.run("project_edit", { path: "Assets/Scripts/Player.cs", old_text: "{\n  int speed = 1;", new_text: "{\n  int speed = 5; // $&" });
  assert.equal(await p.read("Assets/Scripts/Player.cs"), "class Player {\r\n  int speed = 5; // $&\r\n}\r\n");
  await assert.rejects(k.run("project_edit", { path: "Assets/Scripts/Player.cs", old_text: "nope", new_text: "" }), /appears 0 times/);
  await k.run("project_write", { path: "Assets/New/Enemy.cs", content: "class Enemy {}" });
  assert.equal(await p.read("Assets/New/Enemy.cs"), "class Enemy {}");
  assert.equal(k.backups(), 2, "a refused edit needs no backup");
});

test("Unity project: an agent can't leave it, or touch what Unity and version control keep", async () => {
  const p = await make({ "Assets/a.cs": "a", "Assets/a.cs.meta": "m", "Library/b.txt": "b", ".plastic/plastic.selector": "s" }), k = kit(p);
  for (const bad of ["../out.cs", "Library/b.txt", "library/b.txt", ".plastic/plastic.selector", "Assets/a.cs.meta", "Temp/x", "."]) await assert.rejects(k.run("project_write", { path: bad, content: "x" }), /./, bad);
  await assert.rejects(k.run("project_read", { path: "../data/key" }));
  assert.equal(await p.read(".plastic/plastic.selector"), "s");
});

test("Unity project: what asks first follows the setting, except uploading and going back", async () => {
  const p = await make({ "Assets/a.cs": "a" });
  const asks = (ask: "always" | "changes" | "never") => ["project_read", "project_edit", "cloud_get_latest", "project_restore", "cloud_upload"].map((n) => kit(p, ask).get(n).needsApproval);
  assert.deepEqual(asks("always"), [true, true, true, true, true]);
  assert.deepEqual(asks("changes"), [false, true, true, true, true]);
  assert.deepEqual(asks("never"), [false, false, false, true, true]);
  assert.ok(kit(p).get("cloud_upload").always && kit(p).get("project_restore").always && !kit(p).get("project_edit").always);
});

test("Unity project: a backup brings back changed, deleted and new files, and can be undone", async () => {
  const p = await make({ "Assets/a.cs": "one", "Assets/b.cs": "two", "ProjectSettings/p.asset": "p", "Library/big": "no" }), b = new Backups(p.data, p.root);
  const first = await b.make(3);
  assert.equal((await b.make(3)).id, first.id, "nothing new, so no second backup");
  await p.write("Assets/a.cs", "changed"); await fs.rm(path.join(p.root, "Assets/b.cs")); await p.write("Assets/c.cs", "new");
  const r = await b.restore(first.id, undefined, 3);
  assert.deepEqual([await p.read("Assets/a.cs"), await p.read("Assets/b.cs"), await p.read("Assets/c.cs"), await p.read("Library/big"), r.changed], ["one", "two", undefined, "no", 3]);
  await b.restore(r.before, undefined, 3);
  assert.deepEqual([await p.read("Assets/a.cs"), await p.read("Assets/b.cs"), await p.read("Assets/c.cs")], ["changed", undefined, "new"]);
  await assert.rejects(b.restore(first.id, undefined, 4), /other developers/);
  await b.restore(first.id, ["Assets/b.cs"], 4);
  assert.deepEqual([await p.read("Assets/a.cs"), await p.read("Assets/b.cs")], ["changed", "two"]);
  for (const id of ["../x", "1"]) await assert.rejects(b.restore(id), /no backup/);
});

/** Stands in for Unity Version Control: version 1 is here, version 2 is the newest. */
function fakeCm(p: { root: string }, old: Record<string, string>, next: Record<string, string>, mine: [string, string][]) {
  const ran: string[][] = [];
  let here = 1, note = "", added = "", fail = false;
  const cm: Cm = async (args, o = {}) => {
    ran.push(args);
    const say = (s: string, code = 0) => ({ code, out: Buffer.from(s) });
    switch (args[0]) {
      case "status": return say(args[1] === "--header" ? `/main@x (cs:${here} - head${here === 2 ? "" : ":2"})` : ["STATUS|1|x", ...mine.map(([c, f]) => `${c}|${path.join(p.root, f)}|False|NO_MERGES`)].join("\r\n"));
      case "diff": return say(Object.keys(next).map((f) => `C F "${f.replaceAll("/", "\\")}"`).join("\n"));
      case "cat": { const [f, v] = args[1].split("#cs:"), s = (v === "1" ? old : next)[f]; return s === undefined ? say("", 1) : say(s); }
      case "undo": for (const f of args.slice(1)) if (old[f] !== undefined) await fs.writeFile(path.join(p.root, f), old[f]); return say("");
      case "update": if (fail) return say("someone@example.com: it broke", 1); for (const [f, s] of Object.entries(next)) await fs.writeFile(path.join(p.root, f), s); here = 2; return say("");
      case "add": added = o.input ?? ""; return say("");
      case "checkin": note = await fs.readFile(args.find((a) => a.startsWith("--commentsfile="))!.slice(15), "utf8"); return say("");
    }
    return say("", 1);
  };
  return { cm, ran, note: () => note, added: () => added, breakIt: () => { fail = true; } };
}
const lines = (...x: string[]) => x.join("\n") + "\n";
const SELECTOR = { ".plastic/plastic.selector": "s" };

test("version control: updating joins both sides' work, and asks when it can't", async () => {
  const old = { "Assets/a.cs": lines("1", "2", "3", "4", "5"), "Assets/b.cs": lines("x", "y", "z") };
  const next = { "Assets/a.cs": lines("theirs", "2", "3", "4", "5"), "Assets/b.cs": lines("x", "theirs", "z") };
  const p = await make({ ...SELECTOR, "Assets/a.cs": lines("1", "2", "3", "4", "mine"), "Assets/b.cs": lines("x", "mine", "z"), "Assets/own.cs": "own" });
  const f = fakeCm(p, old, next, [["CO+CH", "Assets/a.cs"], ["CH", "Assets/b.cs"], ["PR", "Assets/own.cs"]]), c = new Cloud(p.root, f.cm);
  let backups = 0; const backup = async () => { backups++; };
  const r = await c.getLatest({}, {}, backup);
  assert.deepEqual([r.done, r.unsure, backups, f.ran.some((a) => a[0] === "undo" || a[0] === "update")], [false, [{ rel: "Assets/b.cs", clashes: 1 }], 0, false]);
  assert.deepEqual(await c.clashes("Assets/b.cs"), [{ mine: "mine\n", theirs: "theirs\n" }]);
  await assert.rejects(c.getLatest({}, { "Assets/b.cs": ["a", "b"] }, backup), /1 clashes to answer, but 2/);
  assert.equal((await c.getLatest({}, { "assets/b.cs": ["mine and theirs"] }, backup)).done, true);
  assert.deepEqual([await p.read("Assets/a.cs"), await p.read("Assets/b.cs"), await p.read("Assets/own.cs"), backups], [lines("theirs", "2", "3", "4", "mine"), lines("x", "mine and theirs", "z"), "own", 1]);
});

test("version control: an update that fails puts the person's files back and hides account names", async () => {
  const p = await make({ ...SELECTOR, "Assets/b.cs": "mine" }), f = fakeCm(p, { "Assets/b.cs": "old" }, { "Assets/b.cs": "theirs" }, [["CH", "Assets/b.cs"]]);
  f.breakIt();
  await assert.rejects(new Cloud(p.root, f.cm).getLatest({ "Assets/b.cs": "mine" }, {}, async () => {}), (e: Error) => /didn't finish/.test(e.message) && !e.message.includes("@example"));
  assert.equal(await p.read("Assets/b.cs"), "mine");
  await fs.writeFile(path.join(p.root, ".plastic", "plastic.incomingchangesprogress"), "");
  await assert.rejects(new Cloud(p.root, f.cm).plan(), /earlier update wasn't finished/);
});

test("version control: an upload needs the newest version, and sends only the project", async () => {
  const p = await make({ ...SELECTOR, "Assets/a.cs": "a", "Assets/n.cs": "n", "Maze-Backup/z.cs": "z" });
  const f = fakeCm(p, {}, {}, [["CH", "Assets/a.cs"], ["PR", "Assets/n.cs"], ["PR", "Maze-Backup/z.cs"]]), c = new Cloud(p.root, f.cm);
  await assert.rejects(c.upload("x"), /Get the latest first/);
  await c.getLatest({}, {}, async () => {});
  const k = kit(p, "never", f.cm), shown = await k.get("cloud_upload").preview!({ comment: "Ünïcode note" });
  assert.match(String(shown), /^Upload 2 files[\s\S]*Assets\/a\.cs\nAssets\/n\.cs$/);
  assert.match(await k.run("cloud_upload", { comment: "Ünïcode note" }), /^Uploaded 2 files\. The project is now version 2\.$/);
  const sent = f.ran.find((a) => a[0] === "checkin")!;
  assert.deepEqual([sent.slice(0, 4), f.note(), f.added().trim()], [["checkin", "Assets", "--all", "--applychanged"], "Ünïcode note", path.join(p.root, "Assets/n.cs")]);
  await assert.rejects(new Cloud(path.join(p.root, "Assets"), f.cm).version(), /isn't connected to Unity Version Control/);
});

test("Unity project: open scenes are saved, closed and opened again around a change to the files", async () => {
  const p = await make({ "Assets/M.unity": "scene" }), did: string[] = [];
  let refuse = "", busy = 2;
  const e = new Editor(p.root, async (code) => {
    if (code.includes("SaveScene")) { did.push("save"); return refuse || "ok"; }
    if (code.includes("NewScene(")) { did.push("close"); return "open\nUAssets/N.unity\nAAssets/M.unity\n"; }
    if (code.includes("OpenScene(")) { did.push("open " + /\{ (.*?) \}/.exec(code)![1]); return ""; }
    if (code.includes("isCompiling")) { if (busy-- > 0) throw new Error("restarting"); return "broken"; }
    did.push("refresh"); return "ok";
  }, 1);
  const r = await e.without(async () => { did.push("job"); return 7; });
  assert.deepEqual(did, ["save", "close", "job", "refresh", "open \"AAssets/M.unity\", \"UAssets/N.unity\""]);
  assert.ok(r.done === 7 && /scripts have errors/.test(r.note));
  await assert.rejects(e.without(async () => { throw new Error("disk full"); }), /disk full/);
  assert.match(did.at(-1)!, /^open/, "scenes come back even when the job fails");
  did.length = 0; refuse = "playing";
  await assert.rejects(e.without(async () => did.push("job")), /Play mode/);
  assert.deepEqual(did, ["save"]);
});

test("file patterns", () => {
  assert.ok(glob("*.cs").test("Assets/x/Y.CS") && glob("Assets/**/*.cs").test("Assets/Y.cs") && glob("Assets/*.unity").test("Assets/M.unity"));
  assert.ok(!glob("Assets/*.cs").test("Assets/x/Y.cs") && !glob("*.cs").test("Assets/Y.cs.meta"));
});
