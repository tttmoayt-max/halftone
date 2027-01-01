// The speech model for talking instead of typing. It's fetched once, when the person asks, and then runs on this computer.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";

const FROM = "https://huggingface.co/onnx-community/moonshine-base-ONNX/resolve/b1e9b6aae3c3c7298f10c3798393fdf38e8fbbad/";
/** Name, size and fingerprint of each file. Anything else is refused. */
const FILES: [string, number, string][] = [
  ["config.json", 922, "fab7241d1e9fc6c2370c4c6dfb5da79bb54d67ed9ab6b507ac51d29d2abe01d1"],
  ["generation_config.json", 147, "f9b3f711b57be7def2e50a8942f64f36ee0a55fad5b84ff93a687b6c5bcc1d44"],
  ["preprocessor_config.json", 128, "fa43a7017ef85cd1d0fba0d9aae77c8adb16990ae6f11115631f41ec5d8aa679"],
  ["tokenizer.json", 3761754, "7b913404bdd039af4756783218af4440bc07fb7d6d8258d677e34f95b3ec416f"],
  ["tokenizer_config.json", 135735, "edaee394565d428ea98a663ae7209cdcfeefc5585c42d7a570ff7c986df2cd15"],
  ["onnx/encoder_model_quantized.onnx", 20513063, "1dd9ab0a7f987113d30affcba5a068d11c8f90fa0223caa3e491ade431ad9751"],
  ["onnx/decoder_model_merged_quantized.onnx", 42498870, "cc9f3cd6698a369c6008b41aa60aa3fb3322e7f03c9bdf19d8e6b7200afca4f3"],
];
export const VOICE_BYTES = FILES.reduce((n, f) => n + f[1], 0);

export interface VoiceState { ready: boolean; getting: boolean; done: number; total: number; error?: string }

export class Voice {
  private dir: string;
  private from: string;
  private job?: Promise<void>;
  private done = 0;
  private error?: string;
  constructor(dataDir: string, from = process.env.HALFTONE_VOICE_URL || FROM) { this.dir = path.join(dataDir, "voice"); this.from = from; }

  private file(name: string) { return path.join(this.dir, name.replace("/", "-")); }
  private async has([name, size]: (typeof FILES)[number]) { return (await fs.stat(this.file(name)).catch(() => undefined))?.size === size; }

  async state(): Promise<VoiceState> {
    const ready = !this.job && (await Promise.all(FILES.map((f) => this.has(f)))).every(Boolean);
    return { ready, getting: !!this.job, done: ready ? VOICE_BYTES : this.done, total: VOICE_BYTES, ...(this.error ? { error: this.error } : {}) };
  }
  /** Starts the download. Files that are already here are kept, so trying again carries on. */
  start() {
    this.error = undefined;
    this.job ??= this.fetchAll()
      .catch((e) => { this.error = (e as Error).message.startsWith("The") ? (e as Error).message : "The download didn't finish. Check your internet connection and try again."; })
      .finally(() => { this.job = undefined; });
  }
  private async fetchAll() {
    this.done = 0;
    await fs.mkdir(this.dir, { recursive: true });
    for (const f of FILES) {
      const [name, size, sum] = f;
      if (await this.has(f)) { this.done += size; continue; }
      const part = `${this.file(name)}.part`, hash = createHash("sha256");
      const res = await fetch(this.from + name, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!res.ok || !res.body) throw new Error("The voice files couldn't be reached. Try again later.");
      const out = await fs.open(part, "w");
      let got = 0;
      try {
        for await (const chunk of res.body) {
          got += chunk.length;
          if (got > size) break;
          hash.update(chunk); await out.write(chunk); this.done += chunk.length;
        }
      } finally { await out.close(); }
      if (got !== size || hash.digest("hex") !== sum) { await fs.rm(part, { force: true }); throw new Error("The voice files didn't arrive in one piece. Try again."); }
      await fs.rename(part, this.file(name));
    }
  }
  async serve(name: string, res: http.ServerResponse) {
    const f = FILES.find((x) => x[0] === name);
    if (!f || !(await this.has(f))) return false;
    res.writeHead(200, { "content-type": name.endsWith(".json") ? "application/json" : "application/octet-stream", "content-length": f[1] });
    createReadStream(this.file(name)).on("error", () => res.destroy()).pipe(res);
    return true;
  }
}
