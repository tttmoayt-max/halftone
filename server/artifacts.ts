// The tools an agent makes artifacts with, and the locked-down page they're shown in.
import { randomUUID } from "node:crypto";
import { KINDS, type Artifact, type Kind } from "../shared/artifacts.ts";
import type { Chat } from "./store.ts";
import type { Tool } from "./tools.ts";

const MAX = 500_000, VERSIONS = 50;

/** Drops what was made after this point in the chat, for when the person goes back and tries again. */
export function rewindArtifacts(chat: Chat, step: number) {
  chat.artifacts = chat.artifacts?.flatMap((a) => { const versions = a.versions.filter((v) => v.step < step); return versions.length ? [{ ...a, versions }] : []; });
}

export function artifactTools(chat: Chat, changed: (a: Artifact) => void): Tool[] {
  const str = (description: string) => ({ type: "string", description });
  const find = (id: string) => {
    const a = chat.artifacts?.find((x) => x.id === id);
    if (!a) throw new Error(`There's no artifact with that id. ${chat.artifacts?.length ? `There are: ${chat.artifacts.map((x) => `${x.id} (${x.title})`).join(", ")}.` : "None has been made in this chat."}`);
    return a;
  };
  const add = (a: Artifact, content: string) => {
    if (!content.trim()) throw new Error("The content is empty.");
    if (content.length > MAX) throw new Error("That's too long for an artifact.");
    a.versions = [...a.versions, { content, step: chat.messages.length }].slice(-VERSIONS);
    changed(a);
    return `Shown to the person beside the chat as version ${a.versions.length} of ${a.id}. Don't repeat its content in your answer.`;
  };
  return [
    {
      name: "create_artifact", needsApproval: false,
      description: "Make something that opens in its own panel beside the chat: a web page, app or game (html), a drawing or diagram (svg), a document (markdown), or a code file (code). "
        + "Use it for substantial work of more than about 15 lines that the person will look at, use, change or keep. Keep short snippets, explanations and ordinary answers in the chat. "
        + "An html artifact must be one complete file with its CSS and JavaScript inside it. It runs cut off from the internet, so outside scripts, fonts, pictures and requests don't load, and localStorage isn't available.",
      input_schema: {
        type: "object", additionalProperties: false, required: ["title", "kind", "content"],
        properties: {
          title: { type: "string", minLength: 1, maxLength: 100 }, kind: { type: "string", enum: [...KINDS] },
          language: str("For code: the programming language, such as python"),
          replaces: str("The id of an artifact to rewrite completely, as its next version"), content: str("All of it. Put this last."),
        },
      },
      run: (i: { title: string; kind: Kind; language?: string; replaces?: string; content: string }) => {
        const facts = { title: i.title.replace(/\s+/g, " ").trim() || "Untitled", kind: i.kind, language: i.kind === "code" ? i.language?.slice(0, 30) : undefined };
        if (i.replaces) { const a = find(i.replaces); const said = add(a, i.content); Object.assign(a, facts); changed(a); return said; }
        const a: Artifact = { id: randomUUID().slice(0, 8), ...facts, versions: [] };
        const said = add(a, i.content);
        (chat.artifacts ??= []).push(a);
        return said;
      },
    },
    {
      name: "edit_artifact", needsApproval: false,
      description: "Change part of an artifact. Each old_text must match exactly and appear once. For big changes, use create_artifact with replaces.",
      input_schema: {
        type: "object", additionalProperties: false, required: ["id", "edits"],
        properties: { id: str("The artifact"), edits: { type: "array", minItems: 1, maxItems: 50, items: { type: "object", additionalProperties: false, required: ["old_text", "new_text"], properties: { old_text: str("Text to replace"), new_text: str("Text to put there") } } } },
      },
      run: (i: { id: string; edits: { old_text: string; new_text: string }[] }) => {
        const a = find(i.id);
        let { content } = a.versions.at(-1)!;
        for (const e of i.edits) {
          const count = e.old_text ? content.split(e.old_text).length - 1 : 0;
          if (count !== 1) throw new Error(`Nothing was changed. This old_text must appear exactly once, but it appears ${count} times: ${e.old_text.slice(0, 200)}`);
          content = content.replace(e.old_text, () => e.new_text);
        }
        return add(a, content);
      },
    },
    {
      name: "read_artifact", needsApproval: false,
      description: "Read the newest version of an artifact, when you no longer have its exact text.",
      input_schema: { type: "object", additionalProperties: false, required: ["id"], properties: { id: str("The artifact") } },
      run: (i: { id: string }) => find(i.id).versions.at(-1)!.content,
    },
  ];
}

/** What the page says about itself so that it can run, but can't reach the internet, the app, or the person's data. */
export const ARTIFACT_RULES = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; frame-ancestors 'self'";
export const artifactPage = (a: Artifact, content: string) => a.kind === "html" ? content
  : `<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0}body{display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100vh}</style>${content}`;

/** Reads one piece of text out of JSON that is still arriving. */
export function partOf(json: string, key: string): string | undefined {
  const m = new RegExp(`"${key}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)`, "s").exec(json);
  if (!m) return undefined;
  try { return JSON.parse(`"${m[1].replace(/\\u[0-9a-fA-F]{0,3}$/, "")}"`); } catch { return undefined; }
}
