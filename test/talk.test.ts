import assert from "node:assert/strict";
import { test } from "node:test";
import { canSpeak, speakToFile } from "../server/speak.ts";
import { cleanTalk } from "../shared/talk.ts";
import { PAUSES, phraseCutter } from "../web/phrases.ts";

test("voice settings are kept within limits", () => {
  assert.deepEqual(cleanTalk(null), { mic: "", speaker: "", hold: false, pause: "normal", autoSend: false, voice: "", rate: 1, autoRead: false });
  const t = cleanTalk({ mic: "USB mic", hold: true, pause: "forever", rate: 9, autoSend: "yes" });
  assert.deepEqual([t.mic, t.hold, t.pause, t.rate, t.autoSend], ["USB mic", true, "normal", 1, false]);
  assert.equal(cleanTalk({ rate: 1.3000001 }).rate, 1.3);
});

test("the chosen pause decides where a phrase ends", () => {
  const loud = new Float32Array(8000).fill(0.2), quiet = new Float32Array(16_000); // talk, one second of silence, talk
  const phrases = (pause: keyof typeof PAUSES) => { let n = 0; const c = phraseCutter(() => n++, undefined, () => PAUSES[pause]); for (const s of [quiet, loud, quiet, loud]) c.push(s); c.flush(); return n; };
  assert.deepEqual([phrases("short"), phrases("normal"), phrases("long")], [2, 2, 1]);
});

test("Windows reads words into a sound file, and nothing in them is run", { skip: !canSpeak }, async () => {
  const wav = await speakToFile("It's “fine”; $(throw 'x') `\" héllo", "No such voice", 1.5, new AbortController().signal);
  assert.equal(wav.subarray(0, 4).toString(), "RIFF");
  assert.ok(wav.length > 20_000);
});
