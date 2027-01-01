/** How talking, listening and reading aloud work. Devices are remembered by name, because their ids change each time the app starts. */
export interface Talk {
  /** Names of the chosen microphone and speaker. Empty means the computer's default. */
  mic: string; speaker: string;
  /** Hold the button while talking, instead of clicking once to start and once to stop. */
  hold: boolean;
  /** How long a silence ends a phrase. */
  pause: "short" | "normal" | "long";
  /** Send the message when the person stops talking. */
  autoSend: boolean;
  voice: string; rate: number;
  /** Read each new answer aloud. */
  autoRead: boolean;
}
export function cleanTalk(raw: unknown): Talk {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const name = (v: unknown) => (typeof v === "string" ? v.slice(0, 300) : "");
  return {
    mic: name(r.mic), speaker: name(r.speaker), hold: r.hold === true, pause: r.pause === "short" || r.pause === "long" ? r.pause : "normal", autoSend: r.autoSend === true,
    voice: name(r.voice), rate: typeof r.rate === "number" && r.rate >= 0.5 && r.rate <= 2 ? Math.round(r.rate * 10) / 10 : 1, autoRead: r.autoRead === true,
  };
}
