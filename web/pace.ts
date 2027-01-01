// One clock for every moving picture, so Halftone only spends power on motion someone can see.

interface Loop { draw: (gap: number) => void; busy: () => boolean; least: number; last: number }
const loops = new Set<Loop>();
const RESTING = 6000;
let paused: Animation[] = [];
let frame = 0, touched = performance.now(), focused = document.hasFocus();

/** Milliseconds between frames: 60 a second while you're active or an agent works, 30 when nothing happens, and none while you're in another app. */
export const frameGap = (now: number, s: { focused: boolean; busy: boolean; touched: number }) =>
  !s.focused ? (s.busy ? 31 : Infinity) : s.busy || now - s.touched < RESTING ? 15 : 31;

function tick(now: number) {
  frame = 0;
  let next = false;
  for (const l of loops) {
    const least = Math.max(l.least, frameGap(now, { focused, busy: l.busy(), touched }));
    if (least === Infinity) continue;
    next = true;
    const gap = now - l.last;
    if (gap < least) continue;
    l.last = now;
    l.draw(Math.min(gap, 60));
  }
  if (next) frame = requestAnimationFrame(tick);
  else if (loops.size) paused = document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getTiming().iterations === Infinity);
  for (const a of paused) if (next) a.play(); else a.pause(); // the endless CSS animations rest too
  if (next) paused = [];
}
/** Starts the clock again if it had stopped. */
export const wake = () => { if (!frame && loops.size) frame = requestAnimationFrame(tick); };

addEventListener("focus", () => { focused = true; touched = performance.now(); wake(); });
addEventListener("blur", () => { focused = document.hasFocus(); });
for (const e of ["pointermove", "pointerdown", "keydown", "wheel"]) addEventListener(e, () => { touched = performance.now(); wake(); }, { passive: true, capture: true });

/** Calls draw for each frame until the returned function is called. busy keeps it moving at full speed. */
export function animate(draw: (gap: number) => void, busy: () => boolean, least = 0) {
  const loop: Loop = { draw, busy, least, last: performance.now() };
  loops.add(loop);
  wake();
  return () => { loops.delete(loop); };
}
