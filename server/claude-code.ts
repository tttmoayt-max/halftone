// Finds the chats Claude Code keeps on this computer. Only reads them, and only when the person asks.
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { claudeCodeReader, type SharedChat } from "../shared/chats.ts";

const MOST_CHATS = 300, MOST_BYTES = 120_000_000;

export async function claudeCodeChats(home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")) {
  const root = path.join(home, "projects");
  const files: { file: string; at: number }[] = [];
  for (const d of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    for (const name of await fs.readdir(path.join(root, d.name)).catch(() => [])) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(root, d.name, name);
      const info = await fs.stat(file).catch(() => undefined);
      if (info?.isFile()) files.push({ file, at: info.mtimeMs });
    }
  }
  files.sort((a, b) => b.at - a.at);
  const chats: SharedChat[] = [];
  let bytes = 0, skipped = 0, read = 0;
  for (const { file } of files.slice(0, MOST_CHATS)) {
    if (bytes > MOST_BYTES) break;
    read++;
    try {
      const reader = claudeCodeReader();
      // These files can be hundreds of megabytes, mostly tool output, so they are read a line at a time.
      for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) reader.line(line);
      const chat = reader.chat(path.basename(file, ".jsonl"));
      if (chat) { chats.push(chat); bytes += JSON.stringify(chat).length; } else skipped++;
    } catch { skipped++; }
  }
  return { chats, skipped, older: files.length - read };
}
