import { render } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { THEMES, wear } from "../shared/look.ts";
import type { Talk } from "../shared/talk.ts";
import { anyRunning, call, compactChat, forgetChat, getLive, openChat, sendMessage, setOnLook, setOnMoment, watchLive, type Agent, type Appearance, type AppState, type ChatInfo, type Outgoing, type SaverSettings } from "./api.ts";
import { Chat } from "./chat.tsx";
import { fileName, saveFile } from "./files.ts";
import { exportChats, ImportPanel } from "./import.tsx";
import { applyLook, Backdrop, chime, chimeOn, Cursor, Emblem, lookFor, useDark, useMotion } from "./look.tsx";
import { Dashboard, SaverBar } from "./saver.tsx";
import { allowSpeaker } from "./speak.ts";
import { AgentPanel, QuickMenu, Settings, type Command, type Tab } from "./panels.tsx";

type Open = { kind: "settings"; tab?: Tab } | { kind: "agent"; agent?: Agent } | { kind: "quick" } | { kind: "import"; files?: File[] } | { kind: "usage" } | undefined;
const LISTED = 60;

function App() {
  const [state, setState] = useState<AppState>();
  const [problem, setProblem] = useState("");
  const reload = async () => setState(await call<AppState>("GET", "state"));
  useEffect(() => { reload().catch((e) => setProblem(e.message)); }, []);
  if (!state) return <p class="loading">{problem || "Loading"}</p>;
  return <Main state={state} setState={setState} reload={reload} />;
}

function Main({ state, setState, reload }: { state: AppState; setState: (s: AppState) => void; reload: () => Promise<void> }) {
  const [agentId, setAgentId] = useState("");
  const [chatId, setChatId] = useState<string>();
  const [open, setOpen] = useState<Open>();
  const [menu, setMenu] = useState(false);
  const [problem, setProblem] = useState("");
  const [renaming, setRenaming] = useState("");
  const [picture, setPicture] = useState(Date.now());
  const [, redraw] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const saveLook = useRef(0);
  const undoLook = useRef<(a: Appearance) => void>(() => {});
  const [listed, setListed] = useState(LISTED);
  const [undo, setUndo] = useState<{ text: string; run: () => void }>();
  const fail = (e: Error) => setProblem(e.message);

  const agent = state.agents.find((a) => a.id === agentId) ?? state.agents[0];
  const chats = state.chats.filter((c) => c.agentId === agent?.id);
  const dark = useDark();
  const { appearance, look } = lookFor(state.appearance, agent?.theme ?? "", dark);
  const motion = useMotion(appearance);
  useLayoutEffect(() => applyLook(appearance, look, motion), [JSON.stringify([appearance, look, motion])]);
  useEffect(() => watchLive(() => redraw((n) => n + 1)), []);
  setOnMoment((kind) => { if (state.appearance.sounds) chime(kind); });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((now) => (now ? now : { kind: "quick" })); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const pickAgent = (id: string) => { setAgentId(id); setChatId(undefined); setProblem(""); setListed(LISTED); };
  const pickChat = (id: string) => { setChatId(id); setMenu(false); setProblem(""); openChat(id).catch(fail); };
  const newChat = () => { setChatId(undefined); setMenu(false); };
  const send = async (m: Outgoing) => {
    setProblem(""); setUndo(undefined); // undoing an import now would delete the new message too
    try {
      let id = chatId;
      if (!id) {
        id = (await call<ChatInfo>("POST", "chats", { agentId: agent.id })).id;
        setChatId(id);
      }
      const done = sendMessage(id, m);
      setTimeout(() => reload().catch(fail), 400); // picks up the new chat's title
      await done;
      await reload();
    } catch (e) { fail(e as Error); }
  };
  const change = (id: string, body: object) => call("PUT", `chats/${id}`, body).then(reload).catch(fail);
  const rename = (c: ChatInfo, to: string) => {
    setRenaming("");
    if (to.trim() && to.trim() !== c.title) change(c.id, { title: to.trim() });
  };
  const removeChat = async (c: ChatInfo) => {
    if (!confirm(`Delete “${c.title}” for good?`)) return;
    try {
      await call("DELETE", `chats/${c.id}`);
      forgetChat(c.id);
      if (c.id === chatId) setChatId(undefined);
      await reload();
    } catch (e) { fail(e as Error); }
  };
  const setLook = (a: Appearance, note = "") => {
    const before = state.appearance;
    setUndo(note ? { text: note, run: () => undoLook.current(before) } : undefined);
    setState({ ...state, appearance: a });
    clearTimeout(saveLook.current);
    saveLook.current = window.setTimeout(() => call("PUT", "appearance", a).catch(fail), 250);
  };
  undoLook.current = setLook; // so Undo works from the newest state, not the one it was made in
  const pickTheme = (id: string) => setLook(wear(state.appearance, id), "Theme changed.");
  setOnLook((a) => {
    clearTimeout(saveLook.current); // the agent's change is the newer one
    setState({ ...state, appearance: a, agents: state.agents.map((x) => (x.id === agent?.id ? { ...x, theme: "" } : x)) });
    const before = state.appearance;
    setUndo({ text: `${agent?.name} changed the look.`, run: () => undoLook.current(before) });
  });
  useEffect(() => { const t = setTimeout(() => setUndo(undefined), 12000); return () => clearTimeout(t); }, [undo]);
  const importFile = async (files: File[]) => {
    if (!files.length) return;
    setProblem("");
    try {
      // Agent files are small. Anything else is probably chats, so hand it to the panel that reads those.
      const data = files.length === 1 && files[0].size < 2_000_000 && !/\.zip$/i.test(files[0].name) ? await files[0].text().then(JSON.parse).catch(() => undefined) : undefined;
      if (data?.halftone !== 1) return setOpen({ kind: "import", files });
      const a = await call<Agent>("POST", "import", data);
      await reload();
      pickAgent(a.id);
      setOpen({ kind: "agent", agent: a }); // so you can read what you imported before using it
    } catch (e) { fail(e as Error); }
  };
  const setSaver = (saver: SaverSettings) => { setState({ ...state, saver }); call("PUT", "saver", saver).catch(fail); };
  const setTalk = (talk: Talk) => { setState({ ...state, talk }); call("PUT", "talk", talk).catch(fail); };
  allowSpeaker(state.canSpeak);
  useEffect(() => chimeOn(state.talk.speaker), [state.talk.speaker]);
  const imported = async (added: ChatInfo[], trouble = "") => {
    setOpen(undefined);
    try {
      await reload();
      const newest = added.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
      setAgentId(newest.agentId);
      pickChat(newest.id);
      setProblem(trouble);
      setUndo({ text: added.length === 1 ? "Chat imported." : `${added.length} chats imported.`, run: async () => {
        setUndo(undefined); setChatId(undefined);
        try { for (const c of added) { await call("DELETE", `chats/${c.id}`); forgetChat(c.id); } } catch (e) { fail(e as Error); }
        await reload().catch(fail);
      } });
    } catch (e) { fail(e as Error); }
  };
  const chat = state.chats.find((c) => c.id === chatId);
  const exportChat = () => {
    const text = (getLive(chatId!)?.items ?? []).flatMap((i) => i.kind === "user" ? [`**You:** ${[...(i.files ?? []).map((f) => `[${f.name}]`), i.text].join(" ")}`] : i.kind === "text" ? [`**${agent.name}:** ${i.text}`] : []).join("\n\n");
    saveFile(`${fileName(chat!.title)}.md`, `# ${chat!.title}\n\n${text}\n`, "text/markdown");
  };

  const commands = (): Command[] => [
    { group: "Action", name: "New chat", run: newChat },
    { group: "Action", name: "New agent", run: () => setOpen({ kind: "agent" }) },
    ...(agent ? [{ group: "Action", name: `Customize ${agent.name}`, run: () => setOpen({ kind: "agent", agent }) }] : []),
    { group: "Action", name: "Open settings", run: () => setOpen({ kind: "settings" }) },
    { group: "Action", name: "Voice settings: microphone, speaker and reading aloud", run: () => setOpen({ kind: "settings", tab: "voice" }) },
    { group: "Action", name: "Connections: MCP servers", run: () => setOpen({ kind: "settings", tab: "servers" }) },
    { group: "Action", name: "Token dashboard", run: () => setOpen({ kind: "usage" }) },
    { group: "Action", name: state.saver.bar ? "Hide the token bar" : "Show the token bar", run: () => setSaver({ ...state.saver, bar: !state.saver.bar }) },
    ...(agent ? [{ group: "Action", name: "Import chats from Claude, Claude Code or ChatGPT", run: () => setOpen({ kind: "import" }) }] : []),
    ...(state.chats.length ? [{ group: "Action", name: "Export all chats", run: () => void exportChats(state.chats).catch(fail) }] : []),
    ...(chat ? [
      { group: "Action", name: "Export this chat", run: exportChat },
      { group: "Action", name: chat.pinned ? "Unpin this chat" : "Pin this chat", run: () => void change(chat.id, { pinned: !chat.pinned }) },
      { group: "Action", name: "Rename this chat", run: () => { setMenu(true); setRenaming(chat.id); } },
    ] : []),
    { group: "Action", name: state.appearance.color ? "Switch to black and white" : "Switch to full color", run: () => setLook({ ...state.appearance, color: !state.appearance.color }) },
    ...state.agents.map((a) => ({ group: "Agent", name: `${a.icon} ${a.name}`, run: () => pickAgent(a.id) })),
    ...[...state.appearance.mine, ...THEMES].map((t) => ({ group: "Theme", name: t.name, run: () => pickTheme(t.id) })),
    ...state.chats.map((c) => ({ group: "Chat", name: c.title, run: () => { setAgentId(c.agentId); pickChat(c.id); } })),
  ];

  return <>
    <Backdrop look={look} strength={appearance.sceneStrength} motion={motion} working={anyRunning()} picture={picture} />
    <div class={`layout ${menu ? "menu-open" : ""}`}>
      <nav class="side" aria-label="Agents and chats">
        <div class="brand"><span class="logo">{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</span><span class="name">Halftone</span></div>
        <button class="row find" onClick={() => setOpen({ kind: "quick" })}><span class="name">Find anything</span><kbd>Ctrl K</kbd></button>
        <div class="list">
          <h2>Agents</h2>
          {state.agents.map((a) => (
            <button key={a.id} class="row" aria-current={a.id === agent?.id} onClick={() => pickAgent(a.id)}><span class="icon">{a.icon}</span><span class="name">{a.name}</span></button>
          ))}
          <div class="actions">
            <button class="link" onClick={() => setOpen({ kind: "agent" })}>New agent</button>
            <button class="link" onClick={() => file.current?.click()}>Import agent</button>
            <input ref={file} type="file" multiple accept=".json,.zip,.md,.txt" hidden aria-label="Agent file"
              onChange={(e) => { importFile([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} />
          </div>
          {agent && <>
            <h2>Chats</h2>
            {chats.slice(0, listed).map((c) => (
              <div class="chat-row" key={c.id}>
                {renaming === c.id
                  ? <input class="rename" value={c.title} maxLength={100} aria-label="Chat name" ref={(el) => { if (el && document.activeElement !== el) { el.focus(); el.select(); } }}
                      onBlur={(e) => rename(c, e.currentTarget.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") rename(c, e.currentTarget.value); if (e.key === "Escape") { e.currentTarget.value = c.title; setRenaming(""); } }} />
                  : <button class="row" aria-current={c.id === chatId} onClick={() => pickChat(c.id)} onDblClick={() => setRenaming(c.id)} title="Double-click to rename">
                      {c.pinned && <span class="pin" title="Pinned">▲</span>}<span class="name">{c.title}</span>{getLive(c.id)?.running && <span class="live" title="Working" />}</button>}
                <button class="remove" title={c.pinned ? "Unpin" : "Pin to top"} aria-label={`${c.pinned ? "Unpin" : "Pin"} chat: ${c.title}`} onClick={() => change(c.id, { pinned: !c.pinned })}>{c.pinned ? "▽" : "△"}</button>
                <button class="remove" title="Delete chat" aria-label={`Delete chat: ${c.title}`} onClick={() => removeChat(c)}>×</button>
              </div>
            ))}
            {chats.length > listed && <div class="actions"><button class="link" onClick={() => setListed(listed + 200)}>Show more</button></div>}
            {!chats.length && <p class="hint">No chats yet.</p>}
            <div class="actions"><button class="link" onClick={() => setOpen({ kind: "import" })}>Import chats</button></div>
          </>}
        </div>
        <button class="row" onClick={() => setOpen({ kind: "settings" })}><span class="icon">⚙</span><span class="name">Settings</span>{!state.key.saved && <span class="live" title="API key needed" />}</button>
      </nav>
      {menu && <button class="shade" aria-label="Close menu" onClick={() => setMenu(false)} />}
      <div class="stage">
        <header class="top">
          <button class="menu" onClick={() => setMenu(!menu)}>Menu</button>
          {agent && <Emblem kind={appearance.emblem} look={look} size={38} motion={motion} working={!!chatId && getLive(chatId)?.running} />}
          <span class="name">{chat?.title ?? agent?.name}</span>
          {agent && <button onClick={() => setOpen({ kind: "agent", agent })}>Customize</button>}
          {agent && <button onClick={newChat} disabled={!chatId}>New chat</button>}
        </header>
        {problem && <p class="error banner" role="alert">{problem} <button class="link" onClick={() => setProblem("")}>Dismiss</button></p>}
        {agent
          ? <Chat talk={state.talk} onVoice={() => setOpen({ kind: "settings", tab: "voice" })} agent={agent} chatId={chatId} hasKey={state.key.saved} prompts={state.prompts} appearance={appearance} look={look} motion={motion} onSend={send} onCompact={(focus) => compactChat(chatId!, focus).then(reload).catch(fail)} onSettings={() => setOpen({ kind: "settings", tab: "key" })} onEdit={() => setOpen({ kind: "agent", agent })} onImport={() => setOpen({ kind: "import" })}
              onConnected={() => { reload().catch(fail); }}
              saver={state.saver.bar && state.key.saved ? (compact) => <SaverBar agent={agent} settings={state.saver} spent={state.spent} chatId={chatId} onSettings={setSaver} onCompact={compact} onDashboard={() => { setOpen({ kind: "usage" }); reload().catch(fail); }} /> : undefined} />
          : <main class="chat"><div class="empty"><h1>No agents yet</h1><p><button class="solid" onClick={() => setOpen({ kind: "agent" })}>Create an agent</button></p></div></main>}
      </div>
    </div>
    <Cursor kind={appearance.cursor} look={look} motion={motion} />
    {undo && <div class="toast" role="status">{undo.text} <button class="link" onClick={undo.run}>Undo</button></div>}
    {open?.kind === "quick" && <QuickMenu commands={commands()} onClose={() => setOpen(undefined)} />}
    {open?.kind === "usage" && <Dashboard state={state} agent={agent} chatId={chatId} reload={reload} onChat={(c) => { setOpen(undefined); setAgentId(c.agentId); pickChat(c.id); }} onCompact={() => { setOpen(undefined); if (chatId) compactChat(chatId).then(reload).catch(fail); }} onSettings={setSaver} onClose={() => setOpen(undefined)} />}
    {open?.kind === "import" && agent && <ImportPanel state={state} files={open.files} agentId={agent.id} onClose={() => setOpen(undefined)} onDone={imported} />}
    {open?.kind === "settings" && <Settings state={state} agentTheme={agent?.theme ?? ""} dark={dark} start={open.tab} motion={motion} reload={reload} onAppearance={setLook} onTheme={pickTheme} onTalk={setTalk} onPicture={() => setPicture(Date.now())} onClose={() => setOpen(undefined)} />}
    {open?.kind === "agent" && <AgentPanel key={open.agent?.id ?? "new"} state={state} agent={open.agent} onClose={() => setOpen(undefined)}
      onSaved={(a) => { setOpen(undefined); if (a.id !== agent?.id) pickAgent(a.id); reload().catch(fail); }}
      onDeleted={() => { setOpen(undefined); setAgentId(""); setChatId(undefined); reload().catch(fail); }} />}
  </>;
}

render(<App />, document.getElementById("app")!);
