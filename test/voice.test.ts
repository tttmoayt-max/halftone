import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Voice } from "../server/voice.ts";
import { cleanWords, joinWords, phraseCutter, RATE, finished, unfinished } from "../web/phrases.ts";

/** Seconds of a tone at some loudness. */
const tone = (seconds: number, loud: number) => Float32Array.from({ length: seconds * RATE }, (_, i) => loud * Math.sin(i / 4));

test("talking is cut into phrases at pauses, and a quiet or noisy room isn't speech", () => {
  const phrases: number[] = [];
  const c = phraseCutter((p) => phrases.push(p.sound.length / RATE));
  for (const s of [tone(2, 0.001), tone(1, 0.2), tone(0.3, 0.001), tone(1, 0.2), tone(2, 0.001), tone(1, 0.1), tone(1, 0.001), tone(0.1, 0.2), tone(2, 0.001)]) c.push(s);
  assert.equal(phrases.length, 2, "a short pause doesn't split, and a click is ignored");
  assert.ok(phrases[0] > 2.3 && phrases[0] < 3.7, String(phrases[0]));
  c.push(tone(1, 0.2)); c.flush();
  assert.equal(phrases.length, 3, "stopping keeps the last words");
  const noisy: number[] = [], n = phraseCutter((p) => noisy.push(p.sound.length));
  for (let i = 0; i < 40; i++) n.push(tone(1, 0.02));
  const settled = noisy.length;
  for (let i = 0; i < 20; i++) n.push(tone(1, 0.02));
  assert.equal(noisy.length, settled, "a steady hum stops counting as talking");
});

test("a phrase can be read while it's still being said, and a long one is cut without losing any sound", () => {
  const got: { n: number; phrase: number }[] = [];
  let talking = false;
  const c = phraseCutter((h) => got.push({ n: h.sound.length, phrase: h.phrase }), (_, t) => { talking = t; });
  assert.equal(c.peek(), undefined);
  c.push(tone(1, 0.2));
  const a = c.peek()!;
  c.push(tone(0.5, 0.2));
  const b = c.peek()!;
  assert.ok(b.sound.length > a.sound.length && b.mark !== a.mark && b.phrase === a.phrase && !b.whole);
  c.push(tone(0.3, 0.001));
  const last = c.peek()!;
  c.push(tone(0.6, 0.001)); // the pause ends the phrase, with nothing said since the last look
  assert.equal(got.length, 1);
  assert.deepEqual([last.whole, got[0].phrase, c.peek(), talking], [true, last.phrase, undefined, false]);

  got.length = 0;
  c.push(tone(4.5, 0.2)); c.push(tone(0.2, 0.001)); c.push(tone(2, 0.2));
  const first = c.peek(0)!, second = c.peek(1)!;
  assert.deepEqual([got.length, first.done, second.done], [0, true, false], "a long phrase is read in parts while it goes on");
  assert.ok(first.sound.length > 4 * RATE && second.sound.length >= 1.9 * RATE && second.sound.length < 3 * RATE);
  assert.equal(c.peek(2), undefined);
  c.push(tone(3, 0.2)); c.push(tone(0.4, 0.001));
  assert.deepEqual([got.length, talking], [1, true], "cut at a breath, and still talking");
  c.push(tone(2, 0.001));
  assert.equal(talking, false);
  got.length = 0;
  for (let i = 0; i < 40; i++) { c.push(tone(0.9, 0.2)); c.push(tone(0.1, 0.001)); } // talking without a real breath
  c.flush();
  const total = got.reduce((n, x) => n + x.n, 0) / RATE;
  assert.ok(got.length >= 3 && total >= 39.9 && total < 41, `${got.length} parts, ${total} s`);
  c.push(tone(1, 0.2)); c.drop();
  assert.equal(c.peek(), undefined);
});

test("written words are tidied and joined to what's there", () => {
  assert.equal(cleanWords(" [BLANK_AUDIO] "), "");
  assert.equal(cleanWords(" (coughs) Hello  there."), "Hello there.");
  assert.equal(cleanWords(" ."), "");
  assert.equal(finished(" Tell me what we decided, tell me what we decided about it."), "tell me what we decided about it.");
  assert.equal(finished("No no no, it's very very good, very good."), "No no no, it's very very good, very good.");
  assert.equal(finished(" [BLANK_AUDIO] "), "");
  assert.equal(unfinished(" Can you help me?"), "Can you help me");
  assert.equal(unfinished("decided yesterday about the day about the day about the"), "decided yesterday about the day");
  assert.equal(unfinished("what we decided yesterday, what we decided yesterday."), "what we decided yesterday");
  assert.equal(unfinished("a list of 7/7/7/7/7/7/7"), "a list of 7/");
  assert.equal(unfinished("that is very very good"), "that is very very good");
  assert.equal(joinWords("", "Hi."), "Hi.");
  assert.equal(joinWords("Hi.", "You."), "Hi. You.");
  assert.equal(joinWords("Hi ", "you"), "Hi you");
});

test("a voice download with wrong contents is refused", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "halftone-voice-"));
  const server = createServer((_q, r) => r.end("not the model")).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const v = new Voice(dir, `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  assert.deepEqual([(await v.state()).ready, (await v.state()).getting], [false, false]);
  v.start(); v.start();
  let s = await v.state();
  while (s.getting) { await new Promise((r) => setTimeout(r, 20)); s = await v.state(); }
  assert.equal(s.ready, false);
  assert.match(s.error!, /one piece/);
  assert.deepEqual(await fs.readdir(path.join(dir, "voice")), []);
  server.close(); await fs.rm(dir, { recursive: true });
});
