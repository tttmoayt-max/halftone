import { useEffect, useState } from "preact/hooks";
import type { FoundServer, ServerInfo } from "../server/mcp.ts";
import { call } from "./api.ts";
import { UnitySection } from "./unity.tsx";

interface Overview { servers: ServerInfo[]; found: FoundServer[]; account: string[] }
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const ASKS: [ServerInfo["ask"], string][] = [["changes", "Before changes"], ["always", "Every time"], ["never", "Never"]];

/** MCP servers: bring them in from Claude, turn them on and off, and choose when they ask first. */
export function Connections({ reload }: { reload: () => Promise<void> }) {
  const [now, setNow] = useState<Overview>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const fail = (e: Error) => setProblem(e.message);
  const act = async (method: string, path: string, body?: unknown) => {
    setProblem(""); setBusy(true);
    try { setNow(await call<Overview>(method, path, body)); await reload(); } catch (e) { fail(e as Error); }
    setBusy(false);
  };
  const look = () => call<Overview>("GET", "servers").then(setNow, fail);
  useEffect(() => { void look(); }, []);
  const starting = now?.servers.some((s) => s.state === "starting");
  useEffect(() => { if (!starting) return; const t = setInterval(look, 1000); return () => clearInterval(t); }, [starting]);

  return <>
    <section>
      <p class="hint">MCP servers let your agents use other apps, like the ones you connected to Claude. Each agent can use them unless you turn off Connected apps under Customize.</p>
      {problem && <p class="error" role="alert">{problem}</p>}
      {!now && !problem && <p class="hint">Looking on this computer…</p>}
      {now?.servers.map((s) => {
        const at = `servers/${encodeURIComponent(s.name)}`;
        return (
          <div class={`server ${s.state}`} key={s.name}>
            <label class="check"><input type="checkbox" checked={s.on} disabled={busy} onChange={(e) => act("PUT", at, { on: e.currentTarget.checked })} />
              <span><b>{s.name}</b><small>From {s.from}. {s.state === "ready" ? `Connected, ${s.tools.length} ${s.tools.length === 1 ? "tool" : "tools"}.` : s.state === "starting" ? "Connecting. The first time can take a minute." : s.state === "off" ? "Off." : ""}</small></span></label>
            {s.problem && <p class="error">{s.problem} <button type="button" class="link" disabled={busy} onClick={() => act("POST", `${at}/retry`)}>Try again</button></p>}
            {s.on && <label class="field">Ask me first
              <select value={s.ask} disabled={busy} onChange={(e) => act("PUT", at, { ask: e.currentTarget.value })}>{ASKS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>}
            {s.on && s.ask === "never" && <p class="hint">Your agents can now do anything {s.name} allows without asking you.</p>}
            {s.tools.length > 0 && <details><summary>See its tools</summary><p class="hint">{s.tools.map((t) => t.replace(/[_-]/g, " ")).join(", ")}</p></details>}
            <div><button type="button" class="link" disabled={busy} onClick={() => act("DELETE", at)}>Remove from Halftone</button></div>
          </div>
        );
      })}
      {now && now.servers.length > 0 && <p class="hint">Before changes: each server says which of its tools only look at things, and those run without asking.</p>}
    </section>
    <UnitySection onChange={() => { void look(); void reload(); }} />
    {now && <section>
      <h3>Found on this computer</h3>
      {now.found.length ? <>
        <ul class="notes">{now.found.map((f) => (
          <li key={f.name}><span><b>{f.name}</b><br /><small>From {f.from}, uses {f.runs}</small></span>
            {now.found.length > 1 && <button type="button" class="link" disabled={busy} onClick={() => act("POST", "servers", { names: [f.name] })}>Add</button>}</li>
        ))}</ul>
        <div><button type="button" class="solid" disabled={busy} onClick={() => act("POST", "servers", { names: now.found.map((f) => f.name) })}>{now.found.length === 1 ? `Add ${now.found[0].name}` : `Add all ${now.found.length}`}</button></div>
        <p class="hint">Adding one copies its settings from Claude and lets Halftone start it on this computer. Only add ones you trust.</p>
      </> : <p class="hint">{now.servers.length ? "Everything set up in Claude Code and Claude Desktop is already here." : "No MCP servers are set up in Claude Code or Claude Desktop on this computer."}</p>}
      {now.account.length > 0 && <p class="hint">{list(now.account)} {now.account.length === 1 ? "is" : "are"} connected to your Claude account, not this computer. Only Claude's own apps can use {now.account.length === 1 ? "it" : "them"}, so {now.account.length === 1 ? "it" : "they"} can't be added here.</p>}
    </section>}
  </>;
}
