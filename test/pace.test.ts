import assert from "node:assert/strict";
import { test } from "node:test";

test("motion slows down when nothing happens and stops when nobody is looking", async () => {
  Object.assign(globalThis, { document: { hasFocus: () => true }, addEventListener: () => {} });
  const { frameGap } = await import("../web/pace.ts");
  const at = (focused: boolean, busy: boolean, idle: number) => frameGap(10_000, { focused, busy, touched: 10_000 - idle });
  assert.equal(at(true, false, 100), 15);
  assert.equal(at(true, false, 9000), 31);
  assert.equal(at(true, true, 9000), 15);
  assert.equal(at(false, true, 9000), 31);
  assert.equal(at(false, false, 0), Infinity);
});
