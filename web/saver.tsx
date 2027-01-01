import { useEffect, useRef, useState } from "preact/hooks";
import type { PlanState } from "../server/plan.ts";
import { limitsOf } from "../shared/limits.ts";
import { ContextView, Limit } from "./context.tsx";
import { call, getLive, type Agent, short, type AppState, type ChatInfo, type Meter, type Report, type SaverSettings, type Spent } from "./api.ts";
import { Panel } from "./panels.tsx";

/** The little helper. Each letter is one pixel: body, shade, eye, and a drop of sweat when a chat needs cleaning. */
const PET = [
  "..............W.",
  "...BBBBBBBBB.WW.",
  "..BBBBBBBBBBBWW.",
  "..BBEBBBBBEBB...",
  "BBBBEBBBBBEBBBB.",
  "BBBBBBBBBBBBBBB.",
  "..BBBBBBBBBBB...",
  "..SSSSSSSSSSS...",
  "..BBBBBBBBBBB...",
  "...B.B...B.B....",
  "...B.B...B.B....",
];
const FILL: Record<string, string> = { B: "#d97757", S: "#a9553b", E: "#1b1b1b", W: "#6db7f2" };
const Pet = ({ worried, busy }: { worried: boolean; busy: boolean }) => (
  <svg class={`pet ${busy ? "busy" : ""}`} viewBox="0 0 16 11" shape-rendering="crispEdges" aria-hidden="true">
    {PET.flatMap((row, y) => [...row].map((c, x) => (FILL[c] && (c !== "W" || worried) ? <rect key={`${x} ${y}`} class={c === "W" ? "drop" : c === "E" ? "eye" : undefined} x={x} y={y} width={1.02} height={1.02} fill={FILL[c]} /> : null)))}
  </svg>
);

const gradeOf = (q: number) => (q >= 90 ? "A" : q >= 80 ? "B" : q >= 70 ? "C" : q >= 60 ? "D" : "F");
const GRADE = { A: "#2e9e58", B: "#5f9e3a", C: "#d9453d", D: "#d9453d", F: "#b3261e" };
const LINE = {
  A: "Running lean. Quality is an A.", B: "Still in good shape. Quality is a B.", C: "Quality slipped to C.", D: "Quality slipped to D. Time to clean up.", F: "This chat is overloaded. Clean it up.",
};
const Ring = ({ part, warn = false }: { part: number; warn?: boolean }) => {
  const p = Math.min(1, Math.max(0, part));
  const color = !warn || p < 0.75 ? "#2fa65a" : p < 0.95 ? "#e0a030" : "#d9453d";
  return <svg class="ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" stroke="#4a4a4a" />{p > 0 && <circle cx="10" cy="10" r="7.5" stroke={color} pathLength={100} stroke-dasharray={`${p * 100} 100`} transform="rotate(-90 10 10)" />}</svg>;
};
const Trend = ({ up }: { up: boolean }) => (
  <svg class="trend" viewBox="0 0 20 14" aria-hidden="true" stroke={up ? "#2fa65a" : "#d9453d"}><g transform={up ? "matrix(1 0 0 -1 0 14)" : undefined}><path d="M1 2l6 5 3-3 8 7M18 5.500v5.500h-5.500" /></g></svg>
);

const percent = (part: number, of: number) => Math.round((100 * part) / of);
/** Small amounts still show, so a new budget doesn't look stuck at 0%. */
const share = (part: number, of: number) => (part > 0 && part / of < 0.01 ? "<1%" : part / of >= 10 ? "999%+" : `${percent(part, of)}%`);
const money = (d: number) => (d > 0 && d < 0.01 ? "under $0.01" : `$${d.toFixed(2)}`);

const DOUBLE = "Doubles both budgets. This only changes Halftone's own limits, so you can spend up to twice as much.";
/** A dollar amount. What you're typing is kept apart until you finish, so a refresh of the screen can't undo it. */
function Budget(p: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string>();
  const save = () => {
    const v = Number(text);
    if (text !== undefined && v >= 0.01 && v <= 10_000 && v !== p.value) p.onChange(v);
    setText(undefined);
  };
  return (
    <label>{p.label}<span>$<input type="number" min={0.01} step="any" value={text ?? p.value} onInput={(e) => setText(e.currentTarget.value)} onBlur={save}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} /></span></label> // Enter mustn't send the message in the box below
  );
}
/** Repeats what's on screen every few seconds, so the cache time and budgets stay true. */
const useNow = () => { const [now, set] = useState(Date.now()); useEffect(() => { const t = setInterval(() => set(Date.now()), 5000); return () => clearInterval(t); }, []); return Math.max(now, Date.now()); };

/** The Claude plan's limits, shared by the bar and the dashboard so both always agree. */
let plan: PlanState = {};
const planWatchers = new Set<(p: PlanState) => void>();
const askPlan = async (method: "GET" | "POST" = "GET") => {
  const next = await call<PlanState>(method, "plan").catch((e): PlanState => ({ ...plan, problem: e.message }));
  plan = next; planWatchers.forEach((f) => f(next));
};
function usePlan(on: boolean): PlanState {
  const [now, set] = useState(plan);
  useEffect(() => {
    if (!on) return;
    planWatchers.add(set); set(plan); void askPlan();
    const t = setInterval(() => { if (!document.hidden) void askPlan(); }, 60_000); // Halftone asks Claude Code at most every three minutes
    return () => { planWatchers.delete(set); clearInterval(t); };
  }, [on]);
  return on ? now : {};
}
const planTitle = (what: string, l: { used: number; resets: string }) => `Your Claude plan: ${l.used}% of the ${what} limit used${l.resets ? `, resets ${l.resets}` : ""}. Halftone's own messages are billed to your API key and don't count toward it.`;

const EMPTY = { context: 0, quality: 100, clutter: 0, cacheUntil: 0, canClean: false };

export function SaverBar(p: { agent: Agent; settings: SaverSettings; spent: Spent; chatId?: string; onSettings: (s: SaverSettings) => void; onDashboard: () => void; onCompact: () => void }) {
  const [open, setOpen] = useState<"menu" | "context">();
  const menu = open === "menu", setMenu = (on: boolean) => setOpen(on ? "menu" : undefined);
  const root = useRef<HTMLElement>(null);
  const now = useNow();
  const live = p.chatId ? getLive(p.chatId) : undefined;
  const s = p.settings;
  const m: Omit<Meter, "limit" | "spent"> = live?.meter ?? EMPTY;
  const spent = live?.running && live.meter ? { fiveHours: Math.max(live.meter.spent.fiveHours, p.spent.fiveHours), week: Math.max(live.meter.spent.week, p.spent.week) } : p.spent;

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) setOpen(undefined); };
    addEventListener("pointerdown", away); addEventListener("keydown", away);
    return () => { removeEventListener("pointerdown", away); removeEventListener("keydown", away); };
  }, [open]);

  const grade = gradeOf(m.quality), good = grade === "A" || grade === "B";
  const claude = usePlan(s.plan);
  const limits = limitsOf(s), twice = s.double && <em class="twice" title={DOUBLE}>2×</em>;
  const five = percent(spent.fiveHours, limits.fiveHours), week = percent(spent.week, limits.week);
  const left = Math.max(0, m.cacheUntil - now), whole = s.cache === "1h" ? 60 : 5;
  const context = percent(m.context, s.compactAt * 1000);
  const over = five >= 100 ? "5-hour" : week >= 100 ? "weekly" : "";
  const busy = !!live?.compacting, said = live?.running ? undefined : live?.compacted;
  const line = busy ? "Cleaning up this chat…" : said?.text ?? (over ? `You're over your ${over} spending budget.` : LINE[grade]);

  const set = (c: Partial<SaverSettings>) => p.onSettings({ ...s, ...c });

  return (
    <aside class="saver" ref={root} aria-label="Token saver">
      <Pet worried={!good || !!over} busy={busy || !!live?.running} />
      <div class="saver-info">
        <p class="saver-line" role="status"><Trend up={said ? !said.bad : good && !over} />{line}</p>
        <div class="saver-stats">
          <span title="How sharp Claude can stay in this chat. It drops as the chat fills up and old files and tool results pile up. This is Halftone's own estimate."><i class="grade" style={{ background: GRADE[grade] }}>{grade}</i><b>{m.quality}</b> quality</span>
          <button type="button" class="saver-context" aria-expanded={open === "context"} onClick={() => setOpen(open === "context" ? undefined : "context")} title={`See what fills this chat. Claude rereads about ${short(m.context)} tokens with each message. At ${s.compactAt}k it summarizes the chat by itself.`}><Ring part={context / 100} warn /><b>{share(m.context, s.compactAt * 1000)}</b> context</button>
          <span title="While the cache is warm, Claude rereads this chat at a much lower price. Each message starts the time again."><Ring part={left / (whole * 60_000)} /><b>{Math.ceil(left / 60_000)}m</b> cache</span>
          {claude.fiveHours ? <span title={planTitle("5-hour", claude.fiveHours)}><Ring part={claude.fiveHours.used / 100} warn /><b>{Math.round(claude.fiveHours.used)}%</b> 5 hours</span>
            : <span title={`${money(spent.fiveHours)} of your ${money(limits.fiveHours)} budget for any 5 hours`}><Ring part={five / 100} warn /><b>{share(spent.fiveHours, limits.fiveHours)}</b> 5 hours{twice}</span>}
          {claude.week ? <span title={planTitle("weekly", claude.week)}><Ring part={claude.week.used / 100} warn /><b>{Math.round(claude.week.used)}%</b> week</span>
            : <span title={`${money(spent.week)} of your ${money(limits.week)} budget for 7 days`}><Ring part={week / 100} warn /><b>{share(spent.week, limits.week)}</b> week{twice}</span>}
        </div>
      </div>
      <div class="saver-actions">
        <button type="button" class="saver-clean" disabled={!live?.items.length || live.running || busy} onClick={p.onCompact} title="Types /compact for you. Claude sums up the older part of this chat, so every later message costs less. It costs about one message.">{busy ? "Cleaning" : "Clean up"}</button>
        <button type="button" class="saver-dash" onClick={() => { setMenu(false); p.onDashboard(); }}>Dashboard ↗</button>
        <button type="button" class="saver-more" aria-label="Token saver settings" aria-expanded={menu} onClick={() => setMenu(!menu)}>▾</button>
      </div>
      {open === "context" && <div class="saver-menu saver-popup" role="dialog" aria-label="Context"><b>Context</b><ContextView agent={p.agent} chatId={live?.items.length ? p.chatId : undefined} settings={s} onSettings={p.onSettings} refresh={`${m.context} ${live?.running}`} /></div>}
      {menu && <div class="saver-menu">
        <label>Summarize long chats at
          <Limit settings={s} onSettings={p.onSettings} /></label>
        <label>Keep the cache for
          <select value={s.cache} onChange={(e) => set({ cache: e.currentTarget.value as "5m" })}><option value="5m">5 minutes (quick chats)</option><option value="1h">1 hour (long breaks)</option></select></label>
        <label class="saver-check"><input type="checkbox" checked={s.plan} onChange={(e) => set({ plan: e.currentTarget.checked })} />Show my Claude plan's limits</label>
        <Budget label="Budget for 5 hours" value={s.fiveHours} onChange={(fiveHours) => set({ fiveHours })} />
        <Budget label="Budget for a week" value={s.week} onChange={(week) => set({ week })} />
        <label class="saver-check" title={DOUBLE}><input type="checkbox" checked={s.double} onChange={(e) => set({ double: e.currentTarget.checked })} />2× both budgets ({money(s.fiveHours * 2)} and {money(s.week * 2)})</label>
        <label class="saver-check"><input type="checkbox" checked={s.stop} onChange={(e) => set({ stop: e.currentTarget.checked })} />Stop when a budget runs out</label>
        <button type="button" onClick={() => { setMenu(false); set({ bar: false }); }}>Hide this bar</button>
      </div>}
    </aside>
  );
}

export function Dashboard(p: { state: AppState; agent?: Agent; chatId?: string; reload: () => Promise<void>; onSettings: (s: SaverSettings) => void; onChat: (c: ChatInfo) => void; onCompact: () => void; onClose: () => void }) {
  const [r, setR] = useState<Report>();
  const [problem, setProblem] = useState("");
  const now = useNow();
  // Counts up every few seconds. The time itself is different at each redraw, so refreshing on that would never stop.
  const [turn, setTurn] = useState(0);
  useEffect(() => { const t = setInterval(() => setTurn((n) => n + 1), 5000); return () => clearInterval(t); }, []);
  const { saver: s, spent, chats, agents, models } = p.state;
  const live = p.chatId ? getLive(p.chatId) : undefined, m = live?.meter, chat = chats.find((c) => c.id === p.chatId);
  // Fresh numbers when it opens, every few seconds, and as soon as an answer finishes.
  useEffect(() => { call<Report>("GET", "usage").then((x) => { setR(x); setProblem(""); }, (e) => setProblem(e.message)); }, [turn, live?.running]);
  useEffect(() => { p.reload().catch(() => {}); }, [turn]);

  const most = Math.max(0.000001, ...(r?.days ?? []).map((d) => d.dollars));
  const rows = (list: Report["agents"], name: (id: string) => string) => (
    <table><tbody>{list.map((x) => <tr key={x.id}><td>{name(x.id)}</td><td>{short(x.tokens)} tokens</td><td>{money(x.dollars)}</td></tr>)}</tbody></table>
  );
  const Bar = ({ label, text, used, of }: { label: string; text: string; used: number; of: number }) => (
    <div class="budget"><span>{label}</span><span>{text}</span><progress class={used / of >= 0.95 ? "high" : ""} max={of} value={Math.min(used, of)} aria-label={label} /></div>
  );
  const limits = limitsOf(s), claude = usePlan(s.plan);
  const [asking, setAsking] = useState(false);
  const set = (c: Partial<SaverSettings>) => p.onSettings({ ...s, ...c });
  const biggest = [...chats].sort((a, b) => b.size - a.size).slice(0, 6).filter((c) => c.size > 0);
  const before = chats.reduce((n, c) => n + c.dollars, 0);
  const cache = m ? Math.ceil(Math.max(0, m.cacheUntil - now) / 60_000) : 0;

  return (
    <Panel title="Token dashboard" class="usage-panel" onClose={p.onClose}>
      {problem && <p class="error" role="alert">{problem}</p>}
      <section>
        <h3>This chat</h3>
        {m && chat && live?.items.length ? <>
          <p class="score"><i class="grade" style={{ background: GRADE[gradeOf(m.quality)] }}>{gradeOf(m.quality)}</i><span><b>{chat.title}</b><small>Quality {m.quality} of 100. {cache ? `Cached for ${cache} more ${cache === 1 ? "minute" : "minutes"}.` : "Not cached right now."}</small></span></p>
          <p>{m.clutter >= 0.01 ? `About ${Math.round(m.clutter * 100)}% of this chat is older files and tool results.` : "No older files or tool results are piling up."} It has cost {money(chat.dollars)} so far.</p>
          <div><button class={m.canClean ? "solid" : ""} disabled={!m.canClean || live.running || live.compacting} onClick={p.onCompact}>{m.canClean ? "Clean up this chat" : "Already short"}</button></div>
        </> : <p>Open a chat to see how full it is.</p>}
      </section>
      {p.agent && p.state.key.saved && <section>
        <h3>Context</h3>
        {!live?.items.length && <p class="hint">What a new chat with {p.agent.name} starts with.</p>}
        <ContextView agent={p.agent} chatId={live?.items.length ? p.chatId : undefined} settings={s} onSettings={p.onSettings} refresh={`${m?.context} ${live?.running}`} />
      </section>}
      <section>
        <h3>Your Claude plan</h3>
        <label class="check"><input type="checkbox" checked={s.plan} onChange={(e) => set({ plan: e.currentTarget.checked })} /><span><b>Show my Claude plan's limits</b><small>The same numbers as Claude, read from Claude Code on this computer every few minutes.</small></span></label>
        {s.plan && <>
          {claude.fiveHours && <Bar label="5-hour limit" text={`${claude.fiveHours.used}% used${claude.fiveHours.resets ? `, resets ${claude.fiveHours.resets}` : ""}`} used={claude.fiveHours.used} of={100} />}
          {claude.week && <Bar label="Weekly limit" text={`${claude.week.used}% used${claude.week.resets ? `, resets ${claude.week.resets}` : ""}`} used={claude.week.used} of={100} />}
          {claude.problem ? <p class="error">{claude.problem}</p> : !claude.at && <p class="hint">Asking Claude Code…</p>}
          <div class="actions"><button type="button" disabled={asking} onClick={() => { setAsking(true); void askPlan("POST").finally(() => setAsking(false)); }}>{asking ? "Checking" : "Check now"}</button>
            {claude.at && <span class="hint">Checked at {new Date(claude.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span>}</div>
          <p class="hint">Halftone's messages are billed to your API key, so they don't use up these limits.</p>
        </>}
      </section>
      <section>
        <h3>Halftone's spending</h3>
        <Bar label="Last 5 hours" text={`${money(spent.fiveHours)} of ${money(limits.fiveHours)}${s.double ? " (2×)" : ""}`} used={spent.fiveHours} of={limits.fiveHours} />
        <Bar label="Last 7 days" text={`${money(spent.week)} of ${money(limits.week)}${s.double ? " (2×)" : ""}`} used={spent.week} of={limits.week} />
        <div class="budgets"><Budget label="5-hour budget" value={s.fiveHours} onChange={(fiveHours) => set({ fiveHours })} /><Budget label="Weekly budget" value={s.week} onChange={(week) => set({ week })} /></div>
        <label class="check"><input type="checkbox" checked={s.double} onChange={(e) => set({ double: e.currentTarget.checked })} /><span><b>2× both budgets</b><small>{DOUBLE}</small></span></label>
        <label class="check"><input type="checkbox" checked={s.stop} onChange={(e) => set({ stop: e.currentTarget.checked })} /><span><b>Stop when a budget runs out</b><small>New messages wait until you raise it or time passes.</small></span></label>
        {!s.bar && <div><button onClick={() => set({ bar: true })}>Show the token bar</button></div>}
        <p class="hint">You choose these limits. Your real limits and bill are in the Claude Console.</p>
      </section>
      <section>
        <h3>Last 7 days{r ? `: ${money(r.week.dollars)}` : ""}</h3>
        {!r ? !problem && <p>Adding it up…</p> : r.week.input === 0 ? <p>Nothing spent yet. Send a message and it shows up here right away.</p> : <>
          <ol class="days">{r.days.map((d) => (
            <li key={d.day} title={`${short(d.tokens)} tokens`}><span>{d.dollars ? money(d.dollars).replace("under ", "<") : ""}</span><i style={{ height: `${d.dollars ? Math.max(3, (100 * d.dollars) / most) : 0}%` }} /><small>{new Date(d.day).toLocaleDateString(undefined, { weekday: "short" })}</small></li>
          ))}</ol>
          <p>{short(r.week.input)} tokens read and {short(r.week.output)} written. {percent(r.week.cached, r.week.input)}% of the reading came from the cache{r.week.saved > 0.005 ? `, which saved about ${money(r.week.saved)}` : ""}.</p>
        </>}
        {before > (r?.week.dollars ?? 0) + 0.01 && <p class="hint">Your saved chats have cost {money(before)} in all, including use before the dashboard began counting by day.</p>}
      </section>
      {biggest.length > 0 && <section>
        <h3>Biggest chats</h3>
        <p class="hint">These cost the most to continue, because Claude rereads the whole chat each time.</p>
        <table><tbody>{biggest.map((c) => <tr key={c.id}><td><button class="link" onClick={() => p.onChat(c)}>{c.title}</button></td><td>{short(c.size)} tokens</td><td>{c.dollars ? money(c.dollars) : ""}</td></tr>)}</tbody></table>
      </section>}
      {!!r?.agents.length && <section><h3>By agent</h3>{rows(r.agents, (id) => agents.find((a) => a.id === id)?.name ?? "Deleted agent")}</section>}
      {!!r?.models.length && <section><h3>By model</h3>{rows(r.models, (id) => models.find((x) => x.id === id)?.name ?? id)}</section>}
      <section>
        <h3>Ways to use fewer tokens</h3>
        <ul>
          <li>Type /compact or choose Clean up in long chats.</li>
          <li>Start a new chat for a new subject.</li>
          <li>Use Claude Haiku or a lower effort for easy jobs, under Customize.</li>
          <li>Turn off tools an agent doesn't need. Each one is described to Claude in every message.</li>
        </ul>
        <p class="hint">Costs are estimates from Anthropic's list prices. They leave out web search fees and answers you stopped.</p>
      </section>
    </Panel>
  );
}
