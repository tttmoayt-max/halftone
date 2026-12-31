import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { Approvals, explainError, fileBlocks, makeClient, rewind, runAgent, toItems, type LiveEvent } from "./agent.ts";
import { cleanShared } from "../shared/chats.ts";
import { cleanAgent, exportAgent, importAgent, shareChat, EFFORTS, LENGTHS, MODELS, TONES, type Chat, type Store } from "./store.ts";
import type { Tool } from "./tools.ts";

const MAX_BODY = 2_000_000;
const MAX_FILES = 20_000_000; // Anthropic takes 32 MB in one request, and a chat is sent whole each time
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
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

export function createApp(o: { store: Store; custom: Tool[]; problems: string[]; publicDir: string }) {
  const { store } = o;
  const approvals = new Approvals();
  /** Chats being answered right now. */
  const busy = new Map<string, { stop: AbortController; chat?: Chat }>();

  const checkFolder = async (raw: any) => {
    const folder = typeof raw.folder === "string" ? raw.folder.trim() : "";
    if (!folder) return;
    if (!path.isAbsolute(folder)) throw new HttpError(400, "Use the folder's full path.");
    const stat = await fs.stat(folder).catch(() => undefined);
    if (!stat?.isDirectory()) throw new HttpError(400, "That folder doesn't exist.");
  };

  const state = async () => {
    const [key, appearance, agents, chats, prompts] = await Promise.all([store.key(), store.appearance(), store.agents(), store.chats(), store.prompts()]);
    return {
      key: key ? { saved: true, end: key.slice(-4) } : { saved: false },
      appearance, agents, chats, prompts, models: MODELS, efforts: EFFORTS, tones: TONES, lengths: LENGTHS, problems: o.problems, dataDir: store.dir,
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
      let files;
      try { files = fileBlocks(raw.files); } catch (e) { throw new HttpError(400, (e as Error).message); }
      let content = files.length ? [...files, ...(text ? [{ type: "text" as const, text }] : [])] : text;
      if (raw.retry === true) {
        // Try again, or send an edited version: same attachments, new words if there are any.
        const last = found(rewind(chat), "message");
        content = !text ? last : typeof last === "string" ? text : [...last.filter((b) => b.type !== "text"), { type: "text", text }];
      }
      if (!content.length) throw new HttpError(400, "Write a message first.");
      if (JSON.stringify(chat.messages).length + JSON.stringify(content).length > MAX_FILES)
        throw new HttpError(413, "This chat has too many large files. Start a new chat.");
      res.on("close", () => stop.abort()); // closing the page stops the agent, and the spending
      res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8" });
      const live = (e: LiveEvent) => { if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(e) + "\n"); };
      try {
        await runAgent({ client: makeClient(key), store, agent, chat, custom: o.custom, approvals, signal: stop.signal, send: live }, content);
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
      case "POST chats": { const raw = await body(req); found(await store.agent(String(raw.agentId)), "agent"); return store.addChat(String(raw.agentId)); }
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
      case "GET chats/:id": {
        const c = found(await store.chat(id), "chat");
        return { id: c.id, agentId: c.agentId, title: c.title, items: toItems(c.messages), usage: c.usage };
      }
      case "PUT chats/:id": {
        const raw = await body(req);
        const c = busy.get(id)?.chat ?? found(await store.chat(id), "chat"); // a running chat is saved from memory
        if (typeof raw.title === "string" && raw.title.trim()) c.title = raw.title.trim().slice(0, 100);
        if (typeof raw.pinned === "boolean") c.pinned = raw.pinned;
        await store.saveChat(c, false);
        return {};
      }
      case "DELETE chats/:id": {
        if (busy.has(id)) throw new HttpError(409, "Stop the agent before deleting this chat.");
        await store.removeChat(id); return {};
      }
      case "POST chats/:id/messages": await send(req, res, id); return undefined;
      case "POST chats/:id/stop": busy.get(id)?.stop.abort(); return {};
      case "POST approvals/:id":
        if (!approvals.answer(id, (await body(req)).allow === true)) throw new HttpError(404, "That request is no longer waiting.");
        return {};
      default: throw new HttpError(404, "Not found.");
    }
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader("x-content-type-options", "nosniff");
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
  return server;
}
