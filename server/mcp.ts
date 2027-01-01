// Connections to other apps through MCP servers: small programs, or web addresses, that offer tools.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Store } from "./store.ts";
import type { Tool } from "./tools.ts";
import { Backups, Editor, projectTools, UNITY_GUIDE, versionOf } from "./unity-project.ts";
import { cancelProject, connectProject, isUnity, onlyLooks, unityServer, unityState, whenBack } from "./unity.ts";

export const ASKS = ["always", "changes", "never"] as const;
export interface ServerConfig {
  name: string; from: string; on: boolean;
  /** When to ask the person: before every use, only before tools that may change something, or never. */
  ask: (typeof ASKS)[number];
  command?: string; args?: string[]; env?: Record<string, string>; cwd?: string;
  url?: string; headers?: Record<string, string>; sse?: boolean;
}
/** What the page sees. Never the arguments, settings or headers, because they can hold passwords. */
export interface ServerInfo { name: string; from: string; runs: string; on: boolean; ask: ServerConfig["ask"]; state: "off" | "starting" | "ready" | "failed"; problem?: string; tools: string[] }
export interface FoundServer { name: string; from: string; runs: string }

const isMap = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
const words = (x: unknown, fill: (s: string) => string) => Object.fromEntries(Object.entries(isMap(x) ? x : {}).flatMap(([k, v]) => (typeof v === "string" ? [[k, fill(v)]] : [])));
const runsOf = (c: ServerConfig) => (c.url ? new URL(c.url).host : path.win32.basename(c.command ?? ""));

/** Reads one entry the way Claude Code and Claude Desktop write them. */
export function readServer(name: string, raw: unknown, from: string, env: NodeJS.ProcessEnv = process.env, cwd?: string): ServerConfig | undefined {
  if (!isMap(raw) || !name.trim()) return undefined;
  // Claude Code fills in ${NAME} and ${NAME:-otherwise} from the environment.
  const fill = (s: string) => s.replace(/\$\{(\w+)(?::-([^}]*))?\}/g, (all, key, or) => env[key] ?? or ?? all);
  const base = { name: name.slice(0, 100), from, on: raw.disabled !== true, ask: "changes" as const };
  if (typeof raw.url === "string") {
    const url = fill(raw.url);
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return undefined;
    return { ...base, url, headers: words(raw.headers, fill), ...(raw.type === "sse" ? { sse: true } : {}) };
  }
  if (typeof raw.command !== "string" || !raw.command.trim()) return undefined;
  return { ...base, command: fill(raw.command), args: (Array.isArray(raw.args) ? raw.args : []).map((a) => fill(String(a))), env: words(raw.env, fill), ...(cwd ? { cwd } : {}) };
}

/** The servers Claude Code and Claude Desktop use on this computer. */
export async function findServers(home = os.homedir(), env: NodeJS.ProcessEnv = process.env): Promise<{ servers: ServerConfig[]; /** Connectors that belong to the person's Claude account. */ account: string[] }> {
  const read = async (file: string) => { try { const j = JSON.parse(await fs.readFile(file, "utf8")); return isMap(j) ? j : undefined; } catch { return undefined; } };
  const servers: ServerConfig[] = [];
  const add = (all: unknown, from: string, cwd?: string) => {
    for (const [name, raw] of Object.entries(isMap(all) ? all : {})) {
      const s = readServer(name, raw, from, env, cwd);
      if (s && !servers.some((x) => x.name === s.name)) servers.push(s); // the same one is often in both apps
    }
  };
  const code = await read(path.join(env.CLAUDE_CONFIG_DIR || home, ".claude.json"));
  add(code?.mcpServers, "Claude Code");
  const apps = [env.APPDATA && path.join(env.APPDATA, "Claude"), path.join(home, "Library", "Application Support", "Claude"), path.join(home, ".config", "Claude")].filter((d): d is string => !!d);
  if (env.LOCALAPPDATA) { // the version from the Microsoft Store keeps its files in a place of its own
    const packages = path.join(env.LOCALAPPDATA, "Packages");
    for (const d of await fs.readdir(packages).catch(() => [])) if (/^Claude_/i.test(d)) apps.push(path.join(packages, d, "LocalCache", "Roaming", "Claude"));
  }
  for (const d of apps) add((await read(path.join(d, "claude_desktop_config.json")))?.mcpServers, "Claude Desktop");
  for (const [folder, p] of Object.entries(isMap(code?.projects) ? code.projects : {})) add(isMap(p) ? p.mcpServers : undefined, "Claude Code", folder);
  const account = (Array.isArray(code?.claudeAiMcpEverConnected) ? code.claudeAiMcpEverConnected : []).filter((x: unknown): x is string => typeof x === "string").map((x: string) => x.replace(/^claude\.ai /, ""));
  return { servers, account };
}

type Listed = Awaited<ReturnType<Client["listTools"]>>["tools"][number];
interface Link { state: "starting" | "ready" | "failed"; client: Client; tools: Listed[]; /** Things it can show, by address. */ shows: string[]; problem?: string; settled: Promise<void>; closing?: boolean }

function explain(e: unknown, c: ServerConfig, log: string) {
  const err = e as { code?: unknown; name: string; message: string };
  if (err.code === "ENOENT") return c.cwd ? `${runsOf(c)} or its folder wasn't found on this computer.` : `${runsOf(c)} isn't installed on this computer.`;
  if (err.code === 401 || err.name === "UnauthorizedError" || /\b401\b/.test(err.message)) return "It needs you to sign in, which Halftone can't do yet.";
  if (/is not recognized as an internal or external command/.test(log)) return `${runsOf(c)} isn't installed on this computer.`;
  if (c.url) return `It couldn't be reached. ${err.message}`.slice(0, 300);
  return `It didn't start. ${log.trim().split("\n").at(-1)?.trim() || err.message}`.slice(0, 300);
}

const START = 90_000; // the first start may have to download the program
const MAX_TEXT = 100_000, MAX_PICTURE = 5_000_000;
const PICTURES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export class Servers {
  private links = new Map<string, Link>();
  private store: Store;
  constructor(store: Store) { this.store = store; }

  /** Connects everything that's turned on, without waiting for it. */
  async start() { for (const c of await this.store.servers()) if (c.on) this.link(c); }

  private link(c: ServerConfig): Link {
    const now = this.links.get(c.name);
    if (now) return now;
    const client = new Client({ name: "halftone", version: "1" }, { capabilities: {} });
    const link: Link = { state: "starting", client, tools: [], shows: [], settled: Promise.resolve() };
    let log = "";
    const list = async () => {
      const all: Listed[] = [];
      let cursor: string | undefined;
      do { const page = await client.listTools(cursor ? { cursor } : {}, { timeout: START }); all.push(...page.tools); cursor = page.nextCursor; } while (cursor && all.length < 1000);
      link.tools = all;
    };
    const open = async () => {
      let transport;
      if (c.url) {
        const options = { requestInit: { headers: c.headers } };
        transport = c.sse ? new SSEClientTransport(new URL(c.url), options) : new StreamableHTTPClientTransport(new URL(c.url), options);
      } else {
        const more = Object.fromEntries(["PATHEXT", "COMSPEC", "PROGRAMDATA", "PROGRAMFILES(X86)", "WINDIR"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
        transport = new StdioClientTransport({ command: c.command!, args: c.args, env: { ...getDefaultEnvironment(), ...more, ...c.env }, cwd: c.cwd, stderr: "pipe" });
        transport.stderr?.on("data", (d) => { log = (log + d).slice(-2000); });
      }
      client.onclose = () => { if (this.links.get(c.name) === link && link.state === "ready") this.links.delete(c.name); }; // started again at the next message
      await client.connect(transport, { timeout: START });
      const { ToolListChangedNotificationSchema } = await import("@modelcontextprotocol/sdk/types.js");
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => list().catch(() => {}));
      if (client.getServerCapabilities()?.tools) await list();
      if (client.getServerCapabilities()?.resources) link.shows = await client.listResources({}, { timeout: START }).then((r) => r.resources.map((x) => x.uri), () => []);
      link.state = "ready";
    };
    link.settled = open().catch((e) => { link.state = "failed"; link.problem = explain(e, c, log); void client.close().catch(() => {}); });
    this.links.set(c.name, link);
    return link;
  }
  private async unlink(name: string) {
    const link = this.links.get(name);
    this.links.delete(name);
    await link?.client.close().catch(() => {});
  }

  async list(): Promise<ServerInfo[]> {
    return (await this.store.servers()).map((c) => {
      const link = c.on ? this.links.get(c.name) : undefined;
      return { name: c.name, from: c.from, runs: runsOf(c), on: c.on, ask: c.ask, state: !c.on ? "off" : link?.state ?? "starting", tools: link?.tools.map((t) => t.name) ?? [], ...(link?.problem ? { problem: link.problem } : {}) };
    });
  }
  async overview() {
    const [servers, { servers: there, account }, unity] = await Promise.all([this.list(), findServers(), this.unity()]);
    return { servers, account, unity, found: there.filter((f) => !servers.some((s) => s.name === f.name)).map((c): FoundServer => ({ name: c.name, from: c.from, runs: runsOf(c) })) };
  }
  /** Copies servers from Claude's settings by name, so the page never decides what gets run. */
  async add(names: unknown) {
    const wanted = (await findServers()).servers.filter((s) => Array.isArray(names) && names.includes(s.name));
    await this.store.changeServers((all) => [...all, ...wanted.filter((w) => !all.some((s) => s.name === w.name)).map((w) => ({ ...w, on: true }))]);
    await this.start();
  }
  async unity() {
    const [state, all] = await Promise.all([unityState(), this.store.servers()]), c = all.find(isUnity);
    // Connected means both halves work: Unity's side, and the program that talks to it.
    const link = c?.on ? this.links.get(c.name) : undefined;
    const projects = state.projects.map((p) => (p.state !== "connected" || link?.state === "ready" ? p : !c?.on ? { ...p, state: "open" as const } : link?.state === "failed" ? { ...p, state: "open" as const, problem: link.problem } : { ...p, state: "connecting" as const, step: "starting" as const }));
    return { ...state, projects, added: c?.name };
  }
  /** Sets up both halves: the program that talks to Unity, and the connection inside the open project. */
  async connectUnity(project: unknown, ask: unknown) {
    const unity = await unityServer(ask === "never" ? "never" : "changes");
    const ready = (await unityState()).projects.some((p) => p.path === project && p.state === "connected");
    if (!ready) await connectProject(project);
    await this.store.changeServers((all) => (all.some(isUnity) ? all.map((s) => (isUnity(s) ? { ...s, on: true } : s)) : [...all.filter((s) => s.name !== unity.name), unity]));
    for (const c of await this.store.servers()) if (isUnity(c) && this.links.get(c.name)?.state === "failed") await this.unlink(c.name);
    await this.start();
  }
  cancelUnity(project: unknown) { return cancelProject(project); }
  /** Projects an agent can work in right now. */
  private async openProjects() { return (await unityState()).projects.filter((p) => p.state === "connected"); }
  /** Backs up the connected projects before the first change, and says so if it couldn't. Made anew for each answer. */
  private backupOnce() {
    let made: Promise<string> | undefined;
    return () => made ??= (async () => {
      try { for (const p of await this.openProjects()) await new Backups(this.store.dir, p.path).make(await versionOf(p.path)); return ""; }
      catch (e) { return `\n(Halftone couldn't back the project up first: ${(e as Error).message} Tell the person.)`; }
    })();
  }
  private async project(at: unknown) {
    const p = (await unityState()).projects.find((x) => x.path === at);
    if (!p) throw new Error("That project isn't open in Unity.");
    return { path: p.path, backups: new Backups(this.store.dir, p.path), version: await versionOf(p.path) };
  }
  async unityBackups(at: unknown) { return (await this.project(at)).backups.list(); }
  async restoreUnity(at: unknown, id: unknown) {
    const { path, backups, version } = await this.project(at), job = () => backups.restore(String(id), undefined, version);
    const link = [...this.links.values()].find((l) => l.state === "ready" && l.tools.some((t) => t.name === "execute_code"));
    if (!link) return job();
    try { return (await new Editor(path, codeIn(link)).without(job)).done; }
    catch (e) { if ((e as { why?: string }).why === "other") return job(); throw e; }
  }
  async change(name: string, raw: { on?: unknown; ask?: unknown }) {
    let found = false;
    await this.store.changeServers((all) => all.map((s) => {
      if (s.name !== name) return s;
      found = true;
      return { ...s, ...(typeof raw.on === "boolean" ? { on: raw.on } : {}), ...(ASKS.includes(raw.ask as never) ? { ask: raw.ask as ServerConfig["ask"] } : {}) };
    }));
    if (raw.on === false) void this.unlink(name);
    await this.start();
    return found;
  }
  async retry(name: string) { await this.unlink(name); await this.start(); }
  async remove(name: string) { await this.store.changeServers((all) => all.filter((s) => s.name !== name)); void this.unlink(name); }
  async close() { await Promise.all([...this.links.keys()].map((n) => this.unlink(n))); }

  /** Every connected tool, in a steady order. Waits a little for servers that are still starting. */
  async tools(wait: number): Promise<{ tools: Tool[]; starting: string[]; failed: string[] }> {
    const on = (await this.store.servers()).filter((c) => c.on);
    const links = on.map((c) => this.link(c));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(links.map((l) => l.settled)), new Promise((r) => { timer = setTimeout(r, wait); })]);
    clearTimeout(timer);
    const used = new Set<string>();
    const tools = on.flatMap((c, i) => {
      if (links[i].state !== "ready") return [];
      if (!isUnity(c)) return [...links[i].tools.flatMap((t) => toTool(c, links[i], t, used) ?? []), ...(links[i].shows.length ? [reader(c, links[i], used)] : [])];
      const pre = `${plain(c.name).slice(0, 24)}__`, before = this.backupOnce();
      const more = projectTools({ server: c.name, pre, ask: c.ask, dataDir: this.store.dir, projects: () => this.openProjects(), before, editor: (root) => new Editor(root, codeIn(links[i])) });
      for (const t of more) used.add(t.name);
      const all = [...more, ...links[i].tools.flatMap((t) => toTool(c, links[i], t, used, before) ?? []), ...(links[i].shows.length ? [reader(c, links[i], used)] : [])];
      return all.map((t) => ({ ...t, guide: [UNITY_GUIDE(pre), guideOf(links[i])].filter(Boolean).join("\n\n") }));
    });
    const which = (state: Link["state"]) => on.filter((_, i) => links[i].state === state).map((c) => c.name);
    return { tools, starting: which("starting"), failed: which("failed") };
  }
}

const plain = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, "_");
const guideOf = (link: Link) => [link.client.getInstructions()?.trim().slice(0, 8000), link.shows.length ? "To read a resource, use the tool whose name ends in read_resource." : ""].filter(Boolean).join("\n");
const shorten = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n(cut off: the rest was too long)` : s);

/** Lets Claude open what a server can show, such as what's going on in an app right now. */
function reader(c: ServerConfig, link: Link, used: Set<string>): Tool {
  let name = `${plain(c.name).slice(0, 24)}__read_resource`;
  while (used.has(name)) name += "_";
  used.add(name);
  return {
    name, server: c.name, guide: guideOf(link), needsApproval: c.ask === "always",
    description: `Reads one of ${c.name}'s resources by its address. It only looks and changes nothing. Addresses: ${link.shows.slice(0, 100).join(", ")}`.slice(0, 8000),
    input_schema: { type: "object", properties: { uri: { type: "string" } }, required: ["uri"] },
    run: async ({ uri }, { signal }) => shorten((await link.client.readResource({ uri }, { signal, timeout: 60_000 })).contents.map((x) => ("text" in x ? x.text : "(something Halftone can't show)")).join("\n")) || "(empty)",
  };
}

/** One server's tool as Halftone and Claude see it, or nothing if Claude couldn't accept it. */
const textOf = (r: { [key: string]: unknown }) => (r.content as any[] ?? []).map((b) => b.text ?? "").join("\n");
/** Runs C# in the Unity a connection reaches. */
const codeIn = ({ client }: Link) => async (code: string) => {
  const r = await whenBack(() => client.callTool({ name: "execute_code", arguments: { action: "execute", code, safety_checks: false } }, undefined, { timeout: 120_000 }), textOf, undefined, { wait: 30_000 });
  const said = JSON.parse(textOf(r));
  if (r.isError || !said.success) throw new Error(said.message || "Unity didn't run it.");
  return String(said.data?.result ?? "");
};
function toTool(c: ServerConfig, link: Link, t: Listed, used: Set<string>, before?: () => Promise<string>): Tool | undefined {
  const { client } = link;
  const full = `${plain(c.name).slice(0, 24)}__${plain(t.name)}`;
  let name = full.slice(0, 64);
  for (let n = 2; used.has(name); n++) name = `${full.slice(0, 60)}_${n}`;
  // Claude refuses a whole message over one unusual tool, so leave out what it can't take.
  const { $schema: _, $id: _id, oneOf, anyOf, allOf, ...schema } = t.inputSchema as Record<string, unknown>;
  if (!Object.keys(isMap(schema.properties) ? schema.properties : {}).every((k) => /^[a-zA-Z0-9_.-]{1,64}$/.test(k))) return undefined;
  used.add(name);
  return {
    name, server: c.name, guide: guideOf(link), description: (t.description || t.title || t.name).slice(0, 10_000),
    input_schema: { ...schema, type: "object" },
    needsApproval: c.ask === "changes" && isUnity(c) && !t.annotations?.readOnlyHint ? (i) => !onlyLooks(t.name, i) : c.ask === "always" || (c.ask === "changes" && t.annotations?.readOnlyHint !== true),
    preview: async (i) => [`${c.name}: ${t.title ?? t.name}`, ...Object.entries(i ?? {}).map(([k, v]) => `${k}:\n${typeof v === "string" ? v : JSON.stringify(v, null, 2)}`)].join("\n\n"),
    run: async (input, { signal }) => {
      const note = before && !t.annotations?.readOnlyHint && !onlyLooks(t.name, input) ? await before() : "";
      const use = () => client.callTool({ name: t.name, arguments: input }, undefined, { signal, timeout: 600_000 });
      const r = await (isUnity(c) ? whenBack(use, textOf, signal) : use());
      const text: string[] = [], pictures: { type: string; data: string }[] = [];
      for (const b of (r.content ?? []) as any[]) {
        if (b.type === "text") text.push(b.text);
        else if (b.type === "image" && PICTURES.includes(b.mimeType) && b.data.length <= MAX_PICTURE && pictures.length < 5) pictures.push({ type: b.mimeType, data: b.data });
        else if (b.type === "resource" && typeof b.resource?.text === "string") text.push(b.resource.text);
        else if (b.type === "resource_link") text.push(`${b.name}: ${b.uri}`);
        else text.push(`(${b.type === "image" ? "a picture that's too big to show" : `something Halftone can't show: ${b.type}`})`);
      }
      if (!text.length && !pictures.length && r.structuredContent) text.push(JSON.stringify(r.structuredContent));
      const settled = before && t.name === "refresh_unity" ? await new Editor("", codeIn(link)).settled(signal, 120_000) : "";
      const said = shorten(text.join("\n")) + settled + note;
      if (r.isError) throw new Error(said || "The tool failed.");
      return pictures.length ? { text: said, pictures } : said;
    },
  };
}
