import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { requestFor } from "../server/agent.ts";
import { createApp } from "../server/app.ts";
import { findServers, readServer } from "../server/mcp.ts";
import { cleanSaver } from "../server/saver.ts";
import { cleanAgent, importAgent, Store, type Chat } from "../server/store.ts";
import { toolsFor } from "../server/tools.ts";
import { cancelProject, connectProject, isUnity, onlyLooks, readEditors, unityServer, unityState, whenBack } from "../server/unity.ts";
import { startMock, type Reply } from "./mock-api.ts";

const PROGRAM = path.join(import.meta.dirname, "mcp-server.ts");
const home = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-mcp-"));
const entry = (env: object = {}) => ({ type: "stdio", command: process.execPath, args: [PROGRAM], env: { TOKEN: "s3cret", ...env } });
await fs.writeFile(path.join(home, ".claude.json"), JSON.stringify({
  mcpServers: { studio: entry(), wall: entry({ SHOWS: "1" }) }, claudeAiMcpEverConnected: ["claude.ai Notes"],
  projects: { [home]: { mcpServers: { busy: entry({ EXTRA: "12" }) } } },
}));
await fs.mkdir(path.join(home, "Packages", "Claude_x", "LocalCache", "Roaming", "Claude"), { recursive: true });
await fs.writeFile(path.join(home, "Packages", "Claude_x", "LocalCache", "Roaming", "Claude", "claude_desktop_config.json"), JSON.stringify({ mcpServers: { studio: entry(), gone: { command: "no-such-program-here" } } }));
Object.assign(process.env, { CLAUDE_CONFIG_DIR: home, APPDATA: path.join(home, "none"), LOCALAPPDATA: home, ANTHROPIC_API_KEY: "leak" });

let script: (body: any) => Reply = () => ({ content: [] });
const mock = await startMock((b) => script(b));
process.env.HALFTONE_API_URL = mock.url;
const store = new Store(path.join(home, "data"));
await store.init();
await store.setKey("test-key");
const app = createApp({ store, custom: [], problems: [], publicDir: home });
await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
after(async () => { await app.connections.close(); app.closeAllConnections(); app.close(); mock.close(); });
const call = async (method: string, url: string, body?: unknown): Promise<any> => (await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/api/${url}`, {
  method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) })).json();
const settled = async () => { for (;;) { const o = await call("GET", "servers"); if (!o.servers.some((s: any) => s.state === "starting")) return o; await new Promise((r) => setTimeout(r, 50)); } };
async function say(chatId: string, text: string, allow = true, all = false) {
  const res = await fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/api/chats/${chatId}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
  const events: any[] = [];
  let rest = "";
  for await (const part of res.body!.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + part).split("\n"); rest = lines.pop()!;
    for (const l of lines) { const e = JSON.parse(l); events.push(e); if (e.type === "approval") await call("POST", `approvals/${e.id}`, { allow, all }); }
  }
  return events;
}
const use = (name: string, input: object) => (body: any): Reply => Array.isArray(body.messages.at(-1).content)
  ? { content: [{ type: "text", text: "done" }] } : { stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name, input }] };

test("servers are found in Claude Code and Claude Desktop, once each", async () => {
  const { servers, account } = await findServers(home);
  assert.deepEqual(servers.map((s) => [s.name, s.from, s.cwd]), [["studio", "Claude Code", undefined], ["wall", "Claude Code", undefined], ["gone", "Claude Desktop", undefined], ["busy", "Claude Code", home]]);
  assert.deepEqual(account, ["Notes"]);
  const web = readServer("w", { type: "http", url: "https://x.example/${PART:-mcp}", headers: { Authorization: "Bearer ${T}" } }, "x", { T: "1" });
  assert.deepEqual([web?.url, web?.headers], ["https://x.example/mcp", { Authorization: "Bearer 1" }]);
  assert.equal(readServer("w", { url: "file:///c:/x" }, "x"), undefined);
});

test("added servers connect, their secrets stay put, and a missing program is explained", async () => {
  await call("POST", "servers", { names: ["studio", "gone", "made up"] });
  const o = await settled();
  assert.deepEqual(o.servers.map((s: any) => [s.name, s.state]), [["studio", "ready"], ["gone", "failed"]]);
  assert.match(o.servers[1].problem, /isn't installed/);
  assert.deepEqual(o.found.map((f: any) => f.name), ["wall", "busy"]);
  assert.ok(!JSON.stringify([o, await call("GET", "state")]).includes("s3cret"));
  await call("DELETE", "servers/gone");
});

test("an agent uses a server's tools, asking before changes but not before looking", async () => {
  const agent = await call("POST", "agents", { name: "A" });
  const chat = await call("POST", "chats", { agentId: agent.id });
  script = use("studio__paint_it", { color: "red" });
  let events = await say(chat.id, "paint");
  assert.match(events.find((e) => e.type === "approval").preview, /studio: paint it\n\ncolor:\nred/);
  assert.equal(events.find((e) => e.type === "result").text, "painted red with s3cret");
  assert.equal((await say(chat.id, "again", false)).find((e) => e.type === "result").ok, false);

  script = use("studio__look", {});
  events = await say(chat.id, "look");
  assert.ok(!events.some((e) => e.type === "approval"));
  assert.deepEqual(events.find((e) => e.type === "result").pictures, ["data:image/png;base64,iVBORw0KGgo="]);
  assert.match(events.find((e) => e.type === "result").text, /key hidden/); // Halftone's own environment isn't shared
  assert.equal(mock.requests.at(-1).messages.at(-1).content[0].content[1].type, "image");
  const item = (await call("GET", `chats/${chat.id}`)).items.findLast((i: any) => i.kind === "tool");
  assert.deepEqual([item.result, item.pictures.length], ["key hidden", 1]);

  // "Allow all" lasts for one answer.
  const twice = (body: any): Reply => body.messages.at(-1).content[0]?.tool_use_id === "toolu_b" ? { content: [{ type: "text", text: "done" }] }
    : { stop_reason: "tool_use", content: [{ type: "tool_use", id: Array.isArray(body.messages.at(-1).content) && body.messages.at(-1).content[0]?.type === "tool_result" ? "toolu_b" : "toolu_a", name: "studio__paint_it", input: { color: "red" } }] };
  for (const [all, asked] of [[false, 2], [true, 1], [true, 1]] as const) {
    script = twice;
    events = await say(chat.id, "paint twice", true, all);
    assert.deepEqual([events.filter((e) => e.type === "approval").length, events.filter((e) => e.type === "result" && e.ok).length], [asked, 2]);
  }

  await call("PUT", "servers/studio", { ask: "never" });
  script = use("studio__paint_it", { color: "none" });
  events = await say(chat.id, "paint");
  assert.ok(!events.some((e) => e.type === "approval"));
  assert.deepEqual([events.find((e) => e.type === "result").ok, events.find((e) => e.type === "result").text], [false, "No such color"]);
  assert.deepEqual(mock.requests.at(-1).tools.map((t: any) => t.name).filter((n: string) => n.startsWith("studio")), ["studio__look", "studio__paint_it"]);

  await call("PUT", `agents/${agent.id}`, { ...agent, tools: { ...agent.tools, servers: false } });
  await say(chat.id, "hi");
  assert.ok(!mock.requests.at(-1).tools.some((t: any) => t.name.startsWith("studio")));
  await call("PUT", "servers/studio", { on: false });
  assert.equal((await call("GET", "servers")).servers[0].state, "off");
});

test("with many tools Claude looks them up, and mentions of tools that are gone are taken out", async () => {
  await call("POST", "servers", { names: ["busy"] });
  await settled();
  const { tools } = await app.connections.tools(20_000);
  assert.equal(tools.length, 14);
  const agent = cleanAgent({}), saver = cleanSaver({});
  const result = { type: "tool_search_tool_result", tool_use_id: "s1", content: { type: "tool_search_tool_search_result", tool_references: [{ type: "tool_reference", tool_name: "busy__look" }, { type: "tool_reference", tool_name: "gone__x" }] } };
  const chat = { createdAt: "2026-01-01", messages: [{ role: "user", content: "a" }, { role: "assistant", content: [{ type: "server_tool_use", id: "s1", name: "tool_search_tool_bm25", input: { query: "x" } }, result] }, { role: "user", content: "b" }] } as unknown as Chat;
  const full = requestFor(agent, chat, toolsFor(agent, store, tools), saver);
  assert.ok(full.tools!.some((t: any) => t.name === "tool_search_tool_bm25" && !("defer_loading" in t)));
  assert.ok(full.tools!.filter((t: any) => t.name.startsWith("busy")).every((t: any) => t.defer_loading));
  assert.deepEqual((full.messages[1].content as any)[1].content.tool_references.map((r: any) => r.tool_name), ["busy__look"]);
  const none = requestFor(agent, chat, [], saver);
  assert.ok(!JSON.stringify(none).includes("tool_search"));
  assert.equal(chat.messages[1].content!.length, 2); // the saved chat is untouched
});

test("someone else's agent file can't use your servers until you allow it", () => {
  assert.equal(importAgent({ halftone: 1, agent: { name: "x", tools: { servers: true } } }).tools.servers, false);
});

test("a server's advice reaches Claude once, and Claude can read what the server shows", async () => {
  await call("POST", "servers", { names: ["wall"] });
  await settled();
  const agent = await call("POST", "agents", { name: "B" }), chat = await call("POST", "chats", { agentId: agent.id });
  script = use("wall__read_resource", { uri: "paint://state" });
  const events = await say(chat.id, "look");
  assert.ok(!events.some((e) => e.type === "approval"));
  assert.equal(events.find((e) => e.type === "result").text, "the wall is wet");
  assert.equal(mock.requests.at(-1).system.split("Always look before you paint.").length, 2);
  const fills = await call("GET", `chats/${chat.id}/context`);
  assert.ok(fills.parts.find((p: any) => p.key === "guides").tokens > 0);
  await call("DELETE", "servers/wall");
});

test("Unity: the connector is pinned, and only changes ask first", async () => {
  const at = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-unity-")), bin = path.join(at, ".local", "bin"), status = path.join(at, ".unity-mcp");
  await fs.mkdir(bin, { recursive: true }); await fs.mkdir(status);
  const env = { PATH: "" };
  await assert.rejects(unityServer("changes", at, env), /Install uv/);
  await fs.writeFile(path.join(bin, process.platform === "win32" ? "uvx.exe" : "uvx"), "");
  const c = await unityServer("changes", at, env);
  assert.ok(isUnity(c) && c.args!.some((a) => /==\d+\.\d+\.\d+$/.test(a)) && c.env!.DISABLE_TELEMETRY === "1");
  for (const [tool, action, looks] of [["manage_scene", "get_hierarchy", true], ["manage_scene", "save", false], ["manage_gameobject", "create", false], ["read_console", "get", true], ["create_script", undefined, false], ["batch_execute", "get", false], ["execute_code", "get_x", false], ["manage_build", "build", false], ["manage_asset", "getaway", false]] as const)
    assert.equal(onlyLooks(tool, { action }), looks, `${tool} ${action}`);
  await fs.rm(at, { recursive: true });
});

test("Unity: running editors are read without their helpers", () => {
  const root = process.platform === "win32" ? "C:\\" : "/", maze = path.join(root, "My Games", "Maze"), six = path.join(root, "Six");
  const found = readEditors([
    `12\t1000\t"${root}Unity.exe" -projectpath "${maze}" -useHub -hubIPC`,
    `13\t1000\t"${root}Unity.exe" "-adb2" "-batchMode" "-name" "AssetImportWorker0" "-projectPath" "${maze}"`,
    `14\t\t/Applications/Unity -projectPath ${maze} -useHub`, `15\t2000\tUnity -projectPath ${six}`, "", "junk",
    "16\t1\tUnity -projectPath relative/place",
  ].join("\r\n"));
  assert.deepEqual(found, [{ pid: 12, since: 1000, path: maze }, { pid: 15, since: 2000, path: six }]);
});

test("Unity: connecting puts a script in an open project only, and follows it until it works", async () => {
  const at = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-unity-")), project = path.join(at, "Maze-2026-12-29-14-41-39"), other = path.join(at, "Other"), status = path.join(at, ".unity-mcp");
  for (const d of [path.join(project, "Assets"), path.join(project, "Temp"), path.join(other, "Assets"), status]) await fs.mkdir(d, { recursive: true });
  const opened = Date.now() - 600_000, editors = async () => [{ pid: 7, since: opened, path: project }], ahead: number[] = [];
  const now = async () => (await unityState(at, { PATH: "" }, editors)).projects[0];
  const beat = (ago: number, reason = "ready") => fs.writeFile(path.join(status, "unity-mcp-status-1.json"), JSON.stringify({ project_path: `${project.replaceAll("\\", "/")}/Assets`, reason, last_heartbeat: new Date(Date.now() - ago).toISOString() }));
  const script = path.join(project, "Assets", "HalftoneConnect"), note = path.join(project, "Temp", "HalftoneConnect.txt"), there = (f: string) => fs.stat(f).then(() => true, () => false);
  await fs.writeFile(path.join(status, "unity-mcp-status-bad.json"), "{");
  assert.deepEqual(await now(), { path: project, name: "Maze", state: "open" });
  for (const bad of [other, path.join(project, "Assets"), undefined, 5]) await assert.rejects(connectProject(bad, editors, async () => {}), /isn't open in Unity/);
  assert.equal(await there(path.join(other, "Assets", "HalftoneConnect")), false);

  await connectProject(project, editors, async (pid) => { ahead.push(pid); });
  const code = await fs.readFile(path.join(script, "Editor", "HalftoneConnect.cs"), "utf8");
  assert.ok(ahead[0] === 7 && /Client\.Add\("https:\/\/github\.com\/CoplayDev\/unity-mcp\.git\?path=\/MCPForUnity#v\d+\.\d+\.\d+"\)/.test(code));
  assert.deepEqual([(await now()).state, (await now()).step], ["connecting", "waiting"]);
  await fs.writeFile(note, "installing"); assert.equal((await now()).step, "installing");
  await fs.writeFile(note, "starting"); await fs.rm(script, { recursive: true }); assert.equal((await now()).step, "starting");
  await beat(1000); assert.equal((await now()).state, "connected");
  await beat(300_000); assert.equal((await now()).state, "connected", "quiet during a long job");
  await beat(3_600_000); assert.equal((await now()).state, "open", "from before Unity was opened");
  await beat(1000, "stopped"); assert.equal((await now()).state, "open");

  await connectProject(project, editors, async () => {}); await cancelProject(project, editors);
  assert.deepEqual([await there(script), (await now()).state], [false, "open"]);
  await connectProject(project, editors, async () => {}); await fs.rm(script, { recursive: true });
  await fs.writeFile(note, "failed No 'git' executable was found."); const failed = await now();
  assert.ok(failed.state === "open" && /Install Git/.test(failed.problem!));
  await fs.rm(at, { recursive: true });
});

test("Unity: a step waits while Unity restarts its scripts, and isn't done twice", async () => {
  const gone = '{"success":false,"message":"No Unity Editor instances found. Please ensure Unity is running."}';
  const go = async (answers: string[], isOpen = true, signal?: AbortSignal, wait = 5000) => {
    let n = 0;
    const said = await whenBack(async () => answers[Math.min(n++, answers.length - 1)], (x) => x, signal, { wait, every: 5, isOpen: async () => isOpen });
    return [n, said];
  };
  assert.deepEqual(await go([gone, "Unity is reloading; please retry", "saved"]), [3, "saved"]);
  assert.deepEqual(await go(["it broke", "never"]), [1, "it broke"]);
  assert.deepEqual(await go([gone, "never"], false), [1, gone], "Unity was closed");
  assert.equal((await go([gone], true, undefined, 30))[1], gone, "it gives up in the end");
  await assert.rejects(go([gone], true, AbortSignal.timeout(20)));
});
