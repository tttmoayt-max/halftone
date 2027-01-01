import { Component, type ComponentChildren } from "preact";
import { joinWords } from "./phrases.ts";
import { hush, speak as readAloud } from "./speak.ts";
import { useVoice } from "./voice.tsx";
import type { Talk } from "../shared/talk.ts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { answer, call, getLive, short, setDrawCost, type Agent, type Appearance, type Item, type Live, type Outgoing, type Prompt } from "./api.ts";
import type { Colors } from "../shared/look.ts";
import { readUpload, type Upload } from "./files.ts";
import { Emblem } from "./look.tsx";
import { UnityBar } from "./unity.tsx";

DOMPurify.addHook("afterSanitizeAttributes", (n) => {
  if (n.tagName === "A") { n.setAttribute("target", "_blank"); n.setAttribute("rel", "noopener noreferrer"); }
});
// No forms, styles or remote pictures: an answer may include text from any website.
const render = (md: string) => DOMPurify.sanitize(marked.parse(md, { async: false, gfm: true, breaks: true }), {
  FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "img", "svg", "video", "audio"], FORBID_ATTR: ["style", "class", "id"],
});

const TOOL_WORDS: Record<string, [string, string]> = {
  web_search: ["Searching the web", "Searched the web"], web_fetch: ["Reading a page", "Read a page"],
  list_files: ["Looking in a folder", "Looked in a folder"], read_file: ["Reading a file", "Read a file"],
  write_file: ["Writing a file", "Wrote a file"], edit_file: ["Editing a file", "Edited a file"],
  read_notes: ["Reading notes", "Read notes"], change_look: ["Restyling the app", "Restyled the app"], write_css: ["Writing styles", "Wrote styles"], save_note: ["Saving a note", "Saved a note"], delete_note: ["Deleting a note", "Deleted a note"],
  code_execution: ["Running code", "Ran code"], bash_code_execution: ["Running code", "Ran code"], text_editor_code_execution: ["Working on code", "Worked on code"],
};
/** What the Unity project tools are doing, whatever their connection is called. */
const PROJECT_WORDS: Record<string, [string, string]> = {
  project_find: ["Looking for files", "Looked for files"], project_search: ["Searching the project", "Searched the project"], project_read: ["Reading a file", "Read a file"],
  project_edit: ["Editing a file", "Edited a file"], project_write: ["Writing a file", "Wrote a file"], project_backups: ["Checking backups", "Checked backups"], project_restore: ["Putting a backup back", "Put a backup back"],
  cloud_status: ["Checking for updates", "Checked for updates"], cloud_get_latest: ["Updating your project", "Checked and updated your project"], cloud_clashes: ["Comparing versions", "Compared versions"], cloud_their_version: ["Reading the others' version", "Read the others' version"], cloud_upload: ["Uploading your work", "Uploaded your work"],
};
const ASKING: Record<string, string> = { project_edit: "edit a file", project_write: "write a file", project_restore: "put a backup back", cloud_get_latest: "update your project", cloud_upload: "upload your work" };
const last = (name: string) => name.split("__").at(-1)!;
const title = (name: string) => name.replace(/[_-]+/g, " ");

export const Working = ({ kind, look, emblem, motion }: { kind: Appearance["working"]; look: Colors; emblem: Appearance["emblem"]; motion: string }) => kind === "emblem"
  ? <span class="working emblem-working" role="status" aria-label="Working"><Emblem kind={emblem} look={look} size={64} motion={motion} working /></span>
  : <span class={`working ${kind}`} role="status" aria-label="Working"><i /><i /><i /><i /><i /></span>;

function ToolStep({ item }: { item: Extract<Item, { kind: "tool" }> }) {
  const words = TOOL_WORDS[item.name] ?? (item.name.includes("__") ? PROJECT_WORDS[last(item.name)] : undefined);
  const input = (item.input ?? {}) as Record<string, unknown>;
  const detail = [input.query, input.url, input.path, input.text].find((v) => typeof v === "string") as string | undefined;
  const label = item.status === "failed" ? `Didn't finish: ${title(item.name)}`
    : words?.[item.status === "running" ? 0 : 1] ?? `${item.status === "running" ? "Using" : "Used"} ${title(item.name)}`;
  return (
    <details class={`step ${item.status}`}>
      <summary><span class="mark" />{label}{detail && <span class="detail">{detail}</span>}</summary>
      <pre>{JSON.stringify(item.input, null, 2)}</pre>
      {item.result && <pre>{item.result}</pre>}
      {item.pictures?.map((src, i) => <img class="tool-picture" key={i} src={src} alt={`Picture from ${title(item.name)}`} />)}
    </details>
  );
}

function Answer({ text, streaming }: { text: string; streaming: boolean }) {
  const html = useMemo(() => {
    const from = performance.now(), out = render(text);
    if (streaming) setDrawCost(performance.now() - from);
    return out;
  }, [text]);
  return <div class={`answer ${streaming ? "streaming" : ""}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

const Files = ({ files, onRemove }: { files: { name: string; src?: string }[]; onRemove?: (i: number) => void }) => (
  <div class="files">{files.map((f, i) => (
    <span class="file" key={i}>{f.src ? <img src={f.src} alt={f.name} /> : <span>{f.name}</span>}
      {onRemove && <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onRemove(i)}>×</button>}</span>
  ))}</div>
);

function Row({ item, streaming }: { item: Item; streaming: boolean }) {
  if (item.kind === "tool") return <ToolStep item={item} />;
  if (item.kind === "user") return <div class="user">{item.files?.length ? <Files files={item.files} /> : null}{item.text}</div>;
  if (item.kind === "notice") return <p class="notice">{item.text}</p>;
  if (item.kind === "thinking") return <details class="step done"><summary><span class="mark" />Thinking</summary><p class="thought">{item.text}</p></details>;
  return <Answer text={item.text} streaming={streaming} />;
}

interface MessageProps {
  item: Item; i: number; streaming: boolean; last: boolean; lastUser: boolean; running: boolean; copied: boolean; speaking: boolean;
  /** Changes when the item does, because live items are added to in place. */
  version: string;
  on: { current: { copy: (i: number, text: string) => void; speak: (i: number, text: string) => void; retry: () => void; edit: (text: string) => void } };
}
/** One message with its buttons. It's only redrawn when something about it changes, which keeps long chats quick. */
class Message extends Component<MessageProps> {
  shouldComponentUpdate(next: MessageProps) {
    return (Object.keys(next) as (keyof MessageProps)[]).some((k) => next[k] !== this.props[k]);
  }
  render({ item, i, streaming, last, lastUser, running, copied, speaking, on }: MessageProps) {
    return (
      <div class={`message ${item.kind}-message`}>
        <Row item={item} streaming={streaming} />
        {item.kind === "text" && !streaming && (
          <div class="tools">
            <button class="link" onClick={() => on.current.copy(i, item.text)}>{copied ? "Copied" : "Copy"}</button>
            <button class="link" onClick={() => on.current.speak(i, item.text)}>{speaking ? "Stop reading" : "Read aloud"}</button>
            {last && !running && <button class="link" onClick={() => on.current.retry()}>Try again</button>}
          </div>
        )}
        {item.kind === "user" && lastUser && !running && (
          <div class="tools"><button class="link" onClick={() => on.current.edit(item.text)}>Edit</button>
            {last && <button class="link" onClick={() => on.current.retry()}>Try again</button>}</div>
        )}
      </div>
    );
  }
}
const versionOf = (i: Item) => (i.kind === "tool" ? `${i.status}${i.result?.length ?? ""},${i.pictures?.length ?? 0}` : String(i.text.length));

/** Long chats open at their newest messages. Earlier ones are added as you scroll up. */
const SHOWN = 60;

const money = (d: number) => (d < 0.01 ? "under $0.01" : `about $${d.toFixed(2)}`);

const COMPACT: Prompt = { id: "/compact", name: "compact", text: "Shorten this chat so it uses fewer tokens" };

export function Chat(p: {
  agent: Agent; chatId?: string; hasKey: boolean; prompts: Prompt[]; appearance: Appearance; look: Colors; motion: string; talk: Talk; onVoice: () => void;
  onSend: (m: Outgoing) => void; onSettings: () => void; onEdit: () => void; onImport: () => void; onCompact: (focus: string) => void; onConnected: () => void; saver?: (compact: () => void) => ComponentChildren;
}) {
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<Upload[]>([]);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState(-1);
  const [speaking, setSpeaking] = useState(-1);
  const [dragging, setDragging] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const stick = useRef(true);
  const live: Live | undefined = p.chatId ? getLive(p.chatId) : undefined;
  const items = live?.items ?? [];
  const lastUser = items.findLastIndex((i) => i.kind === "user");
  const view = useRef({ chat: "", from: 0 });
  const [, showMore] = useState(0);
  if (!items.length) view.current = { chat: "", from: 0 };
  else if (view.current.chat !== p.chatId || view.current.from >= items.length) view.current = { chat: p.chatId!, from: Math.max(0, items.length - SHOWN) };
  const { from } = view.current;
  const keep = useRef<number | undefined>(undefined);
  const earlier = () => {
    const s = scroller.current;
    if (!s || !view.current.from || keep.current !== undefined || s.scrollTop > 600) return;
    keep.current = s.scrollHeight - s.scrollTop; // so what you're reading stays where it is
    view.current.from = Math.max(0, view.current.from - SHOWN);
    showMore((n) => n + 1);
  };

  useEffect(() => {
    stick.current = true;
    setProblem(""); setEditing(false); setSpeaking(-1);
    hush();
    box.current?.focus();
  }, [p.chatId, p.agent.id]);
  useLayoutEffect(() => {
    const s = scroller.current;
    if (s && keep.current !== undefined) { s.scrollTop = s.scrollHeight - keep.current; keep.current = undefined; }
    else if (s && stick.current) s.scrollTop = s.scrollHeight;
  });
  const fit = () => {
    const b = box.current;
    if (!b) return;
    b.style.height = "auto";
    const need = b.scrollHeight + b.offsetHeight - b.clientHeight;
    b.style.height = `${Math.min(need, 220)}px`;
    b.style.overflowY = need > 220 ? "auto" : "hidden";
  };
  useLayoutEffect(() => { fit(); document.fonts.ready.then(fit); }, [p.appearance.frame, p.appearance.font]);

  /** Words still being said. They show after the draft, and join it once they're final. */
  const [spoken, setSpoken] = useState("");
  const shown = spoken ? joinWords(draft, spoken) : draft;
  const caret = useRef<[number, number] | undefined>(undefined);
  const keepCaret = () => { const b = box.current; caret.current = b && document.activeElement === b && b.selectionEnd < b.value.length ? [b.selectionStart, b.selectionEnd] : undefined; };
  useLayoutEffect(() => {
    fit();
    const b = box.current;
    if (!b || !voice.active) return;
    if (caret.current) b.setSelectionRange(...caret.current); else b.scrollTop = b.scrollHeight; // follow the newest words, unless you're editing earlier ones
    caret.current = undefined;
  }, [shown]);
  const voice = useVoice(p.talk, (said) => { keepCaret(); setDraft((d) => joinWords(d, said)); setSpoken(""); }, (words) => { keepCaret(); setSpoken(words); }, () => { if (p.talk.autoSend) setTimeout(() => sendSpoken.current(), 30); }, p.onVoice);
  const newest = useRef(""); newest.current = draft;
  const ready = p.hasKey && !live?.running && !live?.compacting && (!!draft.trim() || files.length > 0 || voice.active);
  const go = (m: Outgoing) => { stick.current = true; hush(); setSpeaking(-1); p.onSend(m); };
  const compact = (focus = "") => {
    setProblem(""); setEditing(false);
    if (!p.chatId || !items.length) return setProblem("There's no chat to clean up yet.");
    p.onCompact(focus);
  };
  const send = async () => {
    if (!ready || typing.current) return;
    let text = draft.trim();
    if (voice.active) { await voice.finish(); await new Promise((r) => setTimeout(r)); text = newest.current.trim(); if (!text && !files.length) return; }
    const command = /^\/compact(?:\s+([^]*))?$/i.exec(text);
    if (command && !files.length) { setDraft(""); return compact(command[1]); }
    go(editing ? { text, retry: true } : { text, files });
    setDraft(""); setFiles([]); setEditing(false); setProblem("");
  };
  /** Sends what was said and keeps listening. While the agent is busy, the words wait in the box. */
  const sendSpoken = useRef(() => {});
  sendSpoken.current = () => {
    const text = newest.current.trim();
    if (!text || !p.hasKey || live?.running || live?.compacting || typing.current) return;
    go(editing ? { text, retry: true } : { text, files });
    setDraft(""); setFiles([]); setEditing(false); setProblem("");
  };
  /** The Clean up button types /compact for you, then puts back whatever you were writing. */
  const typing = useRef(false);
  const typeCompact = async () => {
    if (typing.current || live?.running || live?.compacting) return;
    typing.current = true;
    const before = draft;
    for (let i = 1; i <= 8; i++) { setDraft("/compact".slice(0, i)); await new Promise((r) => setTimeout(r, p.motion === "off" ? 0 : 45)); }
    await new Promise((r) => setTimeout(r, p.motion === "off" ? 0 : 250));
    setDraft(before); typing.current = false;
    compact();
  };
  const act = (fn: Promise<unknown>) => fn.catch((e) => setProblem(e.message));
  const attach = async (list: Iterable<File>) => {
    setProblem("");
    for (const f of list) {
      try { const up = await readUpload(f); setFiles((all) => (all.length < 10 ? [...all, up] : all)); }
      catch (e) { setProblem((e as Error).message); }
    }
  };
  const copy = (i: number, text: string) => act(navigator.clipboard.writeText(text).then(() => { setCopied(i); setTimeout(() => setCopied(-1), 1500); }));
  const speak = (i: number, text: string) => {
    hush();
    if (speaking === i) return setSpeaking(-1);
    const holder = document.createElement("div");
    holder.innerHTML = render(text);
    setSpeaking(i);
    readAloud(holder.textContent ?? "", p.talk).then((finished) => { if (finished) setSpeaking(-1); }, (e) => { setSpeaking(-1); setProblem(e.message); });
  };
  // Reads each new answer, if the person asked for that.
  const was = useRef({ chat: "", running: false });
  const running = !!live?.running;
  useEffect(() => {
    const before = was.current;
    was.current = { chat: p.chatId ?? "", running };
    const i = items.length - 1, last = items[i];
    if (p.talk.autoRead && before.running && !running && before.chat === p.chatId && !live?.error && last?.kind === "text") speak(i, last.text);
  }, [running, p.chatId]);

  const on = useRef({} as MessageProps["on"]["current"]);
  on.current = { copy, speak, retry: () => go({ retry: true }), edit: (text) => { setDraft(text); setFiles([]); setEditing(true); box.current?.focus(); } };

  const slash = /^\/(\S*)$/.exec(draft);
  const matches = slash && !typing.current && slash[1].toLowerCase() !== "compact" ? [...(items.length ? [COMPACT] : []), ...p.prompts].filter((x) => x.name.toLowerCase().includes(slash[1].toLowerCase())).slice(0, 8) : [];
  const use = (x: Prompt) => { setDraft(x === COMPACT ? "/compact" : x.text); box.current?.focus(); };

  return (
    <main class={`chat ${items.length ? "" : "is-empty"} ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (p.hasKey) attach([...(e.dataTransfer?.files ?? [])]); }}>
      <div class="scroll" ref={scroller} onScroll={(e) => { const s = e.currentTarget; stick.current = s.scrollHeight - s.scrollTop - s.clientHeight < 60; earlier(); }}>
        <div class="column" key={p.chatId ?? p.agent.id}>
          {!items.length && (
            <div class="empty">
              <Emblem kind={p.appearance.emblem} look={p.look} size={230} motion={p.motion} icon={p.agent.icon} />
              <h1>{p.agent.name}</h1>
              {p.hasKey
                ? <p>Send a message to start, or <button class="link" onClick={p.onEdit}>customize this agent</button>. You can also <button class="link" onClick={p.onImport}>bring in your chats</button> from Claude, Claude Code or ChatGPT.</p>
                : <p>Connect your Claude API key to start. <button class="link" onClick={p.onSettings}>Add your key</button></p>}
              {p.hasKey && p.agent.starters.length > 0 && <div class="starters">{p.agent.starters.map((x) => <button key={x} onClick={() => go({ text: x })}>{x}</button>)}</div>}
            </div>
          )}
          {items.slice(from).map((item, n) => {
            const i = from + n, last = i === items.length - 1, running = !!live?.running;
            return <Message key={i} item={item} i={i} version={versionOf(item)} streaming={running && last} last={last} lastUser={i === lastUser}
              running={running && (last || i === lastUser)} copied={copied === i} speaking={speaking === i} on={on} />;
          })}
          {live?.approval && p.chatId && (
            <section class="approval" aria-label="Approval needed">
              <h2>Allow {p.agent.name} to {{ write_file: "write a file", edit_file: "edit a file", write_css: "change the app's CSS" }[live.approval.name] ?? ASKING[last(live.approval.name)] ?? `use ${title(live.approval.name)}`}?</h2>
              <pre>{live.approval.preview}</pre>
              <div class="actions">
                <button class="solid" onClick={() => act(answer(p.chatId!, true))}>Allow</button>
                {!live.approval.always && <button onClick={() => act(answer(p.chatId!, true, true))}>Allow all until it's done</button>}
                <button onClick={() => act(answer(p.chatId!, false))}>Don't allow</button>
              </div>
            </section>
          )}
          {(live?.running || live?.compacting) && !live.approval && <Working kind={p.appearance.working} emblem={p.appearance.emblem} look={p.look} motion={p.motion} />}
          {!p.saver && live?.compacted && <p class={live.compacted.bad ? "error" : "notice"} role="status">{live.compacted.text}</p>}
          {(live?.error || problem) && <p class="error" role="alert">{live?.error || problem}</p>}
        </div>
      </div>
      <form class="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {matches.length > 0 && <div class="prompt-menu">{matches.map((x) => <button type="button" key={x.id} onClick={() => use(x)}><b>{x.name}</b><span>{x.text}</span></button>)}</div>}
        {p.hasKey && p.agent.tools.servers && <UnityBar onChange={p.onConnected} />}
        {p.saver?.(typeCompact)}
        {editing && <p class="hint">Editing your last message. Sending replaces it and its answer. <button type="button" class="link" onClick={() => { setEditing(false); setDraft(""); }}>Cancel</button></p>}
        {files.length > 0 && <Files files={files} onRemove={(i) => setFiles(files.filter((_, n) => n !== i))} />}
        {voice.note}
        <div class="bar">
          <button type="button" class="attach" disabled={!p.hasKey || editing} onClick={() => picker.current?.click()}>Attach</button>
          <input ref={picker} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => { attach([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} />
          {voice.button(!p.hasKey)}
          <textarea ref={box} rows={1} value={shown} aria-label={`Message ${p.agent.name}`} disabled={!p.hasKey}
            placeholder={p.hasKey ? `Message ${p.agent.name}` : "Add your API key to start"}
            onInput={(e) => {
              const v = e.currentTarget.value;
              if (spoken && v.endsWith(spoken)) return setDraft(v.slice(0, -spoken.length)); // typed before the words being said
              if (spoken) { voice.forget(); setSpoken(""); }
              setDraft(v);
            }}
            onPaste={(e) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.length && !editing) { e.preventDefault(); attach(f); } }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
              e.preventDefault();
              if (matches.length) use(matches[0]); else send();
            }} />
          {live?.running
            ? <button type="button" class="solid" onClick={() => act(call("POST", `chats/${p.chatId}/stop`))}>Stop</button>
            : <button class="solid" disabled={!ready}>Send</button>}
        </div>
        {live?.usage && !p.saver && <p class="usage" title="An estimate from Anthropic's list prices. It leaves out web search fees and answers you stopped.">This chat: {short(live.usage.input + live.usage.output)} tokens, {money(live.usage.dollars)}</p>}
      </form>
    </main>
  );
}
