// The Context panel: what fills a chat, part by part.
import { useEffect, useState } from "preact/hooks";
import type { ContextItem, ContextView as View, PartKey } from "../server/context.ts";
import { call, type Agent, type SaverSettings } from "./api.ts";

const PARTS: Record<PartKey, [name: string, color: string]> = {
  messages: ["Messages", "#3b8eea"], files: ["Files and pictures", "#9a7be0"], results: ["Tool results", "#d8689f"], summary: ["Summary of earlier messages", "#6fb7d6"],
  servers: ["MCP tools", "#e2632e"], tools: ["System tools", "#1fa784"], own: ["Your own tools", "#a9b53c"], prompt: ["System prompt", "#d9940f"], guides: ["MCP server instructions", "#9b9b9b"],
};
const LATER = { servers: "MCP tools (looked up when needed)", notes: "Saved notes (read when needed)" };
const size = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K` : String(n));
const share = (n: number, of: number) => `${((100 * n) / of).toFixed(1)}%`;
const ago = (at: number) => {
  const m = Math.floor((Date.now() - at) / 60_000), [n, unit] = m < 60 ? [m, "minute"] : m < 1440 ? [Math.floor(m / 60), "hour"] : [Math.floor(m / 1440), "day"];
  return n < 1 ? "just now" : `${n} ${unit}${n === 1 ? "" : "s"} ago`;
};

/** When Claude summarizes a long chat by itself. */
export const Limit = (p: { settings: SaverSettings; onSettings: (s: SaverSettings) => void }) => (
  <select value={p.settings.compactAt} onChange={(e) => p.onSettings({ ...p.settings, compactAt: Number(e.currentTarget.value) as SaverSettings["compactAt"] })}>
    <option value={50}>50K (cheapest)</option><option value={100}>100K</option><option value={150}>Auto (150K)</option><option value={200}>200K</option><option value={400}>400K (remembers most)</option>
  </select>
);

const List = ({ name, items }: { name: string; items: ContextItem[] }) => (
  <details><summary><span>{name}</span><span>{items.length}</span></summary>
    <ul>{items.map((x, i) => <li key={i}><span title={x.name}>{x.name}</span><span>{size(x.tokens)}</span></li>)}</ul></details>
);

/** Without a chat, it shows what a new one starts with. It looks again whenever `refresh` changes. */
export function ContextView(p: { agent: Agent; chatId?: string; settings: SaverSettings; onSettings: (s: SaverSettings) => void; refresh: string }) {
  const [v, setV] = useState<View>();
  const [problem, setProblem] = useState("");
  const from = p.chatId ? `chats/${p.chatId}/context` : `agents/${p.agent.id}/context`;
  useEffect(() => {
    let here = true;
    call<View>("GET", from).then((x) => { if (here) { setV(x); setProblem(""); } }, (e) => { if (here) setProblem(e.message); });
    return () => { here = false; };
  }, [from, p.refresh, JSON.stringify(p.agent)]); // the agent is a new object after every refresh, even when nothing about it changed

  const limit = p.settings.compactAt * 1000;
  if (!v) return problem ? <p class="error" role="alert">{problem}</p> : <p class="context-note" role="status">Measuring…</p>;
  const whole = Math.max(limit, v.total), free = Math.max(0, limit - v.total);
  return (
    <div class="context">
      {problem && <p class="error" role="alert">{problem}</p>}
      <p class="context-top"><span>{Math.round((100 * v.total) / limit)}% used</span><span>{size(v.total)} / {size(limit)}</span></p>
      <div class="context-bar" aria-hidden="true">{v.parts.map((x) => <i key={x.key} style={{ width: `${(100 * x.tokens) / whole}%`, background: PARTS[x.key][1] }} />)}</div>
      <label class="context-limit"><span>Auto-compact at</span><Limit settings={p.settings} onSettings={p.onSettings} /></label>
      <p class="context-note">Lower costs less. Claude summarizes older messages sooner.</p>
      <table><tbody>
        {v.parts.map((x) => <tr key={x.key}><td><i style={{ background: PARTS[x.key][1] }} />{PARTS[x.key][0]}</td><td>{size(x.tokens)}</td><td>{share(x.tokens, limit)}</td></tr>)}
        <tr class="context-gap"><td><i class="free" />Free space</td><td>{size(free)}</td><td>{share(free, limit)}</td></tr>
        {v.later.map((x) => <tr key={x.key}><td><i class="free" />{LATER[x.key]}</td><td>{size(x.tokens)}</td><td title="Not part of every message">—</td></tr>)}
      </tbody></table>
      <div>
        {v.parts.map((x) => x.items?.length ? <List key={x.key} name={PARTS[x.key][0]} items={x.items} /> : null)}
        {v.later.map((x) => <List key={`later-${x.key}`} name={LATER[x.key]} items={x.items} />)}
      </div>
      {v.compactedAt && <p class="context-note">Compacted {ago(v.compactedAt)}</p>}
      {!v.measured && <p class="context-note">Anthropic couldn't be asked for exact sizes, so these are estimates.</p>}
    </div>
  );
}
