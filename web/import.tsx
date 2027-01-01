import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { claudeCodeReader, cleanShared, readChats, type SharedChat } from "../shared/chats.ts";
import { call, type AppState, type ChatInfo } from "./api.ts";
import { saveFile } from "./files.ts";
import { Panel } from "./panels.tsx";
import { zipFiles } from "./zip.ts";

const MAX_TEXT = 400_000_000; // about the longest text a browser can hold
const BATCH = 8_000_000, MAX_CHAT = 18_000_000;
const SHOWN = 200;

const parse = (text: string) => { try { return JSON.parse(text); } catch { return undefined; } };

/** Halftone 1.0 could only save a chat as text, so those files can come back too. */
function fromText(name: string, text: string): SharedChat | undefined {
  const parts = text.replace(/\r\n/g, "\n").split(/^\*\*([^*\n]{1,60}):\*\* /m);
  if (parts.length < 3 || !parts.some((p, i) => i % 2 === 1 && p === "You")) return undefined;
  const title = /^# (.+)/.exec(parts[0])?.[1] ?? name.replace(/\.\w+$/, "");
  const messages = [];
  for (let i = 1; i < parts.length; i += 2) messages.push({ role: parts[i] === "You" ? "user" : "assistant", content: parts[i + 1] });
  return cleanShared({ title, from: "Halftone", source: `text:${title}:${text.length}`, messages });
}

/** Reads the chosen files here in the app. Nothing is sent anywhere. */
export async function readExports(files: Iterable<File>) {
  const found = new Map<string, SharedChat>();
  let skipped = 0, loose = 0;
  const add = (r: ReturnType<typeof readChats>) => {
    if (!r) return false;
    skipped += r.skipped;
    for (const c of r.chats) {
      const key = /:.+/.test(c.source) ? c.source : `?${loose++}`;
      if (!(found.get(key)?.updatedAt! > c.updatedAt)) found.set(key, c);
    }
    return true;
  };
  for (const f of files) {
    let ok = false;
    if (/\.zip$/i.test(f.name) || f.type.includes("zip")) {
      for (const inside of await zipFiles(f)) {
        if (!/\.json$/i.test(inside.name)) continue;
        if (inside.size > MAX_TEXT) throw new Error(`${inside.name} is too large to open.`);
        if (add(readChats(parse(await inside.text())))) ok = true;
      }
    } else {
      if (f.size > MAX_TEXT) throw new Error(`${f.name} is too large to open.`);
      const text = await f.text();
      let one = /\.(md|txt)$/i.test(f.name) ? fromText(f.name, text) : undefined;
      if (/\.jsonl$/i.test(f.name)) {
        const reader = claudeCodeReader();
        for (const line of text.split("\n")) reader.line(line);
        one = reader.chat(f.name.replace(/\.jsonl$/i, ""));
      }
      ok = one ? add({ chats: [one], skipped: 0 }) : add(readChats(parse(text)));
      if (!ok && /manifest/i.test(f.name)) throw new Error("That's only the list of your export's files. Open it, download the zip files it links to, and choose those.");
    }
    if (!ok) throw new Error(`No chats or agent found in ${f.name}. Choose the zip file you got from Claude or ChatGPT, or chats exported from Halftone.`);
  }
  return { chats: [...found.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), skipped };
}

/** Saves every chat to one file, for a backup or another computer. */
export async function exportChats(chats: ChatInfo[]) {
  const parts: string[] = [];
  for (const c of chats) parts.push(JSON.stringify(await call("GET", `chats/${c.id}/export`)));
  saveFile("halftone-chats.json", [`{"halftoneChats":1,"chats":[`, parts.join(",\n"), "]}"]);
}

export function ImportPanel(p: { state: AppState; files?: File[]; agentId: string; onClose: () => void; onDone: (added: ChatInfo[], problem?: string) => void }) {
  const [found, setFound] = useState<{ chats: SharedChat[]; skipped: number; older?: number }>();
  const [picked, setPicked] = useState(new Set<SharedChat>());
  const [agentId, setAgentId] = useState(p.agentId);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const here = useMemo(() => new Set(p.state.chats.flatMap((c) => [c.source, `halftone:${c.id}`]).filter(Boolean)), [p.state.chats]);

  const show = async (read: () => Promise<NonNullable<typeof found>>, none: string) => {
    if (busy) return;
    setProblem(""); setBusy("Reading your chats");
    try {
      const r = await read();
      if (!r.chats.length) throw new Error(none);
      setFound(r); setPicked(new Set(r.chats.filter((c) => !here.has(c.source)))); setQuery("");
    } catch (e) { setProblem((e as Error).message); }
    setBusy("");
  };
  const open = async (files: File[]) => { if (files.length) await show(() => readExports(files), "There are no chats with messages in that file."); };
  const findClaudeCode = () => show(async () => {
    const r = await call<NonNullable<typeof found>>("GET", "claude-code");
    return { ...r, chats: r.chats.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
  }, "No Claude Code chats were found on this computer.");
  useEffect(() => { if (p.files) open(p.files); }, []);
  const add = async () => {
    const all = found!.chats.filter((c) => picked.has(c));
    const added: ChatInfo[] = [];
    let batch: SharedChat[] = [], size = 0, tooBig = 0, failed = "";
    const flush = async () => {
      if (!batch.length) return;
      added.push(...await call<ChatInfo[]>("POST", "import-chats", { agentId, chats: batch }));
      batch = []; size = 0;
      setBusy(`Added ${added.length} of ${all.length}`);
    };
    setProblem(""); setBusy("Adding your chats");
    try {
      for (const c of all) {
        const n = new Blob([JSON.stringify(c)]).size;
        if (n > MAX_CHAT) { tooBig++; continue; }
        if (size + n > BATCH || batch.length >= 200) await flush();
        batch.push(c); size += n;
      }
      await flush();
    } catch (e) { failed = `Import stopped early: ${(e as Error).message}`; }
    if (!failed && tooBig) failed = `${tooBig} ${tooBig === 1 ? "chat was" : "chats were"} too large to bring in.`;
    setBusy("");
    if (added.length) p.onDone(added, failed); else setProblem(failed);
  };

  const matches = found?.chats.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const every = matches.length > 0 && matches.every((c) => picked.has(c));
  const toggle = (chats: SharedChat[], on: boolean) => { const next = new Set(picked); for (const c of chats) on ? next.add(c) : next.delete(c); setPicked(next); };
  const known = found?.chats.filter((c) => here.has(c.source)).length ?? 0;

  return (
    <Panel title="Import chats" onClose={p.onClose}>
      <section class={dragging ? "drop dragging" : "drop"}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); open([...(e.dataTransfer?.files ?? [])]); }}>
        <p>Bring in your chats from Claude, Claude Code, ChatGPT or another copy of Halftone, and pick up where you left off.</p>
        <div><button class={found ? "" : "solid"} disabled={!!busy} onClick={() => picker.current?.click()}>{found ? "Choose another file" : "Choose your export"}</button> <button disabled={!!busy} onClick={findClaudeCode}>Find Claude Code chats</button></div>
        <input ref={picker} type="file" hidden multiple accept=".zip,.json,.jsonl,.md,.txt" aria-label="Chat export files" onChange={(e) => { open([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} />
        <p class="hint">You can also drop the zip file here. There's no need to unpack it.</p>
        {busy && <p role="status">{busy}…</p>}
        {problem && <p class="error" role="alert">{problem}</p>}
      </section>
      {!found && <section class="howto">
        <h3>Get your chats</h3>
        <details open><summary>From Claude</summary><ol>
          <li>On claude.ai or in the Claude desktop app, open Settings, then Privacy.</li>
          <li>Choose Export data.</li>
          <li>Open the email you get and download the zip within 24 hours. If there are several, choose them all here.</li>
        </ol></details>
        <details><summary>From Claude Code</summary><p>Choose Find Claude Code chats above. It looks on this computer and brings in what you and Claude said. Tool work and file contents are left out.</p></details>
        <details><summary>From ChatGPT</summary><ol>
          <li>In ChatGPT, open Settings, then Data controls.</li>
          <li>Next to Export data, choose Export and confirm.</li>
          <li>Wait for the message with your link, which can take up to 7 days. Download the zip within 24 hours.</li>
        </ol></details>
        <details><summary>From another copy of Halftone</summary><ol>
          <li>Press Ctrl+K there and choose Export all chats.</li>
          <li>Bring the file to this computer and choose it here.</li>
        </ol></details>
      </section>}
      {found && <>
        <section>
          <label class="field">Continue them with
            <select value={agentId} onChange={(e) => setAgentId(e.currentTarget.value)}>{p.state.agents.map((a) => <option key={a.id} value={a.id}>{a.icon} {a.name}</option>)}</select>
          </label>
          {found.chats.length > 8 && <input value={query} placeholder="Search these chats" aria-label="Search these chats" onInput={(e) => setQuery(e.currentTarget.value)} />}
          <label class="check"><input type="checkbox" checked={every} onChange={(e) => toggle(matches, e.currentTarget.checked)} /><span><b>{query.trim() ? `All ${matches.length} matches` : `All ${found.chats.length} chats`}</b></span></label>
          <div class="found">{matches.slice(0, SHOWN).map((c, i) => (
            <label class="check" key={c.source + i}><input type="checkbox" checked={picked.has(c)} onChange={(e) => toggle([c], e.currentTarget.checked)} />
              <span><b>{c.title}</b><small>{c.from}, {new Date(c.updatedAt).toLocaleDateString()}, {c.messages.length} {c.messages.length === 1 ? "message" : "messages"}{here.has(c.source) ? ", already in Halftone" : ""}</small></span></label>
          ))}</div>
          {matches.length > SHOWN && <p class="hint">Showing the newest {SHOWN}. Search to find the others.</p>}
          {!matches.length && <p class="hint">Nothing matches.</p>}
          {found.skipped > 0 && <p class="hint">{found.skipped} {found.skipped === 1 ? "chat was" : "chats were"} empty or unreadable and left out.</p>}
          {!!found.older && <p class="hint">{found.older} older {found.older === 1 ? "chat isn't" : "chats aren't"} shown.</p>}
          {known > 0 && <p class="hint">{known} already in Halftone. Tick one to bring in a second copy.</p>}
        </section>
        <footer>
          <button class="solid" disabled={!!busy || !picked.size} onClick={add}>{`Import ${picked.size} ${picked.size === 1 ? "chat" : "chats"}`}</button>
          <p class="hint">Importing is free. When you continue a chat, Claude rereads all of it, so long chats cost more per message.</p>
        </footer>
      </>}
    </Panel>
  );
}
