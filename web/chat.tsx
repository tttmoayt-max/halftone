import { Component, type ComponentChildren } from "preact";
import { joinWords } from "./phrases.ts";
import { hush, speak as readAloud } from "./speak.ts";
import { useVoice } from "./voice.tsx";
import type { Talk } from "../shared/talk.ts";
import { useLayoutEffect as settled, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ArtifactCard, ArtifactPanel, kindName, type Shown } from "./artifacts.tsx";
import { settle } from "./arrange.tsx";
import { TASK_TOOL, taskCards, type Tasks } from "../shared/tasks.ts";
import { Clock, TaskCard, WorkingCard } from "./tasks.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { Menu, type Entry } from "./menu.tsx";
import { IDEAS } from "./templates.ts";
import { copyCode, render } from "./words.ts";
import { STYLES } from "../shared/profile.ts";
import { answer, call, getLive, short, setDrawCost, type Agent, type Appearance, type AppState, type ChatInfo, type Item, type Live, type Outgoing, type Prompt } from "./api.ts";
import type { Colors } from "../shared/look.ts";
import { readUpload, type Upload } from "./files.ts";
import { Emblem } from "./look.tsx";
import { UnityBar } from "./unity.tsx";

const TOOL_WORDS: Record<string, [string, string]> = {
  web_search: ["Searching the web", "Searched the web"], web_fetch: ["Reading a page", "Read a page"],
  list_files: ["Looking in a folder", "Looked in a folder"], read_file: ["Reading a file", "Read a file"],
  write_file: ["Writing a file", "Wrote a file"], edit_file: ["Editing a file", "Edited a file"],
  create_artifact: ["Making an artifact", "Made an artifact"], edit_artifact: ["Changing an artifact", "Changed an artifact"], read_artifact: ["Reading an artifact", "Read an artifact"],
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

/** A finished artifact shows as a card that opens it. */
const madeBy = (item: Item) => (item.kind === "tool" && item.status === "done" && /^(create|edit)_artifact$/.test(item.name) ? /as version (\d+) of (\w+)/.exec(item.result ?? "") : null);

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
  return <div class={`answer ${streaming ? "streaming" : ""}`} onClick={copyCode} dangerouslySetInnerHTML={{ __html: html }} />;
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
  item: Item; i: number; streaming: boolean; last: boolean; lastUser: boolean; running: boolean; copied: boolean; speaking: boolean; icons: boolean; busy: boolean;
  /** The name of the artifact this step made, if it did. */
  made?: string; madeNote?: string;
  /** The task list to show here, as text so it's easy to compare. */
  tasks?: string;
  /** Changes when the item does, because live items are added to in place. */
  version: string;
  on: { current: { copy: (i: number, text: string) => void; speak: (i: number, text: string) => void; retry: () => void; edit: (text: string, i: number) => void; open: (shown: Shown) => void } };
}
/** A small button under a message, as a word or an icon. */
const Act = (p: { icon: IconName; name: string; icons: boolean; onClick: () => void }) => <button type="button" class={p.icons ? "ghost" : "link"} title={p.icons ? p.name : undefined} aria-label={p.name} onClick={p.onClick}>{p.icons ? <Icon name={p.icon} size={17} /> : p.name}</button>;

/** One message with its buttons. It's only redrawn when something about it changes, which keeps long chats quick. */
class Message extends Component<MessageProps> {
  shouldComponentUpdate(next: MessageProps) {
    return (Object.keys(next) as (keyof MessageProps)[]).some((k) => next[k] !== this.props[k]);
  }
  render({ item, i, streaming, last, lastUser, running, copied, speaking, icons, busy, made, madeNote, tasks, on }: MessageProps) {
    if (tasks) return <div class="message tool-message"><TaskCard tasks={JSON.parse(tasks) as Tasks} live={running} /></div>;
    const card = madeBy(item);
    if (card && made) return <div class="message tool-message"><ArtifactCard title={made} note={madeNote ?? ""} onOpen={() => on.current.open({ id: card[2], version: Number(card[1]) - 1 })} /></div>;
    return (
      <div class={`message ${item.kind}-message`}>
        <Row item={item} streaming={streaming} />
        {item.kind === "text" && !streaming && (
          <div class="tools">
            <Act icons={icons} icon={copied ? "check" : "copy"} name={copied ? "Copied" : "Copy"} onClick={() => on.current.copy(i, item.text)} />
            <Act icons={icons} icon={speaking ? "quiet" : "speak"} name={speaking ? "Stop reading" : "Read aloud"} onClick={() => on.current.speak(i, item.text)} />
            {last && !running && <Act icons={icons} icon="retry" name="Try again" onClick={() => on.current.retry()} />}
          </div>
        )}
        {item.kind === "user" && !busy && (
          <div class="tools"><Act icons={icons} icon={copied ? "check" : "copy"} name={copied ? "Copied" : "Copy"} onClick={() => on.current.copy(i, item.text)} />
            <Act icons={icons} icon={lastUser ? "edit" : "branch"} name={lastUser ? "Edit" : "Edit in a copy"} onClick={() => on.current.edit(item.text, i)} />
            {last && <Act icons={icons} icon="retry" name="Try again" onClick={() => on.current.retry()} />}</div>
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

export type Pick = Partial<{ [K in "model" | "effort" | "style"]: ChatInfo[K] | "" }>;
const EFFORT: Record<string, [string, string]> = { low: ["Low", "Quickest and cheapest"], medium: ["Medium", "Good for most things"], high: ["High", "Thinks longer"], xhigh: ["Very high", "For hard problems"], max: ["Maximum", "Slowest, costs the most"] };
/** Pasting this much makes a file of it, so the message stays easy to read. */
const LONG_PASTE = 4000;
const greeting = (name: string) => { const h = new Date().getHours(), t = h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; return name ? `${t}, ${name}` : t; };

export function Chat(p: {
  state: AppState; picks: Pick; onPick: (x: Pick) => void; onAgent: (id: string) => void; onAgentChange: (a: Agent) => void; onBranch: (at: number, text: string) => void; onStyles: () => void; onConnections: () => void;
  artifact?: Shown; onArtifact: (x?: Shown) => void;
  agent: Agent; chatId?: string; hasKey: boolean; prompts: Prompt[]; appearance: Appearance; look: Colors; motion: string; talk: Talk; onVoice: () => void;
  onSend: (m: Outgoing) => void; onSettings: () => void; onEdit: () => void; onImport: () => void; onCompact: (focus: string) => void; onConnected: () => void; saver?: (compact: () => void) => ComponentChildren;
}) {
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<Upload[]>([]);
  /** Which message is being edited, or -1. */
  const [editAt, setEditAt] = useState(-1);
  const editing = editAt >= 0, setEditing = (_: false) => setEditAt(-1);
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
  if (!items.length || view.current.from >= items.length) view.current = { chat: "", from: 0 };
  const { steps } = p.appearance, quiet = steps !== "all";
  const cards = steps === "line" ? new Map<number, Tasks>() : taskCards(items, !!live?.running);
  /** Everything an agent does on the way to its answer stays out of sight, except what it made. */
  const hidden = (item: Item, i: number) => !cards.has(i) && ((item.kind === "tool" && item.name === TASK_TOOL) || (quiet && (item.kind === "thinking" || (item.kind === "tool" && !madeBy(item)))));
  const seenFrom = (end: number) => { let n = 0, i = end; while (i > 0 && n < SHOWN) { i--; if (!hidden(items[i], i)) n++; } return i; };
  if (items.length && view.current.chat !== `${p.chatId} ${quiet}`) view.current = { chat: `${p.chatId} ${quiet}`, from: seenFrom(items.length) };
  const { from } = view.current;
  const home = p.appearance.layout === "home", icons = p.appearance.actions === "icons", card = p.appearance.composer === "card";
  const artifacts = live?.artifacts ?? [];
  // When every step shows, this opens what the agent makes as soon as it starts. Otherwise it opens when it's ready.
  const [drafting, setDrafting] = useState(false);
  useEffect(() => { setDrafting(!!live?.draft && !quiet); }, [!!live?.draft, p.chatId]);
  const seen = useRef({ chat: "", n: 0 });
  useEffect(() => {
    const n = live?.made?.n ?? 0, same = seen.current.chat === p.chatId;
    if (live?.made && n > (same ? seen.current.n : 0) && live.running) p.onArtifact({ id: live.made.id });
    seen.current = { chat: p.chatId ?? "", n };
  }, [live?.made?.n, p.chatId]);
  const showing = drafting && live?.draft ? undefined : artifacts.find((a) => a.id === p.artifact?.id);
  const keep = useRef<number | undefined>(undefined);
  const earlier = () => {
    const s = scroller.current;
    if (!s || !view.current.from || keep.current !== undefined || s.scrollTop > 600) return;
    keep.current = s.scrollHeight - s.scrollTop; // so what you're reading stays where it is
    view.current.from = seenFrom(view.current.from);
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
  const finish = (text: string) => {
    if (editing && editAt !== lastUser) p.onBranch(items.slice(0, editAt).filter((i) => i.kind === "user").length, text);
    else go(editing ? { text, retry: true } : { text, files });
    setDraft(""); setFiles([]); setEditing(false); setProblem("");
  };
  const send = async () => {
    if (!ready || typing.current) return;
    let text = draft.trim();
    if (voice.active) { await voice.finish(); await new Promise((r) => setTimeout(r)); text = newest.current.trim(); if (!text && !files.length) return; }
    const command = /^\/compact(?:\s+([^]*))?$/i.exec(text);
    if (command && !files.length) { setDraft(""); return compact(command[1]); }
    finish(text);
  };
  /** Sends what was said and keeps listening. While the agent is busy, the words wait in the box. */
  const sendSpoken = useRef(() => {});
  sendSpoken.current = () => {
    const text = newest.current.trim();
    if (!text || !p.hasKey || live?.running || live?.compacting || typing.current) return;
    finish(text);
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
  on.current = { copy, speak, retry: () => go({ retry: true }), edit: (text, i) => { setDraft(text); setFiles([]); setEditAt(i); box.current?.focus(); }, open: (x) => { setDrafting(false); const a = artifacts.find((y) => y.id === x.id); p.onArtifact(a && x.version === a.versions.length - 1 ? { id: x.id } : x); } };

  const slash = /^\/(\S*)$/.exec(draft);
  const matches = slash && !typing.current && slash[1].toLowerCase() !== "compact" ? [...(items.length ? [COMPACT] : []), ...p.prompts].filter((x) => x.name.toLowerCase().includes(slash[1].toLowerCase())).slice(0, 8) : [];
  const use = (x: Prompt) => { setDraft(x === COMPACT ? "/compact" : x.text); box.current?.focus(); };

  const { state, agent } = p;
  settled(settle); // an artifact may have opened or closed
  const model = state.models.find((m) => m.id === (p.picks.model || agent.model)) ?? state.models[0], effort = p.picks.effort || agent.effort;
  const styles = [...STYLES, ...state.profile.styles], style = styles.find((s) => s.id === p.picks.style);
  const short1 = (name: string) => name.replace(/^Claude /, "");
  const modelEntries = (): Entry[] => [
    { head: "Model for this chat" }, ...state.models.map((m) => ({ name: short1(m.name), hint: m.note, on: m.id === model.id, run: () => p.onPick({ model: m.id === agent.model ? "" : m.id }) })),
    { line: true }, { head: "How hard it thinks" }, ...state.efforts.map((e) => ({ name: EFFORT[e][0], hint: EFFORT[e][1], on: e === effort, run: () => p.onPick({ effort: e === agent.effort ? "" : e }) })),
  ];
  const tool = (k: "webSearch" | "code" | "servers" | "artifacts", name: string, icon: IconName): Entry => ({ name, icon, on: agent.tools[k], run: () => p.onAgentChange({ ...agent, tools: { ...agent.tools, [k]: !agent.tools[k] } }) });
  const plusEntries = (): Entry[] => [
    !editing && { name: "Add files or photos", icon: "clip", run: () => picker.current?.click() },
    p.prompts.length > 0 && { name: "Use a saved prompt", icon: "prompt", run: () => { setDraft("/"); box.current?.focus(); } },
    { line: true }, { head: `${agent.name} can use` }, tool("webSearch", "Web search", "web"), tool("artifacts", "Artifacts", "artifacts"), tool("code", "Run code", "code"), tool("servers", "Connected apps", "plug"), { name: "Manage connections", icon: "settings", run: p.onConnections },
    { line: true }, { head: "Writing style" }, { name: "Normal", icon: "style", on: !style, run: () => p.onPick({ style: "" }) }, ...styles.map((s) => ({ name: s.name, icon: "style" as const, on: s === style, run: () => p.onPick({ style: s.id }) })), { name: "Make a style", icon: "plus", run: p.onStyles },
  ];
  const attachInput = <input ref={picker} type="file" multiple hidden aria-label="Files to attach" onChange={(e) => { attach([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} />;
  const plus = <Menu class="ghost plus" label="Add files, tools and styles" up disabled={!p.hasKey} entries={plusEntries}><Icon name="plus" size={20} /></Menu>;
  const choices = <>
    {style && <button type="button" class="chip" title="Go back to the normal style" onClick={() => p.onPick({ style: "" })}><Icon name="style" size={15} />{style.name}<Icon name="close" size={13} /></button>}
    {!items.length && state.agents.length > 1 && <Menu class="ghost picker" label="Agent" up entries={() => state.agents.map((a) => ({ name: `${a.icon} ${a.name}`, on: a.id === agent.id, run: () => p.onAgent(a.id) }))}><span class="icon">{agent.icon}</span> <span class="name">{agent.name}</span> <Icon name="down" size={14} /></Menu>}
    <span class="space" />
    <Menu class="ghost picker" label="Model and thinking" up end entries={modelEntries}>{short1(model.name)} <span class="faint">{EFFORT[effort][0]}</span> <Icon name="down" size={14} /></Menu>
  </>;
  const sendButton = live?.running
    ? <button type="button" class="solid send" aria-label="Stop" title="Stop" onClick={() => act(call("POST", `chats/${p.chatId}/stop`))}>{card ? <Icon name="stop" /> : "Stop"}</button>
    : <button class="solid send" aria-label="Send" title="Send" disabled={!ready}>{card ? <Icon name="up" /> : "Send"}</button>;
  const starters = agent.starters.length > 0
    ? <div class="starters">{agent.starters.map((x) => <button type="button" key={x} onClick={() => go({ text: x })}>{x}</button>)}</div>
    : home && <div class="starters">{IDEAS.map((g) => <Menu key={g.name} label={g.name} entries={() => g.ideas.map((x) => ({ name: `${x.trim().replace(/:$/, "")}…`, run: () => { setDraft(x); setTimeout(() => { const b = box.current; b?.focus(); b?.setSelectionRange(x.length, x.length); }); } }))}><Icon name={g.icon} size={16} /> {g.name}</Menu>)}</div>;

  return (
    <div class={`work ${home ? "at-home" : ""}`}>
    <main class={`chat ${items.length ? "" : "is-empty"} ${dragging ? "dragging" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); if (p.hasKey) attach([...(e.dataTransfer?.files ?? [])]); }}>
      <div class="scroll" ref={scroller} onScroll={(e) => { const s = e.currentTarget; stick.current = s.scrollHeight - s.scrollTop - s.clientHeight < 60; earlier(); }}>
        <div class="column" key={p.chatId ?? p.agent.id}>
          {!items.length && (
            <div class="empty">
              {home ? <h1><Emblem kind={p.appearance.emblem} look={p.look} size={132} motion={p.motion} /><span>{agent.id === state.agents[0]?.id ? greeting(state.profile.name) : agent.name}</span></h1> : <>
                <Emblem kind={p.appearance.emblem} look={p.look} size={230} motion={p.motion} icon={p.agent.icon} />
                <h1>{p.agent.name}</h1></>}
              {p.hasKey
                ? !home && <p>Send a message to start, or <button class="link" onClick={p.onEdit}>customize this agent</button>. You can also <button class="link" onClick={p.onImport}>bring in your chats</button> from Claude, Claude Code or ChatGPT.</p>
                : <p>Connect your Claude API key to start. <button class="link" onClick={p.onSettings}>Add your key</button></p>}
              {p.hasKey && !home && starters}
            </div>
          )}
          {items.slice(from).map((item, n) => {
            const i = from + n, last = i === items.length - 1, running = !!live?.running;
            if (hidden(item, i)) return null;
            const tasks = cards.get(i), by = madeBy(item), made = by ? artifacts.find((a) => a.id === by[2]) : undefined;
            return <Message key={i} item={item} i={i} icons={icons} busy={running || !!live?.compacting} made={made?.title} madeNote={made && `${kindName(made)}${made.versions.length > 1 ? `, version ${by![1]}` : ""}`} version={versionOf(item)} tasks={tasks && JSON.stringify(tasks)} streaming={running && last} last={last} lastUser={i === lastUser}
              running={running && (last || i === lastUser || (!!tasks && i > lastUser))} copied={copied === i} speaking={speaking === i} on={on} />;
          })}
          {live?.draft && !quiet && <ArtifactCard busy title={live.draft.title || "New artifact"} note="Writing…" onOpen={() => setDrafting(true)} />}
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
          {(live?.running || live?.compacting) && !live.approval && (steps !== "tasks"
            ? <div class="working-line"><Working kind={p.appearance.working} emblem={p.appearance.emblem} look={p.look} motion={p.motion} />{quiet && <Clock since={live.since} />}</div>
            : !(live.running && [...cards].some(([i, t]) => i > lastUser && t.steps.some((s) => s.status === "in_progress"))) && <WorkingCard text={live.compacting ? "Shortening the chat" : "Working on it"} since={live.since} />)}
          {!p.saver && live?.compacted && <p class={live.compacted.bad ? "error" : "notice"} role="status">{live.compacted.text}</p>}
          {(live?.error || problem) && <p class="error" role="alert">{live?.error || problem}</p>}
        </div>
      </div>
      <form class="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {matches.length > 0 && <div class="prompt-menu">{matches.map((x) => <button type="button" key={x.id} onClick={() => use(x)}><b>{x.name}</b><span>{x.text}</span></button>)}</div>}
        {p.hasKey && p.agent.tools.servers && <UnityBar onChange={p.onConnected} />}
        {(!home || items.length > 0) && p.saver && <div class="saver-spot">{p.saver(typeCompact)}</div>}
        {editing && <p class="hint">{editAt === lastUser ? "Editing your last message. Sending replaces it and its answer." : "Editing an earlier message. Sending continues in a copy of this chat, and this one stays as it is."} <button type="button" class="link" onClick={() => { setEditing(false); setDraft(""); }}>Cancel</button></p>}
        {voice.note}
        {attachInput}
        {!card && files.length > 0 && <Files files={files} onRemove={(i) => setFiles(files.filter((_, n) => n !== i))} />}
        <div class={card ? "card-box" : "bar"} onClick={(e) => { if (e.target === e.currentTarget) box.current?.focus(); }}>
          {card && files.length > 0 && <Files files={files} onRemove={(i) => setFiles(files.filter((_, n) => n !== i))} />}
          {!card && <button type="button" class="attach" disabled={!p.hasKey || editing} onClick={() => picker.current?.click()}>Attach</button>}
          {!card && voice.button(!p.hasKey)}
          <textarea ref={box} rows={1} value={shown} aria-label={`Message ${p.agent.name}`} disabled={!p.hasKey}
            placeholder={!p.hasKey ? "Add your API key to start" : home ? (items.length ? `Reply to ${agent.name}` : "How can I help you today?") : `Message ${agent.name}`}
            onInput={(e) => {
              const v = e.currentTarget.value;
              if (spoken && v.endsWith(spoken)) return setDraft(v.slice(0, -spoken.length)); // typed before the words being said
              if (spoken) { voice.forget(); setSpoken(""); }
              setDraft(v);
            }}
            onPaste={(e) => {
              if (editing) return;
              const f = [...(e.clipboardData?.files ?? [])], words = e.clipboardData?.getData("text/plain") ?? "";
              if (!f.length && words.length > LONG_PASTE) f.push(new File([words], "Pasted text.txt", { type: "text/plain" }));
              if (f.length) { e.preventDefault(); attach(f); }
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
              e.preventDefault();
              if (matches.length) use(matches[0]); else send();
            }} />
          {card ? <div class="card-row">{plus}{choices}{voice.button(!p.hasKey)}{sendButton}</div> : sendButton}
        </div>
        {!card && p.hasKey && <div class="card-row under">{plus}{choices}</div>}
        {live?.usage && !p.saver && <p class="usage" title="An estimate from Anthropic's list prices. It leaves out web search fees and answers you stopped.">This chat: {short(live.usage.input + live.usage.output)} tokens, {money(live.usage.dollars)}</p>}
      </form>
      {home && !items.length && p.hasKey && starters}
    </main>
    {p.chatId && (drafting && live?.draft ? <ArtifactPanel key="draft" chatId={p.chatId} draft={live.draft} onVersion={() => {}} onClose={() => setDrafting(false)} />
      : showing && <ArtifactPanel key={showing.id} chatId={p.chatId} artifact={showing} version={p.artifact?.version} onVersion={(version) => p.onArtifact({ id: showing.id, version })} onClose={() => p.onArtifact(undefined)} />)}
    </div>
  );
}
