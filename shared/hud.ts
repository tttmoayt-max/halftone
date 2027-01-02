// Where each piece of the screen sits, when the person has moved them (web/arrange.tsx).

/** A place on the screen, in percent of the window, so it still fits after the window changes size. */
export interface Place { x: number; y: number; w: number; h: number }
export const PIECES = {
  chat: { name: "Conversation", min: [280, 160] },
  artifact: { name: "Artifact", min: [320, 200] },
  top: { name: "Title bar", min: [240, 0] },
  side: { name: "Side list", min: [170, 64] },
  box: { name: "Message box", min: [320, 0] },
  saver: { name: "Token bar", min: [280, 0] },
} as const satisfies Record<string, { name: string; /** The smallest width and height in pixels. A height of 0 means it's as tall as what's in it. */ min: readonly [number, number] }>;
export type Piece = keyof typeof PIECES;
export const ALL = Object.keys(PIECES) as Piece[];
/** The app can't be used without the others. */
export const HIDEABLE: Piece[] = ["side", "top", "saver"];

export interface Hud { at: Partial<Record<Piece, Place>>; hide: Piece[] }
export const NORMAL: Hud = { at: {}, hide: [] };
export const isArranged = (h: Hud) => Object.keys(h.at).length > 0;

/** Ready-made arrangements. */
export const ARRANGEMENTS: { name: string; hud: Hud }[] = [
  { name: "Mirrored", hud: { hide: [], at: { side: { x: 78, y: 1, w: 21.5, h: 98 } } } },
  { name: "Cockpit", hud: { hide: [], at: { side: { x: 1, y: 2, w: 19, h: 60 }, saver: { x: 24, y: 2, w: 52, h: 12 }, box: { x: 24, y: 80, w: 52, h: 18 }, artifact: { x: 56, y: 17, w: 43, h: 52 } } } },
  { name: "Bottom dock", hud: { hide: [], at: { side: { x: 8, y: 89, w: 84, h: 10 } } } },
  { name: "Write on top", hud: { hide: [], at: { side: { x: 1, y: 1, w: 20, h: 98 }, box: { x: 26, y: 1, w: 70, h: 18 } } } },
  { name: "Just the chat", hud: { hide: ["side", "saver"], at: {} } },
];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export function cleanHud(raw: unknown): Hud {
  const r = (raw && typeof raw === "object" ? raw : {}) as { at?: Record<string, any>; hide?: unknown };
  const at: Hud["at"] = {};
  for (const k of ALL) {
    const p = r.at && typeof r.at === "object" && Object.hasOwn(r.at, k) ? r.at[k] : undefined;
    if (!p || ![p.x, p.y, p.w, p.h].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
    const round = (n: number) => Math.round(n * 100) / 100, w = clamp(p.w, 5, 100), h = clamp(p.h, 2, 100);
    at[k] = { x: round(clamp(p.x, 0, 100 - w)), y: round(clamp(p.y, 0, 100 - h)), w: round(w), h: round(h) };
  }
  return { at, hide: HIDEABLE.filter((k) => Array.isArray(r.hide) && r.hide.includes(k)) };
}

export interface Box { left: number; top: number; right: number; bottom: number }
const area = (b: Box) => Math.max(0, b.right - b.left) * Math.max(0, b.bottom - b.top);
/** The biggest space left once the moved pieces are out of the way. A piece that leaves too little room is left lying on top instead. */
export function freeSpace(all: Box, pieces: Box[]): Box {
  const xs = [all.left, all.right, ...pieces.flatMap((p) => [p.left, p.right])], ys = [all.top, all.bottom, ...pieces.flatMap((p) => [p.top, p.bottom])];
  const within = (v: number, min: number, max: number) => v >= min && v <= max;
  let best: Box | undefined;
  for (const left of xs) for (const right of xs) if (right - left >= 280 && within(left, all.left, all.right) && within(right, all.left, all.right))
    for (const top of ys) for (const bottom of ys) if (bottom - top >= 160 && within(top, all.top, all.bottom) && within(bottom, all.top, all.bottom)) {
      const b = { left, top, right, bottom };
      if (area(b) > (best ? area(best) : area(all) * 0.2) && !pieces.some((p) => p.left < right && p.right > left && p.top < bottom && p.bottom > top)) best = b;
    }
  if (best || !pieces.length) return best ?? all;
  return freeSpace(all, [...pieces].sort((p, q) => area(q) - area(p)).slice(1));
}

/** Moves a value onto the nearest line, if one is close enough to pull it. */
export function pull(edges: number[], lines: number[], reach = 8): { by: number; line: number } | undefined {
  let best: { by: number; line: number } | undefined;
  for (const e of edges) for (const line of lines) if (Math.abs(line - e) <= reach && (!best || Math.abs(line - e) < Math.abs(best.by))) best = { by: line - e, line };
  return best;
}
