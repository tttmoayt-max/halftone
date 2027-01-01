// Everything an agent can do with a whole Unity project besides what Unity's own connector offers:
// reading, searching and changing its files, backups, and getting and sharing work through Unity Version Control.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { safePath, type Tool } from "./tools.ts";

/** The parts of a project that are the person's work. The rest is made again by Unity. */
const PARTS = ["Assets", "Packages", "ProjectSettings"];
const slash = (p: string) => p.replaceAll("\\", "/");
const low = (p: string) => slash(p).toLowerCase();
const exists = (p: string) => fs.stat(p).then(() => true, () => false);

/** Runs a job for each item, a few at a time. */
async function each<T>(items: T[], many: number, job: (x: T) => Promise<unknown>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(many, items.length) }, async () => { while (i < items.length) await job(items[i++]); }));
}

interface FileInfo { rel: string; size: number; time: number }
async function filesIn(root: string, parts = PARTS): Promise<FileInfo[]> {
  const files: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    const items = await fs.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
    await Promise.all(items.map((d) => { const r = `${rel}/${d.name}`; if (d.isDirectory()) return walk(r); if (d.isFile()) files.push(r); }));
  };
  await Promise.all(parts.map(walk));
  const all: FileInfo[] = [];
  await each(files, 64, async (rel) => { const s = await fs.stat(path.join(root, rel)).catch(() => undefined); if (s) all.push({ rel, size: s.size, time: Math.round(s.mtimeMs) }); });
  return all.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

// ---- Backups: each one lists every file, and a file that hasn't changed is kept only once. ----

export interface Backup { id: string; at: string; files: number; version?: number }
interface Saved { at: string; version?: number; files: [rel: string, size: number, time: number][] }
const KEEP = 20, SPARE = 2_000_000_000;
const keyOf = (rel: string, size: number, time: number) => createHash("sha1").update(`${low(rel)}|${size}|${time}`).digest("hex");

export class Backups {
  private dir: string;
  private root: string;
  constructor(dataDir: string, root: string) {
    this.root = root;
    this.dir = path.join(dataDir, "unity-backups", `${path.basename(root).replace(/[^\w -]/g, "_").slice(0, 40)}-${createHash("sha1").update(low(path.resolve(root))).digest("hex").slice(0, 8)}`);
  }
  private blob(key: string) { return path.join(this.dir, "files", key.slice(0, 2), key); }
  private async ids() { return (await fs.readdir(path.join(this.dir, "lists")).catch(() => [])).filter((f) => /^\d+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort(); }
  private async read(id: string): Promise<Saved> {
    if (!/^\d+$/.test(id)) throw new Error("There's no backup with that id.");
    return JSON.parse(await fs.readFile(path.join(this.dir, "lists", `${id}.json`), "utf8").catch(() => { throw new Error("There's no backup with that id."); }));
  }
  async list(): Promise<Backup[]> {
    const all = await Promise.all((await this.ids()).map(async (id) => { const s = await this.read(id).catch(() => undefined); return s ? [{ id, at: s.at, files: s.files.length, version: s.version }] : []; }));
    return all.flat().reverse();
  }

  /** Saves the project as it is on disk. The first time copies everything; later ones only what's new. */
  async make(version?: number): Promise<{ id: string; at: string }> {
    const now = await filesIn(this.root), ids = await this.ids();
    const list: Saved["files"] = now.map((f) => [f.rel, f.size, f.time]);
    const last = ids.length ? await this.read(ids.at(-1)!).catch(() => undefined) : undefined;
    if (last && last.version === version && JSON.stringify(last.files) === JSON.stringify(list)) return { id: ids.at(-1)!, at: last.at };
    const fresh: FileInfo[] = [];
    await each(now, 64, async (f) => { if (!(await exists(this.blob(keyOf(f.rel, f.size, f.time))))) fresh.push(f); });
    await fs.mkdir(path.join(this.dir, "lists"), { recursive: true });
    const disk = await fs.statfs(this.dir);
    if (disk.bavail * disk.bsize < fresh.reduce((n, f) => n + f.size, 0) + SPARE) throw new Error("There isn't enough free disk space for a backup.");
    for (let i = 0; i < 256; i++) await fs.mkdir(path.join(this.dir, "files", i.toString(16).padStart(2, "0")), { recursive: true });
    await each(fresh, 16, async (f) => {
      const to = this.blob(keyOf(f.rel, f.size, f.time)), part = `${to}.part`;
      await fs.copyFile(path.join(this.root, f.rel), part);
      await fs.rename(part, to);
    });
    const at = new Date(), id = String(Math.max(at.getTime(), Number(ids.at(-1) ?? 0) + 1));
    await fs.writeFile(path.join(this.dir, "lists", `${id}.json`), JSON.stringify({ at: at.toISOString(), version, files: list } satisfies Saved));
    await this.prune();
    return { id, at: at.toISOString() };
  }
  private async prune() {
    const ids = await this.ids();
    if (ids.length <= KEEP) return;
    const wanted = new Set((await Promise.all(ids.slice(-KEEP).map((id) => this.read(id)))).flatMap((s) => s.files.map((f) => keyOf(...f))));
    for (const id of ids.slice(0, -KEEP)) await fs.rm(path.join(this.dir, "lists", `${id}.json`));
    for (const d of await fs.readdir(path.join(this.dir, "files"))) for (const f of await fs.readdir(path.join(this.dir, "files", d))) if (!wanted.has(f)) await fs.rm(path.join(this.dir, "files", d, f));
  }

  /** Puts the project, or only some of its files, back to how a backup has them. Backs up first, so this can be undone too. */
  async restore(id: string, only?: string[], version?: number) {
    const saved = await this.read(id);
    if (!only?.length && saved.version !== version) throw new Error("This backup is from before the project got updates from the other developers. Putting all of it back would undo their work too. Put back single files instead.");
    const before = await this.make(version);
    const under = (rel: string) => !only?.length || only.some((p) => low(rel) === low(p) || low(rel).startsWith(`${low(p).replace(/\/$/, "")}/`));
    const want = new Map(saved.files.filter((f) => under(f[0])).map((f) => [low(f[0]), f]));
    if (only?.length && !want.size) throw new Error("Those files aren't in that backup.");
    const now = new Map((await filesIn(this.root)).filter((f) => under(f.rel)).map((f) => [low(f.rel), f]));
    let changed = 0;
    const gone = [...now].filter(([k]) => !want.has(k)).map(([, f]) => f.rel);
    await each(gone, 16, async (rel) => { await fs.rm(path.join(this.root, rel)); changed++; });
    await each([...want.values()], 16, async ([rel, size, time]) => {
      const f = now.get(low(rel));
      if (f && f.size === size && f.time === time) return;
      const to = path.join(this.root, rel);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.copyFile(this.blob(keyOf(rel, size, time)), to);
      await fs.utimes(to, new Date(), new Date(time));
      changed++;
    });
    return { changed, before: before.id };
  }
}

// ---- Unity Version Control ----

export type Cm = (args: string[], o?: { input?: string; binary?: boolean }) => Promise<{ code: number; out: Buffer }>;
const CM_PLACES = process.platform === "win32" ? [path.join(process.env.ProgramFiles ?? "C:\\Program Files", "PlasticSCM5", "client", "cm.exe")] : ["/usr/local/bin/cm", "/opt/plasticscm5/client/cm"];
/** Runs cm in the project. It's never stopped halfway, because that could leave an update half done. */
function cmIn(root: string): Cm {
  return async (args, o = {}) => {
    let exe = "";
    for (const p of CM_PLACES) if (await exists(p)) { exe = p; break; }
    if (!exe) throw new Error("Unity Version Control isn't installed on this computer.");
    return new Promise((done, fail) => {
      const child = spawn(exe, args, { cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const out: Buffer[] = [];
      child.stdout.on("data", (d) => out.push(d));
      child.stderr.on("data", (d) => { if (!o.binary) out.push(d); });
      child.stdin.on("error", () => {});
      child.on("error", fail);
      child.on("close", (code) => done({ code: code ?? 1, out: Buffer.concat(out) }));
      child.stdin.end(o.input ?? "");
    });
  };
}
/** Sign-in names are email addresses, which neither the chat nor Claude needs. */
const hideNames = (s: string) => s.replace(/[\w.%+-]+@[\w.-]+/g, "(account)");
const said = (b: Buffer, most = 1500) => hideNames(b.toString("utf8")).split(/\r?\n/).filter((l) => l.trim() && !/^(Downloaded|Downloading|Processed) /.test(l)).join("\n").slice(-most);

export interface Change { code: string; rel: string; folder: boolean }
export class Cloud {
  private root: string;
  private cm: Cm;
  constructor(root: string, cm: Cm = cmIn(root)) { this.root = root; this.cm = cm; }
  isSetUp() { return exists(path.join(this.root, ".plastic", "plastic.selector")); }

  async version(): Promise<{ here: number; newest: number }> {
    if (!(await this.isSetUp())) throw new Error("This project isn't connected to Unity Version Control, so there's nowhere to get updates from or upload to.");
    const { out } = await this.cm(["status", "--header"]), m = /\(cs:(\d+) - head(?::(\d+))?\)/.exec(out.toString("utf8"));
    if (!m) throw new Error(`Unity Version Control didn't say which version this is. ${said(out, 300)}`);
    return { here: Number(m[1]), newest: Number(m[2] ?? m[1]) };
  }
  private rel(full: string) { return slash(path.relative(this.root, path.resolve(this.root, full))); }
  /** What the person changed since their last upload. */
  async mine(): Promise<Change[]> {
    const { code, out } = await this.cm(["status", "--machinereadable", "--iscochanged", "--fieldseparator=|"]);
    const text = out.toString("utf8");
    if (code) throw new Error(`Unity Version Control couldn't list your changes. ${said(out, 300)}`);
    if (text.includes("\uFFFD")) throw new Error("A changed file has a name Halftone can't read. Use Unity's Version Control window for this one.");
    return text.split(/\r?\n/).flatMap((l) => {
      const f = l.split("|");
      if (f.length < 3 || f[0] === "STATUS") return [];
      const folder = f.includes("True");
      return f.slice(1).filter((x) => path.isAbsolute(x)).map((x) => ({ code: f[0], rel: this.rel(x), folder }));
    }).filter((c) => c.rel && !c.rel.startsWith("..") && !low(c.rel).startsWith("assets/halftoneconnect"));
  }
  /** What the other developers changed between two versions. */
  async theirs(here: number, newest: number): Promise<Change[]> {
    if (here === newest) return [];
    const { code, out } = await this.cm(["diff", `cs:${here}`, `cs:${newest}`, "--format={status} {type} {path}"]);
    if (code) throw new Error(`Unity Version Control couldn't list the updates. ${said(out, 300)}`);
    return out.toString("utf8").split(/\r?\n/).flatMap((l) => [...l.matchAll(/"([^"]+)"/g)].map((m) => ({ code: l[0], rel: slash(m[1]).replace(/^\//, ""), folder: / D /.test(l.slice(0, 4)) })));
  }
  /** One file as it was in some version, or nothing if it wasn't there. */
  async file(rel: string, version: number): Promise<Buffer | undefined> {
    const { code, out } = await this.cm(["cat", `${rel}#cs:${version}`, "--raw"], { binary: true });
    return code ? undefined : out;
  }

  /** Works out how the two sides fit together, without changing anything. */
  async plan(choices: Record<string, string> = {}, joins: Record<string, string[]> = {}) {
    const v = await this.version();
    if (await exists(path.join(this.root, ".plastic", "plastic.incomingchangesprogress"))) throw new Error("An earlier update wasn't finished. Open Unity's Version Control window, finish or cancel the incoming changes there, then try again.");
    const [mine, theirs] = await Promise.all([this.mine(), this.theirs(v.here, v.newest)]);
    const coming = new Map(theirs.filter((c) => !c.folder).map((c) => [low(c.rel), c]));
    const shared = [...new Map(mine.filter((c) => !c.folder && coming.has(low(c.rel))).map((c) => [low(c.rel), c])).values()];
    const pick = new Map(Object.entries(choices).map(([k, x]) => [low(k), x])), written = new Map(Object.entries(joins).map(([k, x]) => [low(k), x]));
    const set: { rel: string; own: boolean; /** What goes back after the update. null removes the file; nothing keeps theirs. */ put?: Buffer | null }[] = [], unsure: { rel: string; clashes: number }[] = [];
    let joined = 0;
    await each(shared, 6, async (c) => {
      const own = ["PR", "AD"].some((x) => c.code.split("+").includes(x));
      const [here, base, there] = await Promise.all([fs.readFile(path.join(this.root, c.rel)).catch(() => null), own ? undefined : this.file(c.rel, v.here), this.file(c.rel, v.newest)]);
      const same = (a?: Buffer | null, b?: Buffer | null) => (a && b ? a.equals(b) : !a && !b);
      if (same(here, there) || (base && same(here, base))) return void set.push({ rel: c.rel, own });
      const wish = pick.get(low(c.rel));
      if (wish === "mine") return void set.push({ rel: c.rel, own, put: here });
      if (wish === "theirs") return void set.push({ rel: c.rel, own });
      const both = here && there ? await combine(here, base ?? Buffer.alloc(0), there) : undefined, answers = written.get(low(c.rel)) ?? [];
      if (both && both.clashes.length === answers.length) { joined++; set.push({ rel: c.rel, own, put: fillIn(both, answers) }); }
      else if (answers.length) throw new Error(`${c.rel} has ${both?.clashes.length ?? "no"} clashes to answer, but ${answers.length} answers were given. Look at it again with cloud_clashes.`);
      else unsure.push({ rel: c.rel, clashes: both?.clashes.length ?? 0 });
    });
    return { ...v, mine: mine.length, theirs: theirs.length, set, joined, unsure: unsure.sort((x, y) => (x.rel < y.rel ? -1 : 1)) };
  }
  /** The places in one file where both sides changed the same lines. */
  async clashes(rel: string): Promise<Joined["clashes"]> {
    const v = await this.version(), [here, base, there] = await Promise.all([fs.readFile(path.join(this.root, rel)).catch(() => undefined), this.file(rel, v.here), this.file(rel, v.newest)]);
    const j = here && there ? await combine(here, base ?? Buffer.alloc(0), there) : undefined;
    if (!j) throw new Error("This file can't be joined line by line, because it isn't text or one side deleted it. Choose mine or theirs for it.");
    return j.clashes;
  }

  /** Brings in the other developers' work and keeps the person's own. */
  async getLatest(choices: Record<string, string>, joins: Record<string, string[]>, backup: (version: number) => Promise<unknown>) {
    const p = await this.plan(choices, joins);
    if (p.here === p.newest) return { done: true, ...p };
    if (p.unsure.length) return { done: false, ...p };
    await backup(p.here);
    // A file both sides have can't be there during the update: it would stop halfway.
    const undo = p.set.filter((s) => !s.own).map((s) => s.rel);
    for (let i = 0; i < undo.length; i += 40) {
      const r = await this.cm(["undo", ...undo.slice(i, i + 40)]);
      if (r.code) { await this.putBack(p.set); throw new Error(`Nothing was updated. Unity Version Control said: ${said(r.out, 400)}`); }
    }
    const own = p.set.filter((s) => s.own).map((s) => s.rel);
    for (let i = 0; i < own.length; i += 40) await this.cm(["undo", ...own.slice(i, i + 40)]); // takes them off the upload list; the files stay
    await each(own, 16, (rel) => fs.rm(path.join(this.root, rel), { force: true }));
    const r = await this.cm(["update", ".", "--dontmerge", "--noinput"]);
    const v = await this.version().catch(() => undefined);
    await this.putBack(p.set);
    if (r.code || v?.here !== p.newest) throw new Error(`The update didn't finish. Your own versions of the files were put back, and there's a backup from just before. Unity Version Control said: ${said(r.out, 600)}`);
    return { done: true, ...p };
  }
  private putBack(set: { rel: string; put?: Buffer | null }[]) {
    return each(set, 16, async ({ rel, put }) => {
      const to = path.join(this.root, rel);
      if (put === undefined) return;
      if (put === null) return fs.rm(to, { force: true });
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.writeFile(to, put);
    });
  }

  /** What an upload would send: the project itself, never other folders that happen to be beside it. */
  async toUpload() {
    return (await this.mine()).filter((c) => PARTS.some((p) => low(c.rel).startsWith(`${low(p)}/`)));
  }
  async upload(comment: string) {
    const v = await this.version();
    if (v.here !== v.newest) throw new Error("The other developers have uploaded newer work. Get the latest first, then upload.");
    const all = await this.toUpload();
    if (!all.length) throw new Error("There's nothing new to upload.");
    const fresh = all.filter((c) => c.code.split("+").includes("PR")).map((c) => path.join(this.root, c.rel)).sort(); // a folder comes before what's in it
    if (fresh.length) {
      const r = await this.cm(["add", "--coparent", "-"], { input: `${fresh.join("\n")}\n\n` });
      if (r.code) throw new Error(`Nothing was uploaded. Unity Version Control couldn't add your new files: ${said(r.out, 400)}`);
    }
    // Only folders with changes: naming one without any makes it refuse.
    const parts = PARTS.filter((p) => all.some((c) => low(c.rel).startsWith(`${low(p)}/`)));
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-note-")), note = path.join(dir, "note.txt");
    let r: Awaited<ReturnType<Cm>>;
    try { await fs.writeFile(note, comment); r = await this.cm(["checkin", ...parts, "--all", "--applychanged", `--commentsfile=${note}`]); }
    finally { await fs.rm(dir, { recursive: true, force: true }); }
    if (r.code) throw new Error(`The upload didn't work. ${said(r.out, 600)}`);
    return { files: all.length, version: (await this.version()).here };
  }
}

/** The version a project has, if it uses Unity Version Control. Backups note it, so an old one can't undo other people's work. */
export const versionOf = async (root: string, c = new Cloud(root)) => ((await c.isSetUp()) ? c.version().then((v) => v.here, () => undefined) : undefined);

const isText = (b: Buffer) => !b.subarray(0, 8000).includes(0);
/** Two people's versions of one text file, joined. Where both changed the same lines, there's a clash between the plain parts. */
export interface Joined { parts: string[]; clashes: { mine: string; theirs: string }[] }
const MARK = 60; // longer than any row of these signs in a real file
async function combine(mine: Buffer, base: Buffer, theirs: Buffer): Promise<Joined | undefined> {
  if (![mine, base, theirs].every(isText)) return undefined;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-join-"));
  try {
    const files = await Promise.all(([["mine", mine], ["base", base], ["theirs", theirs]] as const).map(async ([n, b]) => { const f = path.join(dir, n); await fs.writeFile(f, b); return f; }));
    const out = await new Promise<Buffer | undefined>((done) => execFile("git", ["merge-file", "-p", `--marker-size=${MARK}`, ...files], { encoding: "buffer", maxBuffer: 300_000_000, windowsHide: true },
      // It answers with the number of clashes; anything else means it couldn't do it.
      (e, text) => done(e && !(typeof e.code === "number" && e.code > 0 && e.code < 128) ? undefined : text)));
    if (!out || !Buffer.from(out.toString("utf8")).equals(out)) return undefined; // not UTF-8, so it would be damaged
    const [first, ...rest] = out.toString("utf8").split(new RegExp(`^<{${MARK}}.*\\r?\\n`, "m")), parts = [first], clashes: Joined["clashes"] = [];
    for (const r of rest) {
      const [both, after] = r.split(new RegExp(`^>{${MARK}}.*(?:\\r?\\n|$)`, "m")), [m, h] = both.split(new RegExp(`^={${MARK}}\\r?\\n`, "m"));
      clashes.push({ mine: m, theirs: h ?? "" }); parts.push(after ?? "");
    }
    return { parts, clashes };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
/** Fills each clash with what was decided for it. */
function fillIn(j: Joined, answers: string[]) {
  const win = j.parts.join("").includes("\r\n");
  return Buffer.from(j.parts.map((p, i) => {
    if (!i) return p;
    let a = answers[i - 1].replace(/\r\n/g, "\n");
    if (a && !a.endsWith("\n")) a += "\n";
    return (win ? a.replace(/\n/g, "\r\n") : a) + p;
  }).join(""));
}

// ---- The open editor ----

/** Runs C# inside Unity and gives back what it returns. */
export type RunCode = (code: string) => Promise<string>;
const SCENES = "UnityEditor.SceneManagement.EditorSceneManager";
const REFUSED: Record<string, string> = {
  playing: "Unity is in Play mode. Stop it first, then try again. Nothing was changed.",
  untitled: "An open scene has never been saved. Save it in Unity first (Ctrl+S), then try again. Nothing was changed.",
  prefab: "A prefab is open with unsaved changes. Save it in Unity first, then try again. Nothing was changed.",
  unsaved: "Unity couldn't save an open scene. Save it there first, then try again. Nothing was changed.",
  other: "Unity commands are going to a different project. Choose this one with set_active_instance first. Nothing was changed.",
};
/**
 * Unity stops and asks a question when a scene that's open changes on disk, and answers nothing until someone clicks.
 * So open scenes are saved and closed before files change, and opened again afterwards.
 */
export class Editor {
  private root: string;
  private code: RunCode;
  private every: number;
  constructor(root: string, code: RunCode, every = 400) { this.root = root; this.code = code; this.every = every; }
  private async ask(code: string) {
    let said: string;
    try { said = await this.code(code); }
    catch (e) { throw new Error(`Unity isn't answering. It may be showing a window that waits for a click. Nothing was changed. ${(e as Error).message}`.slice(0, 600)); }
    if (Object.hasOwn(REFUSED, said)) throw Object.assign(new Error(REFUSED[said]), { why: said });
    return said;
  }
  async save() {
    await this.ask(`if (!string.Equals(UnityEngine.Application.dataPath, ${JSON.stringify(`${slash(this.root)}/Assets`)}, System.StringComparison.OrdinalIgnoreCase)) return "other";
if (UnityEditor.EditorApplication.isPlayingOrWillChangePlaymode) return "playing";
var stage = UnityEditor.SceneManagement.PrefabStageUtility.GetCurrentPrefabStage();
if (stage != null && stage.scene.isDirty) return "prefab";
for (int i = 0; i < ${SCENES}.sceneCount; i++) { var s = ${SCENES}.GetSceneAt(i); if (s.isDirty && s.path == "") return "untitled"; }
for (int i = 0; i < ${SCENES}.sceneCount; i++) { var s = ${SCENES}.GetSceneAt(i); if (s.isDirty && !${SCENES}.SaveScene(s)) return "unsaved"; }
UnityEditor.AssetDatabase.SaveAssets();
return "ok";`);
  }
  /** Closes the open scenes and says which they were. */
  close() {
    return this.ask(`for (int i = 0; i < ${SCENES}.sceneCount; i++) if (${SCENES}.GetSceneAt(i).isDirty) return "unsaved";
var open = "";
foreach (var s in ${SCENES}.GetSceneManagerSetup()) open += (s.isActive ? "A" : s.isLoaded ? "L" : "U") + s.path + "\\n";
UnityEditor.SceneManagement.StageUtility.GoToMainStage();
${SCENES}.NewScene(UnityEditor.SceneManagement.NewSceneSetup.EmptyScene, UnityEditor.SceneManagement.NewSceneMode.Single);
return "open\\n" + open;`);
  }
  /** Lets Unity take in the changed files, then opens the scenes again. Says how the scripts did. */
  async reopen(open: string) {
    await this.code('UnityEditor.AssetDatabase.Refresh(); return "ok";').catch(() => ""); // it may restart its scripts before it can answer
    const state = await this.settled();
    const list = open.split("\n").slice(1).filter((l) => l.length > 1).sort((a, b) => (a[0] < b[0] ? -1 : 1)); // the active one first
    const back = list.length ? await this.code(`var all = new string[] { ${list.map((l) => JSON.stringify(l)).join(", ")} }; var first = true; var gone = "";
foreach (var l in all) {
  var p = l.Substring(1);
  if (!System.IO.File.Exists(p)) { gone += p + " "; continue; }
  ${SCENES}.OpenScene(p, first ? UnityEditor.SceneManagement.OpenSceneMode.Single : l[0] == 'U' ? UnityEditor.SceneManagement.OpenSceneMode.AdditiveWithoutLoading : UnityEditor.SceneManagement.OpenSceneMode.Additive);
  first = false;
}
return gone;`).catch(() => "?") : "";
    return `${state}${back === "?" ? " Unity couldn't open the scene again, so open it from the Project window." : back.trim() ? ` These scenes no longer exist: ${back.trim()}.` : ""}`;
  }
  /** Does a job on the files with the open scenes out of the way. */
  async without<T>(job: () => Promise<T>): Promise<{ done: T; note: string }> {
    await this.save();
    const open = await this.close();
    let done: T, note = "";
    try { done = await job(); } finally { note = await this.reopen(open); }
    return { done, note };
  }
  /** Waits until Unity has finished importing and compiling. One quiet moment isn't enough, because work starts a little late. */
  async settled(signal?: AbortSignal, longest = 600_000) {
    for (let quiet = 0, last = "", end = Date.now() + longest; Date.now() < end && !signal?.aborted;) {
      const now = await this.code('return UnityEditor.EditorApplication.isCompiling || UnityEditor.EditorApplication.isUpdating ? "busy" : UnityEditor.EditorUtility.scriptCompilationFailed ? "broken" : "fine";').catch(() => "busy");
      quiet = now !== "busy" && now === last ? quiet + 1 : 0;
      last = now;
      if (quiet >= 3) return now === "broken" ? " Unity finished, but the scripts have errors. Read them with read_console and fix them." : " Unity finished, and all scripts compile.";
      await new Promise((r) => setTimeout(r, this.every));
    }
    return " Unity is still busy. Check again before going on.";
  }
}

// ---- Tools ----

const TEXT = /\.(cs|shader|hlsl|cginc|compute|shadergraph|shadersubgraph|uxml|uss|json|xml|txt|md|asmdef|asmref|inputactions|unity|prefab|asset|mat|controller|anim|overridecontroller|preset|playable|mixer|lighting|csv|yaml|yml|meta|rsp|py|bat|js)$/i;
/** Long files full of numbers. They're only searched when asked for by name. */
const DATA = /\.(unity|prefab|asset|mat|controller|anim|preset|playable|lighting|meta)$/i;
const MAX_SEARCHED = 60_000_000, MAX_SHOWN = 60_000;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const firstFew = (all: string[], n = 40) => all.slice(0, n).join("\n") + (all.length > n ? `\n(and ${all.length - n} more)` : "");
/** Turns "Assets/**\/*.cs" into something that can be matched. */
export function glob(pattern: string) {
  const body = slash(pattern).replace(/[.+^${}()|[\]]/g, "\\$&").replace(/\*\*\/?|\*|\?/g, (m) => (m.startsWith("**") ? ".*" : m === "*" ? "[^/]*" : "[^/]"));
  return new RegExp(`^${pattern.includes("/") ? "" : "(?:.*/)?"}${body}$`, "i");
}

export const UNITY_GUIDE = (pre: string) => `You are connected to the Unity project the person has open and can do everything in it. Work the way a careful developer would, and finish the job yourself:
1. Look first. Use ${pre}project_find, ${pre}project_search and ${pre}project_read for files, and the scene tools for what's in the map. Follow how the project already does things.
2. Make the change. Change scripts with ${pre}project_edit or ${pre}project_write. For scenes, objects, assets, packages, settings and builds use the other ${pre.replace(/_+$/, "")} tools. When none fits, run your own C# in the editor with ${pre}execute_code.
3. Check it. After changing scripts, call ${pre}refresh_unity and read the errors with ${pre}read_console, and fix what you broke. After changing something you can see, take a picture with ${pre}manage_camera (action screenshot, include_image true, output_folder Captures; add capture_source scene_view when the scene has no camera) and look at it.
4. Save the scene, then say in plain words what changed. Say what you couldn't check.
Halftone backs the project up before the first change in each answer, so don't make copies yourself. ${pre}project_restore brings a backup back.
When the person says "update my project" or "get the latest", they mean the other developers' work: use ${pre}cloud_get_latest, then check for errors. It saves the open scenes, refreshes Unity and opens the scenes again by itself. Upload with ${pre}cloud_upload only when they ask for that.
Never change .meta files by hand, and move or delete assets through Unity so their links keep working.`;

export interface Project { path: string; name: string }
/** The extra tools for one connected Unity. "before" backs up once for each answer. */
export function projectTools(o: { server: string; pre: string; ask: "always" | "changes" | "never"; dataDir: string; projects: () => Promise<Project[]>; before: () => Promise<string>; cm?: (root: string) => Cm; editor?: (root: string) => Editor }): Tool[] {
  const str = (description: string) => ({ type: "string", description });
  const which = { project: str("The project's name. Only needed when several are connected.") };
  const pick = async (name?: string) => {
    const all = await o.projects();
    if (!all.length) throw new Error("No Unity project is connected. Ask the person to open it in Unity and choose Connect in Halftone.");
    const p = name ? all.find((x) => x.name.toLowerCase() === name.toLowerCase()) : all.length === 1 ? all[0] : undefined;
    if (!p) throw new Error(`Say which project: ${all.map((x) => x.name).join(", ")}.`);
    return p;
  };
  const cloudOf = (root: string) => new Cloud(root, o.cm?.(root));
  const version = (root: string) => versionOf(root, cloudOf(root));
  /** A scene that's open can't change on disk without Unity stopping to ask. */
  const scene = async (root: string, file: string, job: () => Promise<unknown>) => {
    if (o.editor && /\.unity$/i.test(file) && (await exists(file))) return (await o.editor(root).without(job)).note;
    await job();
    return "";
  };
  const at = (root: string, p: string) => safePath(root, p, o.dataDir);
  /** Only the person's own work can be changed, not what Unity or version control keep for themselves. */
  const own = async (root: string, p: string) => {
    const file = await at(root, p), rel = slash(path.relative(await fs.realpath(root), file));
    if (/^(library|temp|logs|obj|usersettings|\.[^/]*)(\/|$)/i.test(rel) || !rel) throw new Error("Unity or version control looks after that file. Change files in Assets, Packages or ProjectSettings.");
    if (/\.meta$/i.test(rel)) throw new Error("Unity looks after .meta files. Change the asset through Unity instead.");
    return file;
  };
  const text = async (file: string) => {
    const b = await fs.readFile(file);
    if (!isText(b)) throw new Error("That file isn't text.");
    return b.toString("utf8");
  };
  const edited = async (i: any) => {
    const file = await own((await pick(i.project)).path, i.path), all = await text(file);
    // Scripts often have Windows line endings, which Claude doesn't see.
    const win = all.includes("\r\n"), fit = (s: string) => (win ? s.replace(/\r?\n/g, "\r\n") : s);
    const from = fit(i.old_text), n = from ? all.split(from).length - 1 : 0;
    if (!n || (n > 1 && !i.every)) throw new Error(`old_text must appear exactly once in the file; it appears ${n} times.${n > 1 ? " Add more of the lines around it, or set every to true." : ""}`);
    return { file, body: all.split(from).join(fit(i.new_text)), n };
  };
  const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[], run: (i: any) => Promise<string>, more: Partial<Tool> = {}): Tool => ({
    name: `${o.pre}${name}`, server: o.server, description, needsApproval: o.ask === "always", run,
    input_schema: { type: "object", properties: { ...properties, ...which }, required, additionalProperties: false }, ...more,
  });
  const changes = { needsApproval: o.ask !== "never" };
  const backup = async (root: string, v?: number) => new Backups(o.dataDir, root).make(v ?? await version(root));

  return [
    tool("project_find", "List files in the Unity project by name. Searches Assets, Packages and ProjectSettings. Leaves out .meta files.", { pattern: str("Such as *.cs, *Role*, or Assets/Scenes/**") }, ["pattern"], async (i) => {
      const fits = glob(i.pattern), all = (await filesIn((await pick(i.project)).path)).filter((f) => !/\.meta$/i.test(f.rel) && fits.test(f.rel));
      return all.length ? firstFew(all.map((f) => `${f.rel} (${f.size < 10_000 ? `${f.size} bytes` : `${Math.round(f.size / 1000)} KB`})`), 300) : "(no files match)";
    }),
    tool("project_search", "Search inside the project's text files and show each matching line with its file and line number. Searches scripts and similar files. To search scenes, prefabs or other Unity data, name them in files.",
      { text: str("What to look for"), files: str("Which files, such as *.cs or Assets/Scenes/*.unity"), regex: { type: "boolean", description: "Treat text as a regular expression" }, match_case: { type: "boolean" } }, ["text"], async (i) => {
        const { path: root } = await pick(i.project), fits = i.files ? glob(i.files) : undefined;
        let find: RegExp;
        try { find = new RegExp(i.regex ? i.text : i.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), i.match_case ? "" : "i"); } catch { throw new Error("That regular expression isn't valid."); }
        const files = (await filesIn(root)).filter((f) => TEXT.test(f.rel) && f.size < MAX_SEARCHED && (fits ? fits.test(f.rel) : !DATA.test(f.rel)));
        const found: { rel: string; lines: string[] }[] = [];
        let n = 0;
        await each(files, 16, async (f) => {
          if (n > 400) return;
          const lines = (await fs.readFile(path.join(root, f.rel), "utf8").catch(() => "")).split(/\r?\n/).flatMap((l, k) => (find.test(l.slice(0, 2000)) ? [`${f.rel}:${k + 1}: ${l.trim().slice(0, 240)}`] : []));
          if (lines.length) { n += lines.length; found.push({ rel: f.rel, lines }); }
        });
        const all = found.sort((a, b) => (a.rel < b.rel ? -1 : 1)).flatMap((f) => f.lines);
        return all.length ? `${all.slice(0, 250).join("\n")}${all.length > 250 ? "\n(there are more; search for something narrower)" : ""}` : `(nothing found in ${count(files.length, "file")})`;
      }),
    tool("project_read", "Read a text file in the project, with line numbers. Long files come in parts.", { path: str("Such as Assets/Scripts/Player.cs"), from: { type: "integer", minimum: 1, description: "First line" }, lines: { type: "integer", minimum: 1, maximum: 2000 } }, ["path"], async (i) => {
      const all = (await text(await at((await pick(i.project)).path, i.path))).split(/\r?\n/), from = (i.from ?? 1) - 1;
      let shown = "", k = from;
      for (; k < Math.min(all.length, from + (i.lines ?? 1000)) && shown.length < MAX_SHOWN; k++) shown += `${k + 1}\t${all[k].slice(0, 2000)}\n`;
      return `${shown || "(nothing there)"}${k < all.length ? `(${all.length} lines in all; the next part starts at ${k + 1})` : ""}`;
    }),
    tool("project_edit", "Change part of a text file in the project. old_text must match the file exactly, without line numbers.", { path: str("File to change"), old_text: str("Text to replace"), new_text: str("Text to put there"), every: { type: "boolean", description: "Replace every place it appears" } }, ["path", "old_text", "new_text"], async (i) => {
      await edited(i);
      const note = await o.before(), { file, n } = await edited(i);
      const more = await scene((await pick(i.project)).path, file, async () => fs.writeFile(file, (await edited(i)).body));
      return `Changed ${i.path}${n > 1 ? ` in ${n} places` : ""}.${more}${note}`;
    }, { ...changes, preview: async (i) => { await edited(i); return `Change ${i.path}\n\nRemove:\n${i.old_text}\n\nAdd:\n${i.new_text || "(nothing)"}`; } }),
    tool("project_write", "Create a text file in the project, or replace a whole one. Use project_edit for small changes.", { path: str("File to write"), content: str("The full contents") }, ["path", "content"], async (i) => {
      const file = await own((await pick(i.project)).path, i.path), note = await o.before();
      await fs.mkdir(path.dirname(file), { recursive: true });
      const more = await scene((await pick(i.project)).path, file, () => fs.writeFile(file, i.content));
      return `Saved ${i.path}.${more}${note}`;
    }, { ...changes, preview: async (i) => `${(await exists(await own((await pick(i.project)).path, i.path))) ? "Replace all of" : "Create"} ${i.path}\n\n${i.content}` }),
    tool("project_backups", "List the project's backups, newest first.", {}, [], async (i) => {
      const all = await new Backups(o.dataDir, (await pick(i.project)).path).list();
      return all.map((b) => `${b.id}: ${b.at}, ${count(b.files, "file")}${b.version ? `, version ${b.version}` : ""}`).join("\n") || "(no backups yet)";
    }),
    tool("project_restore", "Put the project back to how it was in a backup, or only some files. Everything done since then is undone too, including the person's own work, so ask which backup they mean if it isn't clear. Backs up first. Saves, closes and reopens the open scenes by itself.",
      { backup: str("The backup's id"), paths: { type: "array", items: { type: "string" }, description: "Only these files or folders. Leave out for the whole project." } }, ["backup"], async (i) => {
        const { path: root } = await pick(i.project), job = async () => new Backups(o.dataDir, root).restore(i.backup, i.paths, await version(root));
        const { done: r, note } = o.editor ? await o.editor(root).without(job) : { done: await job(), note: "" };
        return `Put back ${count(r.changed, "file")}. To undo this, restore backup ${r.before}.${note}`;
      }, { needsApproval: true, always: true, preview: async (i) => {
        const b = (await new Backups(o.dataDir, (await pick(i.project)).path).list()).find((x) => x.id === i.backup);
        if (!b) throw new Error("There's no backup with that id.");
        return `Put back ${i.paths?.length ? i.paths.join("\n") : "the whole project"}\n\nto how it was at ${new Date(b.at).toLocaleString()}. Changes made since then are undone, including your own. Halftone backs up first.`;
      } }),
    tool("cloud_status", "See whether the other developers have uploaded newer work, and what the person changed since their last upload. Changes nothing.", {}, [], async (i) => {
      const c = cloudOf((await pick(i.project)).path), v = await c.version(), [mine, theirs] = await Promise.all([c.mine(), c.theirs(v.here, v.newest)]);
      return [`This computer has version ${v.here}. The newest is ${v.newest}.`, theirs.length ? `The others changed ${count(theirs.length, "file")}:\n${firstFew(theirs.map((x) => `${x.code} ${x.rel}`))}` : "There's nothing new from the others.",
        mine.length ? `Changed here and not uploaded, ${count(mine.length, "file")}:\n${firstFew(mine.map((x) => `${x.code} ${x.rel}`))}` : "Nothing here is waiting to be uploaded."].join("\n\n");
    }),
    tool("cloud_get_latest", "Update the project with the other developers' newest work and keep the person's own changes. Saves open scenes and backs up first, and joins files that both changed. If both changed the same lines somewhere, nothing is changed and you get a list. Look at each file with cloud_clashes, then call again with joins (preferred, because it keeps both people's work) or choices for every file on the list.",
      { joins: { type: "object", additionalProperties: { type: "array", items: { type: "string" } }, description: "The file's path, and the finished text for each of its clashes, in order" },
        choices: { type: "object", additionalProperties: { type: "string", enum: ["mine", "theirs"] }, description: "The file's path, and whose whole version to keep. For pictures and other files that aren't text, ask the person." } }, [], async (i) => {
        const { path: root } = await pick(i.project), editor = o.editor?.(root);
        await editor?.save();
        let open: string | undefined, note = "", r: Awaited<ReturnType<Cloud["getLatest"]>>;
        try { r = await cloudOf(root).getLatest(i.choices ?? {}, i.joins ?? {}, async (v) => { await backup(root, v); open = await editor?.close(); }); }
        finally { if (open !== undefined) note = await editor!.reopen(open); }
        if (!r.done) return `Nothing was changed yet. These ${count(r.unsure.length, "file")} were changed by both the person and the others in the same places:\n${firstFew(r.unsure.map((u) => `${u.rel}: ${u.clashes ? count(u.clashes, "clash").replace("clashs", "clashes") : "not text, so choose mine or theirs"}`), 200)}\n\nSee them with ${o.pre}cloud_clashes, then call this again with joins or choices for all of them.`;
        return r.here === r.newest ? `The project already has the newest version, ${r.newest}.` : `Updated from version ${r.here} to ${r.newest}: ${count(r.theirs, "file")} from the others. The person's own changes are still here${r.joined ? `, and ${count(r.joined, "file")} changed by both sides ${r.joined === 1 ? "was" : "were"} joined` : ""}.${note || " Now refresh Unity and check for errors."}`;
      }, { ...changes, preview: async (i) => {
        const c = cloudOf((await pick(i.project)).path), v = await c.version();
        return v.here === v.newest ? "Check for updates. The project already has the newest version." : `Update from version ${v.here} to ${v.newest} with the other developers' work. Your own changes are kept, and Halftone backs up first.`;
      } }),
    tool("cloud_clashes", "Show where the person and the other developers changed the same lines of a file. Write one finished text for each clash, keeping what both wanted, and pass them in order to cloud_get_latest as joins.", { path: str("File to look at"), from: { type: "integer", minimum: 1, description: "First clash to show" } }, ["path"], async (i) => {
      const { path: root } = await pick(i.project), all = await cloudOf(root).clashes(slash(path.relative(await fs.realpath(root), await at(root, i.path)))), from = (i.from ?? 1) - 1;
      let shown = "", k = from;
      for (; k < all.length && shown.length < MAX_SHOWN; k++) shown += `--- Clash ${k + 1} of ${all.length}. The person's version:\n${all[k].mine || "(deleted)\n"}--- The others' version:\n${all[k].theirs || "(deleted)\n"}\n`;
      return all.length ? shown + (k < all.length ? `(the next part starts at clash ${k + 1})` : "") : "(no clashes: this file joins by itself)";
    }),
    tool("cloud_their_version", "Read a text file as the other developers last uploaded it, to compare it with the one here.", { path: str("File to read"), from: { type: "integer", minimum: 1 }, lines: { type: "integer", minimum: 1, maximum: 2000 } }, ["path"], async (i) => {
      const { path: root } = await pick(i.project), c = cloudOf(root), b = await c.file(slash(path.relative(await fs.realpath(root), await at(root, i.path))), (await c.version()).newest);
      if (!b) return "(they don't have this file)";
      if (!isText(b)) return `(not text, ${b.length} bytes)`;
      const all = b.toString("utf8").split(/\r?\n/), from = (i.from ?? 1) - 1, shown = all.slice(from, from + (i.lines ?? 1000)).map((l, k) => `${from + k + 1}\t${l.slice(0, 2000)}`).join("\n").slice(0, MAX_SHOWN);
      return `${shown}\n(${all.length} lines in all)`;
    }),
    tool("cloud_upload", "Upload the person's changes so the other developers get them. Only when the person asks for it. They always approve it. Get the latest first if there is any.", { comment: str("What changed, in a sentence") }, ["comment"], async (i) => {
      const r = await cloudOf((await pick(i.project)).path).upload(i.comment);
      return `Uploaded ${count(r.files, "file")}. The project is now version ${r.version}.`;
    }, { needsApproval: true, always: true, preview: async (i) => {
      const all = await cloudOf((await pick(i.project)).path).toUpload();
      if (!all.length) throw new Error("There's nothing new to upload.");
      return `Upload ${count(all.length, "file")} for the other developers\n\nNote: ${i.comment}\n\n${firstFew(all.map((c) => c.rel), 200)}`;
    } }),
  ];
}
