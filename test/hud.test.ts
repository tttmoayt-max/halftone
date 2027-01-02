// Moving the pieces of the screen.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ARRANGEMENTS, cleanHud, freeSpace, NORMAL, pull } from "../shared/hud.ts";
import { cleanAppearance, saveLook, wear } from "../shared/look.ts";

const all = { left: 0, top: 34, right: 1280, bottom: 820 };
test("saved places are kept on the screen, and nonsense is dropped", () => {
  const h = cleanHud({ at: { side: { x: 95, y: -4, w: 20, h: 500 }, box: { x: "1", y: 0, w: 5, h: 5 }, nope: { x: 1, y: 1, w: 9, h: 9 }, __proto__: {} }, hide: ["side", "box", "x"] });
  assert.deepEqual(h, { at: { side: { x: 80, y: 0, w: 20, h: 100 } }, hide: ["side"] });
  for (const bad of [undefined, null, 5, "x", { at: 3, hide: 4 }, { at: { side: null } }]) assert.deepEqual(cleanHud(bad), NORMAL);
  for (const a of ARRANGEMENTS) assert.deepEqual(cleanHud(a.hud), a.hud, a.name);
});
test("what hasn't moved gets the biggest space left", () => {
  const side = { left: 1000, top: 34, right: 1280, bottom: 820 }, box = { left: 300, top: 700, right: 900, bottom: 820 };
  assert.deepEqual(freeSpace(all, [side, box]), { left: 0, top: 34, right: 1000, bottom: 700 });
  assert.deepEqual(freeSpace(all, []), all);
  const art = { left: 717, top: 168, right: 1267, bottom: 577 }, bar = { left: 307, top: 50, right: 973, bottom: 136 }, list = { left: 13, top: 50, right: 256, bottom: 521 }, write = { left: 307, top: 604, right: 973, bottom: 804 };
  assert.deepEqual(freeSpace(all, [art, bar, list, write]), { left: 256, top: 136, right: 717, bottom: 604 });
  const middle = { left: 100, top: 100, right: 1200, bottom: 760 };
  assert.deepEqual(freeSpace(all, [middle]), all, "a piece over everything lies on top");
});
test("edges snap to the nearest line in reach", () => {
  assert.deepEqual(pull([95, 300], [100, 297]), { by: -3, line: 297 });
  assert.equal(pull([50], [100]), undefined);
});
test("an arrangement stays when the theme changes, and a saved theme brings its own", () => {
  const hud = ARRANGEMENTS[0].hud, plain = cleanAppearance({}), moved = { ...plain, hud };
  assert.deepEqual(wear(moved, "ocean").hud, hud);
  const saved = saveLook(moved, "Mine"), id = saved.mine[0].id;
  assert.deepEqual(wear({ ...saved, hud: NORMAL }, id).hud, hud);
  assert.deepEqual(cleanAppearance(JSON.parse(JSON.stringify(saved))).mine[0].look.hud, hud);
});
