import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { allTools, Approvals, cleanUp, meterFor, explainError, fileBlocks, isToolAnswer, makeClient, rewind, runAgent, toItems, type LiveEvent } from "./agent.ts";
import { cleanShared } from "../shared/chats.ts";
import { randomUUID } from "node:crypto";
import { ARTIFACT_RULES, artifactPage } from "./artifacts.ts";
import { cleanAgent, cleanPicks, exportAgent, importAgent, shareChat, EFFORTS, LENGTHS, MODELS, TONES, type Agent, type Chat, type Store } from "./store.ts";
import { claudeCodeChats } from "./claude-code.ts";
import { Servers } from "./mcp.ts";
import { contextOf, counterFor } from "./context.ts";
import { askClaude, Plan } from "./plan.ts";
import { overBudget, reportOf, sentMessages, spentOf } from "./saver.ts";
import { canSpeak, speakToFile } from "./speak.ts";
import type { Tool } from "./tools.ts";
import { Voice } from "./voice.ts";

const MAX_BODY = 2_000_000;
const MAX_FILES = 20_000_000; // Anthropic takes 32 MB in one request, and a chat is sent whole each time
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".wasm": "application/wasm",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2",
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

/** Only this computer's own page may talk to the server, not other websites open in the browser. */
export function isLocal(req: http.IncomingMessage) {
  const host = req.headers.host ?? "";
  const { origin } = req.headers;
  const site = req.headers["sec-fetch-site"];
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
    && (origin === undefined || origin === `http://${host}`)
    && (site === undefined || site === "same-origin" || (site === "none" && req.method === "GET")
      || (req.method === "GET" && !(req.url ?? "").startsWith("/api/")));
}

/** The picture types a background can be, told apart by their first bytes. */
function pictureType(b: Buffer) {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (b.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return undefined;
}

async function body(req: http.IncomingMessage, max = MAX_BODY): Promise<any> {
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) throw new HttpError(415, "Send JSON.");
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > max) throw new HttpError(413, "That's too large.");
    parts.push(part);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new HttpError(400, "That isn't valid JSON."); }
  if (!parsed || typeof parsed !== "object") throw new HttpError(400, "Send a JSON object.");
  return parsed;
}

const found = <T>(value: T | undefined, what: string): T => {
  if (value === undefined) throw new HttpError(404, `That ${what} doesn't exist any more.`);
  return value;
};

export function createApp(o: { store: Store; custom: Tool[]; problems: string[]; publicDir: string; /** For tests. */ askPlan?: () => Promise<string> }) {
  const { store } = o;
  const approvals = new Approvals();
  const voice = new Voice(store.dir);
  const servers = new Servers(store);
  const plan = new Plan(async () => store.setSaver({ ...(await store.saver()), plan: false }), o.askPlan ?? askClaude);
  /** Chats being answered right now. */
  const busy = new Map<string, { stop: AbortController; chat?: Chat }>();

  const checkFolder = async (raw: any) => {
    const folder = typeof raw.folder === "string" ? raw.folder.trim() : "";
    if (!folder) return;
    if (!path.isAbsolute(folder)) throw new HttpError(400, "Use the folder's full path.");
    const stat = await fs.stat(folder).catch(() => undefined);
    if (!stat?.isDirectory()) throw new HttpError(400, "That folder doesn't exist.");
  };

  /** The drop-in tools, plus the connected servers' tools if this agent may use them. */
  const toolsOf = async (agent: Agent) => {
    const more = agent.tools.servers ? await servers.tools(20_000) : { tools: [], starting: [], failed: [] };
    return { ...more, tools: [...o.custom, ...more.tools.filter((t) => !o.custom.some((c) => c.name === t.name))] };
  };

  const extrasOf = async (agent: Agent) => { const [profile, files] = await Promise.all([store.profile(), store.knowledge(agent.id)]); return { profile, files }; };

  /** What fills a chat, or what a new chat with this agent starts with. */
  const contextFor = async (agent: Agent, chat: Chat) => {
    const [{ tools }, extras, notes, saver, key] = await Promise.all([toolsOf(agent), extrasOf(agent), agent.tools.notes ? store.notes(agent.id) : [], store.saver(), store.key()]);
    return contextOf({ agent, chat, extras, tools: allTools(agent, chat, store, tools), notes: notes.map((n) => n.text), saver, count: key ? counterFor(makeClient(key)) : undefined });
  };

  const state = async () => {
    const [profile, talk, connected, key, appearance, agents, chats, prompts, saver, spends] = await Promise.all([store.profile(), store.talk(), store.servers(), store.key(), store.appearance(), store.agents(), store.chats(), store.prompts(), store.saver(), store.spends()]);
    return {
      key: key ? { saved: true, end: key.slice(-4) } : { saved: false },
      profile, talk, canSpeak, servers: connected.filter((s) => s.on).map((s) => s.name), appearance, agents, chats, prompts, saver, spent: spentOf(spends), models: MODELS, efforts: EFFORTS, tones: TONES, lengths: LENGTHS, problems: o.problems, dataDir: store.dir,
      customTools: o.custom.map((t) => ({ name: t.name, description: t.description, asks: t.needsApproval !== false })),
    };
  };

  async function send(req: http.IncomingMessage, res: http.ServerResponse, chatId: string) {
    const raw = await body(req, MAX_FILES);
    const text = String(raw.text ?? "").trim();
    if (busy.has(chatId)) throw new HttpError(409, "The agent is still working on the last message.");
    const stop = new AbortController();
    const job: { stop: AbortController; chat?: Chat } = { stop };
    busy.set(chatId, job);
    try {
      const chat = found(await store.chat(chatId), "chat");
      const agent = found(await store.agent(chat.agentId), "agent");
      job.chat = chat;
      const key = await store.key();
      if (!key) throw new HttpError(400, "Add your Claude API key first.");
      const over = overBudget(await store.saver(), spentOf(await store.spends()));
      if (over) throw new HttpError(402, over);
      let files;
      try { files = fileBlocks(raw.files); } catch (e) { throw new HttpError(400, (e as Error).message); }
      let content = files.length ? [...files, ...(text ? [{ type: "text" as const, text }] : [])] : text;
      if (raw.retry === true) {
        // Try again, or send an edited version: same attachments, new words if there are any.
        const last = found(rewind(chat), "message");
        content = !text ? last : typeof last === "string" ? text : [...last.filter((b) => b.type !== "text"), { type: "text", text }];
      }
      if (!content.length) throw new HttpError(400, "Write a message first.");
      const extras = await extrasOf(agent);
      if (JSON.stringify(sentMessages(chat)).length + JSON.stringify(content).length + extras.files.reduce((n, f) => n + f.data.length, 0) > MAX_FILES)
        throw new HttpError(413, "This chat and the agent's files are too large together. Clean the chat up, start a new one, or remove some of the agent's files.");
      res.on("close", () => stop.abort()); // closing the page stops the agent, and the spending
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8" });
      const live = (e: LiveEvent) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(e) + "\n"); };
      try {
        const { tools, starting, failed } = await toolsOf(agent);
        if (starting.length) live({ type: "notice", text: `${starting.join(" and ")} is still starting, so it isn't used for this answer.` });
        if (failed.length && !chat.messages.length) live({ type: "notice", text: `Couldn't connect to ${failed.join(" or ")}. See Settings, Connections.` });
        await runAgent({ client: makeClient(key), store, agent, chat, extras, custom: tools, approvals, signal: stop.signal, send: live }, content);
      } catch (e) {
        if (!stop.signal.aborted) live({ type: "error", text: explainError(e) });
      }
      live({ type: "done" });
      res.end();
    } finally {
      busy.delete(chatId);
    }
  }

  async function api(req: http.IncomingMessage, res: http.ServerResponse, parts: string[]): Promise<unknown> {
    const [area, id, sub, subId] = parts;
    const route = `${req.method} ${area}${id ? "/:id" : ""}${sub ? `/${sub}` : ""}${subId ? "/:id" : ""}`;
    switch (route) {
      case "GET state": return state();
      case "PUT key": {
        const key = String((await body(req)).key ?? "").trim();
        if (!key) throw new HttpError(400, "Paste your API key first.");
        try { await makeClient(key).models.list({ limit: 1 }); } // free, and proves the key works
        catch (e) { throw new HttpError(400, explainError(e).replace(" Check it in Settings.", " Check that you copied all of it.")); }
        await store.setKey(key);
        return { saved: true, end: key.slice(-4) };
      }
      case "DELETE key": await store.removeKey(); return {};
      case "GET background": {
        const picture = await store.background();
        const type = picture && pictureType(picture);
        if (!type) throw new HttpError(404, "There's no picture.");
        res.writeHead(200, { "content-type": type }).end(picture);
        return undefined;
      }
      case "PUT background": {
        const picture = Buffer.from(String((await body(req, 8_000_000)).data ?? ""), "base64");
        if (!pictureType(picture)) throw new HttpError(400, "Use a JPEG, PNG or WebP picture.");
        await store.setBackground(picture); return {};
      }
      case "DELETE background": await store.removeBackground(); return {};
      case "GET voice": return voice.state();
      case "POST voice": voice.start(); return voice.state();
      case "PUT profile": return store.setProfile(await body(req));
      case "POST search": {
        const q = String((await body(req)).q ?? "").slice(0, 200);
        return store.search(q, () => res.destroyed);
      }
      case "PUT talk": return store.setTalk(await body(req));
      case "POST speak": {
        if (!canSpeak) throw new HttpError(501, "Choosing a speaker for reading aloud only works on Windows.");
        const raw = await body(req), talk = await store.talk(), text = String(raw.text ?? "").slice(0, 20_000);
        if (!text.trim()) throw new HttpError(400, "There's nothing to read.");
        const stop = new AbortController();
        res.on("close", () => { if (!res.writableEnded) stop.abort(); });
        const sound = await speakToFile(text, talk.voice, talk.rate, stop.signal).catch(() => { throw new HttpError(500, "Windows couldn't read that aloud."); });
        res.writeHead(200, { "content-type": "audio/wav" }).end(sound);
        return undefined;
      }
      case "GET servers": return servers.overview();
      case "POST servers": await servers.add((await body(req)).names); return servers.overview();
      case "GET unity": return servers.unity();
      case "POST unity": {
        const b = await body(req);
        await servers.connectUnity(b.path, b.ask).catch((e) => { throw new HttpError(400, e.message); });
        return servers.unity();
      }
      case "POST unity/:id": {
        const b = await body(req);
        if (id === "backups") return servers.unityBackups(b.path).catch((e) => { throw new HttpError(400, e.message); });
        if (id !== "restore") throw new HttpError(404, "Not found.");
        if (busy.size) throw new HttpError(409, "An agent is still working. Stop it first.");
        return servers.restoreUnity(b.path, b.backup).catch((e) => { throw new HttpError(400, e.message); });
      }
      case "DELETE unity": await servers.cancelUnity((await body(req)).path); return servers.unity();
      case "PUT servers/:id": if (!(await servers.change(id, await body(req)))) found(undefined, "connection"); return servers.overview();
      case "POST servers/:id/retry": await servers.retry(id); return servers.overview();
      case "DELETE servers/:id": await servers.remove(id); return servers.overview();
      case "PUT saver": return store.setSaver(await body(req));
      case "GET plan": return (await store.saver()).plan ? plan.state() : {};
      case "POST plan": return (await store.saver()).plan ? plan.state(true) : {};
      case "GET usage": return reportOf(await store.spends());
      case "POST chats/:id/clean": {
        if (busy.has(id)) throw new HttpError(409, "The agent is still working in this chat.");
        const raw = await body(req);
        const stop = new AbortController();
        busy.set(id, { stop });
        res.on("close", () => { if (!res.writableEnded) stop.abort(); });
        try {
          const chat = found(await store.chat(id), "chat"), agent = found(await store.agent(chat.agentId), "agent");
          busy.set(id, { stop, chat });
          const key = await store.key();
          if (!key) throw new HttpError(400, "Add your Claude API key first.");
          const over = overBudget(await store.saver(), spentOf(await store.spends()));
          if (over) throw new HttpError(402, over);
          const done = await cleanUp({ client: makeClient(key), store, agent, chat, extras: await extrasOf(agent), custom: (await toolsOf(agent)).tools, signal: stop.signal, focus: String(raw.focus ?? "").slice(0, 2000) })
            .catch((e) => { throw new HttpError(400, explainError(e)); });
          return { ...done, meter: await meterFor(store, chat), usage: chat.usage, items: toItems(chat.messages, chat.trim?.upTo) };
        } finally { busy.delete(id); }
      }
      case "PUT prompts": return store.setPrompts((await body(req)).prompts);
      case "PUT appearance": return store.setAppearance(await body(req));
      case "POST agents": { const raw = await body(req); await checkFolder(raw); return store.addAgent(cleanAgent(raw)); }
      case "POST import": {
        const raw = await body(req);
        try { return await store.addAgent(importAgent(raw)); } catch (e) { throw new HttpError(400, (e as Error).message); }
      }
      case "PUT agents/:id": { const raw = await body(req); await checkFolder(raw); return found(await store.updateAgent(id, raw), "agent"); }
      case "DELETE agents/:id": {
        for (const c of await store.chats()) if (c.agentId === id && busy.has(c.id)) throw new HttpError(409, "Stop this agent's running chat first.");
        await store.removeAgent(id); return {};
      }
      case "GET agents/:id/export": return exportAgent(found(await store.agent(id), "agent"));
      case "GET agents/:id/notes": return store.notes(id);
      case "DELETE agents/:id/notes/:id": await store.removeNote(id, subId); return {};
      case "GET agents/:id/files": return (await store.knowledge(id)).map(({ data, ...f }) => ({ ...f, size: f.type === "text/plain" ? data.length : Math.round(data.length * 0.75) }));
      case "POST agents/:id/files": {
        found(await store.agent(id), "agent");
        const f = await body(req, MAX_FILES), file = { id: randomUUID(), name: String(f.name ?? "File").slice(0, 200), type: String(f.type), data: f.data };
        try { fileBlocks([file]); } catch (e) { throw new HttpError(400, (e as Error).message); }
        await store.changeKnowledge(id, (all) => {
          if (all.length >= 20) throw new HttpError(400, "An agent can have up to 20 files. Remove one first.");
          if ([...all, file].reduce((n, x) => n + x.data.length, 0) > MAX_FILES / 2) throw new HttpError(400, "That would make this agent's files too large. The limit is about 7 MB in all.");
          return [...all, file];
        });
        return {};
      }
      case "DELETE agents/:id/files/:id": await store.changeKnowledge(id, (all) => all.filter((f) => f.id !== subId)); return {};
      case "POST chats": { const raw = await body(req); found(await store.agent(String(raw.agentId)), "agent"); return store.addChat(String(raw.agentId), cleanPicks(raw, await store.profile())); }
      case "POST chats/:id/branch": {
        if (busy.has(id)) throw new HttpError(409, "The agent is still working in this chat.");
        const c = found(await store.chat(id), "chat"), at = Number((await body(req)).at);
        const asked = c.messages.flatMap((m, i) => (m.role === "user" && !isToolAnswer(m) ? [i] : []));
        return { id: (await store.branchChat(c, found(asked[at], "message") + 1)).id };
      }
      case "GET claude-code": return claudeCodeChats();
      case "POST import-chats": {
        const raw = await body(req, MAX_FILES);
        const agentId = found(await store.agent(String(raw.agentId)), "agent").id;
        const chats = (Array.isArray(raw.chats) ? raw.chats : []).flatMap((c: unknown) => cleanShared(c) ?? []);
        if (!chats.length) throw new HttpError(400, "There are no chats to import.");
        const added = [];
        for (const c of chats) added.push(await store.importChat(agentId, c));
        return added;
      }
      case "GET chats/:id/export": return shareChat(found(await store.chat(id), "chat"));
      case "GET agents/:id/context": {
        const now = new Date().toISOString();
        return contextFor(found(await store.agent(id), "agent"), { id: "", agentId: id, title: "", createdAt: now, updatedAt: now, messages: [] });
      }
      case "GET chats/:id/context": {
        const c = found(await store.chat(id), "chat");
        return contextFor(found(await store.agent(c.agentId), "agent"), c);
      }
      case "GET chats/:id": {
        const c = found(await store.chat(id), "chat");
        return { id: c.id, agentId: c.agentId, title: c.title, items: toItems(c.messages, c.trim?.upTo), usage: c.usage, artifacts: c.artifacts ?? [], meter: await meterFor(store, c) };
      }
      case "PUT chats/:id": {
        const raw = await body(req);
        const c = busy.get(id)?.chat ?? found(await store.chat(id), "chat"); // a running chat is saved from memory
        if (typeof raw.title === "string" && raw.title.trim()) c.title = raw.title.trim().slice(0, 100);
        if (typeof raw.pinned === "boolean") c.pinned = raw.pinned;
        Object.assign(c, cleanPicks(raw, await store.profile()));
        await store.saveChat(c, false);
        return {};
      }
      case "DELETE chats/:id": {
        if (busy.has(id)) throw new HttpError(409, "Stop the agent before deleting this chat.");
        await store.removeChat(id); return {};
      }
      case "POST chats/:id/messages": await send(req, res, id); return undefined;
      case "POST chats/:id/stop": busy.get(id)?.stop.abort(); return {};
      case "POST approvals/:id": {
        const b = await body(req);
        if (!approvals.answer(id, b.allow === true, b.all === true)) throw new HttpError(404, "That request is no longer waiting.");
      }
        return {};
      default: throw new HttpError(404, "Not found.");
    }
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("content-security-policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-src 'self'; frame-ancestors 'none'");
    res.setHeader("x-content-type-options", "nosniff");
    // Keeps other sites out of this page's process, which lets the speech model use several processor cores.
    res.setHeader("cross-origin-opener-policy", "same-origin");
    res.setHeader("cross-origin-embedder-policy", "require-corp");
    res.setHeader("cross-origin-resource-policy", "same-origin");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("cache-control", "no-store");
    try {
      if (!isLocal(req)) throw new HttpError(403, "Halftone only answers its own page on this computer.");
      const { pathname } = new URL(req.url ?? "/", "http://localhost");
      if (pathname.startsWith("/api/")) {
        const result = await api(req, res, pathname.slice(5).split("/").map(decodeURIComponent));
        if (result !== undefined) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
        return;
      }
      if (pathname.startsWith("/artifact/")) {
        const [chatId, artifactId, version] = pathname.slice(10).split("/");
        const a = found((busy.get(chatId)?.chat ?? (await store.chat(chatId)))?.artifacts?.find((x) => x.id === artifactId), "artifact");
        const { content } = found(a.versions[Number(version)], "version");
        res.setHeader("content-security-policy", ARTIFACT_RULES);
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(artifactPage(a, content));
        return;
      }
      if (pathname.startsWith("/voice-model/moonshine/")) {
        if (!(await voice.serve(pathname.slice("/voice-model/moonshine/".length), res))) throw new HttpError(404, "Not found.");
        return;
      }
      const file = path.join(o.publicDir, path.basename(pathname) || "index.html");
      const data = await fs.readFile(file).catch(() => { throw new HttpError(404, "Not found."); });
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(data);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      if (res.headersSent) return void res.end();
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: (e as Error).message }));
    }
  });
  return Object.assign(server, { connections: servers });
}
