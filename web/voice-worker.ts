// Turns speech into text away from the page, so typing and animations stay smooth. Everything it loads comes from Halftone itself.
import { env, pipeline } from "@huggingface/transformers";

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = "/voice-model/";
env.useBrowserCache = false;
const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = "/";
wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2))) : 1;

const model = pipeline("automatic-speech-recognition", "moonshine", { dtype: "q8", device: "wasm" });
// The library allows too few words for short or quick phrases, so the limit is set here. It still stops endless repeats.
// A little silence around the sound keeps the model from skipping or repeating words when it's cut off in the middle of one.
const BEFORE = 4_800, AFTER = 8_000;
const write = async (sound: Float32Array) => {
  const padded = new Float32Array(BEFORE + sound.length + AFTER);
  padded.set(sound, BEFORE);
  return (await model)(padded, { max_new_tokens: Math.ceil(sound.length / 16_000 * 8) + 4 });
};
write(new Float32Array(16_000)).then(() => postMessage({ ready: true }), (e) => postMessage({ failed: String(e?.message ?? e) }));

let turn = Promise.resolve();
onmessage = ({ data }: MessageEvent<{ id: number; sound: Float32Array }>) => {
  turn = turn.then(async () => {
    try {
      const out = await write(data.sound);
      postMessage({ id: data.id, text: (Array.isArray(out) ? out[0] : out).text });
    } catch (e) { postMessage({ id: data.id, text: "", failed: String((e as Error)?.message ?? e) }); }
  });
};
