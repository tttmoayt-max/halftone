import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { contrast, DEFAULT_APPEARANCE, OPTIONS, resolveLook, saveLook, SCENES, THEMES, wear, type Appearance, type SceneId } from "../shared/look.ts";
import { call, type Agent, type AppState, type Note, type Prompt } from "./api.ts";
import { Check, Choice, Range } from "./fields.tsx";
import { STYLES, type Profile } from "../shared/profile.ts";
import { fileName, readUpload, saveFile, shrink } from "./files.ts";
import { chime, Emblem, skipCss, ThemeCard } from "./look.tsx";
import { Connections } from "./servers.tsx";
import { VoiceTab } from "./talk.tsx";
import { TEMPLATES } from "./templates.ts";
import type { Talk } from "../shared/talk.ts";

export function Panel(p: { title: string; onClose: () => void; children: ComponentChildren; class?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  // Not the dialog's own close event: it can arrive late and shut the panel opened after this one.
  return (
    <dialog ref={ref} class={`panel ${p.class ?? ""}`} aria-label={p.title}
      onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); p.onClose(); } }}
      onClick={(e) => { if (e.target === e.currentTarget && e.offsetX < 0) p.onClose(); }}>
      <header><h2>{p.title}</h2><button onClick={p.onClose}>Close</button></header>
      {p.children}
    </dialog>
  );
}

const pickFile = (accept: string) => new Promise<File | undefined>((done) => {
  const i = document.createElement("input");
  i.type = "file"; i.accept = accept;
  i.onchange = () => done(i.files?.[0]);
  i.oncancel = () => done(undefined);
  i.click();
});

const NAMES: Record<string, string> = {
  home: "Home", soft: "Soft", modern: "Modern", book: "Book",
  classic: "Side panel", top: "Top bar", dock: "Bottom dock", focus: "Slim rail", flat: "Clean", hud: "Spaceship", neon: "Neon", window: "Old computer", sketch: "Hand drawn", raised: "Soft 3D",
  blocks: "Filled", outline: "Outlined", hudmessages: "Spaceship", sound: "Sound ring", core: "Rune core", none: "None", same: "Same as text", future: "Futuristic", console: "Console", fantasy: "Fantasy",
};
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
/** Every value of one option, with friendly names. */
const all = <K extends keyof typeof OPTIONS>(k: K) => OPTIONS[k].map((v) => [v, NAMES[v] ?? cap(v)]) as [Appearance[K], string][];

export type Tab = "you" | "voice" | "servers" | "look" | "motion" | "layout" | "text" | "agent" | "prompts" | "key" | "css";
const TABS: [Tab, string][] = [["you", "You"], ["look", "Theme"], ["layout", "Shape"], ["agent", "Emblem"], ["text", "Text"], ["motion", "Effects"], ["voice", "Voice"], ["servers", "Connections"], ["prompts", "Prompts"], ["key", "API key"], ["css", "Advanced"]];

export function Settings(p: {
  state: AppState; agentTheme: string; dark: boolean; motion: string; start?: Tab; onTheme: (id: string) => void; reload: () => Promise<void>;
  onAppearance: (a: Appearance, note?: string) => void; onPicture: () => void; onArrange: () => void; onTalk: (t: Talk) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(p.start ?? (p.state.key.saved ? "look" : "key"));
  const [problem, setProblem] = useState("");
  const a = p.state.appearance;
  const look = (change: Partial<Appearance>) => { setProblem(""); p.onAppearance({ ...a, ...change }); };
  const fail = (e: Error) => setProblem(e.message);
  return (
    <Panel title="Settings" class="settings" onClose={p.onClose}>
      <div class="tabs" role="tablist">{TABS.map(([id, name]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setProblem(""); }}>{name}</button>)}</div>
      {problem && <p class="error banner" role="alert">{problem}</p>}
      <div class="tab-body" key={tab}>
        {tab === "you" && <You profile={p.state.profile} reload={p.reload} fail={fail} />}
        {tab === "look" && <ThemeTab {...p} a={a} look={look} fail={fail} />}
        {tab === "motion" && <section>
          <Choice label="Movement" value={a.motion} options={[["auto", "Match computer"], ["full", "Full"], ["calm", "Calm"], ["off", "Off"]]} onChange={(motion) => look({ motion })} />
          <p class="hint">Off also saves battery. Match computer turns animation off if your computer is set to reduce motion, except the small spinner while an agent works.</p>
          <Choice label="How messages arrive" value={a.entrance} options={[["rise", "Rise"], ["fade", "Fade"], ["pop", "Pop"], ["slide", "Slide"], ["none", "Just appear"]]} onChange={(entrance) => look({ entrance })} />
          <Choice label="What you see while an agent works" value={a.steps} options={[["tasks", "Task list"], ["line", "One line"], ["all", "Every step"]]} onChange={(steps) => look({ steps })} />
          <p class="hint">You're always asked before anything that needs your OK. Every step also shows its thinking and each tool it uses, in old chats too.</p>
          {a.steps !== "tasks" && <Choice label="Working animation" value={a.working} options={[["dots", "Dots"], ["wave", "Wave"], ["orbit", "Orbit"], ["bar", "Bar"], ["pulse", "Pulse"], ["emblem", "Emblem"]]} onChange={(working) => look({ working })} />}
          {a.steps !== "tasks" && a.working !== "emblem" && <div class="try"><span class={`working ${a.working}`}><i /><i /><i /><i /><i /></span></div>}
          <Choice label="Pointer trail" value={a.cursor} options={all("cursor")} onChange={(cursor) => look({ cursor })} />
          <Check label="Sounds" hint="A soft chime when an answer is ready or the agent needs your approval." checked={a.sounds} onChange={(sounds) => { look({ sounds }); if (sounds) chime("done"); }} />
        </section>}
        {tab === "layout" && <section>
          <div class="arrange-offer"><div><b>Arrange the screen</b><p class="hint">Drag the list, title bar, conversation, message box, token bar and artifacts anywhere, and change their sizes.</p></div><button class="solid" onClick={p.onArrange}>Arrange</button></div>
          <Choice label="Layout" value={a.layout} options={all("layout")} onChange={(layout) => look({ layout })} />
          <Choice label="Frames and buttons" value={a.frame} options={all("frame")} onChange={(frame) => look({ frame })} />
          <Choice label="Messages" value={a.messages} options={all("messages").map(([v, n]) => [v, v === "comic" ? "Comic balloons" : v === "bubbles" ? "Chat bubbles" : v === "letter" ? "Letters" : n])} onChange={(messages) => look({ messages })} />
          <Choice label="Message box" value={a.composer} options={[["card", "Card with buttons inside"], ["bar", "One line with buttons beside it"]]} onChange={(composer) => look({ composer })} />
          <Choice label="Buttons under messages" value={a.actions} options={[["icons", "Icons"], ["words", "Words"]]} onChange={(actions) => look({ actions })} />
          <Choice label="Corners" value={a.corners} options={all("corners")} onChange={(corners) => look({ corners })} />
          <Choice label="Spacing" value={a.spacing} options={all("spacing")} onChange={(spacing) => look({ spacing })} />
          <Choice label="Chat width" value={a.width} options={all("width")} onChange={(width) => look({ width })} />
          <Choice label="Agent list" value={a.sidebar} options={[["left", "Left side"], ["right", "Right side"]]} onChange={(sidebar) => look({ sidebar })} />
          <p class="hint">Some frames, such as Old computer, always use their own corners. The agent list's side applies to the side panel, floating and slim rail layouts.</p>
        </section>}
        {tab === "agent" && <section>
          <p class="hint">The animated figure that stands for your agents. It speeds up while an agent works.</p>
          <div class="emblems">{OPTIONS.emblem.map((k) => (
            <button key={k} type="button" aria-pressed={a.emblem === k} onClick={() => look({ emblem: k })}><Emblem kind={k} look={resolveLook(a, p.dark)} size={76} motion={p.motion} />{NAMES[k] ?? cap(k)}</button>
          ))}</div>
        </section>}
        {tab === "text" && <section>
          <Choice label="Font" value={a.font} options={all("font")} onChange={(font) => look({ font })} />
          <Choice label="Title font" value={a.titleFont} options={all("titleFont")} onChange={(titleFont) => look({ titleFont })} />
          <Choice label="Answer font" value={a.answerFont} options={all("answerFont")} onChange={(answerFont) => look({ answerFont })} />
          <Choice label="Title effect" value={a.titles} options={all("titles").map(([v, n]) => [v, v === "outline" ? "Pop-out" : n])} onChange={(titles) => look({ titles })} />
          <Range label="Text size" min={13} max={22} value={a.textSize} onChange={(textSize) => look({ textSize })} />
        </section>}
        {tab === "voice" && <VoiceTab talk={p.state.talk} canSpeak={p.state.canSpeak} onTalk={p.onTalk} />}
        {tab === "servers" && <Connections reload={p.reload} />}
        {tab === "prompts" && <Prompts prompts={p.state.prompts} reload={p.reload} fail={fail} />}
        {tab === "key" && <KeyTab state={p.state} reload={p.reload} fail={fail} />}
        {tab === "css" && <Advanced a={a} look={look} problems={p.state.problems} fail={fail} />}
      </div>
    </Panel>
  );
}

function ThemeTab(p: { a: Appearance; look: (c: Partial<Appearance>) => void; onAppearance: (a: Appearance, note?: string) => void; onTheme: (id: string) => void; agentTheme: string; dark: boolean; onPicture: () => void; fail: (e: Error) => void }) {
  const { a, look } = p;
  const [name, setName] = useState("");
  const card = (id: string, label: string) => (
    <ThemeCard key={id} name={label} on={id.startsWith("mine-") ? a.wearing === id : !a.wearing && a.theme === id} a={wear(a, id)} dark={p.dark} onPick={() => p.onTheme(id)} />
  );
  const worn = a.mine.find((m) => m.id === a.wearing);
  const custom = (change: Partial<Appearance["custom"]>) => look({ custom: { ...a.custom, ...change } });
  const picture = async () => {
    const f = await pickFile("image/*");
    if (!f) return;
    await call("PUT", "background", { data: (await shrink(f, 2400)).data });
    p.onPicture();
    look({ scene: "picture" });
  };
  return <>
    <section>
      {p.agentTheme && <p class="notice">The agent you have open uses its own theme, so changes here show with your other agents.</p>}
      <Choice label="Color" value={a.color ? "color" : "gray"} options={[["color", "Full color"], ["gray", "Black and white"]]} onChange={(v) => look({ color: v === "color" })} />
      <div class="themes">
        {card("tide", "Tide, match computer")}
        {card("clay", "Clay, match computer")}
        {card("system", "Black or white, match computer")}
        {THEMES.map((t) => card(t.id, t.name))}
        {card("custom", "Your own colors")}
      </div>
    </section>
    <section>
      <h3>Your themes</h3>
      {a.mine.length > 0 && <div class="themes">{a.mine.map((m) => <div class="mine" key={m.id}>{card(m.id, m.name)}
        <button class="link" onClick={() => p.onAppearance({ ...a, wearing: a.wearing === m.id ? "" : a.wearing, mine: a.mine.filter((x) => x.id !== m.id) }, `Deleted ${m.name}.`)}>Delete</button></div>)}</div>}
      <form class="inline" onSubmit={(e) => { e.preventDefault(); p.onAppearance(saveLook(a, name)); setName(""); }}>
        <input value={name} maxLength={40} required placeholder="Name this look" aria-label="Theme name" onInput={(e) => setName(e.currentTarget.value)} />
        <button class="solid">Save as my theme</button>
      </form>
      {worn && <div><button onClick={() => p.onAppearance(saveLook(a, worn.name, worn.id))}>Save changes to {worn.name}</button></div>}
      <p class="hint">Change anything in these settings, then save it here: colors, shape, emblem, text, effects and CSS. Or ask any agent, for example “make this app look like a haunted pirate ship and save it”.</p>
    </section>
    {a.theme === "custom" && <section>
      <h3>Your own colors</h3>
      <div class="colors">{([["bg", "Background"], ["ink", "Text"], ["accent", "Highlight"]] as const).map(([k, name]) => (
        <label class="field" key={k}>{name}<input type="color" value={a.custom[k]} onInput={(e) => custom({ [k]: e.currentTarget.value })} /></label>
      ))}</div>
      {contrast(a.custom.bg, a.custom.ink) < 4.5 && <p class="error">This text will be hard to read. Pick colors that are further apart.</p>}
    </section>}
    <section>
      <label class="field">Background
        <select value={a.scene} onChange={(e) => { const v = e.currentTarget.value as Appearance["scene"]; if (v === "picture") picture().catch(p.fail); else look({ scene: v }); }}>
          <option value="theme">The theme's own</option>
          {(Object.keys(SCENES) as SceneId[]).map((k) => <option key={k} value={k}>{SCENES[k]}</option>)}
          <option value="picture">Your own picture</option>
        </select></label>
      {a.scene === "picture" && <div class="actions"><button onClick={() => picture().catch(p.fail)}>Change picture</button>
        <button onClick={() => { look({ scene: "theme" }); call("DELETE", "background").catch(p.fail); }}>Remove picture</button></div>}
      <Range label="Background strength" min={0} max={100} value={a.sceneStrength} onChange={(sceneStrength) => look({ sceneStrength })} />
      <p class="hint">Any background works with any theme. Moving ones speed up while an agent is working.</p>
    </section>
  </>;
}

/** Who the person is, and their writing styles. */
function You(p: { profile: Profile; reload: () => Promise<void>; fail: (e: Error) => void }) {
  const [name, setName] = useState(p.profile.name), [about, setAbout] = useState(p.profile.about), [saved, setSaved] = useState(false);
  const [style, setStyle] = useState({ name: "", text: "" });
  const save = (change: Partial<Profile>) => call("PUT", "profile", { ...p.profile, ...change }).then(p.reload);
  return <>
    <section><form class="stack" onSubmit={(e) => { e.preventDefault(); save({ name, about }).then(() => { setSaved(true); setTimeout(() => setSaved(false), 2000); }, p.fail); }}>
      <label class="field">What should agents call you?<input value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} /></label>
      <label class="field">What should every agent know or do?
        <textarea rows={6} value={about} placeholder="For example: I make a game in Unity. I'm not a programmer, so explain things in plain words." onInput={(e) => setAbout(e.currentTarget.value)} /></label>
      <div><button class="solid" disabled={name === p.profile.name && about === p.profile.about}>{saved ? "Saved" : "Save"}</button></div>
      <p class="hint">This is sent to Claude with every message, in all chats with all agents.</p>
    </form></section>
    <section>
      <Check label="Name new chats automatically" hint="Asks Claude Haiku for a short title. It costs a tiny fraction of a cent for each new chat." checked={p.profile.titles} onChange={(titles) => { save({ titles }).catch(p.fail); }} />
    </section>
    <section>
      <h3>Writing styles</h3>
      <p class="hint">Pick one for a chat with the + button in the message box. {STYLES.map((s) => s.name).join(", ")} come with the app.</p>
      {p.profile.styles.length > 0 && <ul class="notes">{p.profile.styles.map((s) => <li key={s.id}><span><b>{s.name}</b><br />{s.text.slice(0, 140)}{s.text.length > 140 ? "…" : ""}</span>
        <button class="link" onClick={() => save({ styles: p.profile.styles.filter((x) => x.id !== s.id) }).catch(p.fail)}>Delete</button></li>)}</ul>}
      <form class="stack" onSubmit={(e) => { e.preventDefault(); save({ styles: [...p.profile.styles, { id: `my-${crypto.randomUUID()}`, ...style }] }).then(() => setStyle({ name: "", text: "" }), p.fail); }}>
        <label class="field">Name<input value={style.name} maxLength={40} required onInput={(e) => setStyle({ ...style, name: e.currentTarget.value })} /></label>
        <label class="field">How should it write?<textarea rows={3} value={style.text} maxLength={5000} required placeholder="Like a friendly pirate, in short sentences" onInput={(e) => setStyle({ ...style, text: e.currentTarget.value })} /></label>
        <div><button class="solid">Add style</button></div>
      </form>
    </section>
  </>;
}

/** The files an agent always has at hand. */
function Knowledge({ agentId }: { agentId: string }) {
  const [files, setFiles] = useState<{ id: string; name: string; size: number }[]>([]);
  const [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  const load = () => call<typeof files>("GET", `agents/${agentId}/files`).then(setFiles);
  useEffect(() => { load().catch((e) => setProblem(e.message)); }, [agentId]);
  const add = async (list: File[]) => {
    setProblem(""); setBusy(true);
    try { for (const f of list) { const { name, type, data } = await readUpload(f); await call("POST", `agents/${agentId}/files`, { name, type, data }); } } catch (e) { setProblem((e as Error).message); }
    await load().catch(() => {});
    setBusy(false);
  };
  return (
    <section>
      <h3>Files it always has</h3>
      <p class="hint">Pictures, PDFs and text files that every chat with this agent can use. They're sent with each message, so big ones cost more.</p>
      {files.length > 0 && <ul class="notes">{files.map((f) => <li key={f.id}><span>{f.name} <small>{f.size < 1e6 ? `${Math.max(1, Math.round(f.size / 1000))} KB` : `${(f.size / 1e6).toFixed(1)} MB`}</small></span>
        <button type="button" class="link" onClick={() => call("DELETE", `agents/${agentId}/files/${f.id}`).then(load).catch((e) => setProblem(e.message))}>Remove</button></li>)}</ul>}
      <div><label class="file-button"><input type="file" multiple disabled={busy} onChange={(e) => { void add([...(e.currentTarget.files ?? [])]); e.currentTarget.value = ""; }} />{busy ? "Adding" : "Add files"}</label></div>
      {problem && <p class="error" role="alert">{problem}</p>}
    </section>
  );
}

function KeyTab(p: { state: AppState; reload: () => Promise<void>; fail: (e: Error) => void }) {
  const { key } = p.state;
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    try { await call("PUT", "key", { key: draft }); setDraft(""); await p.reload(); }
    catch (err) { p.fail(err as Error); }
    setBusy(false);
  };
  return (
    <section>
      <h3>Claude API key</h3>
      {key.saved && <p>Connected with the key ending in <b>{key.end}</b>. <button class="link" onClick={() => call("DELETE", "key").then(p.reload).catch(p.fail)}>Remove key</button></p>}
      <form class="inline" onSubmit={save}>
        <input type="password" autoComplete="off" spellcheck={false} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} placeholder="sk-ant-..." aria-label={key.saved ? "New API key" : "API key"} />
        <button class="solid" disabled={busy || !draft.trim()}>{busy ? "Checking" : key.saved ? "Replace key" : "Connect key"}</button>
      </form>
      <p class="hint">Create a key in the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">Claude Console</a>. Anthropic bills what your agents use to that key. It is saved on this computer in {p.state.dataDir} and is only sent to Anthropic.</p>
    </section>
  );
}

function Prompts(p: { prompts: Prompt[]; reload: () => Promise<void>; fail: (e: Error) => void }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const save = (prompts: { name: string; text: string }[]) => call("PUT", "prompts", { prompts }).then(p.reload);
  return <>
    <section>
      <p class="hint">Save messages you send often. In any chat, type / to find and use one.</p>
      <ul class="notes">{p.prompts.map((x) => (
        <li key={x.id}><span><b>{x.name}</b><br />{x.text.slice(0, 140)}{x.text.length > 140 ? "…" : ""}</span>
          <button class="link" onClick={() => save(p.prompts.filter((y) => y.id !== x.id)).catch(p.fail)}>Delete</button></li>
      ))}</ul>
    </section>
    <section><form class="stack" onSubmit={(e) => { e.preventDefault(); save([...p.prompts, { name, text }]).then(() => { setName(""); setText(""); }, p.fail); }}>
      <label class="field">Name<input value={name} maxLength={60} required onInput={(e) => setName(e.currentTarget.value)} /></label>
      <label class="field">Message<textarea rows={4} value={text} required onInput={(e) => setText(e.currentTarget.value)} /></label>
      <div><button class="solid">Save prompt</button></div>
    </form></section>
  </>;
}

function Advanced(p: { a: Appearance; look: (c: Partial<Appearance>) => void; problems: string[]; fail: (e: Error) => void }) {
  const [css, setCss] = useState(p.a.css);
  const load = async () => {
    const f = await pickFile(".json,application/json");
    if (!f) return;
    const data = await f.text().then(JSON.parse).catch(() => null);
    if (data?.halftoneLook !== 1 || !data.look) throw new Error("That file isn't a Halftone look.");
    // Never someone else's CSS: it could hide or fake parts of the app, like approvals.
    p.look({ ...data.look, css: p.a.css, mine: p.a.mine, wearing: "", ...(data.look.scene === "picture" ? { scene: "theme" } : {}) });
  };
  return <>
    <section>
      <h3>Share your look</h3>
      <div class="actions">
        <button onClick={() => { const { css: _, mine: _m, wearing: _w, ...look } = p.a; saveFile("my-look.halftone-look.json", JSON.stringify({ halftoneLook: 1, look }, null, 2)); }}>Export look</button>
        <button onClick={() => load().catch(p.fail)}>Import look</button>
        <button onClick={() => { p.look({ ...DEFAULT_APPEARANCE, mine: p.a.mine }); setCss(""); }}>Reset look</button>
      </div>
      <p class="hint">Your own picture and CSS are left out of the file.</p>
    </section>
    <section>
      <h3>Custom CSS</h3>
      <textarea class="mono" rows={9} spellcheck={false} value={css} aria-label="Custom CSS" placeholder={".user { transform: rotate(-1deg); }"} onInput={(e) => setCss(e.currentTarget.value)} />
      <div><button class="solid" disabled={css === p.a.css} onClick={() => p.look({ css })}>Apply CSS</button></div>
      <p class="hint">{skipCss ? "Custom CSS is off for now. Restart Halftone to turn it back on." : "desktop" in document.documentElement.dataset ? "If something goes wrong, press Ctrl+Shift+U to turn this off." : "If something goes wrong, open Halftone with ?plain at the end of the address to turn this off."}</p>
    </section>
    {p.problems.length > 0 && <section><h3>Tools that didn't load</h3>{p.problems.map((x) => <p class="error" key={x}>{x}</p>)}</section>}
  </>;
}

const EFFORT_NAMES: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Very high", max: "Maximum" };
export type AgentDraft = Omit<Agent, "id" | "createdAt">;
export const newAgent = (model: string): AgentDraft => ({
  name: "", icon: "●", instructions: "", model, effort: "medium", tone: "natural", length: "natural", starters: [], theme: "", folder: "", customTools: [],
  tools: { webSearch: true, webFetch: true, notes: true, files: false, code: false, look: true, servers: true, artifacts: true, tasks: true },
});

export function AgentPanel(p: { state: AppState; agent?: Agent; onSaved: (a: Agent) => void; onDeleted: () => void; onClose: () => void }) {
  const [d, setDraft] = useState<AgentDraft>(p.agent ?? newAgent(p.state.models[0].id));
  const [notes, setNotes] = useState<Note[]>([]);
  const [problem, setProblem] = useState("");
  const [sure, setSure] = useState(false);
  const id = p.agent?.id;
  const set = (change: Partial<AgentDraft>) => setDraft((now) => ({ ...now, ...change }));
  const tool = (change: Partial<Agent["tools"]>) => setDraft((now) => ({ ...now, tools: { ...now.tools, ...change } }));
  const fail = (e: Error) => setProblem(e.message);
  useEffect(() => { if (id) call<Note[]>("GET", `agents/${id}/notes`).then(setNotes, fail); }, [id]);

  const save = (e: Event) => {
    e.preventDefault();
    if (d.tools.files && !d.folder.trim()) return setProblem("Choose a folder for the file tools, or turn Files off.");
    call<Agent>(id ? "PUT" : "POST", id ? `agents/${id}` : "agents", d).then(p.onSaved, fail);
  };
  const download = async () => saveFile(`${fileName(d.name)}.halftone.json`, JSON.stringify(await call("GET", `agents/${id}/export`), null, 2));

  return (
    <Panel title={p.agent ? `Customize ${p.agent.name}` : "New agent"} onClose={p.onClose}>
      <form onSubmit={save}>
        {!p.agent && <section>
          <h3>Start from an idea</h3>
          <div class="templates">{TEMPLATES.map(({ about, ...t }) => (
            <button type="button" key={t.name} aria-pressed={d.name === t.name} onClick={() => setDraft({ ...newAgent(d.model), ...t })}><span class="icon">{t.icon}</span><b>{t.name}</b><small>{about}</small></button>
          ))}</div>
        </section>}
        <section>
          <div class="pair">
            <label class="field small">Icon<input value={d.icon} maxLength={16} onInput={(e) => set({ icon: e.currentTarget.value })} /></label>
            <label class="field">Name<input value={d.name} maxLength={60} required onInput={(e) => set({ name: e.currentTarget.value })} /></label>
          </div>
          <label class="field">Personality and instructions
            <textarea rows={7} value={d.instructions} placeholder="Who is this agent, how should it talk, and what should it always or never do?" onInput={(e) => set({ instructions: e.currentTarget.value })} /></label>
          <Choice label="Tone" value={d.tone} options={p.state.tones.map((t) => [t, cap(t)])} onChange={(tone) => set({ tone })} />
          <Choice label="Answer length" value={d.length} options={p.state.lengths.map((t) => [t, cap(t)])} onChange={(length) => set({ length })} />
          <label class="field">Conversation starters
            <textarea rows={3} value={d.starters.join("\n")} placeholder="One per line. They show as buttons in a new chat." onInput={(e) => set({ starters: e.currentTarget.value.split("\n") })} /></label>
          <label class="field">Theme for this agent
            <select value={d.theme} onChange={(e) => set({ theme: e.currentTarget.value })}>
              <option value="">Same as the app</option>
              <option value="tide">Tide, match computer</option>
              <option value="clay">Clay, match computer</option>
              {p.state.appearance.mine.map((t) => <option key={t.id} value={t.id}>{t.name} (yours)</option>)}
              {THEMES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              <option value="custom">Your own colors</option>
            </select></label>
        </section>
        <section>
          <h3>Thinking</h3>
          <label class="field">Claude model
            <select value={d.model} onChange={(e) => set({ model: e.currentTarget.value })}>
              {p.state.models.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.note.toLowerCase()})</option>)}
            </select></label>
          <Choice label="How hard it thinks" value={d.effort} options={p.state.efforts.map((e) => [e, EFFORT_NAMES[e]])} onChange={(effort) => set({ effort })} />
          <p class="hint">Harder thinking is slower and costs more.</p>
        </section>
        <section>
          <h3>Tools</h3>
          <Check label="Web search" hint="Anthropic charges a small fee for each search." checked={d.tools.webSearch} onChange={(webSearch) => tool({ webSearch })} />
          <Check label="Read web pages" hint="Opens links that come up in the chat." checked={d.tools.webFetch} onChange={(webFetch) => tool({ webFetch })} />
          <Check label="Run code" hint="For math and data. Runs on Anthropic's computers, not yours, and may cost extra." checked={d.tools.code} onChange={(code) => tool({ code })} />
          <Check label="Notes" hint="Remembers things between chats." checked={d.tools.notes} onChange={(n) => tool({ notes: n })} />
          <Check label="Task list" hint="Shows a short list of what it's doing while it works on bigger requests." checked={d.tools.tasks} onChange={(tasks) => tool({ tasks })} />
          <Check label="Artifacts" hint="Makes pages, games, drawings and documents that open beside the chat." checked={d.tools.artifacts} onChange={(artifacts) => tool({ artifacts })} />
          <Check label="Restyle the app" hint="Can change the theme when you ask. Asks you before writing CSS." checked={d.tools.look} onChange={(on) => tool({ look: on })} />
          <Check label="Files" hint="Reads one folder. Asks you before changing any file." checked={d.tools.files} onChange={(files) => tool({ files })} />
          {d.tools.files && <label class="field">Folder<input value={d.folder} placeholder="C:\Users\you\Documents\Agent or /home/you/agent" spellcheck={false} onInput={(e) => set({ folder: e.currentTarget.value })} /></label>}
          <Check label="Connected apps" hint={p.state.servers.length ? `Uses your MCP servers: ${p.state.servers.join(", ")}.` : "Uses your MCP servers. Add them in Settings, Connections."} checked={d.tools.servers} onChange={(servers) => tool({ servers })} />
          {p.state.customTools.map((t) => (
            <Check key={t.name} label={t.name.replace(/[_-]/g, " ")} hint={`${t.description}${t.asks ? " Asks you first." : ""}`} checked={d.customTools.includes(t.name)}
              onChange={(on) => setDraft((now) => ({ ...now, customTools: [...now.customTools.filter((n) => n !== t.name), ...(on ? [t.name] : [])] }))} />
          ))}
        </section>
        {id && <Knowledge agentId={id} />}
        {notes.length > 0 && (
          <section><h3>Saved notes</h3>
            <ul class="notes">{notes.map((n) => (
              <li key={n.id}><span>{n.text}</span><button type="button" class="link" onClick={() => call("DELETE", `agents/${id}/notes/${n.id}`).then(() => setNotes((all) => all.filter((x) => x.id !== n.id)), fail)}>Delete note</button></li>
            ))}</ul>
          </section>
        )}
        <footer>
          {problem && <p class="error" role="alert">{problem}</p>}
          {sure ? (
            <div class="actions"><span>Delete this agent, its chats and its notes for good?</span>
              <button type="button" class="solid" onClick={() => call("DELETE", `agents/${id}`).then(p.onDeleted, fail)}>Delete agent</button>
              <button type="button" onClick={() => setSure(false)}>Keep</button></div>
          ) : (
            <div class="actions"><button class="solid">{p.agent ? "Save changes" : "Create agent"}</button>
              {p.agent && <button type="button" onClick={() => call<Agent>("POST", "agents", { ...d, name: `${d.name} copy` }).then(p.onSaved, fail)}>Duplicate</button>}
              {p.agent && <button type="button" onClick={() => download().catch(fail)}>Export</button>}
              {p.agent && <button type="button" onClick={() => setSure(true)}>Delete</button>}</div>
          )}
        </footer>
      </form>
    </Panel>
  );
}

export interface Command { name: string; group: string; run: () => void }
/** Ctrl+K: jump to anything by typing part of its name. */
export function QuickMenu(p: { commands: Command[]; onChat: (id: string) => Command | undefined; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  useEffect(() => { ref.current?.showModal(); }, []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const [said, setSaid] = useState<{ id: string; text: string }[]>([]);
  useEffect(() => {
    setSaid([]);
    if (query.trim().length < 3) return;
    let old = false;
    const t = setTimeout(() => call<typeof said>("POST", "search", { q: query }).then((r) => { if (!old) setSaid(r); }, () => {}), 250);
    return () => { old = true; clearTimeout(t); };
  }, [query]);
  const named: (Command & { text?: string })[] = p.commands.filter((c) => words.every((w) => `${c.group} ${c.name}`.toLowerCase().includes(w))).slice(0, 40);
  const found = [...named, ...said.flatMap((s) => { const c = p.onChat(s.id); return c ? [{ ...c, text: s.text }] : []; })];
  useEffect(() => { ref.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [at]);
  const run = (c?: Command) => { if (c) { p.onClose(); c.run(); } };
  return (
    <dialog ref={ref} class="quick" aria-label="Quick menu" onCancel={(e) => { e.preventDefault(); p.onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) p.onClose(); }}>
      <div>
        <input autofocus value={query} placeholder="Find a chat, agent, theme or action" aria-label="Find anything"
          onInput={(e) => { setQuery(e.currentTarget.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((n) => (n + (e.key === "ArrowDown" ? 1 : found.length - 1)) % Math.max(1, found.length)); }
            if (e.key === "Enter") { e.preventDefault(); run(found[at]); }
          }} />
        <div class="results" role="listbox">{found.map((c, i) => (
          <button key={`${c.group}${c.name}${i}`} role="option" aria-selected={i === at} tabIndex={-1} onPointerMove={() => setAt(i)} onClick={() => run(c)}><span class="name">{c.name}{c.text && <small class="said">{c.text}</small>}</span><small>{c.text ? "In a chat" : c.group}</small></button>
        ))}{!found.length && <p class="hint">Nothing matches.</p>}</div>
      </div>
    </dialog>
  );
}
