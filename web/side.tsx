// The side list of the Home layout, and the page that shows every agent.
import { useState } from "preact/hooks";
import { getLive, type Agent, type AppState, type ChatInfo } from "./api.ts";
import { Icon, type IconName } from "./icons.tsx";
import { Menu, type Entry } from "./menu.tsx";

export type Page = "agents" | "artifacts" | undefined;
export const chatEntries = (c: ChatInfo, on: { pin: () => void; rename: () => void; export?: () => void; remove: () => void }): Entry[] => [
  { name: c.pinned ? "Unstar" : "Star", icon: "star", run: on.pin }, { name: "Rename", icon: "edit", run: on.rename },
  on.export && { name: "Export", icon: "save", run: on.export }, { line: true }, { name: "Delete", icon: "trash", bad: true, run: on.remove },
];

export function HomeSide(p: {
  state: AppState; chatId?: string; page: Page; slim: boolean; onSlim: () => void; renaming: string; onRenaming: (id: string) => void; onRename: (c: ChatInfo, to: string) => void;
  onNew: () => void; onFind: () => void; onPage: (x: Page) => void; onChat: (c: ChatInfo) => void; onPin: (c: ChatInfo) => void; onRemove: (c: ChatInfo) => void; you: () => Entry[];
}) {
  const [shown, setShown] = useState(40);
  const { chats, profile, key } = p.state;
  const starred = chats.filter((c) => c.pinned), rest = chats.filter((c) => !c.pinned);
  const go = (icon: IconName, name: string, run: () => void, on = false) => <button type="button" class="row" title={p.slim ? name : undefined} aria-label={name} aria-current={on} onClick={run}><Icon name={icon} size={20} /><span class="name">{name}</span></button>;
  const row = (c: ChatInfo) => (
    <div class="chat-row" key={c.id}>
      {p.renaming === c.id
        ? <input class="rename" value={c.title} maxLength={100} aria-label="Chat name" ref={(el) => { if (el && document.activeElement !== el) { el.focus(); el.select(); } }} onBlur={(e) => p.onRename(c, e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter") p.onRename(c, e.currentTarget.value); if (e.key === "Escape") { e.currentTarget.value = c.title; p.onRenaming(""); } }} />
        : <><button type="button" class="row" aria-current={c.id === p.chatId && !p.page} onClick={() => p.onChat(c)} onDblClick={() => p.onRenaming(c.id)} title={c.title}><span class="name">{c.title}</span>{getLive(c.id)?.running && <span class="live" title="Working" />}</button>
          <Menu class="ghost chat-more" label={`Options for ${c.title}`} entries={() => chatEntries(c, { pin: () => p.onPin(c), rename: () => p.onRenaming(c.id), remove: () => p.onRemove(c) })}><Icon name="more" /></Menu></>}
    </div>
  );
  return <>
    <div class="brand"><button type="button" class="ghost" aria-label={p.slim ? "Open the side list" : "Close the side list"} title={`${p.slim ? "Open" : "Close"} the side list (Ctrl+B)`} onClick={p.onSlim}><Icon name="side" size={20} /></button><span class="name">Halftone</span></div>
    <div class="places">
      <button type="button" class="row new" aria-label="New chat" title={p.slim ? "New chat" : undefined} onClick={p.onNew}><span class="new-dot"><Icon name="plus" size={16} /></span><span class="name">New chat</span></button>
      {go("search", "Search", p.onFind)}{go("agents", "Agents", () => p.onPage("agents"), p.page === "agents")}{go("artifacts", "Artifacts", () => p.onPage("artifacts"), p.page === "artifacts")}
    </div>
    <div class="list">
      {starred.length > 0 && <><h2>Starred</h2>{starred.map(row)}</>}
      {rest.length > 0 && <h2>Recents</h2>}
      {rest.slice(0, shown).map(row)}
      {rest.length > shown && <div class="actions"><button type="button" class="link" onClick={() => setShown(shown + 200)}>Show more</button></div>}
    </div>
    <Menu class="row you" label="You and settings" up entries={p.you}><span class="avatar">{(profile.name || "H")[0].toUpperCase()}</span><span class="name">{profile.name || "You"}</span>{!key.saved && <span class="live" title="API key needed" />}<Icon name="down" size={16} /></Menu>
  </>;
}

export function AgentsPage(p: { state: AppState; onPick: (a: Agent) => void; onEdit: (a: Agent) => void; onNew: () => void; onImport: () => void }) {
  const [query, setQuery] = useState("");
  const all = p.state.agents.filter((a) => `${a.name} ${a.instructions}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <main class="page"><div class="page-body">
      <div class="page-top"><h1>Agents</h1><button type="button" onClick={p.onImport}>Import agent</button><button type="button" class="solid" onClick={p.onNew}>New agent</button></div>
      <p class="hint">Each agent has its own instructions, files, tools, model and chats, like a project.</p>
      <input value={query} placeholder="Search agents" aria-label="Search agents" onInput={(e) => setQuery(e.currentTarget.value)} />
      <div class="cards">{all.map((a) => {
        const n = p.state.chats.filter((c) => c.agentId === a.id).length;
        return <div class="card-wrap" key={a.id}><button type="button" class="card" onClick={() => p.onPick(a)}><span class="icon">{a.icon}</span><b>{a.name}</b><span class="about">{a.instructions || "No instructions yet."}</span><small>{n === 1 ? "1 chat" : `${n} chats`}</small></button>
          <button type="button" class="ghost" aria-label={`Customize ${a.name}`} title="Customize" onClick={() => p.onEdit(a)}><Icon name="settings" /></button></div>;
      })}</div>
      {!all.length && <p class="hint">{query ? "Nothing matches." : "No agents yet."}</p>}
    </div></main>
  );
}
