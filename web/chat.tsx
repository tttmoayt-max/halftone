import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { answer, call, getLive, type Agent, type Appearance, type Item, type Live, type Outgoing, type Prompt } from "./api.ts";
import type { Colors } from "../shared/look.ts";
import { readUpload, type Upload } from "./files.ts";
import { Emblem } from "./look.tsx";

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
const title = (name: string) => name.replace(/[_-]/g, " ");

export const Working = ({ kind, look, emblem, motion }: { kind: Appearance["working"]; look: Colors; emblem: Appearance["emblem"]; motion: string }) => kind === "emblem"
  ? <span class="working emblem-working" role="status" aria-label="Working"><Emblem kind={emblem} look={look} size={64} motion={motion} working /></span>
  : <span class={`working ${kind}`} role="status" aria-label="Working"><i /><i /><i /><i /><i /></span>;

function ToolStep({ item }: { item: Extract<Item, { kind: "tool" }> }) {
  const words = TOOL_WORDS[item.name];
  const input = (item.input ?? {}) as Record<string, unknown>;
  const detail = [input.query, input.url, input.path, input.text].find((v) => typeof v === "string") as string | undefined;
  const label = item.status === "failed" ? `Didn't finish: ${title(item.name)}`
    : words?.[item.status === "running" ? 0 : 1] ?? `${item.status === "running" ? "Using" : "Used"} ${title(item.name)}`;
  return (
    <details class={`step ${item.status}`}>
      <summary><span class="mark" />{label}{detail && <span class="detail">{detail}</span>}</summary>
      <pre>{JSON.stringify(item.input, null, 2)}</pre>
      {item.result && <pre>{item.result}</pre>}
    </details>
  );
}

function Answer({ text, streaming }: { text: string; streaming: boolean }) {
  const html = useMemo(() => render(text), [text]);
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

const money = (d: number) => (d < 0.01 ? "under $0.01" : `about $${d.toFixed(2)}`);

export function Chat(p: {
  agent: Agent; chatId?: string; hasKey: boolean; prompts: Prompt[]; appearance: Appearance; look: Colors; motion: string;
  onSend: (m: Outgoing) => void; onSettings: () => void; onEdit: () => void; onImport: () => void;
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

  useEffect(() => {
    stick.current = true;
    setProblem(""); setEditing(false); setSpeaking(-1);
    speechSynthesis?.cancel();
    box.current?.focus();
  }, [p.chatId, p.agent.id]);
  useLayoutEffect(() => {
    const s = scroller.current;
    if (s && stick.current) s.scrollTop = s.scrollHeight;
  });
  const fit = () => {
    const b = box.current;
    if (!b) return;
    b.style.height = "auto";
    const need = b.scrollHeight + b.offsetHeight - b.clientHeight;
    b.style.height = `${Math.min(need, 220)}px`;
    b.style.overflowY = need > 220 ? "auto" : "hidden";
  };
  useLayoutEffect(() => { fit(); document.fonts.ready.then(fit); }, [draft, p.appearance.frame, p.appearance.font]);

  const ready = p.hasKey && !live?.running && (!!draft.trim() || files.length > 0);
  const go = (m: Outgoing) => { stick.current = true; p.onSend(m); };
  const send = () => {
    if (!ready) return;
    go(editing ? { text: draft.trim(), retry: true } : { text: draft.trim(), files });
    setDraft(""); setFiles([]); setEditing(false); setProblem("");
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
    speechSynthesis.cancel();
    if (speaking === i) return setSpeaking(-1);
    const holder = document.createElement("div");
    holder.innerHTML = render(text);
    const words = new SpeechSynthesisUtterance(holder.textContent ?? "");
    words.onend = words.onerror = () => setSpeaking((now) => (now === i ? -1 : now));
    speechSynthesis.speak(words);
    setSpeaking(i);
  };

  const slash = /^\/(\S*)$/.exec(draft);
  const matches = slash ? p.prompts.filter((x) => x.name.toLowerCase().includes(slash[1].toLowerCase())).slice(0, 8) : [];
  const use = (x: Prompt) => { setDraft(x.text); box.current?.focus(); };

  return (
    <main class={`chat ${items.length ? "" : "is-empty"} ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (p.hasKey) attach([...(e.dataTransfer?.files ?? [])]); }}>
      <div class="scroll" ref={scroller} onScroll={(e) => { const s = e.currentTarget; stick.current = s.scrollHeight - s.scrollTop - s.clientHeight < 60; }}>
        <div class="column" key={p.chatId ?? p.agent.id}>
          {!items.length && (
            <div class="empty">
              <Emblem kind={p.appearance.emblem} look={p.look} size={230} motion={p.motion} icon={p.agent.icon} />
              <h1>{p.agent.name}</h1>
              {p.hasKey
                ? <p>Send a message to start, or <button class="link" onClick={p.onEdit}>customize this agent</button>. You can also <button class="link" onClick={p.onImport}>bring in your chats</button> from Claude or ChatGPT.</p>
                : <p>Connect your Claude API key to start. <button class="link" onClick={p.onSettings}>Add your key</button></p>}
              {p.hasKey && p.agent.starters.length > 0 && <div class="starters">{p.agent.starters.map((x) => <button key={x} onClick={() => go({ text: x })}>{x}</button>)}</div>}
            </div>
          )}
          {items.map((item, i) => {
            const last = i === items.length - 1;
            return (
              <div class={`message ${item.kind}-message`} key={i}>
                <Row item={item} streaming={!!live?.running && last} />
                {item.kind === "text" && !(live?.running && last) && (
                  <div class="tools">
                    <button class="link" onClick={() => copy(i, item.text)}>{copied === i ? "Copied" : "Copy"}</button>
                    {"speechSynthesis" in window && <button class="link" onClick={() => speak(i, item.text)}>{speaking === i ? "Stop reading" : "Read aloud"}</button>}
                    {last && !live?.running && <button class="link" onClick={() => go({ retry: true })}>Try again</button>}
                  </div>
                )}
                {item.kind === "user" && i === lastUser && !live?.running && (
                  <div class="tools"><button class="link" onClick={() => { setDraft(item.text); setFiles([]); setEditing(true); box.current?.focus(); }}>Edit</button>
                    {last && <button class="link" onClick={() => go({ retry: true })}>Try again</button>}</div>
                )}
              </div>
            );
          })}
          {live?.approval && p.chatId && (
            <section class="approval" aria-label="Approval needed">
              <h2>Allow {p.agent.name} to {{ write_file: "write a file", edit_file: "edit a file", write_css: "change the app's CSS" }[live.approval.name] ?? `use ${title(live.approval.name)}`}?</h2>
              <pre>{live.approval.preview}</pre>
              <div class="actions">
                <button class="solid" onClick={() => act(answer(p.chatId!, true))}>Allow</button>
                <button onClick={() => act(answer(p.chatId!, false))}>Don't allow</button>
              </div>
            </section>
          )}
          {live?.running && !live.approval && <Working kind={p.appearance.working} emblem={p.appearance.emblem} look={p.look} motion={p.motion} />}
          {(live?.error || problem) && <p class="error" role="alert">{live?.error || problem}</p>}
        </div>
      </div>
      <form class="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {matches.length > 0 && <div class="prompt-menu">{matches.map((x) => <button type="button" key={x.id} onClick={() => use(x)}><b>{x.name}</b><span>{x.text}</span></button>)}</div>}
        {editing && <p class="hint">Editing your last message. Sending replaces it and its answer. <button type="button" class="link" onClick={() => { setEditing(false); setDraft(""); }}>Cancel</button></p>}
        {files.length > 0 && <Files files={files} onRemove={(i) => setFiles(files.filter((_, n) => n !== i))} />}
        <div class="bar">
          <button type="button" class="attach" disabled={!p.hasKey || editing} onClick={() => picker.current?.click()}>Attach</button>
          <input ref={picker} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => { attach([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} />
          <textarea ref={box} rows={1} value={draft} aria-label={`Message ${p.agent.name}`} disabled={!p.hasKey}
            placeholder={p.hasKey ? `Message ${p.agent.name}` : "Add your API key to start"}
            onInput={(e) => setDraft(e.currentTarget.value)}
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
        {live?.usage && <p class="usage" title="An estimate from Anthropic's list prices. It leaves out web search fees and answers you stopped.">This chat: {(live.usage.input + live.usage.output).toLocaleString()} tokens, {money(live.usage.dollars)}</p>}
      </form>
    </main>
  );
}
