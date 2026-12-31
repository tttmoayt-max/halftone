import { rgba, type Colors, type Design } from "../shared/look.ts";

/** Draws one frame of an agent's emblem in a square from -1 to 1. e is energy: 1 at rest, about 3 while working. */
type Emblem = (g: CanvasRenderingContext2D, t: number, c: Colors, e: number) => void;
const TAU = Math.PI * 2;
const circle = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => { g.beginPath(); g.arc(x, y, Math.max(0, r), 0, TAU); };
const halo = (g: CanvasRenderingContext2D, color: string, r: number, alpha: number) => {
  const f = g.createRadialGradient(0, 0, 0, 0, 0, r);
  f.addColorStop(0, rgba(color, alpha)); f.addColorStop(1, rgba(color, 0));
  g.fillStyle = f; g.fillRect(-1, -1, 2, 2);
};
/** The same "random" number every time for the same input. */
const noise = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };

const halftone: Emblem = (g, t, c, e) => {
  g.fillStyle = c.accent;
  g.beginPath();
  for (let y = -0.95; y <= 0.96; y += 0.105) for (let x = -0.95; x <= 0.96; x += 0.105) {
    const d = Math.hypot(x, y);
    const r = 0.052 * (1.05 - d) * (0.8 + 0.35 * Math.sin(d * 9 - t * 1.6) * Math.min(e, 2));
    if (r > 0.003) { g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
  }
  g.fill();
};

const orb: Emblem = (g, t, c, e) => {
  halo(g, c.accent, 1, 0.35);
  for (let layer = 0; layer < 4; layer++) {
    g.beginPath();
    for (let i = 0; i <= 60; i++) {
      const a = (i / 60) * TAU;
      const r = 0.72 - layer * 0.1 + 0.05 * e * (Math.sin(a * 3 + t * (0.9 + layer * 0.3)) + Math.sin(a * 2 - t * 1.2 + layer)) * 0.7;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    const f = g.createRadialGradient(-0.25, -0.3, 0.05, 0, 0, 0.85);
    f.addColorStop(0, rgba(c.ink, 0.5)); f.addColorStop(1, rgba(c.accent, 0.22 + layer * 0.08));
    g.fillStyle = f; g.fill();
  }
};

const planet: Emblem = (g, t, c, e) => {
  halo(g, c.accent, 1, 0.28);
  const ring = (from: number) => {
    for (const [r, w, a] of [[0.94, 0.03, 0.9], [0.84, 0.06, 0.5], [0.76, 0.02, 0.8]]) {
      g.strokeStyle = rgba(c.accent, a); g.lineWidth = w;
      g.beginPath(); g.ellipse(0, 0, r, r * 0.27, -0.35, from, from + Math.PI); g.stroke();
    }
  };
  ring(Math.PI);
  const f = g.createRadialGradient(-0.2, -0.24, 0.04, 0, 0, 0.6);
  f.addColorStop(0, c.ink); f.addColorStop(0.35, c.accent); f.addColorStop(1, c.bg);
  g.fillStyle = f; circle(g, 0, 0, 0.55); g.fill();
  g.save(); g.clip(); g.strokeStyle = rgba(c.bg, 0.22); g.lineWidth = 0.05;
  for (let i = -3; i < 4; i++) { g.beginPath(); g.ellipse(0, i * 0.16 + Math.sin(t * 0.3 + i) * 0.02, 0.62, 0.05, -0.35, 0, TAU); g.stroke(); }
  g.restore();
  ring(0);
  const a = t * 0.6 * e;
  g.fillStyle = c.ink; circle(g, Math.cos(a) * 0.9, Math.sin(a) * 0.55 - 0.1, 0.045); g.fill();
};

const radar: Emblem = (g, t, c, e) => {
  const a = (t * 1.1 * e) % TAU;
  g.lineWidth = 0.012;
  g.strokeStyle = rgba(c.accent, 0.55);
  for (const r of [0.3, 0.6, 0.9]) { circle(g, 0, 0, r); g.stroke(); }
  g.beginPath(); g.moveTo(-0.95, 0); g.lineTo(0.95, 0); g.moveTo(0, -0.95); g.lineTo(0, 0.95); g.stroke();
  for (let i = 0; i < 26; i++) {
    g.fillStyle = rgba(c.accent, 0.32 * (1 - i / 26));
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 0.9, a - (i + 1) * 0.04, a - i * 0.04); g.fill();
  }
  for (let i = 0; i < 6; i++) {
    const at = noise(i + 3) * TAU, r = 0.42 + noise(i + 9) * 0.44, since = (a - at + TAU) % TAU;
    g.fillStyle = rgba(c.ink, Math.max(0.05, 1 - since / 4));
    circle(g, Math.cos(at) * r, Math.sin(at) * r, 0.035); g.fill();
  }
};

const pixel: Emblem = (g, t, c, e) => {
  const step = Math.floor(t * 1.4 * e), s = 0.165;
  for (let y = 0; y < 11; y++) for (let x = 0; x < 6; x++) {
    const d = Math.hypot(x, y - 5) / 6;
    if (d > 1 || noise(x * 7 + y * 31 + Math.floor((step + noise(x + y * 9) * 6) / 6)) < 0.3 + d * 0.42) continue;
    g.fillStyle = (x + y) % 3 ? c.accent : c.ink;
    for (const side of x ? [-1, 1] : [1]) g.fillRect(side * x * s - s / 2, (y - 5) * s - s / 2, s * 0.9, s * 0.9);
  }
};

const P = (1 + Math.sqrt(5)) / 2;
const corners = [[-1, P, 0], [1, P, 0], [-1, -P, 0], [1, -P, 0], [0, -1, P], [0, 1, P], [0, -1, -P], [0, 1, -P], [P, 0, -1], [P, 0, 1], [-P, 0, -1], [-P, 0, 1]];
const edges = corners.flatMap((a, i) => corners.flatMap((b, j) => (j > i && Math.abs(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) - 2) < 0.01 ? [[i, j]] : [])));
const crystal: Emblem = (g, t, c, e) => {
  halo(g, c.accent, 1, 0.22);
  const a = t * 0.35 * e, b = t * 0.22 * e;
  const at = corners.map(([x, y, z]) => {
    const x1 = x * Math.cos(a) - z * Math.sin(a), z1 = x * Math.sin(a) + z * Math.cos(a);
    const y1 = y * Math.cos(b) - z1 * Math.sin(b), z2 = y * Math.sin(b) + z1 * Math.cos(b);
    const k = 0.46 * (5 / (5 - z2));
    return [x1 * k, y1 * k, z2];
  });
  for (const [i, j] of edges) {
    const near = (at[i][2] + at[j][2] + 4) / 8;
    g.strokeStyle = rgba(c.accent, 0.15 + near * 0.85); g.lineWidth = 0.008 + near * 0.022;
    g.beginPath(); g.moveTo(at[i][0], at[i][1]); g.lineTo(at[j][0], at[j][1]); g.stroke();
  }
  for (const [x, y, z] of at) { g.fillStyle = rgba(c.ink, 0.3 + (z + 2) / 6); circle(g, x, y, 0.02 + (z + 2) * 0.008); g.fill(); }
};

const flower: Emblem = (g, t, c, e) => {
  halo(g, c.accent, 1, 0.2);
  for (const [n, r, alpha, turn] of [[12, 0.95, 0.28, 0.12], [9, 0.76, 0.4, -0.16], [7, 0.58, 0.6, 0.2]]) {
    for (let i = 0; i < n; i++) {
      g.save();
      g.rotate((i / n) * TAU + t * turn * e);
      const open = r * (0.92 + 0.08 * Math.sin(t * 1.1 + r * 5));
      g.beginPath(); g.moveTo(0, 0);
      g.bezierCurveTo(open * 0.34, -open * 0.3, open * 0.2, -open * 0.95, 0, -open);
      g.bezierCurveTo(-open * 0.2, -open * 0.95, -open * 0.34, -open * 0.3, 0, 0);
      g.fillStyle = rgba(c.accent, alpha); g.fill();
      g.strokeStyle = rgba(c.ink, 0.25); g.lineWidth = 0.008; g.stroke();
      g.restore();
    }
  }
};

const flame: Emblem = (g, t, c, e) => {
  halo(g, c.accent, 1, 0.45);
  g.globalCompositeOperation = "lighter";
  for (let i = 0; i < 46; i++) {
    const life = (t * (0.35 + noise(i) * 0.35) * Math.sqrt(e) + noise(i + 50)) % 1;
    const x = (noise(i + 100) - 0.5) * 1.05 * (1 - life * 0.75) + Math.sin(t * 3 + i) * 0.05, y = 0.62 - life * 1.5;
    const r = 0.27 * (1 - life) + 0.02;
    const f = g.createRadialGradient(x, y, 0, x, y, r);
    f.addColorStop(0, rgba(life < 0.25 ? c.ink : c.accent, 0.34 * (1 - life))); f.addColorStop(1, rgba(c.accent, 0));
    g.fillStyle = f; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.globalCompositeOperation = "source-over";
};

const sound: Emblem = (g, t, c, e) => {
  const n = 56;
  g.lineCap = "round"; g.lineWidth = 0.034;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU - Math.PI / 2, near = Math.min(i, n - i) / (n / 2);
    const v = 0.5 + 0.5 * Math.sin(near * 9 - t * 2.4) * Math.sin(t * 1.3 + near * 4);
    const r = 0.48, long = 0.05 + v * 0.16 * Math.min(e, 2.4) + 0.03;
    g.strokeStyle = rgba(v > 0.72 ? c.ink : c.accent, 0.5 + v * 0.5);
    g.beginPath(); g.moveTo(Math.cos(a) * r, Math.sin(a) * r); g.lineTo(Math.cos(a) * (r + long), Math.sin(a) * (r + long)); g.stroke();
  }
};

const core: Emblem = (g, t, c, e) => {
  halo(g, c.accent, 1, 0.3);
  for (const [i, r] of [0.93, 0.8, 0.66, 0.53].entries()) {
    const parts = 3 + i * 2, turn = t * (i % 2 ? -0.5 : 0.35) * e;
    g.strokeStyle = rgba(i % 2 ? c.ink : c.accent, 0.85); g.lineWidth = i % 2 ? 0.015 : 0.05;
    for (let k = 0; k < parts; k++) { g.beginPath(); g.arc(0, 0, r, turn + (k / parts) * TAU, turn + ((k + 0.62) / parts) * TAU); g.stroke(); }
  }
  g.fillStyle = c.accent;
  for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU - t * 0.35 * e; circle(g, Math.cos(a) * 0.73, Math.sin(a) * 0.73, 0.025); g.fill(); }
};

export const emblems: Record<Design["emblem"], Emblem> = { halftone, orb, planet, radar, pixel, crystal, flower, flame, sound, core };
