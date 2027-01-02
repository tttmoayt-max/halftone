// Who the person is, and how they like answers written.
export interface Style { id: string; name: string; text: string }
export interface Profile {
  /** What agents call them. */
  name: string;
  /** What every agent should know or do. */
  about: string;
  /** Let Claude Haiku name new chats. */
  titles: boolean;
  /** Writing styles the person made. */
  styles: Style[];
}
/** Writing styles that come with the app. Add one by adding a line. */
export const STYLES: Style[] = [
  { id: "concise", name: "Concise", text: "Keep answers short and to the point. Lead with the answer and leave out anything that isn't needed." },
  { id: "explanatory", name: "Explanatory", text: "Explain as you go, the way a good teacher would: give the reasons, use examples, and define terms that may be new." },
  { id: "formal", name: "Formal", text: "Write in a clear, polished, professional tone." },
  { id: "learning", name: "Learning", text: "Help the person learn instead of handing over the finished answer: ask a guiding question, give hints, and let them try each step first." },
];
const line = (v: unknown, max: number) => (typeof v === "string" ? v.toWellFormed().trim().slice(0, max) : "");
export function cleanProfile(raw: unknown): Profile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  return {
    name: line(r.name, 60).replace(/\s+/g, " "), about: line(r.about, 10_000), titles: r.titles !== false,
    styles: (Array.isArray(r.styles) ? r.styles : []).slice(0, 50).flatMap((s): Style[] => {
      const id = line(s?.id, 60), name = line(s?.name, 40), text = line(s?.text, 5000);
      if (!/^my-[a-z0-9-]+$/.test(id) || seen.has(id) || !name || !text) return [];
      seen.add(id);
      return [{ id, name, text }];
    }),
  };
}
export const styleOf = (p: Profile, id?: string) => (id ? [...STYLES, ...p.styles].find((s) => s.id === id) : undefined);
