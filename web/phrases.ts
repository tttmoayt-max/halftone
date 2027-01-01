/** Listens to 16 kHz sound and hands over one phrase at a time, each time the person pauses. */
export const RATE = 16_000;
const STEP = 1600; // a tenth of a second
/** How much silence ends a phrase, in steps. */
export const PAUSES = { short: 5, normal: 8, long: 15 };
const LONGEST = 150, BEFORE = 4, LEAST = 3;
/** A phrase this long is written down at the next short breath. */
const LONG = 80, BREATH = 3;
/** While a phrase goes on, it's read in parts of about this length, because reading all of it again each time gets slow. */
const PART = 40, LONGEST_PART = 60;

/** One phrase, or the newest part of it. `done` means nothing will be added to this part. `mark` changes when there is more to hear, and `whole` means the person has just gone quiet. */
export interface Hearing { sound: Float32Array<ArrayBuffer>; phrase: number; mark: number; whole: boolean; done: boolean }

export function phraseCutter(onPhrase: (h: Hearing) => void, onLevel: (loudness: number, talking: boolean) => void = () => {}, pause: () => number = () => PAUSES.normal) {
  let step = new Float32Array(STEP), filled = 0;
  let kept: Float32Array[] = [], levels: number[] = [], talking = false, quiet = 0, loud = 0, phrase = 0, parts: number[] = [];
  let floor = 0.003; // how loud the room is when nobody talks
  /** Where it's quietest in the newest steps, counted from the start. */
  const quietest = (newest: number) => {
    const from = levels.length - newest, late = levels.slice(from);
    return from + late.indexOf(Math.min(...late)) + 1;
  };
  const join = (steps: Float32Array[], done = true): Hearing => {
    const sound = new Float32Array(steps.length * STEP);
    steps.forEach((k, i) => sound.set(k, i * STEP));
    return { sound, phrase, mark: loud * 2 + Number(quiet >= 2), whole: quiet >= 2, done };
  };
  /** Hands over the first `upTo` steps and carries on with the rest. */
  const cut = (upTo = kept.length) => {
    if (talking && loud >= LEAST) onPhrase(join(kept.slice(0, upTo)));
    kept = kept.slice(upTo); levels = levels.slice(upTo); loud = kept.length ? LEAST : 0; phrase++; parts = [];
  };
  const flush = () => { cut(); talking = false; quiet = 0; };
  const take = (s: Float32Array) => {
    const level = Math.sqrt(s.reduce((n, x) => n + x * x, 0) / s.length);
    floor = Math.max(0.0005, Math.min(level, floor * 1.015));
    const isLoud = level > Math.max(0.006, floor * 3);
    kept.push(s); levels.push(level);
    if (isLoud) { talking = true; loud++; quiet = 0; } else quiet++;
    if (!talking) { kept = kept.slice(-BEFORE); levels = levels.slice(-BEFORE); } // so the first sound of a word isn't cut off
    else if (quiet >= pause()) flush();
    else if (kept.length >= LONG && quiet >= BREATH) cut();
    else if (kept.length >= LONGEST) cut(quietest(30)); // no breath at all
    else {
      const long = kept.length - (parts.at(-1) ?? 0);
      if (long >= PART && quiet >= 2) parts.push(kept.length); else if (long >= LONGEST_PART) parts.push(quietest(20));
    }
    onLevel(level, talking);
  };
  return {
    push(sound: Float32Array) {
      for (let at = 0; at < sound.length;) {
        const n = Math.min(STEP - filled, sound.length - at);
        step.set(sound.subarray(at, at + n), filled);
        filled += n; at += n;
        if (filled === STEP) { take(step); step = new Float32Array(STEP); filled = 0; }
      }
    },
    flush,
    /** A part of the phrase that's still going on, counted from 0. */
    peek(part = 0): Hearing | undefined {
      if (part > parts.length) return;
      const steps = kept.slice(part ? parts[part - 1] : 0, parts[part]);
      return talking && loud >= LEAST && steps.length >= 5 ? join(steps, part < parts.length) : undefined;
    },
    /** Forgets the phrase that's going on, and starts a new one from here. */
    drop() { kept = []; levels = []; loud = 0; phrase++; parts = []; },
    current: () => phrase,
  };
}
/** What the model writes for coughs, music and silence isn't something the person said. */
export const cleanWords = (text: string) => text.replace(/\[[^\]]*\]|\([^)]*\)|[♪*]+/g, " ").replace(/\s+/g, " ").replace(/^[\s.,!?-]+$/, "").trim();
export const joinWords = (draft: string, words: string) => (!draft || /\s$/.test(draft) ? draft + words : `${draft} ${words}`);
/** The final words of a phrase. Four or more words written twice in a row are the model repeating itself, not the person. */
export const finished = (text: string) => {
  const words = cleanWords(text).split(" "), same = words.map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
  for (let i = 0; i < words.length; i++) for (let n = Math.min(20, Math.floor((words.length - i) / 2)); n >= 4; n--) {
    while (i + 2 * n <= words.length && same.slice(i, i + n).every((w, k) => w === same[i + n + k])) { words.splice(i, n); same.splice(i, n); }
  }
  return words.join(" ");
};
/** Words that may still change: the sentence isn't over, so it has no end yet. */
export const unfinished = (text: string) => {
  const words = cleanWords(text).replace(/(.{1,4}?)\1{3,}.*$/, "$1").split(" ");
  const same = words.map((w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));
  // Cut off in the middle of a word, the model can get stuck and say the same thing over and over. Only the first time is kept.
  for (let i = 0; i < words.length; i++) for (let n = 1; n <= 8; n++) {
    const times = n === 1 ? 3 : 2;
    if (i + n * times <= words.length && same.slice(i + n, i + n * times).every((w, k) => w === same[i + k % n])) return words.slice(0, i + n).join(" ").replace(/[.,!?…-]+$/, "");
  }
  return words.join(" ").replace(/[.,!?…-]+$/, "");
};
