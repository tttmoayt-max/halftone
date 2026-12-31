// Made-up exports in the shapes Claude and ChatGPT use, and a small zip maker.
import { crc32, deflateRawSync } from "node:zlib";

const ROOT = "00000000-0000-4000-8000-000000000000";
const claude = (id: string, name: string, messages: any[], day = "2025-03-01") => ({
  uuid: id, name, created_at: `${day}T10:00:00Z`, updated_at: `${day}T11:00:00Z`, account: { uuid: "x" },
  chat_messages: messages.map((m, i) => ({ uuid: `${id}-${i}`, parent_message_uuid: i ? `${id}-${i - 1}` : ROOT, attachments: [], files: [], created_at: `${day}T10:0${i}:00Z`, ...m })),
});
export const CLAUDE = [
  claude("c1", "Garden plan", [
    { sender: "human", text: "Plan my garden", attachments: [{ file_name: "beds.txt", extracted_content: "Bed A: 2m x 1m" }], files: [{ file_name: "yard.jpg" }] },
    { sender: "assistant", text: "fallback", content: [{ type: "thinking", thinking: "secret thought" }, { type: "text", text: "Put tomatoes in bed A." }, { type: "tool_use", name: "x", input: {} }] },
    { sender: "human", text: "old wording" },
    { sender: "human", text: "And herbs?", parent_message_uuid: "c1-1" },
    { sender: "assistant", text: "Basil next to them.", parent_message_uuid: "c1-3" },
  ]),
  claude("c2", "", [{ sender: "human", text: "Name a boat" }, { sender: "assistant", text: "Sea Biscuit" }], "2025-04-01"),
  claude("c3", "Empty", []),
];
const node = (id: string, parent: string | null, role: string, parts: unknown[], more: object = {}, children: string[] = []) =>
  ({ id, parent, children, message: { author: { role }, create_time: 1700000000, content: { content_type: "text", parts }, recipient: "all", metadata: {}, ...more } });
export const CHATGPT = [{
  title: "Trip to Rome", create_time: 1700000000.5, update_time: 1700001000, conversation_id: "g1", current_node: "n6",
  mapping: {
    n0: { id: "n0", parent: null, children: ["n1"], message: null },
    n1: node("n1", "n0", "system", [""], { metadata: { is_visually_hidden_from_conversation: true } }, ["n2", "nx"]),
    nx: node("nx", "n1", "user", ["an abandoned version"]),
    n2: node("n2", "n1", "user", [{ content_type: "image_asset_pointer", asset_pointer: "file-service://x" }, "Three days in Rome?"], { content: { content_type: "multimodal_text", parts: [{ content_type: "image_asset_pointer" }, "Three days in Rome?"] } }, ["n3"]),
    n3: node("n3", "n2", "assistant", ["search(rome)"], { recipient: "web" }, ["n4"]),
    n4: node("n4", "n3", "tool", ["results"], {}, ["n5"]),
    n5: node("n5", "n4", "assistant", ["Start at the Forum.\ue200cite\ue202turn0search1\ue201"], {}, ["n6"]),
    n6: node("n6", "n5", "user", ["What about food?"]),
  },
}];

export function makeZip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const body: Buffer[] = [], index: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = deflateRawSync(raw), n = Buffer.from(name);
    const head = Buffer.alloc(30), entry = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(8, 8); head.writeUInt16LE(n.length, 26);
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(crc32(raw), 16);
    entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    body.push(head, n, data); index.push(entry, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...body, dir, end]));
}
