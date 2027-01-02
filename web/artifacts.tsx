// What agents make: the panel beside the chat, and the page that lists everything.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { endingOf, type Artifact, type ArtifactInfo, type Kind } from "../shared/artifacts.ts";
import type { ChatInfo, Draft } from "./api.ts";
import { fileName, saveFile } from "./files.ts";
import { Icon } from "./icons.tsx";
import { color, copyCode, render } from "./words.ts";

const KIND: Record<Kind, string> = { html: "Page", svg: "Drawing", markdown: "Document", code: "Code" };
export const kindName = (a: { kind: Kind; language?: string }) => (a.kind === "code" && a.language ? `Code, ${a.language}` : KIND[a.kind]);
const LANGUAGE = { html: "html", svg: "xml", markdown: "markdown" } as Record<string, string>;
const TYPE = { html: "text/html", svg: "image/svg+xml", markdown: "text/markdown", code: "text/plain" };

/** `version` counts from 0. Without one, the newest is shown. */
export interface Shown { id: string; version?: number }

export function ArtifactPanel(p: { chatId: string; artifact?: Artifact; draft?: Draft; version?: number; onVersion: (v?: number) => void; onClose: () => void }) {
  const a = p.draft ?? p.artifact;
  const [code, setCode] = useState(false), [full, setFull] = useState(false), [copied, setCopied] = useState(false), [again, setAgain] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const count = p.artifact?.versions.length ?? 0, at = Math.min(p.version ?? count - 1, count - 1);
  const content = p.draft ? p.draft.content : p.artifact?.versions[at]?.content ?? "";
  const asCode = a?.kind === "code" || code || (!!p.draft && a?.kind !== "markdown");
  const html = useMemo(() => (!a ? "" : asCode ? color(content, a.kind === "code" ? a.language?.toLowerCase() : LANGUAGE[a.kind]) : a.kind === "markdown" ? render(content) : ""), [content, asCode, a?.kind]);
  useEffect(() => { if (p.draft && body.current) body.current.scrollTop = body.current.scrollHeight; }, [content]);
  useEffect(() => {
    if (!full) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [full]);
  if (!a) return null;
  const looks = a.kind !== "code" && !p.draft;
  return (
    <aside class={`artifact ${full ? "full" : ""}`} aria-label={`Artifact: ${a.title}`}>
      <header>
        {looks && <div class="switch" role="group" aria-label="Show">
          <button type="button" aria-pressed={!code} title="Preview" aria-label="Preview" onClick={() => setCode(false)}><Icon name="eye" /></button>
          <button type="button" aria-pressed={code} title="Code" aria-label="Code" onClick={() => setCode(true)}><Icon name="code" /></button></div>}
        <div class="artifact-name"><b>{a.title || "Untitled"}</b><small>{p.draft ? "Writing…" : kindName(a)}</small></div>
        {count > 1 && !p.draft && <select aria-label="Version" value={at} onChange={(e) => { const v = Number(e.currentTarget.value); p.onVersion(v === count - 1 ? undefined : v); }}>{p.artifact!.versions.map((_, i) => <option key={i} value={i}>Version {i + 1}{i === count - 1 ? " (latest)" : ""}</option>)}</select>}
        {!p.draft && <>
          {a.kind === "html" && !code && <button type="button" class="ghost" title="Start again" aria-label="Start again" onClick={() => setAgain(again + 1)}><Icon name="retry" /></button>}
          <button type="button" class="ghost" title={copied ? "Copied" : "Copy"} aria-label={copied ? "Copied" : "Copy"} onClick={() => void navigator.clipboard.writeText(content).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}><Icon name={copied ? "check" : "copy"} /></button>
          <button type="button" class="ghost" title="Download" aria-label="Download" onClick={() => saveFile(`${fileName(a.title)}.${endingOf(p.artifact!)}`, content, TYPE[a.kind])}><Icon name="save" /></button>
          <button type="button" class="ghost" title={full ? "Make smaller" : "Fill the window"} aria-label={full ? "Make smaller" : "Fill the window"} aria-pressed={full} onClick={() => setFull(!full)}><Icon name="full" /></button></>}
        <button type="button" class="ghost" title="Close" aria-label="Close artifact" onClick={p.onClose}><Icon name="close" /></button>
      </header>
      <div class="artifact-body" ref={body}>
        {asCode ? <pre class="artifact-code"><code dangerouslySetInnerHTML={{ __html: html }} /></pre>
          : a.kind === "markdown" ? <div class="answer artifact-page" onClick={copyCode} dangerouslySetInnerHTML={{ __html: html }} />
            : <iframe key={`${p.artifact!.id} ${at} ${again}`} title={a.title} sandbox="allow-scripts" src={`/artifact/${p.chatId}/${p.artifact!.id}/${at}`} />}
      </div>
    </aside>
  );
}

export const ArtifactCard = (p: { title: string; note: string; busy?: boolean; onOpen?: () => void }) => (
  <button type="button" class={`artifact-card ${p.busy ? "busy" : ""}`} disabled={!p.onOpen} onClick={p.onOpen}><span class="artifact-icon"><Icon name="page" size={22} /></span><span><b>{p.title}</b><small>{p.note}</small></span></button>
);

export function ArtifactsPage(p: { chats: ChatInfo[]; onOpen: (c: ChatInfo, a: ArtifactInfo) => void }) {
  const [query, setQuery] = useState("");
  const all = [...p.chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).flatMap((chat) => (chat.artifacts ?? []).map((a) => ({ chat, a }))).filter(({ a }) => a.title.toLowerCase().includes(query.toLowerCase()));
  return (
    <main class="page"><div class="page-body">
      <h1>Artifacts</h1>
      <input value={query} placeholder="Search artifacts" aria-label="Search artifacts" onInput={(e) => setQuery(e.currentTarget.value)} />
      <div class="cards">{all.slice(0, 300).map(({ chat, a }) => <button type="button" class="card" key={`${chat.id} ${a.id}`} onClick={() => p.onOpen(chat, a)}><Icon name="page" size={22} /><b>{a.title}</b><small>{kindName(a)}, from “{chat.title}”</small></button>)}</div>
      {!all.length && <p class="hint">{query ? "Nothing matches." : "Ask an agent to make a game, a web page, a drawing or a document, and it shows up here."}</p>}
    </div></main>
  );
}
