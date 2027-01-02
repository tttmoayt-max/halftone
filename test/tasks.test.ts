// The task list that shows in place of every step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanAppearance, saveLook, wear } from "../shared/look.ts";
import { TASK_TOOL, taskCards, tasksFrom } from "../shared/tasks.ts";

const list = (...s: string[]) => ({ kind: "tool", name: TASK_TOOL, input: { intro: "Hi", steps: s.map((status, i) => ({ text: `${i}`, status })) } });
const states = (m: ReturnType<typeof taskCards>, i: number) => m.get(i)?.steps.map((s) => s.status);

test("a list from an agent is checked", () => {
  for (const bad of [undefined, null, "x", {}, { steps: 4 }, { steps: [null, {}, { text: " " }] }]) assert.equal(tasksFrom(bad), undefined);
  assert.deepEqual(tasksFrom({ steps: [{ text: " a ", status: "odd" }] }), { intro: "", steps: [{ text: "a", status: "pending" }] });
  assert.equal(tasksFrom({ steps: Array(50).fill({ text: "a" }) })!.steps.length, 12);
});
test("one card for each answer, where the list began, with its newest steps", () => {
  const items = [{ kind: "user" }, { kind: "thinking" }, list("in_progress", "pending"), { kind: "tool", name: "x" }, list("completed", "in_progress"), { kind: "tool", name: "x" }];
  assert.deepEqual([...taskCards(items, true).keys()], [2]);
  assert.deepEqual(states(taskCards(items, true), 2), ["completed", "in_progress"]);
  assert.deepEqual(states(taskCards(items, false), 2), ["completed", "in_progress"], "stopped early, so it isn't called done");
  const answered = [...items, { kind: "text" }];
  assert.deepEqual(states(taskCards(answered, true), 2), ["completed", "in_progress"]);
  assert.deepEqual(states(taskCards(answered, false), 2), ["completed", "completed"]);
  const next = taskCards([...answered, { kind: "user" }, list("in_progress")], true);
  assert.deepEqual([...next.keys()], [2, 8]);
  assert.deepEqual([states(next, 2), states(next, 8)], [["completed", "completed"], ["in_progress"]]);
});
test("what shows during work is the person's choice, whatever the theme", () => {
  assert.equal(cleanAppearance({ theme: "space" }).steps, "tasks");
  const a = { ...cleanAppearance({}), steps: "all" as const };
  assert.equal(wear(a, "ocean").steps, "all");
  const saved = saveLook({ ...a, steps: "line" }, "x");
  assert.equal(wear({ ...saved, steps: "all" }, saved.mine[0].id).steps, "all");
});
