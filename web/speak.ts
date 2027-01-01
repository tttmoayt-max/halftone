import type { Talk } from "../shared/talk.ts";
import { request } from "./api.ts";
import { deviceId } from "./devices.ts";

let canPickSpeaker = false;
/** Only Windows can read aloud through a chosen speaker. */
export const allowSpeaker = (can: boolean) => { canPickSpeaker = can; };
let stop: (() => void) | undefined;
export const isSpeaking = () => !!stop;
/** Stops reading aloud. */
export function hush() { stop?.(); }

type WithSink = AudioContext & { setSinkId?: (id: string) => Promise<void> };
/** Sends a sound to the chosen speaker, or to the default one if that isn't connected. */
export async function toSpeaker(audio: AudioContext, name: string) {
  await (audio as WithSink).setSinkId?.((await deviceId("audiooutput", name)) ?? "").catch(() => {});
}

/** Reads words aloud. Gives true when it reaches the end, and false if it was stopped. */
export async function speak(text: string, t: Talk): Promise<boolean> {
  hush();
  if (!text.trim()) return true;
  let stopped = false, mine: (() => void) | undefined;
  const stoppable = (fn: () => void) => { stop = mine = () => { stopped = true; if (stop === mine) stop = undefined; fn(); }; };
  const over = () => { if (stop === mine) stop = undefined; };
  try {
    stoppable(() => {});
    if (t.speaker && canPickSpeaker && await deviceId("audiooutput", t.speaker)) {
      const res = await request("POST", "speak", { text }).catch((e) => { if (stopped) return undefined; throw e; });
      if (!res || stopped) return false;
      const audio = new AudioContext();
      try {
        const sound = await audio.decodeAudioData(await res.arrayBuffer());
        await toSpeaker(audio, t.speaker);
        if (stopped) return false;
        const source = audio.createBufferSource();
        source.buffer = sound; source.connect(audio.destination);
        await new Promise<void>((done) => { source.onended = () => done(); stoppable(() => { source.stop(); done(); }); source.start(); });
      } finally { void audio.close(); }
      return !stopped;
    }
    if (!("speechSynthesis" in window)) throw new Error("Reading aloud isn't available here.");
    if (stopped) return false;
    const words = new SpeechSynthesisUtterance(text);
    const voice = speechSynthesis.getVoices().find((v) => v.name === t.voice);
    if (voice) words.voice = voice;
    words.rate = t.rate;
    await new Promise<void>((done) => { words.onend = words.onerror = () => done(); stoppable(() => { speechSynthesis.cancel(); done(); }); speechSynthesis.speak(words); });
    return !stopped;
  } finally { over(); }
}
