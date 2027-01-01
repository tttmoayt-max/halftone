import { useEffect, useRef, useState } from "preact/hooks";
import type { VoiceState } from "../server/voice.ts";
import { call } from "./api.ts";
import type { Talk } from "../shared/talk.ts";
import { openMic } from "./devices.ts";
import { finished, PAUSES, phraseCutter, RATE, unfinished, type Hearing } from "./phrases.ts";
import { hush, isSpeaking } from "./speak.ts";

/** Loaded once, then kept, because starting it takes a moment. */
let worker: Worker | undefined, loading: Promise<Worker> | undefined, next = 0;
const waiting = new Map<number, (text: string) => void>();
const loadWorker = () => loading ??= new Promise<Worker>((done, fail) => {
  const w = new Worker("/voice-worker.js", { type: "module" });
  const broken = () => { w.terminate(); worker = loading = undefined; waiting.forEach((f) => f("")); waiting.clear(); fail(new Error("Voice typing couldn't start. Restart Halftone and try again.")); };
  w.onerror = broken;
  w.onmessage = ({ data }) => {
    if (data.ready) { worker = w; done(w); }
    else if (data.id === undefined) broken();
    else { waiting.get(data.id)?.(data.text); waiting.delete(data.id); }
  };
});
const write = async (sound: Float32Array<ArrayBuffer>) => {
  const w = worker ?? await loadWorker();
  return new Promise<string>((done) => { const id = next++; waiting.set(id, done); w.postMessage({ id, sound }, [sound.buffer]); });
};

export const micProblem = (e: unknown) => {
  const name = (e as Error)?.name;
  if (name === "NotAllowedError") return "Halftone can't use your microphone. In Windows Settings, open Privacy & security, then Microphone, and turn on access for desktop apps.";
  if (name === "NotFoundError") return "No microphone was found. Plug one in and try again.";
  if (name === "NotReadableError") return "Another app is using your microphone, or it's switched off.";
  return (e as Error)?.message || "The microphone couldn't be started.";
};
const megabytes = (n: number) => Math.round(n / 1e6);

type Phase = "off" | "offer" | "getting" | "starting" | "listening";
/** onLive gets the words of the phrase that's still going on, each time they change, and onWords gets them once they're final. */
/** onPause is told when everything said so far is written down and the person has stopped talking. */
export function useVoice(talk: Talk, onWords: (text: string) => void, onLive: (text: string) => void, onPause: () => void, onSettings: () => void) {
  const now = useRef({ talk, onPause }); now.current = { talk, onPause };
  const held = useRef(false), talking = useRef(false), pending = useRef(0), said = useRef(false);
  const [note, setNote] = useState("");
  const settle = () => {
    if (pending.current || talking.current || !said.current || (now.current.talk.hold && held.current)) return;
    said.current = false;
    now.current.onPause();
  };
  const [phase, setPhase] = useState<Phase>("off");
  const [files, setFiles] = useState<VoiceState>();
  const [problem, setProblem] = useState("");
  const [writing, setWriting] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const words = useRef({ onWords, onLive }); words.current = { onWords, onLive };
  const forget = useRef(() => {});
  const session = useRef(0);
  const stopMic = useRef<() => void>(undefined);
  const work = useRef(Promise.resolve());

  const listen = async () => {
    const mine = ++session.current;
    setProblem(""); setNote(""); setPhase("starting");
    said.current = false;
    let mic: MediaStream | undefined, sound: AudioContext | undefined;
    const close = () => { mic?.getTracks().forEach((t) => t.stop()); void sound?.close().catch(() => {}); };
    try {
      const opened = await openMic(now.current.talk.mic);
      mic = opened.mic;
      if (opened.missing) setNote(`${now.current.talk.mic} isn't connected, so your default microphone is used. `);
      sound = new AudioContext({ sampleRate: RATE });
      // It listens while the model is still starting, so the first words aren't lost.
      loadWorker().catch((e) => { if (mine === session.current) { stop(); setProblem(e.message); } });
      await sound.audioWorklet.addModule("/voice-mic.js");
      if (mine !== session.current) return close();
      hush(); // or it would write down its own voice
      let last = Date.now();
      // While someone talks, the newest part of the phrase is written again and again, as often as the computer manages.
      // These are guesses: once the phrase is over, all of it is written once more, which gets the most right.
      let guess: { h: Hearing; text: Promise<string> } | undefined, busy = false, rest = 0, heard: string[] = [], of = -1;
      const guessNow = () => {
        if (busy || pending.current || Date.now() < rest) return;
        if (of !== cutter.current()) { of = cutter.current(); heard = []; }
        const part = heard.length, h = cutter.peek(part);
        if (!h || (!h.done && guess?.h.phrase === h.phrase && guess.h.mark === h.mark)) return;
        busy = true;
        const from = Date.now(), text = write(h.sound);
        guess = part ? undefined : { h, text };
        text.then((t) => {
          if (h.phrase !== cutter.current() || h.phrase !== of) return;
          const all = [...heard, unfinished(t)];
          if (h.done) heard = all;
          if (!pending.current && mine === session.current) words.current.onLive(all.filter(Boolean).join(" "));
        }, () => {})
          .finally(() => { busy = false; rest = Date.now() + Math.min(150, (Date.now() - from) / 4); });
      };
      const cutter = phraseCutter((h) => {
        setWriting((n) => n + 1); pending.current++;
        // The last guess is the final one if nothing was said after it.
        const ready = h.whole && !heard.length && guess?.h.phrase === h.phrase && guess.h.mark === h.mark ? guess.text : undefined;
        work.current = work.current.then(() => ready ?? write(h.sound)).then((t) => { const text = finished(t); if (text) { said.current = true; words.current.onWords(text); } else words.current.onLive(""); }, (e) => setProblem(e.message)).finally(() => { setWriting((n) => n - 1); pending.current--; settle(); });
      }, (level, loud) => {
        const ended = talking.current && !loud;
        talking.current = loud;
        if (ended) settle();
        button.current?.style.setProperty("--level", String(Math.min(1, level * 9)));
        if (loud) last = Date.now(); else if (Date.now() - last > 120_000) stop(); // nobody is talking any more
      }, () => PAUSES[now.current.talk.pause]);
      const node = new AudioWorkletNode(sound, "mic", { numberOfOutputs: 0 });
      node.port.onmessage = (e) => { if (isSpeaking()) last = Date.now(); else { cutter.push(e.data); guessNow(); } }; // it doesn't listen to itself
      sound.createMediaStreamSource(mic).connect(node);
      mic.getAudioTracks()[0].onended = () => { stop(); setProblem("The microphone was disconnected."); };
      stopMic.current = () => { node.port.onmessage = null; cutter.flush(); talking.current = false; close(); if (!pending.current) words.current.onLive(""); };
      forget.current = () => cutter.drop();
      setPhase("listening");
    } catch (e) { close(); if (mine === session.current) { setPhase("off"); setProblem(micProblem(e)); } }
  };
  const stop = () => { session.current++; stopMic.current?.(); stopMic.current = undefined; setPhase("off"); };
  useEffect(() => () => { session.current++; stopMic.current?.(); }, []);

  const toggle = async () => {
    setProblem("");
    if (phase === "listening" || phase === "starting") return stop();
    if (phase === "offer") return setPhase("off");
    if (phase === "getting") return;
    try {
      const v = await call<VoiceState>("GET", "voice");
      setFiles(v);
      if (v.ready) await listen(); else setPhase(v.getting ? "getting" : "offer");
    } catch (e) { setProblem((e as Error).message); }
  };
  const press = () => {
    held.current = true;
    if (phase === "off" || phase === "offer") void toggle().then(() => { if (!held.current && stopMic.current) stop(); });
  };
  const release = () => {
    if (!held.current) return;
    held.current = false;
    if (session.current && (stopMic.current || phase === "starting")) stop();
    settle();
  };
  const keys = useRef({ press, release, toggle }); keys.current = { press, release, toggle };
  useEffect(() => {
    let down = false;
    const key = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "m" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || document.querySelector("dialog[open]") || button.current?.disabled) return;
      e.preventDefault();
      if (e.repeat || down) return;
      if (now.current.talk.hold) { down = true; keys.current.press(); } else void keys.current.toggle();
    };
    const up = (e: Event) => { if (down && (e.type === "blur" || ["m", "control", "meta"].includes((e as KeyboardEvent).key.toLowerCase()))) { down = false; keys.current.release(); } };
    addEventListener("keydown", key); addEventListener("keyup", up); addEventListener("blur", up);
    return () => { removeEventListener("keydown", key); removeEventListener("keyup", up); removeEventListener("blur", up); };
  }, []);

  const get = () => call<VoiceState>("POST", "voice").then((v) => { setFiles(v); setPhase("getting"); }, (e) => setProblem(e.message));
  useEffect(() => {
    if (phase !== "getting") return;
    const t = setInterval(() => call<VoiceState>("GET", "voice").then((v) => {
      setFiles(v);
      if (v.ready) { clearInterval(t); if (now.current.talk.hold) { setPhase("off"); setNote("Voice typing is ready. Hold the microphone button, or Ctrl+M, while you talk."); } else void listen(); }
      else if (!v.getting) { setPhase("offer"); setProblem(v.error ?? "The download stopped. Try again."); }
    }, (e) => { setPhase("offer"); setProblem(e.message); }), 500);
    return () => clearInterval(t);
  }, [phase]);

  return {
    active: phase === "listening" || writing > 0,
    toggle,
    /** Forgets the phrase that's going on, for when the person changes its words by hand. */
    forget: () => forget.current(),
    /** Stops listening and waits until everything said so far is written. */
    finish: async () => { stop(); await work.current; },
    button: (disabled: boolean) => {
      const label = talk.hold ? "Hold to talk" : phase === "listening" ? "Stop listening" : "Talk instead of typing";
      const isKey = (e: KeyboardEvent) => e.key === " " || e.key === "Enter";
      const how = talk.hold ? {
        onPointerDown: (e: PointerEvent) => { if (e.button === 0) { (e.currentTarget as Element).setPointerCapture(e.pointerId); press(); } }, onPointerUp: release, onPointerCancel: release,
        onKeyDown: (e: KeyboardEvent) => { if (isKey(e)) { e.preventDefault(); if (!e.repeat) press(); } }, onKeyUp: (e: KeyboardEvent) => { if (isKey(e)) release(); }, onBlur: release,
      } : { onClick: toggle };
      return <button type="button" ref={button} class={`talk ${phase}`} disabled={disabled} aria-pressed={phase === "listening"} aria-label={label} title={`${label} (Ctrl+M)`} {...how}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3" /></svg>
      </button>;
    },
    note: phase === "offer" ? (
      <div class="talk-offer"><p>Talking needs a one-time download of {megabytes(files?.total ?? 0)} MB from Hugging Face. After that it works offline, and your voice stays on this computer. It understands English.</p>
        {problem && <p class="error" role="alert">{problem}</p>}
        <div><button type="button" class="solid" onClick={get}>Download</button> <button type="button" onClick={() => { setPhase("off"); setProblem(""); }}>Not now</button></div></div>
    ) : phase === "getting" ? <p class="hint" role="status">Getting voice typing ready: {megabytes(files?.done ?? 0)} of {megabytes(files?.total ?? 0)} MB. <progress max={files?.total} value={files?.done} aria-label="Download" /></p>
      : problem ? <p class="error" role="alert">{problem} <button type="button" class="link" onClick={onSettings}>Voice settings</button> <button type="button" class="link" onClick={() => setProblem("")}>Dismiss</button></p>
        : phase === "starting" ? <p class="hint" role="status">Starting the microphone…</p>
          : phase === "listening" ? <p class="hint" role="status">{`${note}Listening. ${talk.autoSend ? talk.hold ? "Let go to send." : "Your message is sent when you pause." : "Your words appear as you talk."}`}</p>
            : writing ? <p class="hint" role="status">Writing that down…</p> : note ? <p class="hint" role="status">{note}</p> : null,
  };
}
