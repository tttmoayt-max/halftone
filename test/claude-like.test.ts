// Artifacts, picks for one chat, writing styles, an agent's own files, chat names, copies of chats, and search.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { createApp } from "../server/app.ts";
import { partOf } from "../server/artifacts.ts";
import { Store } from "../server/store.ts";
import { cleanAppearance } from "../shared/look.ts";
import { cleanProfile } from "../shared/profile.ts";
import { startMock, type Reply } from "./mock-api.ts";

const text = (t: string): Reply => ({ content: [{ type: "text", text: t }] });
const use = (name: string, input: object, delay = 0): Reply => ({ delay, stop_reason: "tool_use", content: [{ type: "tool_use", id: `toolu_${Math.random()}`, name, input }] });
let script: (body: any) => Reply = () => text("ok"), naming: () => Reply = () => text("“Garden plans.”");
const isTitle = (b: any) => String(b.system).startsWith("Write a title");
const mock = await startMock((b) => (isTitle(b) ? naming() : script(b)));
process.env.HALFTONE_API_URL = mock.url;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-"));
const store = new Store(dir);
await store.init();
await store.setKey("test-key");
await store.setProfile({ titles: false });
const app = createApp({ store, custom: [], problems: [], publicDir: dir });
await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
after(() => { app.closeAllConnections(); app.close(); mock.close(); });
const call = (method: string, url: string, body?: unknown) => fetch(`${base}/api/${url}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
const json = async (r: Promise<Response>) => (await r).json() as Promise<any>;
const say = async (id: string, message: object) => (await (await call("POST", `chats/${id}/messages`, message)).text()).trim().split("\n").map((l) => JSON.parse(l));
const answers = () => mock.requests.filter((r) => !isTitle(r));
const start = async (more: object = {}, picks: object = {}) => {
  const a = await json(call("POST", "agents", { name: "T", tools: { notes: false, look: false }, ...more }));
  return { a, c: await json(call("POST", "chats", { agentId: a.id, ...picks })) };
};
const answered = (b: any) => Array.isArray(b.messages.at(-1).content) && b.messages.at(-1).content.some((x: any) => x.type === "tool_result");

test("an artifact arrives while it's written, can be changed, and going back takes the change away", async () => {
  const { c } = await start();
  script = (b) => (answered(b) ? text("done") : use("create_artifact", { title: "Game", kind: "html", content: "<h1>one</h1>" + "x".repeat(3000) }, 12));
  const events = await say(c.id, { text: "make it" });
  const drafts = events.filter((e) => e.type === "draft");
  assert.ok(drafts.length > 1 && drafts[0].start && drafts.slice(1).every((d) => !d.start));
  assert.ok(("<h1>one</h1>" + "x".repeat(3000)).startsWith(drafts.map((d) => d.add).join("")));
  const { id } = events.find((e) => e.type === "artifact").artifact;
  script = (b) => (answered(b) ? text("done") : use("edit_artifact", { id, edits: [{ old_text: "one", new_text: "two $& two" }] }));
  await say(c.id, { text: "change it" });
  let { artifacts } = await json(call("GET", `chats/${c.id}`));
  assert.equal(artifacts[0].versions.length, 2);
  assert.match(artifacts[0].versions[1].content, /^<h1>two \$& two<\/h1>/);
  assert.deepEqual((await json(call("GET", "state"))).chats.find((x: any) => x.id === c.id).artifacts, [{ id, title: "Game", kind: "html" }]);
  script = (b) => (answered(b) ? text("sorry") : use("edit_artifact", { id, edits: [{ old_text: "nowhere", new_text: "x" }] }));
  assert.ok((await say(c.id, { retry: true })).some((e) => e.type === "result" && !e.ok && /Nothing was changed/.test(e.text)));
  ({ artifacts } = await json(call("GET", `chats/${c.id}`)));
  assert.equal(artifacts[0].versions.length, 1, "the version from the answer that was replaced is gone");

  const page = await fetch(`${base}/artifact/${c.id}/${id}/0`), rules = page.headers.get("content-security-policy")!;
  assert.match(await page.text(), /^<h1>one/);
  assert.match(rules, /^sandbox allow-scripts;/);
  assert.match(rules, /default-src 'none'/);
  assert.ok(!/allow-same-origin|connect-src|https?:/.test(rules));
  assert.equal((await fetch(`${base}/artifact/${c.id}/${id}/0`, { headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" } })).status, 403);
  for (const wrong of [`${c.id}/${id}/9`, `${c.id}/nope/0`, "../key/x/0"]) assert.notEqual((await fetch(`${base}/artifact/${wrong}`)).status, 200);
});

test("text is read out of half-arrived JSON", () => {
  const whole = JSON.stringify({ title: "A \"b\"", kind: "code", content: "line\n\\ é \u2028 \ud83d\ude00 end" });
  for (let i = 0; i < whole.length; i++) { const got = partOf(whole.slice(0, i), "content"); if (got) assert.ok("line\n\\ é \u2028 \ud83d\ude00 end".startsWith(got.replace(/[\ud800-\udbff]$/, "")), got); }
  assert.equal(partOf(whole, "title"), 'A "b"');
});

test("model, thinking and style are picked for one chat only", async () => {
  script = () => text("ok");
  await call("PUT", "profile", { titles: false, name: "Sam", about: "Likes short words", styles: [{ id: "my-1", name: "Pirate", text: "Talk like a pirate." }, { id: "bad", name: "x", text: "y" }] });
  const { a, c } = await start({ model: "claude-opus-5-6", effort: "medium" }, { model: "claude-sonnet-5-6", effort: "high", style: "my-1" });
  await say(c.id, { text: "hi" });
  const sent = answers().at(-1);
  assert.deepEqual([sent.model, sent.output_config.effort], ["claude-sonnet-5-6", "high"]);
  assert.match(sent.system, /name is Sam\.[^]*Likes short words[^]*Talk like a pirate/);
  await call("PUT", `chats/${c.id}`, { model: "", effort: "nonsense", style: "concise" });
  await say(c.id, { text: "hi" });
  const next = answers().at(-1);
  assert.deepEqual([next.model, next.output_config.effort], ["claude-opus-5-6", "medium"]);
  assert.match(next.system, /short and to the point/);
  const other = await json(call("POST", "chats", { agentId: a.id }));
  await say(other.id, { text: "hi" });
  assert.ok(!/pirate|to the point/.test(answers().at(-1).system));
  assert.equal(cleanProfile({ styles: [{ id: "my-a", name: "n", text: "t" }, { id: "my-a", name: "n", text: "t" }] }).styles.length, 1);
  await store.setProfile({ titles: false });
});

test("an agent's own files go with every chat, aren't saved in it, and go when the agent does", async () => {
  const { a, c } = await start();
  assert.equal((await call("POST", `agents/${a.id}/files`, { name: "rules.txt", type: "text/plain", data: "No red." })).status, 200);
  assert.equal((await call("POST", `agents/${a.id}/files`, { name: "a.exe", type: "application/x-msdownload", data: "AAAA" })).status, 400);
  await say(c.id, { text: "hi" });
  await say(c.id, { text: "again" });
  const [first] = answers().at(-1).messages;
  assert.deepEqual(first.content.map((b: any) => b.title ?? b.text), ["rules.txt", "hi"]);
  assert.equal((await store.chat(c.id))!.messages[0].content, "hi");
  const fills = await json(call("GET", `chats/${c.id}/context`));
  assert.equal(fills.parts.find((p: any) => p.key === "files").items[0].name, "rules.txt");
  const [f] = await json(call("GET", `agents/${a.id}/files`));
  assert.deepEqual([f.name, f.size, f.data], ["rules.txt", 7, undefined]);
  await call("DELETE", `agents/${a.id}/files/${f.id}`);
  await say(c.id, { text: "more" });
  assert.equal(answers().at(-1).messages[0].content, "hi");
  await call("POST", `agents/${a.id}/files`, { name: "x.txt", type: "text/plain", data: "x" });
  await call("DELETE", `agents/${a.id}`);
  assert.ok(!(await fs.readdir(dir)).some((n) => n.startsWith("knowledge-")));
});

test("a new chat gets a short name, and keeps its first words if naming goes wrong", async () => {
  await store.setProfile({});
  script = () => text("ok");
  const { a, c } = await start();
  assert.ok((await say(c.id, { text: "Where should the tomatoes go?" })).some((e) => e.type === "title" && e.title === "Garden plans"));
  assert.equal((await store.chat(c.id))!.title, "Garden plans");
  const asked = mock.requests.filter(isTitle).length;
  await say(c.id, { text: "And basil?" });
  assert.equal(mock.requests.filter(isTitle).length, asked, "only once");
  for (const bad of [{ content: [], stop_reason: "refusal" }, text("")]) {
    naming = () => bad;
    const other = await json(call("POST", "chats", { agentId: a.id }));
    await say(other.id, { text: "Plain words" });
    assert.equal((await store.chat(other.id))!.title, "Plain words");
  }
  await store.setProfile({ titles: false });
});

test("editing an earlier message carries on in a copy, and search finds what was said", async () => {
  script = () => text("An answer about zebras");
  const { c } = await start();
  for (const t of ["first", "second", "third"]) await say(c.id, { text: t });
  const { id } = await json(call("POST", `chats/${c.id}/branch`, { at: 1 }));
  await say(id, { text: "second, changed", retry: true });
  const words = async (x: string) => (await store.chat(x))!.messages.filter((m) => m.role === "user").map((m) => m.content);
  assert.deepEqual(await words(id), ["first", "second, changed"]);
  assert.deepEqual(await words(c.id), ["first", "second", "third"]);
  assert.equal((await call("POST", `chats/${c.id}/branch`, { at: 7 })).status, 404);
  const hits = await json(call("POST", "search", { q: "ABOUT  zebras" }));
  assert.ok(hits.some((h: any) => h.id === c.id && /zebras/.test(h.text)) && hits.some((h: any) => h.id === id));
  assert.deepEqual(await json(call("POST", "search", { q: "x" })), []);
});

test("the new look is put on once, and the old one is kept", async () => {
  const at = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-")), file = path.join(at, "appearance.json");
  await fs.writeFile(file, JSON.stringify({ ...cleanAppearance({ theme: "space" }), textSize: 18 }));
  const s = new Store(at);
  await s.init();
  let a = await s.appearance();
  assert.deepEqual([a.theme, a.layout, a.composer, a.textSize, a.mine.length, a.mine[0].look.theme, a.mine[0].look.composer], ["tide", "home", "card", 18, 1, "space", "bar"]);
  await s.setAppearance({ ...a, theme: "ocean" });
  await new Store(at).init();
  a = await s.appearance();
  assert.deepEqual([a.theme, a.mine.length], ["ocean", 1]);
  const fresh = new Store(await fs.mkdtemp(path.join(os.tmpdir(), "halftone-")));
  await fresh.init();
  assert.deepEqual([(await fresh.appearance()).theme, (await fresh.appearance()).mine.length], ["tide", 0]);
});

test("someone who already had 2.0 moves from Clay to Tide, unless they chose a look", async () => {
  for (const [theme, after] of [["clay", "tide"], ["ocean", "ocean"]]) {
    const at = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-"));
    await fs.writeFile(path.join(at, "appearance.json"), JSON.stringify({ version: 2, ...cleanAppearance({ theme }) }));
    const s = new Store(at);
    await s.init();
    assert.equal((await s.appearance()).theme, after);
  }
});
