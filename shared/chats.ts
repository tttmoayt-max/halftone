// Reads chats exported from Claude, ChatGPT and Halftone into one simple shape.

export type Block =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string } }
  | { type: "document"; title: string; source: { type: "text"; media_type: "text/plain"; data: string } | { type: "base64"; media_type: "application/pdf"; data: string } };
export interface Message { role: "user" | "assistant"; content: string | Block[] }
export interface SharedChat {
  title: string;
  /** The app it came from. */
  from: "Claude" | "Claude Code" | "ChatGPT" | "Halftone";
  /** Tells chats apart, so the same one isn't brought in twice by accident. */
  source: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const PICTURES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

function cleanBlock(b: any): Block[] {
  if (b?.type === "text") { const text = str(b.text).toWellFormed().trim(); return text ? [{ type: "text", text }] : []; }
  const s = b?.source;
  if (b?.type === "image" && s?.type === "base64" && PICTURES.includes(s.media_type) && BASE64.test(str(s.data)))
    return [{ type: "image", source: { type: "base64", media_type: s.media_type, data: s.data } }];
  if (b?.type === "document") {
    const title = str(b.title).toWellFormed().slice(0, 200) || "File";
    if (s?.type === "text" && str(s.data).trim()) return [{ type: "document", title, source: { type: "text", media_type: "text/plain", data: s.data.toWellFormed().slice(0, 1_000_000) } }];
    if (s?.type === "base64" && s.media_type === "application/pdf" && BASE64.test(str(s.data))) return [{ type: "document", title, source: { type: "base64", media_type: "application/pdf", data: s.data } }];
  }
  return [];
}

/** Keeps only words, pictures and files, with turns that alternate and start with the person, as Claude needs. */
export function cleanMessages(raw: unknown): Message[] {
  const turns: { role: Message["role"]; blocks: Block[] }[] = [];
  for (const m of list(raw)) {
    if (m?.role !== "user" && m?.role !== "assistant") continue;
    let blocks = (typeof m.content === "string" ? [{ type: "text", text: m.content }] : list(m.content)).flatMap(cleanBlock);
    if (m.role === "assistant") blocks = blocks.filter((b) => b.type === "text");
    if (!blocks.length) continue;
    const last = turns.at(-1);
    if (last?.role === m.role) last!.blocks.push(...blocks);
    else turns.push({ role: m.role, blocks });
  }
  if (turns[0]?.role === "assistant") turns.unshift({ role: "user", blocks: [{ type: "text", text: "(The assistant started this chat.)" }] });
  return turns.map(({ role, blocks }) => {
    const text = blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n\n");
    const files = blocks.filter((b) => b.type !== "text");
    return { role, content: files.length ? [...files, ...(text ? [{ type: "text" as const, text }] : [])] : text };
  });
}

/** Any kind of date the exports use, or now if there isn't one. */
function date(v: unknown): string {
  const d = new Date(typeof v === "number" ? v * 1000 : str(v) || NaN);
  return Number.isNaN(d.getTime()) || d.getTime() > Date.now() ? new Date().toISOString() : d.toISOString();
}

/** Turns untrusted input into a valid chat, or undefined if nothing in it can be read. */
export function cleanShared(raw: any): SharedChat | undefined {
  const messages = cleanMessages(raw?.messages);
  if (!messages.length) return undefined;
  const { content } = messages[0];
  const words = typeof content === "string" ? content : content.map((b) => (b.type === "text" ? b.text : "")).join(" ");
  const short = (s: string, n: number) => s.toWellFormed().replace(/\s+/g, " ").trim().slice(0, n);
  return {
    title: short(str(raw.title), 100) || short(words, 60) || "Imported chat",
    from: ["Claude", "Claude Code", "ChatGPT"].includes(raw.from) ? raw.from : "Halftone",
    source: str(raw.source).slice(0, 200), createdAt: date(raw.createdAt), updatedAt: date(raw.updatedAt ?? raw.createdAt), messages,
  };
}

/** Follows a conversation back from its newest message, leaving out versions that were edited away. */
function branch<T>(end: string, parentOf: (id: string) => { item: T; parent: string } | undefined) {
  const path: T[] = [];
  const seen = new Set<string>();
  let id = end, node = parentOf(id);
  while (node && !seen.has(id)) { seen.add(id); path.push(node.item); id = node.parent; node = parentOf(id); }
  return { path: path.reverse(), stoppedAt: id };
}

const missing = (names: string[]) => (names.length ? [{ type: "text", text: `[Attached but not in the export: ${names.join(", ")}]` }] : []);

function fromClaude(c: any) {
  let all = list(c.chat_messages);
  const byId = new Map<string, any>(all.map((m) => [str(m?.uuid), m]));
  const { path, stoppedAt } = branch(str(all.at(-1)?.uuid), (id) => { const m = id ? byId.get(id) : undefined; return m && { item: m, parent: str(m.parent_message_uuid) }; });
  if (/^0{8}-/.test(stoppedAt)) all = path; // reached the real start, so the path is complete
  return {
    title: c.name, from: "Claude", source: `claude:${str(c.uuid)}`, createdAt: c.created_at, updatedAt: c.updated_at,
    messages: all.map((m) => {
      const words = list(m?.content).filter((b) => b?.type === "text").map((b) => str(b.text)).join("\n\n") || str(m?.text);
      const files = list(m?.attachments);
      const read = files.filter((f) => str(f?.extracted_content).trim());
      const names = [...files.filter((f) => !read.includes(f)), ...list(m?.files)].map((f) => str(f?.file_name) || "a file");
      return {
        role: m?.sender === "human" ? "user" : "assistant",
        content: [...read.map((f) => ({ type: "document", title: f.file_name, source: { type: "text", data: f.extracted_content } })), { type: "text", text: words }, ...missing([...new Set(names)])],
      };
    }),
  };
}

function fromChatGPT(c: any) {
  const nodes = c.mapping as Record<string, any>;
  const at = (n: any) => Number(n?.message?.create_time) || 0;
  const end = nodes[c.current_node] ? c.current_node : Object.keys(nodes).filter((id) => !list(nodes[id]?.children).length).sort((a, b) => at(nodes[b]) - at(nodes[a]))[0];
  const { path } = branch(str(end), (id) => (id && Object.hasOwn(nodes, id) ? { item: nodes[id]?.message, parent: str(nodes[id]?.parent) } : undefined));
  return {
    title: c.title, from: "ChatGPT", source: `chatgpt:${str(c.conversation_id) || str(c.id)}`, createdAt: c.create_time, updatedAt: c.update_time,
    messages: path.flatMap((m) => {
      const role = m?.author?.role;
      if ((role !== "user" && role !== "assistant") || m.metadata?.is_visually_hidden_from_conversation) return [];
      if (m.recipient && m.recipient !== "all") return []; // a message to one of ChatGPT's tools
      if (!["text", "multimodal_text"].includes(m.content?.content_type)) return [];
      const parts = list(m.content.parts);
      const text = parts.map((x) => (typeof x === "string" ? x : str(x?.text))).filter(Boolean).join("\n\n")
        .replace(/\ue200[^\ue201]*\ue201|[\ue000-\uf8ff]|【\d+[^】]*†[^】]*】/g, ""); // marks that only ChatGPT can turn into links
      const names = list(m.metadata?.attachments).map((f) => str(f?.name) || "a file");
      if (!names.length && parts.some((x) => x?.content_type === "image_asset_pointer")) names.push("a picture");
      return [{ role, content: [{ type: "text", text }, ...missing(names)] }];
    }),
  };
}

/** Reads one of Claude Code's own chat files, a line at a time. Keeps what was said and leaves out the tool work. */
export function claudeCodeReader() {
  const nodes = new Map<string, { parent: string; message?: { role: string; content: any[] } }>();
  let named = "", guessed = "", first = "", latest = "", end = "";
  const words = (content: unknown) => (typeof content === "string" ? [{ type: "text", text: content }] : list(content)).flatMap((b) => {
    if (b?.type !== "text") return b?.type === "image" ? [b] : [];
    const text = str(b.text).replace(/<system-reminder>[^]*?<\/system-reminder>/g, "").trim();
    // Commands, their output and notices are Claude Code talking to itself.
    return !text || /^<(command-|local-command-|task-notification|bash-)/.test(text) ? [] : [{ type: "text", text }];
  });
  return {
    line(text: string) {
      if (!text.includes('"uuid"') && !text.includes('-title"')) return;
      let x: any;
      try { x = JSON.parse(text); } catch { return; } // the last line can be half written
      if (x?.type === "custom-title") named = str(x.customTitle);
      if (x?.type === "ai-title") guessed = str(x.aiTitle);
      if (!str(x?.uuid) || x.isSidechain) return;
      let message;
      const queued = x.type === "attachment" && x.attachment?.type === "queued_command" ? x.attachment : undefined; // sent while Claude was busy
      if ((x.type === "user" || x.type === "assistant") && !x.isMeta && !x.isCompactSummary && !x.isApiErrorMessage) message = { role: x.type, content: words(x.message?.content) };
      else if (queued && !queued.isMeta && queued.commandMode === "prompt") message = { role: "user", content: words(queued.prompt) };
      if (message?.content.length) { first ||= str(x.timestamp); latest = str(x.timestamp) || latest; } else message = undefined;
      nodes.set(x.uuid, { parent: str(x.parentUuid) || str(x.logicalParentUuid), message });
      end = x.uuid;
    },
    chat(id: string): SharedChat | undefined {
      const { path, stoppedAt } = branch(end, (at) => { const n = nodes.get(at); return n && { item: n, parent: n.parent }; });
      const all = stoppedAt ? [...nodes.values()] : path; // a broken link: better to keep everything
      return cleanShared({ title: named || guessed, from: "Claude Code", source: `claude-code:${id}`, createdAt: first, updatedAt: latest, messages: all.flatMap((n) => n.message ?? []) });
    },
  };
}

/** Finds the chats in one exported file. Returns undefined if it isn't a file of chats at all. */
export function readChats(data: any): { chats: SharedChat[]; skipped: number } | undefined {
  const all: any[] = data?.halftoneChats === 1 ? list(data.chats) : Array.isArray(data) ? data : Array.isArray(data?.conversations) ? data.conversations : [data];
  const kinds = all.map((c) => (data?.halftoneChats === 1 ? "halftone" : Array.isArray(c?.chat_messages) ? "claude" : c?.mapping && typeof c.mapping === "object" ? "chatgpt" : ""));
  if (data?.halftoneChats !== 1 && !kinds.some(Boolean)) return undefined;
  const chats: SharedChat[] = [];
  let skipped = 0;
  all.forEach((c, i) => {
    let chat: SharedChat | undefined;
    try { chat = kinds[i] ? cleanShared(kinds[i] === "claude" ? fromClaude(c) : kinds[i] === "chatgpt" ? fromChatGPT(c) : c) : undefined; } catch { /* one odd chat shouldn't stop the rest */ }
    if (chat) chats.push(chat); else skipped++;
  });
  return { chats, skipped };
}
