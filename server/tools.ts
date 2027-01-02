import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Ajv } from "ajv";
import { cleanAppearance, contrast, OPTIONS, resolveLook, saveLook, SCENES, THEMES, wear, type Appearance } from "../shared/look.ts";
import { TASK_TOOL, tasksFrom } from "../shared/tasks.ts";
import type { Agent, Store } from "./store.ts";

/** A tool the agent can use. Files in the tools folder export one of these as default. */
export interface Tool {
  name: string;
  description: string;
  input_schema: { type: "object"; properties?: Record<string, unknown>; required?: string[]; [k: string]: unknown };
  /** Ask the person before running. Custom tools ask unless this is false. */
  needsApproval?: boolean | ((input: any) => boolean);
  /** Ask about this one even after the person allowed everything for an answer. */
  always?: boolean;
  /** Throws if the call can't work, so the person isn't asked about it. Returns what to show them. */
  preview?: (input: any) => Promise<string>;
  run: (input: any, context: { signal: AbortSignal }) => Promise<Result> | Result;
  /** The MCP server it belongs to, if any, and that server's advice on using its tools. */
  server?: string;
  guide?: string;
}
export type Result = string | { text: string; pictures: { type: string; data: string }[] };

/** The person sees this list while the agent works, in place of each step. */
export const taskTool: Tool = {
  name: TASK_TOOL, needsApproval: false,
  description: "Show the person a short task list while you work. Call it again with the whole list each time a step finishes, in the same message as your next tool call, so it costs no extra time.",
  input_schema: {
    type: "object",
    properties: {
      intro: { type: "string", description: "One short, friendly sentence that says what you're doing, such as: I'm planning your trip to Rome." },
      steps: {
        type: "array", description: "2 to 7 steps, in order",
        items: { type: "object", properties: { text: { type: "string", description: "The step in a few plain words, such as: Look up train times" }, status: { type: "string", enum: ["pending", "in_progress", "completed"] } }, required: ["text", "status"], additionalProperties: false },
      },
    },
    required: ["intro", "steps"], additionalProperties: false,
  },
  run: (i) => { if (!tasksFrom(i)) throw new Error("The list needs at least one step with text."); return "Shown."; },
};

const MAX_READ = 200_000;
const MAX_LIST = 500;

function inside(root: string, target: string) {
  const rel = path.relative(root, target);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`));
}

/** Follows links on the part of the path that exists, then adds the rest back. */
async function realish(target: string): Promise<string> {
  try {
    return await fs.realpath(target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    // A link that points nowhere yet would otherwise pass as an ordinary missing file.
    if (await fs.lstat(target).then(() => true, () => false)) throw new Error("That path is a broken link.");
    const parent = path.dirname(target);
    if (parent === target) throw e;
    return path.join(await realish(parent), path.basename(target));
  }
}

/** Turns a path from the model into a real one, or refuses if it leaves the folder. */
export async function safePath(folder: string, asked: string, privateDir: string): Promise<string> {
  if (!folder) throw new Error("No folder is set for this agent.");
  const root = await fs.realpath(folder).catch(() => { throw new Error("The agent's folder can't be found."); });
  // On Windows a colon after the drive letter would open a hidden stream of the file.
  if (asked.includes("\0") || (process.platform === "win32" && asked.replace(/^[a-z]:/i, "").includes(":")))
    throw new Error("That path isn't allowed.");
  const target = await realish(path.resolve(root, asked));
  if (!inside(root, target)) throw new Error("That path is outside the agent's folder.");
  if (inside(await realish(privateDir), target)) throw new Error("Halftone's own data is off limits.");
  return target;
}

export function fileTools(folder: string, privateDir: string): Tool[] {
  const at = (p: string) => safePath(folder, p, privateDir);
  const str = (description: string) => ({ type: "string", description });
  const readText = async (p: string) => {
    const file = await at(p);
    const { size } = await fs.stat(file);
    if (size > MAX_READ) throw new Error(`That file is too large to open (${size} bytes; the limit is ${MAX_READ}).`);
    const body = await fs.readFile(file);
    if (body.includes(0)) throw new Error("That file isn't text.");
    return { file, body: body.toString("utf8") };
  };
  const edited = async (i: { path: string; old_text: string; new_text: string }) => {
    const { file, body } = await readText(i.path);
    const count = i.old_text ? body.split(i.old_text).length - 1 : 0;
    if (count !== 1) throw new Error(`old_text must appear exactly once in the file; it appears ${count} times.`);
    return { file, body: body.replace(i.old_text, () => i.new_text) };
  };
  return [
    {
      name: "list_files", needsApproval: false,
      description: "List the files and subfolders in a folder. Paths are relative to the agent's folder; use '.' for the top.",
      input_schema: { type: "object", properties: { path: str("Folder to list") }, required: ["path"], additionalProperties: false },
      run: async (i) => {
        const items = await fs.readdir(await at(i.path), { withFileTypes: true });
        const lines = items.slice(0, MAX_LIST).map((d) => d.name + (d.isDirectory() ? "/" : ""));
        if (items.length > MAX_LIST) lines.push(`(${items.length - MAX_LIST} more not shown)`);
        return lines.join("\n") || "(empty folder)";
      },
    },
    {
      name: "read_file", needsApproval: false,
      description: "Read a text file from the agent's folder.",
      input_schema: { type: "object", properties: { path: str("File to read") }, required: ["path"], additionalProperties: false },
      run: async (i) => (await readText(i.path)).body || "(empty file)",
    },
    {
      name: "write_file", needsApproval: true,
      description: "Create a text file, or replace a whole existing one. The person approves each call. Prefer edit_file for small changes.",
      input_schema: {
        type: "object", properties: { path: str("File to write"), content: str("The full new contents") },
        required: ["path", "content"], additionalProperties: false,
      },
      preview: async (i) => {
        const stat = await fs.stat(await at(i.path)).catch((e) => { if (e.code === "ENOENT") return null; throw e; });
        if (stat?.isDirectory()) throw new Error("That path is a folder.");
        return `${stat ? "Replace all of" : "Create"} ${i.path}\n\n${i.content}`;
      },
      run: async (i) => {
        const file = await at(i.path);
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, i.content);
        return `Saved ${i.path}.`;
      },
    },
    {
      name: "edit_file", needsApproval: true,
      description: "Replace one piece of text in a file. old_text must match exactly and appear once. The person approves each call.",
      input_schema: {
        type: "object",
        properties: { path: str("File to change"), old_text: str("Text to replace"), new_text: str("Text to put there") },
        required: ["path", "old_text", "new_text"], additionalProperties: false,
      },
      preview: async (i) => {
        await edited(i);
        return `Change ${i.path}\n\nRemove:\n${i.old_text}\n\nAdd:\n${i.new_text || "(nothing)"}`;
      },
      run: async (i) => {
        const { file, body } = await edited(i);
        await fs.writeFile(file, body);
        return `Changed ${i.path}.`;
      },
    },
  ];
}

export function noteTools(store: Store, agentId: string): Tool[] {
  return [
    {
      name: "read_notes", needsApproval: false,
      description: "Read every note saved in earlier chats. Use it when the person refers to something from before, or when their preferences would help.",
      input_schema: { type: "object", properties: {}, additionalProperties: false },
      run: async () => (await store.notes(agentId)).map((n) => `[${n.id}] ${n.text}`).join("\n") || "(no notes yet)",
    },
    {
      name: "save_note", needsApproval: false,
      description: "Save a short note to remember in later chats, such as a preference or a decision. Never save passwords or keys.",
      input_schema: { type: "object", properties: { text: { type: "string", minLength: 1 } }, required: ["text"], additionalProperties: false },
      run: async (i) => `Saved note ${(await store.addNote(agentId, i.text)).id}.`,
    },
    {
      name: "delete_note", needsApproval: false,
      description: "Delete a saved note by its id, when it is wrong or the person asks.",
      input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
      run: async (i) => {
        if (!(await store.removeNote(agentId, i.id))) throw new Error("There's no note with that id.");
        return "Deleted.";
      },
    },
  ];
}

/** Lets the agent change how the app looks. Everything is limited to known choices except CSS, which the person approves. */
export function lookTools(store: Store, agentId: string, changed: (a: Appearance) => void): Tool[] {
  const apply = async (next: (a: Appearance) => Appearance) => {
    const a = await store.setAppearance(next(await store.appearance()));
    const agent = await store.agent(agentId);
    if (agent?.theme) await store.updateAgent(agentId, { ...agent, theme: "" }); // or its own theme would cover the change
    changed(a);
    return a;
  };
  const hex = { type: "string", pattern: "^#[0-9a-fA-F]{6}$" };
  return [
    {
      name: "change_look", needsApproval: false,
      description: "Restyle this app right away. Send only what should change. Start from the closest theme, or give colors for a new one, then set layout, frames, messages, fonts, emblem (the animated figure that stands for you), background and effects so everything fits one idea. "
        + `Themes: ${THEMES.map((t) => `${t.id} (${t.name})`).join(", ")}. Backgrounds: ${Object.entries(SCENES).map(([k, v]) => `${k} (${v})`).join(", ")}. `
        + "Text needs a contrast of at least 4.5 with the background. Give save_as to keep the result as one of the person's own themes. The person can undo each change with one click.",
      input_schema: {
        type: "object", additionalProperties: false,
        properties: {
          theme: { type: "string", enum: ["system", "tide", "clay", ...THEMES.map((t) => t.id)], description: "Puts on a whole theme first; the other fields then change parts of it" },
          colors: { type: "object", properties: { bg: hex, ink: hex, accent: hex }, required: ["bg", "ink", "accent"], additionalProperties: false },
          background: { type: "string", enum: Object.keys(SCENES) },
          background_strength: { type: "integer", minimum: 0, maximum: 100 },
          text_size: { type: "integer", minimum: 13, maximum: 22 },
          black_and_white: { type: "boolean" },
          ...Object.fromEntries(Object.entries(OPTIONS).map(([k, all]) => [k, { type: "string", enum: [...all] }])),
          save_as: { type: "string", minLength: 1, maxLength: 40 },
        },
      },
      run: async (i) => {
        if (i.colors && contrast(i.colors.bg, i.colors.ink) < 4.5) throw new Error("That text would be too hard to read on that background. Pick colors further apart.");
        const a = await apply((now) => {
          let next = i.theme ? wear(now, i.theme) : now;
          if (i.colors) {
            if (!i.background && next.scene === "theme") next = { ...next, scene: resolveLook(next, false).scene }; // keep the background it had
            next = { ...next, theme: "custom", wearing: "", custom: i.colors };
          }
          const { theme: _, colors: _c, save_as, background, background_strength, text_size, black_and_white, ...picks } = i;
          next = cleanAppearance({
            ...next, ...picks, ...(background ? { scene: background } : {}), ...(background_strength === undefined ? {} : { sceneStrength: background_strength }),
            ...(text_size ? { textSize: text_size } : {}), ...(black_and_white === undefined ? {} : { color: !black_and_white }),
          });
          return save_as ? saveLook(next, save_as) : next;
        });
        const { mine: _, css: _css, ...look } = a;
        return `Changed. The look is now: ${JSON.stringify(look)}`;
      },
    },
    {
      name: "write_css", needsApproval: true,
      description: "Replace the app's custom CSS, for effects change_look can't do. The person sees the CSS and approves it. Use the variables --bg --ink --accent --on-accent --radius --font. "
        + "Main parts: .side (agent list), .top (header), .column (conversation), .user (their messages), .answer (yours), .composer (message box), .panel (settings), .brand, .emblem. Never hide or restyle .approval. No outside pictures or fonts will load.",
      input_schema: { type: "object", properties: { css: { type: "string", maxLength: 20000 } }, required: ["css"], additionalProperties: false },
      preview: async (i) => i.css || "(remove all custom CSS)",
      run: async (i) => { await apply((now) => ({ ...now, css: i.css })); return "Changed the CSS."; },
    },
  ];
}

const RESERVED = new Set([TASK_TOOL, "create_artifact", "edit_artifact", "read_artifact", "change_look", "write_css", "web_search", "web_fetch", "list_files", "read_file", "write_file", "edit_file", "read_notes", "save_note", "delete_note"]);
const ajv = new Ajv({ strict: false });

/** Loads every drop-in tool. A broken file is reported and skipped. */
export async function loadCustomTools(dir: string): Promise<{ tools: Tool[]; problems: string[] }> {
  const tools: Tool[] = [];
  const problems: string[] = [];
  const files = (await fs.readdir(dir).catch(() => [])).filter((f) => /\.(ts|js|mjs)$/.test(f) && !f.endsWith(".d.ts")).sort();
  for (const f of files) {
    try {
      const t = (await import(pathToFileURL(path.join(dir, f)).href)).default as Tool;
      if (!t || !/^[a-zA-Z0-9_-]{1,64}$/.test(t.name ?? "")) throw new Error("it needs a name made of letters, numbers, _ or -");
      if (typeof t.description !== "string" || typeof t.run !== "function" || t.input_schema?.type !== "object")
        throw new Error("it needs a description, an input_schema of type object, and a run function");
      if (RESERVED.has(t.name) || tools.some((x) => x.name === t.name)) throw new Error(`the name ${t.name} is taken`);
      ajv.compile(t.input_schema);
      tools.push({ ...t, needsApproval: t.needsApproval !== false });
    } catch (e) {
      problems.push(`${f}: ${(e as Error).message}`);
    }
  }
  return { tools, problems };
}

/** The tools one agent has, in a steady order so Anthropic's prompt cache keeps working. */
export function toolsFor(agent: Agent, store: Store, custom: Tool[], onLook: (a: Appearance) => void = () => {}): Tool[] {
  return [
    ...(agent.tools.look ? lookTools(store, agent.id, onLook) : []),
    ...(agent.tools.notes ? noteTools(store, agent.id) : []),
    ...(agent.tools.files && agent.folder ? fileTools(agent.folder, store.dir) : []),
    ...custom.filter((t) => (t.server ? agent.tools.servers : agent.customTools.includes(t.name))),
  ];
}

export function checkInput(tool: Tool, input: unknown): string | undefined {
  try { return ajv.validate(tool.input_schema, input) ? undefined : `Invalid input: ${ajv.errorsText()}`; }
  catch (e) { if (tool.server) return undefined; throw e; } // an unusual description of the input; the server checks it too
}
