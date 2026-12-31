import { rgba, type Colors, type Design } from "../shared/look.ts";

type Kind = Exclude<Design["cursor"], "none">;
interface Bit { x: number; y: number; vx: number; vy: number; life: number; size: number; turn: number; color: string }
/** How each effect moves: pull down (or up), drag, seconds it lasts, and size. */
const KINDS: Record<Kind, { pull: number; drag: number; lasts: number; size: number; draw: (g: CanvasRenderingContext2D, b: Bit) => void }> = {
  stardust: { pull: 14, drag: 0.96, lasts: 0.9, size: 5, draw: (g, b) => {
    g.beginPath();
    for (let i = 0; i < 8; i++) { const a = b.turn + (i * Math.PI) / 4, r = b.size * b.life * (i % 2 ? 0.3 : 1); g.lineTo(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r); }
    g.fill();
  } },
  bubbles: { pull: -70, drag: 0.97, lasts: 1.4, size: 7, draw: (g, b) => { g.lineWidth = 1.4; g.beginPath(); g.arc(b.x, b.y, b.size * (1.3 - b.life * 0.5), 0, 7); g.stroke(); } },
  sparks: { pull: 260, drag: 0.98, lasts: 0.7, size: 2.4, draw: (g, b) => { g.lineWidth = b.size * b.life; g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x - b.vx * 0.05, b.y - b.vy * 0.05); g.stroke(); } },
  petals: { pull: 40, drag: 0.96, lasts: 1.6, size: 7, draw: (g, b) => { g.beginPath(); g.ellipse(b.x, b.y, b.size, b.size * 0.5, b.turn + b.life * 5, 0, 7); g.fill(); } },
  pixels: { pull: 90, drag: 0.95, lasts: 0.7, size: 7, draw: (g, b) => { const s = Math.ceil(b.size * b.life); g.fillRect(Math.round(b.x / 4) * 4, Math.round(b.y / 4) * 4, s, s); } },
  ink: { pull: 0, drag: 0.85, lasts: 0.8, size: 6, draw: (g, b) => { g.beginPath(); g.arc(b.x, b.y, b.size * b.life, 0, 7); g.fill(); } },
};

/** Follows the pointer with small particles, and bursts on a click. Draws only while there is something to draw. */
export function cursorEffect(canvas: HTMLCanvasElement, kind: Kind, c: Colors, calm: boolean) {
  const g = canvas.getContext("2d")!, k = KINDS[kind];
  let bits: Bit[] = [], frame = 0, last = 0, lx = 0, ly = 0;
  const size = () => { canvas.width = innerWidth; canvas.height = innerHeight; };
  const add = (x: number, y: number, push: number) => {
    const a = Math.random() * Math.PI * 2, v = Math.random() * push;
    bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, size: k.size * (0.5 + Math.random() * 0.8), turn: a, color: Math.random() < 0.7 ? c.accent : c.ink });
    if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
  };
  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    g.clearRect(0, 0, canvas.width, canvas.height);
    bits = bits.filter((b) => (b.life -= dt / k.lasts) > 0).slice(-260);
    for (const b of bits) {
      b.vy += k.pull * dt; b.vx *= k.drag; b.vy *= k.drag; b.x += b.vx * dt; b.y += b.vy * dt;
      g.fillStyle = g.strokeStyle = rgba(b.color, Math.min(1, b.life * 1.4));
      k.draw(g, b);
    }
    frame = bits.length ? requestAnimationFrame(tick) : 0;
  };
  const move = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - lx, e.clientY - ly) < (calm ? 40 : 14)) return;
    lx = e.clientX; ly = e.clientY;
    add(lx, ly, 40);
  };
  const press = (e: PointerEvent) => { for (let i = 0; i < (calm ? 6 : 22); i++) add(e.clientX, e.clientY, 260); };
  size();
  addEventListener("resize", size); addEventListener("pointermove", move); addEventListener("pointerdown", press);
  return () => { cancelAnimationFrame(frame); g.clearRect(0, 0, canvas.width, canvas.height); removeEventListener("resize", size); removeEventListener("pointermove", move); removeEventListener("pointerdown", press); };
}
