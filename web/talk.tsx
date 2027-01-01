import { useEffect, useRef, useState } from "preact/hooks";
import type { Talk } from "../shared/talk.ts";
import { deviceNames, openMic } from "./devices.ts";
import { Check, Choice, Range } from "./fields.tsx";
import { hush, speak } from "./speak.ts";
import { micProblem } from "./voice.tsx";

function Device(p: { label: string; names: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <label class="field">{p.label}
      <select value={p.value} onChange={(e) => p.onChange(e.currentTarget.value)}>
        <option value="">Your computer's default</option>
        {p.names.map((n) => <option key={n} value={n}>{n}</option>)}
        {p.value && !p.names.includes(p.value) && <option value={p.value}>{p.value} (not connected)</option>}
      </select></label>
  );
}

export function VoiceTab({ talk, canSpeak, onTalk }: { talk: Talk; canSpeak: boolean; onTalk: (t: Talk) => void }) {
  const [mics, setMics] = useState<string[]>([]);
  const [speakers, setSpeakers] = useState<string[]>([]);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [testing, setTesting] = useState(false);
  const [heard, setHeard] = useState(false);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState("");
  const meter = useRef<HTMLSpanElement>(null);
  const set = (change: Partial<Talk>) => { setProblem(""); onTalk({ ...talk, ...change }); };
  const look = async () => { setMics(await deviceNames("audioinput")); setSpeakers(await deviceNames("audiooutput")); };

  useEffect(() => {
    const list = () => setVoices(window.speechSynthesis?.getVoices() ?? []);
    void look(); list();
    navigator.mediaDevices?.addEventListener("devicechange", look);
    window.speechSynthesis?.addEventListener("voiceschanged", list);
    return () => { navigator.mediaDevices?.removeEventListener("devicechange", look); window.speechSynthesis?.removeEventListener("voiceschanged", list); hush(); };
  }, []);

  // Shows how loud the chosen microphone is, and nothing else: no sound is kept.
  useEffect(() => {
    if (!testing) return;
    let over = false, mic: MediaStream | undefined, audio: AudioContext | undefined, frame = 0;
    setHeard(false);
    (async () => {
      const opened = await openMic(talk.mic);
      mic = opened.mic;
      if (over) return mic.getTracks().forEach((t) => t.stop());
      if (opened.missing) setProblem("That microphone isn't connected, so this is your default one.");
      void look(); // names can appear once the microphone is allowed
      audio = new AudioContext();
      const ear = audio.createAnalyser(), wave = new Float32Array(ear.fftSize);
      audio.createMediaStreamSource(mic).connect(ear);
      const draw = () => {
        ear.getFloatTimeDomainData(wave);
        const level = Math.sqrt(wave.reduce((n, x) => n + x * x, 0) / wave.length);
        meter.current?.style.setProperty("--level", String(Math.min(1, level * 9)));
        if (level > 0.02) setHeard(true);
        frame = requestAnimationFrame(draw);
      };
      draw();
    })().catch((e) => { if (!over) { setProblem(micProblem(e)); setTesting(false); } });
    return () => { over = true; cancelAnimationFrame(frame); mic?.getTracks().forEach((t) => t.stop()); void audio?.close(); };
  }, [testing, talk.mic]);

  const sample = () => {
    if (reading) { hush(); return; }
    setProblem(""); setReading(true);
    speak("Hello! This is how I sound when I read your answers aloud.", talk).catch((e) => setProblem(e.message)).finally(() => setReading(false));
  };

  return <>
    <section>
      <h3>Talking</h3>
      {problem && <p class="error" role="alert">{problem}</p>}
      <Device label="Microphone" names={mics} value={talk.mic} onChange={(mic) => set({ mic })} />
      <div class="actions"><button type="button" aria-pressed={testing} onClick={() => setTesting(!testing)}>{testing ? "Stop test" : "Test microphone"}</button>
        {testing && <><span class="level" ref={meter} aria-hidden="true"><i /></span><span class="hint" role="status">{heard ? "It can hear you." : "Say something."}</span></>}</div>
      <Choice label="How you talk" value={talk.hold ? "hold" : "click"} options={[["click", "Click to start and stop"], ["hold", "Hold while you talk"]]} onChange={(v) => set({ hold: v === "hold" })} />
      <p class="hint">Use the microphone button or Ctrl+M.</p>
      <Choice label="A sentence ends after" value={talk.pause} options={[["short", "A short pause"], ["normal", "A normal pause"], ["long", "A long pause"]]} onChange={(pause) => set({ pause })} />
      <Check label="Send by itself" hint={talk.hold ? "Sends your message when you let go." : "Sends your message when you pause, and keeps listening."} checked={talk.autoSend} onChange={(autoSend) => set({ autoSend })} />
    </section>
    <section>
      <h3>Listening</h3>
      <Device label="Speaker" names={speakers} value={talk.speaker} onChange={(speaker) => set({ speaker })} />
      <p class="hint">{canSpeak ? "Used for reading aloud and for Halftone's sounds." : "Used for Halftone's sounds. Reading aloud always uses your computer's default here."}</p>
      <label class="field">Voice
        <select value={talk.voice} onChange={(e) => set({ voice: e.currentTarget.value })}>
          <option value="">Your computer's default</option>
          {voices.map((v) => <option key={v.voiceURI} value={v.name}>{v.name}{v.localService ? "" : " (online)"}</option>)}
        </select></label>
      <Range label="Speed" min={0.5} max={2} step={0.1} value={talk.rate} onChange={(rate) => set({ rate })} />
      <div><button type="button" onClick={sample}>{reading ? "Stop" : "Hear it"}</button></div>
      <Check label="Read answers aloud by itself" hint="Each new answer is read when it's finished. Halftone doesn't listen while it reads." checked={talk.autoRead} onChange={(autoRead) => set({ autoRead })} />
    </section>
  </>;
}
