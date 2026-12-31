import { rgba, type Colors, type SceneId } from "../shared/look.ts";

/** Draws one frame. t is seconds, dt the seconds since the last frame (faster while the agent works). */
type Draw = (t: number, dt: number, mouse: { x: number; y: number }) => void;
type Make = (g: CanvasRenderingContext2D, w: number, h: number, c: Colors) => Draw;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: Math.max(1, Math.round(n)) }, (_, i) => make(i));
const TAU = Math.PI * 2;

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.beginPath();
  g.arc(x, y, Math.max(0, r), 0, TAU);
  g.fill();
}
function glow(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, alpha: number) {
  const f = g.createRadialGradient(x, y, 0, x, y, r);
  f.addColorStop(0, rgba(color, alpha));
  f.addColorStop(1, rgba(color, 0));
  g.fillStyle = f;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

const dots: Make = (g, w, h, c) => {
  const gap = Math.max(20, Math.sqrt((w * h) / 2600));
  return (t, _dt, m) => {
    g.fillStyle = rgba(c.ink, 0.26);
    g.beginPath();
    for (let y = gap / 2; y < h; y += gap) for (let x = gap / 2; x < w; x += gap) {
      const wave = Math.sin(x * 0.006 + t * 0.6) + Math.sin(y * 0.008 - t * 0.45) + Math.sin((x + y) * 0.004 + t * 0.3);
      const near = Math.max(0, 1 - Math.hypot(x - m.x * w, y - m.y * h) / 190);
      const r = gap * (0.05 + 0.055 * (wave + 3) / 2 + near * 0.17);
      g.moveTo(x + r, y);
      g.arc(x, y, r, 0, TAU);
    }
    g.fill();
  };
};

const stars: Make = (g, w, h, c) => {
  const place = () => ({ x: rand(-1, 1), y: rand(-1, 1), z: rand(0.08, 1), tint: Math.random() < 0.18, phase: rand(0, TAU) });
  const field = many(Math.min(420, (w * h) / 3200), place);
  const comet = { x: 0, y: 0, life: 0, wait: 3 };
  const size = Math.min(w, h) * 0.17;
  return (t, dt, m) => {
    glow(g, w * 0.2, h * 0.25, w * 0.45, c.accent, 0.09);
    glow(g, w * 0.85, h * 0.7, w * 0.4, c.ink, 0.08);
    const cx = w / 2 - (m.x - 0.5) * 40, cy = h / 2 - (m.y - 0.5) * 40, speed = dt * 0.035;
    for (const s of field) {
      s.z -= speed;
      const x = cx + (s.x / s.z) * w * 0.5, y = cy + (s.y / s.z) * h * 0.5;
      if (s.z < 0.05 || x < -20 || x > w + 20 || y < -20 || y > h + 20) { Object.assign(s, place(), { z: rand(0.6, 1) }); continue; }
      const alpha = Math.min(1, 0.4 + (1 - s.z) * 1.3) * (0.7 + 0.3 * Math.sin(t * 2 + s.phase));
      const r = (1 - s.z) * 1.9 + 0.6;
      const back = s.z + speed * 5;
      const px = cx + (s.x / back) * w * 0.5, py = cy + (s.y / back) * h * 0.5;
      if (Math.hypot(x - px, y - py) > 3) { // moving fast enough to leave a streak
        g.strokeStyle = rgba(s.tint ? c.accent : c.ink, alpha * 0.8);
        g.lineWidth = r;
        g.beginPath(); g.moveTo(px, py); g.lineTo(x, y); g.stroke();
      } else {
        g.fillStyle = rgba(s.tint ? c.accent : c.ink, alpha);
        dot(g, x, y, r);
      }
    }
    // A ringed planet: back of the ring, then the globe, then the front of the ring.
    const px = w * 0.87 - (m.x - 0.5) * 16, py = h * 0.24 - (m.y - 0.5) * 16;
    const ring = (from: number, to: number) => {
      for (const [k, a] of [[1.65, 0.5], [1.85, 0.3], [2, 0.16]]) {
        g.strokeStyle = rgba(c.accent, a);
        g.lineWidth = size * 0.05;
        g.beginPath(); g.ellipse(px, py, size * 0.5 * k, size * 0.13 * k, -0.35, from, to); g.stroke();
      }
    };
    ring(Math.PI, TAU);
    const shade = g.createRadialGradient(px - size * 0.2, py - size * 0.2, 0, px, py, size * 0.55);
    shade.addColorStop(0, c.accent); shade.addColorStop(1, c.bg);
    g.fillStyle = c.bg; dot(g, px, py, size * 0.5);
    g.globalAlpha = 0.8; g.fillStyle = shade; dot(g, px, py, size * 0.5); g.globalAlpha = 1;
    ring(0, Math.PI);
    comet.wait -= dt;
    if (comet.wait < 0) Object.assign(comet, { x: rand(0.1, 0.8) * w, y: rand(0, 0.35) * h, life: 1, wait: rand(5, 11) });
    if (comet.life > 0) {
      comet.life -= dt * 1.1; comet.x += dt * 620; comet.y += dt * 260;
      const tail = g.createLinearGradient(comet.x - 150, comet.y - 63, comet.x, comet.y);
      tail.addColorStop(0, rgba(c.ink, 0)); tail.addColorStop(1, rgba(c.ink, Math.max(0, comet.life)));
      g.strokeStyle = tail; g.lineWidth = 2;
      g.beginPath(); g.moveTo(comet.x - 150, comet.y - 63); g.lineTo(comet.x, comet.y); g.stroke();
    }
  };
};

const bubbles: Make = (g, w, h, c) => {
  const all = many(Math.min(70, w / 18), () => ({ x: rand(0, w), y: rand(0, h), r: rand(2, 13), p: rand(0, TAU) }));
  const fish = many(6, () => ({ x: rand(0, w), y: rand(0.25, 0.85) * h, s: rand(9, 26), v: rand(14, 40) * (Math.random() < 0.5 ? -1 : 1), p: rand(0, TAU) }));
  return (t, dt) => {
    for (let i = 0; i < 6; i++) { // light from the surface
      const x = w * (i / 5) + Math.sin(t * 0.25 + i * 1.7) * 70;
      const f = g.createLinearGradient(0, 0, 0, h * 0.85);
      f.addColorStop(0, rgba(c.accent, 0.13)); f.addColorStop(1, rgba(c.accent, 0));
      g.fillStyle = f;
      g.beginPath(); g.moveTo(x - 25, 0); g.lineTo(x + 45, 0); g.lineTo(x + 190, h * 0.85); g.lineTo(x - 50, h * 0.85); g.fill();
    }
    for (const f of fish) {
      f.x += f.v * dt;
      if (f.x < -60) f.x = w + 60; if (f.x > w + 60) f.x = -60;
      const y = f.y + Math.sin(t * 0.8 + f.p) * 12, d = Math.sign(f.v), wag = Math.sin(t * 7 + f.p) * f.s * 0.18;
      g.fillStyle = rgba(c.ink, 0.17);
      g.beginPath(); g.ellipse(f.x, y, f.s, f.s * 0.42, 0, 0, TAU); g.fill();
      g.beginPath(); g.moveTo(f.x - d * f.s * 0.8, y); g.lineTo(f.x - d * f.s * 1.55, y - f.s * 0.42 + wag); g.lineTo(f.x - d * f.s * 1.55, y + f.s * 0.42 + wag); g.fill();
    }
    g.lineWidth = 1.2;
    for (const b of all) {
      b.y -= dt * (14 + b.r * 4);
      if (b.y < -20) { b.y = h + 20; b.x = rand(0, w); }
      const x = b.x + Math.sin(t * 1.3 + b.p) * 9;
      g.strokeStyle = rgba(c.ink, 0.38);
      g.beginPath(); g.arc(x, b.y, b.r, 0, TAU); g.stroke();
      g.fillStyle = rgba(c.ink, 0.45); dot(g, x - b.r * 0.35, b.y - b.r * 0.35, b.r * 0.17);
    }
  };
};

const fireflies: Make = (g, w, h, c) => {
  const row = (n: number, low: number, high: number) => many(n, (i) => ({ x: (i + rand(0.2, 0.8)) * (w / n), s: rand(low, high) * h }));
  const layers = [{ trees: row(w / 60, 0.2, 0.38), a: 0.07 }, { trees: row(w / 95, 0.12, 0.28), a: 0.12 }];
  const flies = many(Math.min(48, w / 26), () => ({ x: rand(0, w), y: rand(h * 0.25, h), p: rand(0, TAU), q: rand(0.4, 1.1) }));
  return (t, dt) => {
    glow(g, w * 0.78, h * 0.16, h * 0.42, c.ink, 0.1);
    g.fillStyle = rgba(c.ink, 0.5); dot(g, w * 0.78, h * 0.16, h * 0.045);
    for (const { trees, a } of layers) {
      g.fillStyle = rgba(c.ink, a);
      g.beginPath();
      for (const { x, s } of trees) for (let k = 0; k < 3; k++) {
        const top = h - s + k * s * 0.24, half = s * (0.13 + k * 0.055);
        g.moveTo(x, top); g.lineTo(x + half, top + s * 0.42 + k * 6); g.lineTo(x - half, top + s * 0.42 + k * 6);
      }
      g.fill("nonzero");
    }
    for (const f of flies) {
      f.x += Math.sin(t * f.q + f.p) * dt * 24; f.y += Math.cos(t * f.q * 0.8 + f.p * 2) * dt * 17;
      const on = Math.max(0, Math.sin(t * f.q * 1.5 + f.p));
      glow(g, f.x, f.y, 19, c.accent, on * 0.42);
      g.fillStyle = rgba(c.accent, on); dot(g, f.x, f.y, 1.9);
    }
  };
};

const rain: Make = (g, w, h, c) => {
  const drops = many(Math.min(260, (w * h) / 5200), () => ({ x: rand(-100, w), y: rand(-h, h), z: rand(0.4, 1), ground: rand(0.86, 1) * h }));
  const rings: { x: number; y: number; r: number }[] = [];
  return (_t, dt) => {
    for (const d of drops) {
      d.y += dt * 640 * d.z; d.x += dt * 70 * d.z;
      if (d.y > d.ground) { if (rings.length < 60) rings.push({ x: d.x, y: d.ground, r: 0 }); d.y = rand(-140, -10); d.x = rand(-100, w); }
      g.strokeStyle = rgba(c.accent, 0.34 * d.z); g.lineWidth = d.z * 1.4;
      g.beginPath(); g.moveTo(d.x, d.y); g.lineTo(d.x - 2.3 * d.z, d.y - 21 * d.z); g.stroke();
    }
    g.lineWidth = 1;
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.r += dt * 32;
      if (r.r > 17) { rings.splice(i, 1); continue; }
      g.strokeStyle = rgba(c.accent, 0.42 * (1 - r.r / 17));
      g.beginPath(); g.ellipse(r.x, r.y, r.r, r.r * 0.32, 0, 0, TAU); g.stroke();
    }
  };
};

const snow: Make = (g, w, h, c) => {
  const flakes = many(Math.min(170, (w * h) / 7500), () => ({ x: rand(0, w), y: rand(0, h), r: rand(1, 4.4), p: rand(0, TAU) }));
  const hill = (base: number, size: number, a: number, shift: number) => {
    g.fillStyle = rgba(c.accent, a);
    g.beginPath(); g.moveTo(0, h);
    for (let x = 0; x <= w + 40; x += 40) g.lineTo(x, h * base + Math.sin(x * 0.0042 + shift) * h * size);
    g.lineTo(w, h); g.fill();
  };
  return (t, dt) => {
    hill(0.83, 0.05, 0.08, 0); hill(0.91, 0.04, 0.12, 2);
    for (const f of flakes) {
      f.y += dt * (12 + f.r * 11); f.x += Math.sin(t * 0.7 + f.p) * dt * 17;
      if (f.y > h + 6) { f.y = -6; f.x = rand(0, w); }
      g.fillStyle = rgba(c.accent, 0.16 + f.r * 0.07); dot(g, f.x, f.y, f.r);
    }
  };
};

const petals: Make = (g, w, h, c) => {
  const all = many(Math.min(60, w / 20), () => ({ x: rand(0, w), y: rand(-40, h), s: rand(5, 12), p: rand(0, TAU), v: rand(17, 42) }));
  return (t, dt) => {
    for (const p of all) {
      p.y += p.v * dt; p.x += (13 + Math.sin(t * 0.9 + p.p) * 27) * dt;
      if (p.y > h + 20) { p.y = -20; p.x = rand(-60, w); }
      if (p.x > w + 20) p.x = -20;
      g.save();
      g.translate(p.x, p.y); g.rotate(t * 0.6 + p.p); g.scale(1, 0.45 + 0.4 * Math.abs(Math.sin(t * 1.3 + p.p)));
      g.fillStyle = rgba(c.accent, 0.33);
      g.beginPath(); g.moveTo(0, -p.s); g.bezierCurveTo(p.s, -p.s * 0.6, p.s * 0.8, p.s * 0.7, 0, p.s); g.bezierCurveTo(-p.s * 0.8, p.s * 0.7, -p.s, -p.s * 0.6, 0, -p.s); g.fill();
      g.restore();
    }
  };
};

const aurora: Make = (g, w, h, c) => {
  const sky = many((w * h) / 9000, () => ({ x: rand(0, w), y: rand(0, h * 0.8), r: rand(0.4, 1.3), p: rand(0, TAU) }));
  return (t) => {
    for (const s of sky) { g.fillStyle = rgba(c.ink, 0.3 + 0.28 * Math.sin(t + s.p)); dot(g, s.x, s.y, s.r); }
    for (let k = 0; k < 4; k++) {
      const base = h * (0.24 + k * 0.09), tall = h * (0.36 + 0.05 * Math.sin(t * 0.3 + k));
      const edge = (x: number) => base + Math.sin(x * 0.0032 + t * 0.32 + k * 1.4) * h * 0.07 + Math.sin(x * 0.0085 - t * 0.45 + k) * h * 0.03;
      const f = g.createLinearGradient(0, base - tall * 0.8, 0, base + h * 0.12);
      const color = k % 2 ? c.ink : c.accent;
      f.addColorStop(0, rgba(color, 0)); f.addColorStop(0.8, rgba(color, k % 2 ? 0.07 : 0.2)); f.addColorStop(1, rgba(color, 0));
      g.fillStyle = f;
      g.beginPath(); g.moveTo(0, edge(0));
      for (let x = 0; x <= w + 16; x += 16) g.lineTo(x, edge(x));
      for (let x = w + 16; x >= 0; x -= 16) g.lineTo(x, edge(x) - tall * (0.72 + 0.28 * Math.sin(x * 0.019 + t * 0.7 + k)));
      g.fill();
    }
    g.fillStyle = rgba(c.ink, 0.08);
    g.beginPath(); g.moveTo(0, h);
    for (let x = 0; x <= w + 60; x += 60) g.lineTo(x, h * 0.87 - Math.abs(Math.sin(x * 0.0057 + 1)) * h * 0.13);
    g.lineTo(w, h); g.fill();
  };
};

const embers: Make = (g, w, h, c) => {
  const all = many(Math.min(110, w / 12), () => ({ x: rand(0, w), y: rand(0, h), r: rand(0.8, 2.9), v: rand(24, 88), p: rand(0, TAU) }));
  return (t, dt) => {
    const f = g.createLinearGradient(0, h, 0, h * 0.42);
    f.addColorStop(0, rgba(c.accent, 0.28 + 0.05 * Math.sin(t * 1.6))); f.addColorStop(1, rgba(c.accent, 0));
    g.fillStyle = f; g.fillRect(0, h * 0.42, w, h * 0.58);
    g.fillStyle = rgba(c.bg, 0.72); // the mountain, with lava running down it
    g.beginPath(); g.moveTo(w * 0.52, h); g.lineTo(w * 0.73, h * 0.6); g.lineTo(w * 0.79, h * 0.6); g.lineTo(w, h); g.fill();
    glow(g, w * 0.76, h * 0.6, h * 0.22, c.accent, 0.42 + 0.1 * Math.sin(t * 2.3));
    g.strokeStyle = rgba(c.accent, 0.62); g.lineWidth = 3; g.lineJoin = "round";
    g.beginPath(); g.moveTo(w * 0.755, h * 0.6); g.lineTo(w * 0.748, h * 0.7); g.lineTo(w * 0.77, h * 0.79); g.lineTo(w * 0.757, h * 0.9); g.lineTo(w * 0.78, h); g.stroke();
    for (const e of all) {
      e.y -= e.v * dt; e.x += Math.sin(t * 1.4 + e.p) * dt * 21;
      if (e.y < -10) { e.y = h + 10; e.x = rand(0, w); }
      const a = Math.min(1, e.y / h + 0.15) * (0.6 + 0.4 * Math.sin(t * 6 + e.p));
      g.fillStyle = rgba(c.accent, Math.max(0, a)); dot(g, e.x, e.y, e.r);
    }
  };
};

const grid: Make = (g, w, h, c) => {
  const top = h * 0.62;
  const sky = many(w / 14, () => ({ x: rand(0, w), y: rand(0, top), r: rand(0.4, 1.3) }));
  return (t, _dt, m) => {
    g.fillStyle = rgba(c.ink, 0.55);
    for (const s of sky) dot(g, s.x, s.y, s.r);
    const r = Math.min(w, h) * 0.25, cx = w / 2 - (m.x - 0.5) * 24;
    g.save();
    g.beginPath(); g.rect(0, 0, w, top); g.clip();
    glow(g, cx, top - r * 0.35, r * 2, c.accent, 0.26);
    const sun = g.createLinearGradient(0, top - r * 1.35, 0, top);
    sun.addColorStop(0, rgba(c.accent, 0.3)); sun.addColorStop(0.75, rgba(c.accent, 0.6));
    g.fillStyle = sun; dot(g, cx, top - r * 0.35, r);
    g.fillStyle = c.bg;
    for (let i = 0; i < 7; i++) g.fillRect(cx - r, top - r * 0.8 + ((i + (t * 0.35) % 1) / 7) * r * 0.85, r * 2, 1 + i * 1.4);
    g.restore();
    g.strokeStyle = rgba(c.accent, 0.6); g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(0, top); g.lineTo(w, top);
    for (let i = 0; i < 16; i++) { const y = top + (h - top) * ((i + (t * 0.8) % 1) / 16) ** 2.3; g.moveTo(0, y); g.lineTo(w, y); }
    for (let i = -22; i <= 22; i++) { g.moveTo(cx + i * w * 0.022, top); g.lineTo(cx + i * w * 0.16, h); }
    g.stroke();
  };
};

const code: Make = (g, w, h, c) => {
  const size = 17, letters = "01<>[]{}/=+*#%&?ｱｲｳｴｵｶｷｸｹｺｻｼｽﾀﾁﾂﾃ";
  const columns = many(Math.min(75, w / size), (i) => ({ x: i * Math.max(size, w / 75), y: rand(-h, h), v: rand(60, 170), seed: Math.floor(rand(0, 999)) }));
  return (t, dt) => {
    g.font = `${size - 3}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
    for (const k of columns) {
      k.y += k.v * dt;
      if (k.y > h + size * 14) { k.y = rand(-220, 0); k.v = rand(60, 170); }
      const head = Math.floor(k.y / size);
      for (let i = 0; i < 13; i++) {
        const row = head - i;
        if (row < 0 || row * size > h) continue;
        const change = (row * 7 + k.seed + (i === 0 ? Math.floor(t * 12) : Math.floor(t * 0.7 + row))) % letters.length;
        g.fillStyle = rgba(i ? c.accent : c.ink, i ? 0.48 * (1 - i / 13) : 0.8);
        g.fillText(letters[change], k.x, row * size);
      }
    }
  };
};

const blueprint: Make = (g, w, h, c) => {
  const gear = (x: number, y: number, r: number, teeth: number, turn: number) => {
    g.beginPath();
    for (let i = 0; i < teeth * 4; i++) {
      const a = turn + (i / (teeth * 4)) * TAU, k = i % 4 < 2 ? r : r * 0.86;
      g.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
    }
    g.closePath(); g.stroke();
    g.beginPath(); g.arc(x, y, r * 0.62, 0, TAU); g.moveTo(x + r * 0.2, y); g.arc(x, y, r * 0.2, 0, TAU); g.stroke();
    g.setLineDash([8, 6]);
    g.beginPath(); g.moveTo(x - r * 1.25, y); g.lineTo(x + r * 1.25, y); g.moveTo(x, y - r * 1.25); g.lineTo(x, y + r * 1.25); g.stroke();
    g.setLineDash([]);
  };
  return (t, _dt, m) => {
    for (const [gap, alpha] of [[24, 0.09], [120, 0.2]]) {
      g.strokeStyle = rgba(c.ink, alpha); g.lineWidth = 1; g.beginPath();
      for (let x = 0; x < w; x += gap) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, h); }
      for (let y = 0; y < h; y += gap) { g.moveTo(0, y + 0.5); g.lineTo(w, y + 0.5); }
      g.stroke();
    }
    g.strokeStyle = rgba(c.ink, 0.38); g.lineWidth = 1.5;
    const r = Math.min(w, h) * 0.2, x = w * 0.84, y = h * 0.3;
    gear(x, y, r, 16, t * 0.15);
    gear(x - r * 1.16, y + r * 1.16, r * 0.7, 11, -t * 0.218 + 0.1);
    gear(w * 0.3, h * 0.86, r * 0.8, 13, -t * 0.12);
    g.strokeStyle = rgba(c.ink, 0.22);
    g.beginPath(); g.moveTo(m.x * w, 0); g.lineTo(m.x * w, h); g.moveTo(0, m.y * h); g.lineTo(w, m.y * h); g.stroke();
  };
};

const confetti: Make = (g, w, h, c) => {
  const bits = many(Math.min(130, (w * h) / 9000), (i) => ({ x: rand(0, w), y: rand(0, h), s: rand(5, 15), v: rand(12, 40), a: rand(0, TAU), spin: rand(-1.5, 1.5), kind: i % 4 }));
  return (t, dt, m) => {
    for (const b of bits) {
      b.y += b.v * dt; b.x += Math.sin(t * 0.7 + b.a) * 14 * dt + (m.x - 0.5) * 10 * dt; b.a += b.spin * dt;
      if (b.y > h + 20) { b.y = -20; b.x = rand(0, w); }
      g.save(); g.translate(b.x, b.y); g.rotate(b.a);
      g.fillStyle = g.strokeStyle = rgba(b.kind % 2 ? c.accent : c.ink, b.kind % 2 ? 0.42 : 0.2);
      if (b.kind === 0) dot(g, 0, 0, b.s / 2);
      else if (b.kind === 1) g.fillRect(-b.s / 2, -b.s / 5, b.s, b.s / 2.5);
      else if (b.kind === 2) { g.lineWidth = 3; g.beginPath(); g.arc(0, 0, b.s / 2, 0, TAU); g.stroke(); }
      else { g.lineWidth = 3; g.lineCap = "round"; g.beginPath(); for (let i = 0; i <= 12; i++) g.lineTo(i * 2.4 - 14, Math.sin(i * 1.1) * 4); g.stroke(); }
      g.restore();
    }
  };
};

const clouds: Make = (g, w, h, c) => {
  const p = 8, puffs = many(w / 170, (i) => ({ x: rand(0, w), y: rand(0, h * 0.6), v: rand(5, 18), size: 4 + (i % 4) }));
  const hill = (x: number, far: number) => Math.round((Math.sin(x * 0.004 + far * 2) + Math.sin(x * 0.011 + far)) * 3 + 9 - far * 3) * p;
  return (t, dt, m) => {
    g.fillStyle = "rgba(255,255,255,.85)";
    for (const b of puffs) {
      b.x += b.v * dt;
      if (b.x > w + 40) b.x = -b.size * p * 4;
      const x = Math.round(b.x / p) * p, y = Math.round(b.y / p) * p, s = b.size;
      g.fillRect(x, y, s * 3 * p, 2 * p); g.fillRect(x + p * 2, y - p, (s * 3 - 5) * p, p); g.fillRect(x + s * p, y - 3 * p, s * p, 2 * p);
    }
    for (const far of [1, 0]) {
      g.fillStyle = rgba(c.ink, far ? 0.16 : 0.34);
      for (let x = 0; x < w; x += p) { const top = hill(x + (m.x * 60 + t * 4) * (far ? 0.4 : 1), far) + (far ? 9 * p : 0); g.fillRect(x, h - top, p, top); }
    }
    g.fillStyle = rgba(c.accent, 0.75);
    for (let i = 0; i < 6; i++) { // spinning coins
      const x = Math.round((w * (i + 0.5)) / 6 / p) * p, y = h - 19 * p + Math.round(Math.sin(t * 2 + i)) * p, turn = Math.abs(Math.round(Math.cos(t * 2.5 + i) * 2)) + 1;
      g.fillRect(x - turn * p / 2, y, turn * p, 3 * p);
    }
  };
};

export const scenes: Record<Exclude<SceneId, "none">, Make> = { dots, stars, bubbles, fireflies, rain, snow, petals, aurora, embers, grid, code, blueprint, confetti, clouds };
