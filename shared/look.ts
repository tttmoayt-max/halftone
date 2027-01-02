// Themes and appearance settings, used by both the server and the interface.

import { cleanHud, isArranged, NORMAL, type Hud } from "./hud.ts";

/** The moving backgrounds. Each one is drawn in the theme's own colors (web/scenes.ts). */
export const SCENES = {
  none: "None", dots: "Halftone dots", stars: "Space", bubbles: "Ocean", fireflies: "Fireflies", rain: "Rain", snow: "Snow",
  petals: "Petals", aurora: "Northern lights", embers: "Embers", grid: "Arcade", code: "Falling code",
  blueprint: "Blueprint", confetti: "Confetti", clouds: "Pixel clouds",
} as const;
export type SceneId = keyof typeof SCENES;

export interface Colors { bg: string; ink: string; accent: string }

/** Every choice that shapes the app. Each name here is matched by a rule in web/looks.css, or a drawing in web/emblems.ts or web/cursor.ts. */
export const OPTIONS = {
  layout: ["home", "classic", "floating", "top", "dock", "focus"],
  frame: ["flat", "glass", "hud", "neon", "window", "pixel", "sketch", "raised", "paper", "soft"],
  messages: ["soft", "blocks", "outline", "plain", "bubbles", "comic", "terminal", "letter", "hud"],
  emblem: ["halftone", "orb", "planet", "radar", "pixel", "crystal", "flower", "flame", "sound", "core"],
  cursor: ["none", "stardust", "bubbles", "sparks", "petals", "pixels", "ink"],
  font: ["sans", "modern", "book", "serif", "mono", "rounded", "typewriter", "future", "pixel", "handwritten", "console", "bubbly", "fantasy"],
  titleFont: ["same", "sans", "modern", "book", "serif", "mono", "rounded", "typewriter", "future", "pixel", "handwritten", "console", "bubbly", "fantasy"],
  /** What the agent's answers are written in. */
  answerFont: ["same", "sans", "modern", "book", "serif", "mono", "rounded", "typewriter", "future", "pixel", "handwritten", "console", "bubbly", "fantasy"],
  /** The message box: one line with buttons beside it, or a card with its buttons underneath the words. */
  composer: ["bar", "card"],
  /** The buttons under a message. */
  actions: ["words", "icons"],
  titles: ["plain", "glow", "outline", "gradient", "glitch", "engraved"],
  spacing: ["compact", "normal", "roomy"],
  corners: ["square", "soft", "round"],
  width: ["narrow", "normal", "wide"],
  entrance: ["rise", "fade", "pop", "slide", "none"],
  working: ["dots", "wave", "orbit", "bar", "pulse", "emblem"],
  sidebar: ["left", "right"],
  /** What shows while an agent works: its task list, one line, or every step it takes. */
  steps: ["tasks", "line", "all"],
  motion: ["auto", "full", "calm", "off"],
} as const;
type Options = typeof OPTIONS;
type Picks = { [K in keyof Options]: Options[K][number] };
/** What a theme decides. Which side the list is on, what shows during work and how much moves stay up to the person. */
export type Design = Omit<Picks, "sidebar" | "steps" | "motion">;

export const PLAIN: Design = {
  layout: "classic", frame: "flat", messages: "blocks", emblem: "halftone", cursor: "none", font: "sans", titleFont: "same", answerFont: "same", titles: "plain", composer: "bar", actions: "words",
  spacing: "normal", corners: "square", width: "normal", entrance: "rise", working: "dots",
};
export interface Theme extends Colors { id: string; name: string; scene: SceneId; design: Partial<Design> }

const theme = (id: string, name: string, bg: string, ink: string, accent: string, scene: SceneId, design: Partial<Design> = {}): Theme =>
  ({ id, name, bg, ink, accent, scene, design });

/** The look that new copies of Halftone start with. */
const TIDE: Partial<Design> = {
  layout: "home", frame: "soft", messages: "soft", font: "modern", corners: "round", composer: "card", actions: "icons", entrance: "rise", working: "wave",
};
/** A calm, paper-like look. */
const CLAY: Partial<Design> = {
  layout: "home", frame: "soft", messages: "soft", font: "modern", titleFont: "book", answerFont: "book", corners: "round", composer: "card", actions: "icons", entrance: "fade", working: "pulse",
};
/** Themes that are really two, one for when the computer is set to light and one for dark. */
const PAIRS: Record<string, [string, string]> = { system: ["light", "dark"], tide: ["tide-light", "tide-dark"], clay: ["clay-light", "clay-dark"] };

/** Add a theme by adding a line: colors, background, then anything that differs from PLAIN. */
export const THEMES: Theme[] = [
  theme("tide-light", "Tide, light", "#f4f7f8", "#0f1a1f", "#0a6075", "none", TIDE),
  theme("tide-dark", "Tide, dark", "#10181c", "#e9f1f3", "#5ccbe0", "none", TIDE),
  theme("clay-light", "Clay, light", "#faf9f5", "#141413", "#b04f2f", "none", CLAY),
  theme("clay-dark", "Clay, dark", "#262624", "#f7f5ee", "#e08a6b", "none", CLAY),
  theme("light", "White", "#ffffff", "#0a0a0a", "#0a0a0a", "none"),
  theme("dark", "Black", "#0a0a0a", "#f5f5f5", "#f5f5f5", "none"),
  theme("halftone", "Halftone", "#ffffff", "#0a0a0a", "#0a0a0a", "dots", { layout: "floating", messages: "outline", titles: "outline" }),
  theme("space", "Space", "#060917", "#e9edff", "#ffcf70", "stars",
    { layout: "floating", frame: "hud", messages: "hud", emblem: "planet", cursor: "stardust", font: "future", titles: "glow", working: "orbit", entrance: "fade" }),
  theme("ocean", "Ocean", "#04212d", "#e0f5f4", "#5ce0d2", "bubbles",
    { layout: "floating", frame: "glass", messages: "bubbles", emblem: "orb", cursor: "bubbles", font: "bubbly", corners: "round", working: "wave" }),
  theme("forest", "Forest", "#0d1b13", "#eaf3e1", "#d9ea68", "fireflies",
    { frame: "paper", messages: "letter", emblem: "flower", cursor: "stardust", font: "serif", titleFont: "fantasy", corners: "soft", spacing: "roomy", working: "pulse", entrance: "fade" }),
  theme("aurora", "Northern lights", "#05141a", "#e5faf3", "#7cf0b4", "aurora",
    { layout: "focus", frame: "glass", messages: "bubbles", emblem: "sound", cursor: "stardust", titles: "gradient", corners: "round", working: "wave", entrance: "slide" }),
  theme("rain", "Rainy day", "#17202a", "#e0e8ef", "#93c6ec", "rain",
    { layout: "focus", frame: "glass", messages: "plain", emblem: "orb", font: "typewriter", corners: "soft", width: "narrow", working: "pulse", entrance: "fade" }),
  theme("snow", "Snow", "#edf3f8", "#12202b", "#1d5c87", "snow",
    { layout: "floating", frame: "raised", messages: "bubbles", emblem: "crystal", font: "rounded", corners: "round", working: "orbit", entrance: "pop" }),
  theme("blossom", "Blossom", "#fff2f4", "#381923", "#b02e59", "petals",
    { layout: "floating", frame: "paper", messages: "letter", emblem: "flower", cursor: "petals", font: "serif", titleFont: "handwritten", corners: "round", working: "pulse" }),
  theme("ember", "Volcano", "#180a07", "#ffeae0", "#ff7d42", "embers",
    { layout: "top", frame: "neon", emblem: "flame", cursor: "sparks", titleFont: "fantasy", titles: "glow", corners: "soft", working: "bar" }),
  theme("arcade", "Arcade", "#150a2a", "#ffe8fa", "#ff62c5", "grid",
    { layout: "dock", frame: "neon", messages: "outline", emblem: "pixel", cursor: "pixels", font: "future", titleFont: "pixel", titles: "glitch", corners: "soft", working: "wave", entrance: "pop" }),
  theme("terminal", "Terminal", "#020a04", "#b8f7c3", "#40ff71", "code",
    { layout: "top", frame: "hud", messages: "terminal", emblem: "radar", cursor: "pixels", font: "console", titles: "glow", spacing: "compact", width: "wide", working: "bar", entrance: "none" }),
  theme("comic", "Comic book", "#fff3b0", "#15110a", "#c8102e", "dots",
    { layout: "floating", frame: "sketch", messages: "comic", emblem: "halftone", cursor: "ink", font: "handwritten", titleFont: "bubbly", titles: "outline", corners: "round", working: "emblem", entrance: "pop" }),
  theme("desktop95", "Old computer", "#c6c6c6", "#0b0b0b", "#000080", "none",
    { layout: "floating", frame: "window", messages: "outline", emblem: "pixel", font: "sans", titleFont: "pixel", spacing: "compact", working: "bar", entrance: "none" }),
  theme("spellbook", "Spellbook", "#1c1226", "#f4e8cf", "#e2b35c", "fireflies",
    { layout: "floating", frame: "paper", messages: "letter", emblem: "core", cursor: "sparks", font: "serif", titleFont: "fantasy", titles: "engraved", corners: "soft", spacing: "roomy", working: "emblem", entrance: "fade" }),
  theme("blueprint", "Blueprint", "#0a3266", "#f0f6ff", "#ffffff", "blueprint",
    { frame: "sketch", messages: "outline", emblem: "crystal", cursor: "ink", font: "handwritten", titles: "outline", working: "orbit", entrance: "slide" }),
  theme("candy", "Candy", "#ffe3f3", "#4a1239", "#a3127a", "confetti",
    { layout: "dock", frame: "raised", messages: "bubbles", emblem: "orb", cursor: "bubbles", font: "bubbly", corners: "round", working: "dots", entrance: "pop" }),
  theme("quest", "8-bit quest", "#a6deff", "#0e1d36", "#9c1a20", "clouds",
    { layout: "floating", frame: "pixel", messages: "blocks", emblem: "pixel", cursor: "pixels", font: "pixel", working: "emblem", entrance: "pop" }),
];

export type Appearance = Picks & {
  /** A theme id, "system", "tide" or "clay" (light or dark to match the computer), or "custom". */
  theme: string;
  /** The saved theme this look came from, if any. */
  wearing: string;
  /** false shows any theme in black and white. */
  color: boolean;
  custom: Colors;
  /** "theme" uses the theme's own background. "picture" uses the person's picture. */
  scene: SceneId | "theme" | "picture";
  sceneStrength: number;
  textSize: number;
  sounds: boolean;
  css: string;
  /** Where the pieces of the screen were moved to. It stays when the theme changes. */
  hud: Hud;
  /** Themes the person saved. */
  mine: SavedLook[];
};
export type Look = Omit<Appearance, "mine">;
export interface SavedLook { id: string; name: string; look: Look }

/** Fills in whatever a saved look doesn't say. */
const BASE: Appearance = {
  ...PLAIN, sidebar: "left", steps: "tasks", motion: "auto",
  theme: "system", wearing: "", color: true, custom: { bg: "#101418", ink: "#f2f2ee", accent: "#ffb454" }, scene: "theme", sceneStrength: 80,
  textSize: 16, sounds: false, css: "", hud: NORMAL, mine: [],
};
/** What a new copy of the app looks like. */
export const DEFAULT_APPEARANCE: Appearance = { ...BASE, ...TIDE, theme: "tide" };

const SAVED = /^mine-[a-z0-9-]{1,60}$/;
/** Saved themes count even if they're gone: the app then shows its own look. */
export const isTheme = (id: unknown): id is string =>
  Object.hasOwn(PAIRS, String(id)) || id === "custom" || THEMES.some((t) => t.id === id) || (typeof id === "string" && SAVED.test(id));

/** Puts on a whole theme: its colors, shapes, fonts, emblem and effects. */
export function wear(a: Appearance, id: string): Appearance {
  const saved = a.mine.find((m) => m.id === id);
  if (saved) return { ...saved.look, wearing: id, hud: isArranged(saved.look.hud) ? saved.look.hud : a.hud, mine: a.mine, motion: a.motion, sounds: a.sounds, sidebar: a.sidebar, steps: a.steps, textSize: a.textSize };
  if (id === "custom") return { ...a, theme: id, wearing: "" };
  if (SAVED.test(id)) return a;
  return { ...a, ...PLAIN, ...THEMES.find((t) => t.id === (PAIRS[id]?.[0] ?? id))?.design, theme: id, wearing: "", scene: "theme", css: "" };
}

export function cleanAppearance(raw: unknown): Appearance {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const d = BASE;
  const number = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;
  const color = (v: unknown, fallback: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback);
  // Looks saved before themes had shapes take on their theme's shape, except where the person had changed something.
  const shape = r.frame === undefined ? THEMES.find((t) => t.id === r.theme)?.design as Record<string, string> | undefined : undefined;
  const picked = Object.fromEntries(Object.entries(OPTIONS).map(([k, all]) => {
    const usual = d[k as keyof Options];
    const value = (all as readonly string[]).includes(r[k]) ? r[k] : usual;
    return [k, value === usual ? shape?.[k] ?? value : value];
  })) as Picks;
  return {
    ...picked,
    theme: isTheme(r.theme) && !SAVED.test(r.theme) ? r.theme : d.theme,
    wearing: typeof r.wearing === "string" && SAVED.test(r.wearing) ? r.wearing : "",
    color: r.color !== false,
    custom: { bg: color(r.custom?.bg, d.custom.bg), ink: color(r.custom?.ink, d.custom.ink), accent: color(r.custom?.accent, d.custom.accent) },
    scene: r.scene === "theme" || r.scene === "picture" || Object.hasOwn(SCENES, r.scene ?? "") ? r.scene : d.scene,
    sceneStrength: number(r.sceneStrength, 0, 100, d.sceneStrength),
    textSize: number(r.textSize, 13, 22, d.textSize),
    sounds: r.sounds === true,
    css: typeof r.css === "string" ? r.css.slice(0, 20_000) : "",
    hud: cleanHud(r.hud),
    mine: (Array.isArray(r.mine) ? r.mine : []).slice(0, 40).flatMap((m: any): SavedLook[] => {
      if (!m || typeof m.id !== "string" || !SAVED.test(m.id)) return [];
      const { mine: _, ...look } = cleanAppearance({ ...m.look, mine: [] });
      return [{ id: m.id, name: String(m.name ?? "").trim().slice(0, 40) || "My theme", look }];
    }),
  };
}

/** Saves the current look as a theme of its own, or over the saved one with that id. */
export function saveLook(a: Appearance, name: string, id = `mine-${crypto.randomUUID()}`): Appearance {
  const { mine, ...look } = a;
  const saved = { id, name: name.trim().slice(0, 40) || "My theme", look: { ...look, wearing: "" } };
  return { ...a, wearing: id, mine: mine.some((m) => m.id === id) ? mine.map((m) => (m.id === id ? saved : m)) : [...mine, saved].slice(-40) };
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const linear = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
export function brightness(hex: string) {
  const [r, g, b] = channels(hex).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const [hi, lo] = [brightness(a), brightness(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
/** The gray that is exactly as bright, so text stays as readable as it was in color. */
export function gray(hex: string) {
  const l = brightness(hex);
  const v = Math.round(255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0");
  return `#${v}${v}${v}`;
}
export const rgba = (hex: string, alpha: number) => `rgba(${channels(hex).join(",")},${alpha})`;

/** The colors and background to draw, after "match computer", black and white, and overrides. */
export function resolveLook(a: Appearance, computerIsDark: boolean): Colors & { scene: SceneId | "picture" } {
  const id = PAIRS[a.theme]?.[computerIsDark ? 1 : 0] ?? a.theme;
  const t = THEMES.find((x) => x.id === id) ?? THEMES[0];
  const base: Colors = a.theme === "custom" ? a.custom : t;
  const scene = a.scene !== "theme" ? a.scene : a.theme === "custom" ? "none" : t.scene;
  const c = a.color ? (x: string) => x : gray;
  return { bg: c(base.bg), ink: c(base.ink), accent: c(base.accent), scene };
}
