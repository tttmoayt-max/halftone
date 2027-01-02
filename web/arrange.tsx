// Moving the pieces of the screen: the styles that put them in place, and the mode where you drag them.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ALL, ARRANGEMENTS, cleanHud, freeSpace, HIDEABLE, isArranged, NORMAL, PIECES, pull, type Box, type Hud, type Piece, type Place } from "../shared/hud.ts";
import { Icon } from "./icons.tsx";

/** Below this width the pieces stack up as on a phone, and the arrangement waits. */
export const ROOMY = 761;
const WHERE: Record<Piece, string> = { side: ".side", top: ".top", chat: ".scroll", box: ".composer", saver: ".saver-spot", artifact: ".artifact:not(.full)" };
const strip = () => (document.documentElement.dataset.desktop === undefined ? 0 : 34); // the desktop window's own title strip
const found = (k: Piece) => { const el = document.querySelector<HTMLElement>(WHERE[k]); return el?.getClientRects().length ? el : undefined; };
const edgesOf = (el: Element): Box => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { left, top, right, bottom }; };

const sheet = document.createElement("style");
document.head.append(sheet);
let worn: Hud = NORMAL, base = "home";

/** Puts every piece in its place. */
export function applyHud(hud: Hud, layout = base) {
  worn = hud; base = layout;
  const drawn = layoutFor(layout, hud);
  document.documentElement.dataset.layout = drawn.layout;
  document.documentElement.dataset.bar = String(drawn.bar);
  const root = document.documentElement, on = isArranged(hud), H = `(100vh - ${strip()}px)`, rules: string[] = [];
  const rule = (where: string, css: string) => rules.push(`:root:root:root:root ${where} { ${css} }`);
  for (const k of ALL) {
    const p = hud.at[k], [minW, minH] = PIECES[k].min;
    if (!p) continue;
    const w = `min(100vw, max(${p.w}vw, ${minW}px))`, left = `clamp(0px, ${p.x}vw, 100vw - ${w})`;
    let down: string;
    if (minH) {
      const h = `min(${H}, max(${H} * ${p.h / 100}, ${minH}px))`;
      down = `height: ${h}; min-height: 0; max-height: none; bottom: auto; top: calc(${strip()}px + clamp(0px, ${H} * ${p.y / 100}, ${H} - ${h}));`;
    } else if (p.y + p.h / 2 > 50) { // grows upward from where it stands
      down = `height: auto; max-height: calc${H}; top: auto; bottom: calc(${H} * ${(100 - p.y - p.h) / 100});`;
    } else {
      down = `height: auto; max-height: calc${H}; bottom: auto; top: calc(${strip()}px + ${H} * ${p.y / 100});`;
      if (k === "box") rule(".prompt-menu", "bottom: auto; top: calc(100% - .5rem);");
      if (k === "saver" || !hud.at.saver) rule(".saver-menu", "bottom: auto; top: calc(100% + .5rem);");
    }
    rule(WHERE[k], `position: fixed; right: auto; left: ${left}; width: ${w}; max-width: none; margin: 0; box-sizing: border-box; z-index: ${k === "chat" ? 1 : 3}; ${down}`);
  }
  for (const k of hud.hide) rule(WHERE[k], "display: none;");
  if (on) rule(".stage", "position: fixed; left: var(--free-x); top: var(--free-y); width: var(--free-w); height: var(--free-h); padding: 0;");
  else if (hud.hide.includes("side")) { rule(".layout", "display: block;"); rule(".stage", "height: 100%; padding: 0;"); }
  sheet.textContent = rules.length ? `@media (min-width: ${ROOMY}px) {\n${rules.join("\n")}\n}` : "";
  if (on) root.dataset.arranged = ""; else delete root.dataset.arranged;
  settle();
}

const watch = new ResizeObserver(() => settle());
/** Gives the pieces that haven't been moved the space the others leave free. */
export function settle() {
  if (!isArranged(worn) || innerWidth < ROOMY) return;
  watch.disconnect();
  const boxes: Box[] = [];
  for (const k of Object.keys(worn.at) as Piece[]) {
    const el = found(k);
    if (!el) continue;
    boxes.push(edgesOf(el));
    watch.observe(el); // the message box grows while you type
  }
  const f = freeSpace({ left: 0, top: strip(), right: innerWidth, bottom: innerHeight }, boxes);
  const { style } = document.documentElement;
  for (const [k, v] of Object.entries({ x: f.left, y: f.top, w: f.right - f.left, h: f.bottom - f.top })) style.setProperty(`--free-${k}`, `${v}px`);
}
addEventListener("resize", settle);

/** A list that's wider than tall is drawn as a bar. */
const isBar = (p: Place) => p.w > p.h * 1.2;
/** The layout to draw: some are built around where their list normally sits. */
export function layoutFor(layout: string, hud: Hud): { layout: string; bar: boolean } {
  const side = hud.at.side;
  if (!side || layout === "home") return { layout, bar: !!side && isBar(side) };
  if (isBar(side)) return { layout: layout === "dock" ? "dock" : "top", bar: true };
  return { layout: ["top", "dock", "focus"].includes(layout) ? "classic" : layout, bar: false };
}

const toPlace = (b: Box): Place => {
  const H = innerHeight - strip();
  return { x: b.left / innerWidth * 100, y: (b.top - strip()) / H * 100, w: (b.right - b.left) / innerWidth * 100, h: (b.bottom - b.top) / H * 100 };
};
const toBox = (p: Place): Box => {
  const H = (innerHeight - strip()) / 100, W = innerWidth / 100, left = p.x * W, top = strip() + p.y * H;
  return { left, top, right: left + p.w * W, bottom: top + p.h * H };
};
/** Where a piece goes when it's placed before it has ever been on screen. */
const USUAL: Record<Piece, Place> = {
  side: { x: 0.5, y: 1, w: 21, h: 98 }, top: { x: 24, y: 1, w: 74, h: 7 }, chat: { x: 24, y: 9, w: 74, h: 66 }, box: { x: 24, y: 80, w: 74, h: 18 }, saver: { x: 24, y: 1, w: 50, h: 12 }, artifact: { x: 56, y: 9, w: 43, h: 66 },
};
const HANDLES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

/** Everything stays visible and working while it's moved, so what you see is what you get. */
export function Arrange(p: { hud: Hud; saver: boolean; onChange: (h: Hud) => void; onDone: () => void }) {
  const [hud, setHud] = useState(p.hud), [boxes, setBoxes] = useState<Partial<Record<Piece, Box>>>({}), [lines, setLines] = useState<{ x?: number; y?: number }>({});
  const now = useRef(p.hud), past = useRef<Hud[]>([]), dialog = useRef<HTMLDialogElement>(null);
  const shown = ALL.filter((k) => k !== "saver" || p.saver);

  const look = () => {
    const next: typeof boxes = {};
    for (const k of shown) {
      if (now.current.hide.includes(k)) continue;
      const el = found(k), at = now.current.at[k];
      if (el) next[k] = edgesOf(el); else if (at) next[k] = toBox(at);
    }
    setBoxes((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  const draw = (h: Hud) => { now.current = h; applyHud(h); setHud(h); };
  const keep = (h: Hud, before: Hud) => { past.current.push(before); const clean = cleanHud(h); draw(clean); p.onChange(clean); };
  useLayoutEffect(look, [hud]);
  useEffect(() => {
    dialog.current!.showModal();
    const t = setInterval(look, 250); // an answer may still be arriving, and layouts take a moment to settle
    addEventListener("resize", look);
    return () => { clearInterval(t); removeEventListener("resize", look); };
  }, []);

  /** Moves one piece. The side list is fixed in place too, because everything else makes room around it. */
  const put = (h: Hud, k: Piece, b: Box): Hud => {
    const at = { ...h.at, [k]: toPlace(b) };
    for (const other of (k === "chat" ? ["side", "top", "box"] : ["side"]) as Piece[]) if (!at[other] && !h.hide.includes(other)) { const el = found(other); if (el) at[other] = toPlace(edgesOf(el)); }
    return { hide: h.hide.filter((x) => x !== k), at };
  };
  const fit = (b: Box, k: Piece, grip: string): Box => {
    const [minW, minH] = PIECES[k].min, top = strip(), w = Math.min(innerWidth, Math.max(minW, b.right - b.left)), h = Math.min(innerHeight - top, Math.max(minH || 20, b.bottom - b.top));
    const left = grip.includes("w") ? b.right - w : b.left, up = grip.includes("n") ? b.bottom - h : b.top;
    const x = Math.min(innerWidth - w, Math.max(0, left)), y = Math.min(innerHeight - h, Math.max(top, up));
    return { left: x, top: y, right: x + w, bottom: y + h };
  };
  const start = (e: PointerEvent, k: Piece, grip = "") => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const target = e.currentTarget as HTMLElement, from = boxes[k]!, before = now.current, x0 = e.clientX, y0 = e.clientY;
    target.setPointerCapture(e.pointerId);
    const others = Object.entries(boxes).filter(([n]) => n !== k && (before.at[n as Piece] || n === "side")).map(([, b]) => b!);
    const xs = [0, innerWidth / 2, innerWidth, ...others.flatMap((b) => [b.left, b.right])], ys = [strip(), innerHeight, ...others.flatMap((b) => [b.top, b.bottom])];
    let moved = false;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0, dy = m.clientY - y0;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      const b = { ...from };
      if (!grip || grip.includes("w")) b.left += dx;
      if (!grip || grip.includes("e")) b.right += dx;
      if (!grip || grip.includes("n")) b.top += dy;
      if (!grip || grip.includes("s")) b.bottom += dy;
      const sx = m.altKey ? undefined : pull(grip ? (grip.includes("w") ? [b.left] : grip.includes("e") ? [b.right] : []) : [b.left, b.right, (b.left + b.right) / 2], xs);
      const sy = m.altKey ? undefined : pull(grip ? (grip.includes("n") ? [b.top] : grip.includes("s") ? [b.bottom] : []) : [b.top, b.bottom], ys);
      if (sx) { if (!grip || grip.includes("w")) b.left += sx.by; if (!grip || grip.includes("e")) b.right += sx.by; }
      if (sy) { if (!grip || grip.includes("n")) b.top += sy.by; if (!grip || grip.includes("s")) b.bottom += sy.by; }
      setLines({ x: sx?.line, y: sy?.line });
      draw(put(before, k, fit(b, k, grip)));
    };
    const end = () => {
      target.removeEventListener("pointermove", move); target.removeEventListener("pointerup", end); target.removeEventListener("pointercancel", end);
      setLines({});
      if (moved) keep(now.current, before);
    };
    target.addEventListener("pointermove", move); target.addEventListener("pointerup", end); target.addEventListener("pointercancel", end);
  };
  const keys = (e: KeyboardEvent, k: Piece) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step || e.target !== e.currentTarget) return;
    e.preventDefault();
    const b = { ...boxes[k]! }, far = e.altKey ? 1 : 16, tall = PIECES[k].min[1] > 0;
    b.right += step[0] * far; b.bottom += e.shiftKey && !tall ? 0 : step[1] * far;
    if (!e.shiftKey) { b.left += step[0] * far; b.top += step[1] * far; }
    keep(put(now.current, k, fit(b, k, "")), now.current);
  };
  const back = (k: Piece) => {
    const { [k]: _, ...at } = now.current.at;
    // The side list can only go back into the page when nothing else is out of it.
    const rest = Object.keys(at).filter((x) => x !== "side");
    keep({ ...now.current, at: rest.length ? (k === "side" ? { ...at, side: USUAL.side } : at) : {} }, now.current);
  };
  const hide = (k: Piece) => { const { [k]: _, ...at } = now.current.at; keep({ at, hide: [...now.current.hide, k] }, now.current); };
  const undo = () => { const h = past.current.pop(); if (h) { draw(h); p.onChange(h); } };
  const [bar, setBar] = useState({ x: 0, y: 0 });
  /** This window can be moved too, in case it's in front of something. */
  const moveBar = (e: PointerEvent) => {
    const target = e.currentTarget as HTMLElement, x0 = e.clientX - bar.x, y0 = e.clientY - bar.y, X = innerWidth / 2 - 60, Y = innerHeight / 2 - 60;
    target.setPointerCapture(e.pointerId);
    target.onpointermove = (m) => setBar({ x: Math.max(-X, Math.min(X, m.clientX - x0)), y: Math.max(-Y, Math.min(Y, m.clientY - y0)) });
    target.onpointerup = target.onpointercancel = () => { target.onpointermove = null; };
  };
  const away = shown.filter((k) => !boxes[k]);

  return (
    <dialog class="arrange" ref={dialog} aria-label="Arrange the screen" onCancel={(e) => { e.preventDefault(); p.onDone(); }}>
      {lines.x !== undefined && <i class="guide" style={{ left: `${Math.min(lines.x, innerWidth - 1)}px`, top: 0, bottom: 0, width: "1px" }} />}
      {lines.y !== undefined && <i class="guide" style={{ top: `${Math.min(lines.y, innerHeight - 1)}px`, left: 0, right: 0, height: "1px" }} />}
      {ALL.map((k) => {
        const b = boxes[k];
        return b && (
          <div key={k} class={`piece p-${k}`} tabIndex={0} role="group" aria-label={`${PIECES[k].name}. Arrow keys move it. Shift and arrow keys change its size.`} onPointerDown={(e) => start(e, k)} onKeyDown={(e) => keys(e, k)}
            style={{ left: `${b.left}px`, top: `${b.top}px`, width: `${b.right - b.left}px`, height: `${b.bottom - b.top}px` }}>
            <span class="piece-name"><b>{PIECES[k].name}</b>
              {hud.at[k] && (k !== "side" || Object.keys(hud.at).length === 1) && <button type="button" title="Put back" aria-label={`Put back: ${PIECES[k].name}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => back(k)}><Icon name="retry" size={14} /></button>}
              {HIDEABLE.includes(k) && <button type="button" title="Hide" aria-label={`Hide: ${PIECES[k].name}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => hide(k)}><Icon name="close" size={14} /></button>}</span>
            {HANDLES.filter((h) => PIECES[k].min[1] || h === "e" || h === "w").map((h) => <i key={h} class={`grip g-${h}`} onPointerDown={(e) => start(e, k, h)} />)}
          </div>
        );
      })}
      <div class="arrange-bar" style={{ transform: `translate(${bar.x}px, ${bar.y}px)` }}>
        <div class="arrange-head" onPointerDown={moveBar}><b>Arrange the screen</b><p>Drag a piece to move it, or its edges to change its size. Hold Alt to stop it snapping.</p></div>
        <div class="actions">{ARRANGEMENTS.map((x) => <button type="button" key={x.name} onClick={() => keep(x.hud, now.current)}>{x.name}</button>)}</div>
        {away.length > 0 && <div class="actions"><span>Not on screen now:</span>{away.map((k) => <button type="button" key={k} onClick={() => keep(hud.hide.includes(k) ? { ...now.current, hide: now.current.hide.filter((x) => x !== k), ...(k === "side" && isArranged(now.current) ? { at: { ...now.current.at, side: USUAL.side } } : {}) } : put(now.current, k, toBox(USUAL[k])), now.current)}>{hud.hide.includes(k) ? "Show" : "Place"} {PIECES[k].name.toLowerCase()}</button>)}</div>}
        <div class="actions"><button type="button" class="solid" onClick={p.onDone}>Done</button><button type="button" disabled={!past.current.length} onClick={undo}>Undo</button><button type="button" disabled={!isArranged(hud) && !hud.hide.length} onClick={() => keep(NORMAL, now.current)}>Start over</button></div>
      </div>
    </dialog>
  );
}
