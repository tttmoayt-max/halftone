import { useEffect, useRef, useState } from "preact/hooks";
import type { ServerInfo } from "../server/mcp.ts";
import type { Backup } from "../server/unity-project.ts";
import type { UnityProject, UnityState } from "../server/unity.ts";
import { call } from "./api.ts";

type Unity = UnityState & { added?: string };

/** Which projects are open in Unity. Looks when you come back to Halftone, and often while one is connecting. */
function useUnity(onChange: () => void) {
  const [unity, setUnity] = useState<Unity>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const look = () => call<Unity>("GET", "unity").then(setUnity, () => {});
  const act = async (method: string, body: object) => {
    setProblem(""); setBusy(true);
    try { setUnity(await call<Unity>(method, "unity", body)); onChange(); } catch (e) { setProblem((e as Error).message); }
    setBusy(false);
  };
  const connecting = !!unity?.projects.some((p) => p.state === "connecting"), worth = !unity || unity.installed;
  useEffect(() => { void look(); }, []);
  useEffect(() => {
    if (!worth) return;
    const t = setInterval(() => { if (connecting || !document.hidden) void look(); }, connecting ? 1500 : 20_000);
    addEventListener("focus", look);
    return () => { clearInterval(t); removeEventListener("focus", look); };
  }, [connecting, worth]);
  return { unity, problem, busy, connect: (p: UnityProject, ask: ServerInfo["ask"] = "changes") => act("POST", { path: p.path, ask }), cancel: (p: UnityProject) => act("DELETE", { path: p.path }) };
}

const going = (p: UnityProject) => p.step === "installing" ? `${p.name}: Unity is downloading the connector.`
  : p.step === "waiting" ? `Click the Unity window once, so ${p.name} notices Halftone.${p.slow ? " If it's playing your game, stop it. If its Console shows red errors, those need fixing first." : ""}`
    : `Connecting to ${p.name}. Unity is restarting its scripts, which can take a minute.`;

/** The copies Halftone made before changing a project, and a way back to each. */
function BackupList({ p }: { p: UnityProject }) {
  const [all, setAll] = useState<Backup[]>();
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const look = () => call<Backup[]>("POST", "unity/backups", { path: p.path }).then(setAll, (e) => setSaid(e.message));
  const restore = async (b: Backup) => {
    if (!confirm(`Put ${p.name} back to how it was at ${new Date(b.at).toLocaleString()}? Everything changed since then is undone, including your own work. Halftone makes a backup before it starts.`)) return;
    setBusy(true); setSaid("Putting it back…");
    try { const r = await call<{ changed: number }>("POST", "unity/restore", { path: p.path, backup: b.id }); setSaid(`Done. ${r.changed} ${r.changed === 1 ? "file" : "files"} put back.`); await look(); } catch (e) { setSaid((e as Error).message); }
    setBusy(false);
  };
  return (
    <details onToggle={(e) => { if (e.currentTarget.open) void look(); }}>
      <summary>Backups of {p.name}</summary>
      {said && <p role="status">{said}</p>}
      {all && !all.length && <p class="hint">None yet. Halftone makes one before an agent's first change in each answer.</p>}
      {all && all.length > 0 && <ul class="notes">{all.map((b) => <li key={b.id}><span>{new Date(b.at).toLocaleString()}{b.version ? <small> version {b.version}</small> : null}</span><button type="button" class="link" disabled={busy} onClick={() => restore(b)}>Put back</button></li>)}</ul>}
    </details>
  );
}

/** In Settings: every open project, and how to connect it. */
export function UnitySection({ onChange }: { onChange: () => void }) {
  const u = useUnity(onChange);
  const [ask, setAsk] = useState<ServerInfo["ask"]>("changes");
  if (!u.unity?.installed && !u.unity?.added) return null;
  const { projects, uv, added } = u.unity;
  return (
    <section>
      <h3>Unity</h3>
      <p>Agents can edit the map, write scripts and build the game in the Unity project you have open.</p>
      {u.problem && <p class="error" role="alert">{u.problem}</p>}
      {!uv ? <p>First install uv, a small free program that starts the connector. In a terminal, run <code>winget install astral-sh.uv</code>, then restart Halftone.</p>
        : !projects.length ? <p role="status">No project is open. Open yours from Unity Hub and it shows up here.</p> : <>
          {!added && <label class="field">Ask me first<select value={ask} onChange={(e) => setAsk(e.currentTarget.value as ServerInfo["ask"])}><option value="changes">Before changes</option><option value="never">Never, just build</option></select></label>}
          {projects.map((p) => (
            <div class="unity-project" key={p.path} role="status">
              {p.state === "connected" ? <><p><b>Connected to {p.name}.</b> Ask an agent to change the map, write scripts, build the game, or update your project.</p><BackupList p={p} /></>
                : p.state === "connecting" ? <p>{going(p)} {p.step === "waiting" && <button type="button" class="link" disabled={u.busy} onClick={() => u.cancel(p)}>Cancel</button>}</p>
                  : <><button type="button" class="solid" disabled={u.busy} onClick={() => u.connect(p, ask)}>Connect {p.name}</button>{p.problem && <p class="error">{p.problem}</p>}</>}
            </div>
          ))}
          {projects.some((p) => p.state === "open") && <p class="hint">This downloads MCP for Unity, a free open source connector, and adds it to your project if it isn't there. A small Halftone script turns it on and then deletes itself.</p>}
        </>}
    </section>
  );
}

const HIDDEN = "halftone-unity-hidden";
const hiddenNow = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN) ?? "[]"); } catch { return []; } };

/** In a chat: offers to connect a project that's open in Unity, and says when it has worked. */
export function UnityBar({ onChange }: { onChange: () => void }) {
  const u = useUnity(onChange);
  const [hidden, setHidden] = useState(hiddenNow);
  const [done, setDone] = useState("");
  const was = useRef<string[]>([]);
  const projects = u.unity?.uv ? u.unity.projects : [];
  const connecting = projects.filter((p) => p.state === "connecting").map((p) => p.path).join("\n");
  const joined = projects.find((p) => p.state === "connected" && was.current.includes(p.path));
  useEffect(() => {
    if (joined) setDone(joined.name);
    was.current = connecting ? connecting.split("\n") : [];
  }, [connecting, joined?.path]);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(""), 15_000); return () => clearTimeout(t); }, [done]);
  const hide = (p: UnityProject) => { const all = [...hidden, p.path]; setHidden(all); try { localStorage.setItem(HIDDEN, JSON.stringify(all)); } catch { /* it just comes back next time */ } };
  const p = projects.find((x) => x.state === "connecting") ?? projects.find((x) => x.state === "open" && !hidden.includes(x.path));
  if (!p && !done) return null;
  return (
    <div class="unity-bar" role="status">
      {!p ? <span><b>Connected to {done}.</b> Ask for a change, or ask what's in your open scene.</span>
        : p.state === "connecting" ? <><span>{going(p)}</span>{p.step === "waiting" && <button type="button" class="link" disabled={u.busy} onClick={() => u.cancel(p)}>Cancel</button>}</>
          : <><span>{u.problem || p.problem || <><b>{p.name}</b> is open in Unity.</>}</span>
            <button type="button" class="solid" disabled={u.busy} onClick={() => u.connect(p)}>{p.problem ? "Try again" : "Connect"}</button>
            <button type="button" class="link" onClick={() => hide(p)}>Not now</button></>}
    </div>
  );
}
