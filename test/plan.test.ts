import assert from "node:assert/strict";
import { test } from "node:test";
import { Plan, readPlan } from "../server/plan.ts";

const says = (result: string, more = {}) => JSON.stringify({ num_turns: 0, total_cost_usd: 0, result, ...more });
const GOOD = says("You are currently using your subscription\n\nCurrent session: 8% used · 29m of 5h · resets Jan 1, 2027, 2:10am (America/New_York)\nCurrent week (all models): 42.5% used · day 7 of 7 · resets Jan 1, 2027, 8am (America/New_York)\nCurrent week (Opus): 90% used\n\nLast 24h\n  92%  something");

test("the plan's limits are read from Claude Code's answer", () => {
  assert.deepEqual(readPlan(GOOD), { fiveHours: { used: 8, resets: "Jan 1, 2027, 2:10am" }, week: { used: 42.5, resets: "Jan 1, 2027, 8am" } });
  assert.match(readPlan(says("You are using an API key")).problem!, /Sign in/);
  assert.match(readPlan("error: unknown option").problem!, /didn't answer/);
  assert.equal(readPlan(GOOD.replace('"num_turns":0', '"num_turns":1')).stop, true);
});

test("Claude Code is asked once for many requests, old numbers survive one failure, and a paid answer turns it off", async () => {
  let asked = 0, answer = GOOD, stopped = 0;
  const plan = new Plan(async () => { stopped++; }, async () => { asked++; return answer; });
  const [a] = await Promise.all([plan.state(), plan.state(), plan.state(true)]);
  await plan.state();
  assert.deepEqual([asked, a.fiveHours?.used], [1, 8]);
  const later = Date.now() + 10 * 60_000, real = Date.now;
  Date.now = () => later;
  try {
    answer = "nothing";
    const b = await plan.state();
    assert.deepEqual([asked, b.week?.used, !!b.problem], [2, 42.5, true]);
    Date.now = () => later + 10 * 60_000;
    answer = says("It looks like you meant /usage", { num_turns: 1, total_cost_usd: 0.01 });
    const c = await plan.state();
    assert.deepEqual([stopped, c.fiveHours], [1, undefined]);
  } finally { Date.now = real; }
});
