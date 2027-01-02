import { toSpeaker } from "./speak.ts";
import { useEffect, useRef, useState } from "preact/hooks";
import { brightness, contrast, OPTIONS, resolveLook, wear, type Appearance, type Colors, type Design, type SceneId } from "../shared/look.ts";
import { applyHud } from "./arrange.tsx";
import { cursorEffect } from "./cursor.ts";
import { emblems } from "./emblems.ts";
import { animate, wake } from "./pace.ts";
import { scenes } from "./scenes.ts";

const useMedia = (query: string) => {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const change = () => setOn(m.matches);
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, [query]);
  return on;
};
export const useDark = () => useMedia("(prefers-color-scheme: dark)");
/** "auto" follows the computer's own reduce-motion setting. */
export function useMotion(a: Appearance): "full" | "calm" | "off" {
  const less = useMedia("(prefers-reduced-motion: reduce)");
  return a.motion === "auto" ? (less ? "off" : "full") : a.motion;
}

/** Opening the app with ?plain skips custom CSS, in case it hides something. */
export const skipCss = new URLSearchParams(location.search).has("plain");
if (new URLSearchParams(location.search).has("desktop")) document.documentElement.dataset.desktop = "";
const customCss = document.createElement("style");
document.head.append(customCss);
let shown = "";

/** Puts the look on the page. A new theme spreads out from the last click. */
export function applyLook(a: Appearance, look: Colors & { scene: string }, motion: string) {
  const root = document.documentElement;
  const set = () => {
    for (const k of Object.keys(OPTIONS) as (keyof typeof OPTIONS)[]) root.dataset[k.toLowerCase()] = a[k];
    applyHud(a.hud, a.layout);
    Object.assign(root.dataset, { motion, still: String(a.motion === "off"), entrance: motion === "off" ? "none" : a.entrance, scene: look.scene });
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", look.bg); // the desktop app matches its window to this
    root.style.fontSize = `${a.textSize}px`;
    root.style.colorScheme = root.dataset.scheme = brightness(look.bg) < 0.2 ? "dark" : "light";
    const on = contrast(look.accent, "#0a0a0a") > contrast(look.accent, "#ffffff") ? "#0a0a0a" : "#ffffff";
    for (const [k, v] of Object.entries({ bg: look.bg, ink: look.ink, accent: look.accent, "on-accent": on })) root.style.setProperty(`--${k}`, v);
    root.style.setProperty("--icon-filter", a.color && look.accent !== look.ink ? "none" : "grayscale(1)");
    if (!skipCss) customCss.textContent = a.css;
  };
  const colors = [look.bg, look.ink, look.accent, look.scene, a.layout, a.frame].join();
  const spread = shown && shown !== colors && motion !== "off" && a.theme !== "custom" && "startViewTransition" in document;
  shown = colors;
  if (spread) {
    const change = document.startViewTransition(set);
    change.ready.catch(() => {}); // skipped when the page is hidden; the new look is applied either way
    change.finished.catch(() => {});
  } else set();
}
addEventListener("pointerdown", (e) => {
  document.documentElement.style.setProperty("--click-x", `${e.clientX}px`);
  document.documentElement.style.setProperty("--click-y", `${e.clientY}px`);
}, true);

/** The moving background. It speeds up while an agent is working. */
export function Backdrop(p: { look: Colors & { scene: SceneId | "picture" }; strength: number; motion: "full" | "calm" | "off"; working: boolean; picture: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const working = useRef(p.working);
  working.current = p.working;
  const { bg, ink, accent, scene } = p.look;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || scene === "none" || scene === "picture") return;
    const g = canvas.getContext("2d")!;
    const mouse = { x: 0.5, y: 0.5 }, eased = { x: 0.5, y: 0.5 };
    let draw: ReturnType<(typeof scenes)["dots"]>;
    let w = 0, h = 0, t = 20, boost = 1, stop = () => {};
    const paint = (dt: number) => { g.clearRect(0, 0, w, h); draw(t, dt, eased); };
    const size = () => {
      const scale = Math.min(devicePixelRatio || 1, 1.5);
      w = innerWidth; h = innerHeight;
      canvas.width = w * scale; canvas.height = h * scale;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      draw = scenes[scene](g, w, h, { bg, ink, accent });
      paint(0.016);
    };
    const tick = (gap: number) => {
      boost += ((working.current ? 3.2 : 1) - boost) * 0.04;
      const dt = gap / 1000 * boost * (p.motion === "calm" ? 0.35 : 1);
      t += dt;
      eased.x += (mouse.x - eased.x) * 0.06; eased.y += (mouse.y - eased.y) * 0.06;
      paint(dt);
    };
    const move = (e: PointerEvent) => { mouse.x = e.clientX / w; mouse.y = e.clientY / h; };
    size();
    addEventListener("resize", size);
    if (p.motion !== "off") { stop = animate(tick, () => working.current, p.motion === "calm" ? 45 : 0); addEventListener("pointermove", move); }
    return () => { stop(); removeEventListener("resize", size); removeEventListener("pointermove", move); };
  }, [bg, ink, accent, scene, p.motion]);
  useEffect(wake, [p.working]);
  if (scene === "none") return null;
  const style = { opacity: p.strength / 100 };
  return scene === "picture"
    ? <div class="backdrop picture" style={{ ...style, backgroundImage: `url(/api/background?v=${p.picture})` }} />
    : <canvas ref={ref} class="backdrop" style={style} aria-hidden="true" />;
}

/** The animated figure that stands for an agent. It speeds up while the agent works. */
export function Emblem(p: { kind: Design["emblem"]; look: Colors; size: number; motion: string; working?: boolean; icon?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const working = useRef(p.working);
  working.current = p.working;
  const { bg, ink, accent } = p.look;
  useEffect(() => {
    const canvas = ref.current!, g = canvas.getContext("2d")!, px = p.size * Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = px;
    let t = 7, e = 1;
    const paint = () => {
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, px, px);
      g.setTransform(px / 2, 0, 0, px / 2, px / 2, px / 2);
      emblems[p.kind](g, t, { bg, ink, accent }, e);
    };
    const tick = (gap: number) => {
      e += ((working.current ? 2.6 : 1) - e) * 0.05;
      t += gap / 1000 * (p.motion === "calm" ? 0.4 : 1);
      paint();
    };
    paint();
    return p.motion === "off" ? undefined : animate(tick, () => !!working.current);
  }, [p.kind, p.size, p.motion, bg, ink, accent]);
  return <span class="emblem" style={{ width: `${p.size}px`, height: `${p.size}px` }}><canvas ref={ref} aria-hidden="true" />{p.icon && <span class="icon">{p.icon}</span>}</span>;
}

export function Cursor(p: { kind: Design["cursor"]; look: Colors; motion: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { bg, ink, accent } = p.look;
  const kind = p.motion === "off" ? "none" : p.kind;
  useEffect(() => (kind === "none" ? undefined : cursorEffect(ref.current!, kind, { bg, ink, accent }, p.motion === "calm")), [kind, bg, ink, accent, p.motion]);
  return kind === "none" ? null : <canvas ref={ref} class="cursor" aria-hidden="true" />;
}

/** A still, miniature version of a theme for the picker, drawn with its own layout, shapes and font. */
export function ThemeCard(p: { name: string; a: Appearance; dark: boolean; on: boolean; onPick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { bg, ink, accent, scene } = resolveLook(p.a, p.dark);
  const a = p.a;
  useEffect(() => {
    const g = ref.current!.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = bg;
    g.fillRect(0, 0, 240, 140);
    g.scale(0.4, 0.4); // drawn as a larger page, so the details keep their proportions
    if (scene !== "none" && scene !== "picture") scenes[scene](g, 600, 350, { bg, ink, accent })(21, 0.016, { x: 0.5, y: 0.5 });
    g.setTransform(26, 0, 0, 26, 152, 48);
    emblems[a.emblem](g, 7, { bg, ink, accent }, 1);
  }, [bg, ink, accent, scene, a.emblem]);
  return (
    <button type="button" class="theme-card" aria-pressed={p.on} onClick={p.onPick}>
      <span class="sample" style={{ "--bg": bg, "--ink": ink, "--accent": accent, color: ink }}><canvas ref={ref} width={240} height={140} />
        <span class={`mini l-${a.layout} f-${a.frame} m-${a.messages} c-${a.corners}`}><i /><b /><u /></span></span>
      <span class={`t-${a.titleFont === "same" ? a.font : a.titleFont}`}>{p.name}</span>
    </button>
  );
}

let audio: AudioContext | undefined;
export const chimeOn = (speaker: string) => { if (audio) void toSpeaker(audio, speaker); chimeSpeaker = speaker; };
let chimeSpeaker = "";
/** Two soft notes: rising when an answer is ready, repeated when the agent needs an answer from you. */
export function chime(kind: "done" | "ask") {
  if (!audio) { audio = new AudioContext(); void toSpeaker(audio, chimeSpeaker); }
  const notes = kind === "done" ? [523, 784] : [659, 659];
  for (const [i, pitch] of notes.entries()) {
    const at = audio.currentTime + i * 0.14, tone = audio.createOscillator(), volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.08, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.45);
    tone.connect(volume).connect(audio.destination);
    tone.start(at); tone.stop(at + 0.5);
  }
}

export const lookFor = (a: Appearance, agentTheme: string, dark: boolean) => {
  const appearance = agentTheme ? { ...wear(a, agentTheme), hud: a.hud } : a;
  return { appearance, look: resolveLook(appearance, dark) };
};
