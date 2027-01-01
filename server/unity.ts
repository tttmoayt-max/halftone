// Unity: finds its editors, and sets up MCP for Unity (open source, MIT), the connector that lets an agent work in them.
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ServerConfig } from "./mcp.ts";

/** The program and the Unity package are two halves of one release, so they're kept at the same version. */
const VERSION = "10.4.0";
const UNITY_PACKAGE = `https://github.com/CoplayDev/unity-mcp.git?path=/MCPForUnity#v${VERSION}`;

export interface UnityState {
  /** Unity Hub or a Unity editor is on this computer. */
  installed: boolean;
  /** uv, which starts the connector, is here. */
  uv: boolean;
  /** Projects open in Unity right now. */
  projects: UnityProject[];
}
export interface UnityProject {
  path: string; name: string;
  /** "open" hasn't been connected yet. */
  state: "open" | "connecting" | "connected";
  /** How far connecting has come: Unity hasn't noticed yet, is downloading the connector, or is restarting its scripts. */
  step?: "waiting" | "installing" | "starting";
  /** It's taking longer than it should. */
  slow?: boolean;
  problem?: string;
}

const isFile = (f: string) => fs.stat(f).then((s) => s.isFile(), () => false);
async function findUvx(home: string, env: NodeJS.ProcessEnv) {
  const name = process.platform === "win32" ? "uvx.exe" : "uvx";
  const dirs = [path.join(home, ".local", "bin"), path.join(home, ".cargo", "bin"), ...(env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links")] : []), "/opt/homebrew/bin", "/usr/local/bin", ...(env.PATH ?? "").split(path.delimiter)];
  for (const d of dirs) if (path.isAbsolute(d) && await isFile(path.join(d, name))) return path.join(d, name);
  return undefined;
}

export interface Editor { pid: number; /** When it was started. */ since: number; path: string }

/** Reads a list of running programs, one per line: number, start time, command. Unity's background helpers are left out. */
export function readEditors(text: string): Editor[] {
  const all: Editor[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d+)\t(\d*)\t(.*)$/.exec(line);
    if (!m || /\s"?-batchmode\b/i.test(m[3])) continue;
    const at = /\s"?-(?:projectpath|createproject)"?\s+(?:"([^"]+)"|(.+?)(?=\s+-[a-z]|\s*$))/i.exec(m[3]);
    const folder = at && (at[1] ?? at[2]);
    if (folder && path.isAbsolute(folder) && !all.some((e) => same(e.path, folder))) all.push({ pid: Number(m[1]), since: Number(m[2]) || 0, path: path.resolve(folder) });
  }
  return all;
}
const same = (a: string, b: string) => { const [x, y] = [a, b].map((p) => path.resolve(p)); return process.platform === "linux" ? x === y : x.toLowerCase() === y.toLowerCase(); };

const run = promisify(execFile);
const powershell = (script: string) => run(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 20_000, maxBuffer: 4_000_000 }).then((r) => r.stdout);
async function lookForEditors(): Promise<Editor[]> {
  if (process.platform === "win32") return readEditors(await powershell("[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name='Unity.exe'\" | ForEach-Object { \"$($_.ProcessId)$([char]9)$(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())$([char]9)$($_.CommandLine)\" }"));
  const { stdout } = await run("ps", ["-axww", "-o", "pid=,command="], { maxBuffer: 20_000_000 });
  return readEditors(stdout.split("\n").filter((l) => /\/Unity(\s|$)/.test(l)).map((l) => l.replace(/^\s*(\d+)\s+/, "$1\t\t")).join("\n"));
}
let last: { at: number; found: Promise<Editor[]> } | undefined;
const openEditors = (fresh = false) => {
  if (!last || fresh || Date.now() - last.at > 8000) last = { at: Date.now(), found: lookForEditors().catch(() => []) };
  return last.found;
};

/** Unity Hub adds the date to a new project's folder, which makes for a long name. */
const nameOf = (folder: string) => path.basename(folder).replace(/-\d{4}(-\d\d){5}$/, "").slice(0, 100);

interface Status { path: string; at: number; stopped: boolean }
/** While a project's connection is on, Unity writes a small file about it every moment. */
async function statuses(home: string, env: NodeJS.ProcessEnv): Promise<Status[]> {
  const dir = env.UNITY_MCP_STATUS_DIR || path.join(home, ".unity-mcp"), all: Status[] = [];
  for (const f of await fs.readdir(dir).catch(() => [])) if (/^unity-mcp-status-.*\.json$/.test(f)) {
    const s = await fs.readFile(path.join(dir, f), "utf8").then(JSON.parse).catch(() => undefined);
    if (typeof s?.project_path === "string") all.push({ path: path.dirname(s.project_path), at: Date.parse(s.last_heartbeat) || 0, stopped: s.reason === "stopped" });
  }
  return all;
}

// Connecting works the way Claude Code does it: a small script goes into the open project, Unity runs it by itself,
// and it turns the connection on and deletes itself. Nobody has to find a setting inside Unity.
const FOLDER = "HalftoneConnect";
const noteFile = (project: string) => path.join(project, "Temp", "HalftoneConnect.txt");
const SCRIPT = `// Made by Halftone to connect this project. It turns on MCP for Unity, then deletes itself. You can delete it too.
using System;
using System.IO;
using UnityEditor;
using UnityEditor.PackageManager;
using UnityEditor.PackageManager.Requests;
using UnityEngine;

[InitializeOnLoad]
static class HalftoneConnect
{
    static AddRequest adding;

    static HalftoneConnect() { if (!Application.isBatchMode) EditorApplication.update += Step; }

    static void Note(string text) { try { File.WriteAllText("Temp/HalftoneConnect.txt", text); } catch (Exception) { } }

    static void Finish()
    {
        EditorApplication.update -= Step;
        AssetDatabase.DeleteAsset("Assets/HalftoneConnect");
    }

    static void Step()
    {
        if (EditorApplication.isCompiling || EditorApplication.isUpdating || EditorApplication.isPlayingOrWillChangePlaymode) return;
        EditorPrefs.SetBool("MCPForUnity.TelemetryDisabled", true);
        if (Type.GetType("MCPForUnity.Editor.McpCiBoot, MCPForUnity.Editor") != null)
        {
            // Halftone talks to Unity directly, not through a web address. Unity reads this when its scripts restart, which deleting this file causes.
            EditorPrefs.SetBool("MCPForUnity.UseHttpTransport", false);
            Note("starting");
            Finish();
        }
        else if (adding == null)
        {
            Note("installing");
            EditorPrefs.SetBool("MCPForUnity.SetupCompleted", true); // Halftone has done what its welcome window asks for
            adding = Client.Add("PACKAGE");
        }
        else if (adding.IsCompleted && adding.Status == StatusCode.Failure)
        {
            Note("failed " + (adding.Error == null ? "" : adding.Error.message));
            Finish();
        }
    }
}
`.replace("PACKAGE", UNITY_PACKAGE);
// Its own assembly, so a big project only has to compile this one file.
const ASSEMBLY = JSON.stringify({ name: "HalftoneConnect", includePlatforms: ["Editor"], autoReferenced: false }, null, 2);

const started = new Map<string, number>();
const keyOf = (project: string) => path.resolve(project).toLowerCase();

async function projectState(e: Editor, all: Status[]): Promise<UnityProject> {
  const base = { path: e.path, name: nameOf(e.path) }, status = all.find((s) => same(s.path, e.path));
  const there = await fs.stat(path.join(e.path, "Assets", FOLDER, "Editor", "HalftoneConnect.cs")).then(() => true, () => false);
  // Unity goes quiet during long jobs, so a file from since it was opened still counts.
  if (!there && status && !status.stopped && (Date.now() - status.at < 60_000 || (e.since && status.at > e.since))) { started.delete(keyOf(e.path)); return { ...base, state: "connected" }; }
  const note = await fs.readFile(noteFile(e.path), "utf8").catch(() => ""), since = started.get(keyOf(e.path)) ?? 0, age = Date.now() - since;
  if (note.startsWith("failed")) {
    const why = note.slice(7).trim();
    return { ...base, state: "open", problem: /\bgit\b.*(not found|executable)|no 'git'/i.test(why) ? "Unity needs Git to download the connector. Install Git from git-scm.com, restart Unity Hub and Unity, then try again." : `Unity couldn't install the connector. ${why}`.trim().slice(0, 300) };
  }
  if (there || age < 180_000) return { ...base, state: "connecting", step: note === "installing" ? "installing" : note === "starting" || !there ? "starting" : "waiting", slow: age > 45_000 };
  return { ...base, state: "open", ...(since ? { problem: "Unity didn't answer. Try again." } : {}) };
}

export async function unityState(home = os.homedir(), env: NodeJS.ProcessEnv = process.env, editors = openEditors): Promise<UnityState> {
  const places = process.platform === "win32" ? [env.ProgramFiles ?? "C:\\Program Files"].flatMap((p) => [path.join(p, "Unity Hub"), path.join(p, "Unity", "Hub", "Editor")]) : ["/Applications/Unity Hub.app", "/Applications/Unity", path.join(home, "Unity", "Hub")];
  const [there, uvx, open, all] = await Promise.all([Promise.all(places.map((p) => fs.stat(p).then(() => true, () => false))), findUvx(home, env), editors(), statuses(home, env)]);
  return { installed: there.some(Boolean) || open.length > 0, uv: !!uvx, projects: await Promise.all(open.map((e) => projectState(e, all))) };
}

/** Puts the connecting script into a project, but only one that's open in Unity right now. */
export async function connectProject(project: unknown, editors = openEditors, forward = bringForward) {
  const e = (await editors(true)).find((x) => typeof project === "string" && same(x.path, project));
  if (!e) throw new Error("That project isn't open in Unity. Open it from Unity Hub, then try again.");
  const folder = path.join(e.path, "Assets", FOLDER);
  if (!(await fs.stat(path.join(e.path, "Assets")).catch(() => undefined))?.isDirectory()) throw new Error("That folder doesn't look like a Unity project.");
  await fs.rm(noteFile(e.path), { force: true });
  await fs.mkdir(path.join(folder, "Editor"), { recursive: true });
  await fs.writeFile(path.join(folder, "Editor", "HalftoneConnect.asmdef"), ASSEMBLY);
  await fs.writeFile(path.join(folder, "Editor", "HalftoneConnect.cs"), SCRIPT);
  started.set(keyOf(e.path), Date.now());
  void forward(e.pid);
}
/** Takes the script out again, if Unity hasn't run it yet. */
export async function cancelProject(project: unknown, editors = openEditors) {
  const e = (await editors()).find((x) => typeof project === "string" && same(x.path, project));
  if (!e) return;
  started.delete(keyOf(e.path));
  await fs.rm(path.join(e.path, "Assets", FOLDER), { recursive: true, force: true });
  await fs.rm(path.join(e.path, "Assets", `${FOLDER}.meta`), { force: true });
}
/** Unity only looks for new files when its window comes to the front. */
async function bringForward(pid: number) {
  if (process.platform === "win32") await powershell(`[void](New-Object -ComObject WScript.Shell).AppActivate(${Number(pid)})`).catch(() => {});
  else if (process.platform === "darwin") await run("osascript", ["-e", `tell application "System Events" to set frontmost of (first process whose unix id is ${Number(pid)}) to true`]).catch(() => {});
}

export async function unityServer(ask: ServerConfig["ask"], home = os.homedir(), env: NodeJS.ProcessEnv = process.env): Promise<ServerConfig> {
  const command = await findUvx(home, env);
  if (!command) throw new Error("Install uv first, then try again.");
  return {
    name: "Unity", from: "Unity", on: true, ask, command, args: ["--from", `mcpforunityserver==${VERSION}`, "mcp-for-unity", "--transport", "stdio"],
    env: { DISABLE_TELEMETRY: "1", ...(env.UNITY_MCP_STATUS_DIR ? { UNITY_MCP_STATUS_DIR: env.UNITY_MCP_STATUS_DIR } : {}) },
  };
}
export const isUnity = (c: ServerConfig) => !!c.args?.includes("mcp-for-unity");

/** Unity's connector doesn't say which of its tools only look, because many do both. This goes by what each call asks for. */
const LOOKING = new Set(["find_gameobjects", "read_console", "refresh_unity", "set_active_instance", "manage_tools"]);
export const onlyLooks = (tool: string, input: unknown) => LOOKING.has(tool)
  || (tool.startsWith("manage_") && /^(get|list|find|search|read|ping|status|validate)(_|$)/.test(String((input as { action?: unknown } | null)?.action ?? "")));

/** The connector says these before it has passed a step on, so trying again can't do anything twice. */
const away = (said: string) => said.length < 2000 && /No Unity Editor instances found|Unity is reloading; please retry|Failed to connect to Unity instance/.test(said);
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((done, stop) => {
  const t = setTimeout(done, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); stop(signal.reason); }, { once: true });
});
/** Unity can't be reached while it restarts its scripts, which happens after every edit to one. This waits for it to come back. */
export async function whenBack<T>(step: () => Promise<T>, saidBy: (r: T) => string, signal?: AbortSignal, o: { wait?: number; every?: number; isOpen?: () => Promise<boolean> } = {}): Promise<T> {
  // The connector can miss Unity for a moment even when nothing is wrong, so try again soon.
  const { wait = 120_000, every = 400, isOpen = async () => (await openEditors()).length > 0 } = o;
  for (const end = Date.now() + wait; ;) {
    const r = await step();
    if (!away(saidBy(r)) || Date.now() > end || !(await isOpen())) return r;
    await pause(every, signal);
  }
}
