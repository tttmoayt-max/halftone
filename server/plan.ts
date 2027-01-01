// The limits of the person's own Claude plan, as Claude Code reports them. Halftone runs Claude Code's /usage command
// and reads the answer. It never sees or uses the Claude login itself.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface PlanLimit { used: number; resets: string }
export interface PlanState { fiveHours?: PlanLimit; week?: PlanLimit; /** When these numbers were read. */ at?: number; problem?: string }

// Everything but the command itself is switched off. If a version didn't know /usage, it would be a question to the cheapest model, and we'd stop asking.
const ARGS = ["-p", "/usage", "--output-format", "json", "--no-session-persistence", "--safe-mode", "--tools", "", "--model", "haiku"];
const FRESH = 3 * 60_000;

async function findClaude() {
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  for (const dir of [path.join(os.homedir(), ".local", "bin"), ...(process.env.PATH ?? "").split(path.delimiter).filter(path.isAbsolute)]) {
    const file = path.join(dir, name);
    if (await fs.stat(file).then((s) => s.isFile(), () => false)) return file;
  }
  throw new Error("Claude Code isn't installed on this computer, so your plan's limits can't be read.");
}
export async function askClaude(): Promise<string> {
  const file = await findClaude();
  // Without these, it answers for the plan it's signed in to, not for an API key.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_?CODE|CLAUDECODE|ELECTRON_)/i.test(k)));
  return new Promise((done, fail) => {
    const p = spawn(file, ARGS, { env, cwd: os.tmpdir(), windowsHide: true, timeout: 45_000, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.on("error", fail);
    p.on("close", () => done(out));
  });
}

/** Reads Claude Code's answer. "stop" means it went to a model and cost something, so it mustn't be asked again. */
export function readPlan(out: string): PlanState & { stop?: boolean } {
  let r: { result?: unknown; num_turns?: unknown; total_cost_usd?: unknown };
  try { r = JSON.parse(out); } catch { return { problem: "Claude Code didn't answer. Updating it may help." }; }
  if (r?.num_turns || r?.total_cost_usd) return { stop: true, problem: "This version of Claude Code can't show your plan's limits. Update it, then turn this on again." };
  const line = (start: RegExp): PlanLimit | undefined => {
    const text = String(r?.result ?? "").split("\n").find((l) => start.test(l));
    const used = text && /(\d+(?:\.\d+)?)% used/.exec(text)?.[1];
    return used ? { used: Math.min(100, Number(used)), resets: /resets (.+?)(?: \([^)]*\))?\s*$/.exec(text)?.[1] ?? "" } : undefined;
  };
  const fiveHours = line(/^Current session:/), week = line(/^Current week \(all models\):/) ?? line(/^Current week:/);
  return fiveHours || week ? { fiveHours, week } : { problem: "Claude Code didn't show any plan limits. Sign in to Claude Code with your Claude account." };
}

export class Plan {
  private last: PlanState = {};
  private asked = 0;
  private job?: Promise<void>;
  private ask: () => Promise<string>;
  /** Called if asking turned out to cost something. */
  private onStop: () => Promise<unknown>;
  constructor(onStop: () => Promise<unknown>, ask = askClaude) { this.onStop = onStop; this.ask = ask; }

  async state(now = false): Promise<PlanState> {
    if (Date.now() - this.asked > (now ? 5_000 : FRESH)) {
      this.job ??= (async () => {
        const { stop, ...next } = await this.ask().then(readPlan, (e): ReturnType<typeof readPlan> => ({ problem: (e as Error).message }));
        // One failed try keeps the last numbers for a while, with their time.
        this.last = next.problem && !stop && this.last.at && Date.now() - this.last.at < 30 * 60_000 ? { ...this.last, problem: next.problem } : next.problem ? next : { ...next, at: Date.now() };
        if (stop) await this.onStop();
      })().finally(() => { this.asked = Date.now(); this.job = undefined; });
    }
    await this.job;
    return this.last;
  }
}
