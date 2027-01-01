// A stand-in for Anthropic's API, so tests and demos cost nothing. Run it alone with: node test/mock-api.ts
import http from "node:http";
import type { AddressInfo } from "node:net";

export type Reply = { content: any[]; stop_reason?: string; delay?: number };
export type Script = (body: any) => Reply;

export async function startMock(script: Script, port = 0) {
  const requests: any[] = [];
  const server = http.createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const p of req) parts.push(p);
    const fail = (status: number, type: string, message: string) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type, message } }));
    if (req.headers.authorization !== "Bearer test-key") return fail(401, "authentication_error", "invalid x-api-key");
    if (req.url?.startsWith("/v1/models")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [], has_more: false, first_id: null, last_id: null }));
    const body = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (req.url?.startsWith("/v1/messages/count_tokens")) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 8 + Math.ceil(JSON.stringify([body.system ?? "", body.tools ?? []]).length / 4) }));
    requests.push({ ...body, betas: req.headers["anthropic-beta"] });
    const reply = script(body);
    const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const wait = () => new Promise((r) => setTimeout(r, reply.delay ?? 0));
    res.writeHead(200, { "content-type": "text/event-stream" });
    ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3, cache_creation_input_tokens: Math.ceil(JSON.stringify([body.system, body.tools, body.messages]).length / 4), cache_read_input_tokens: 0, output_tokens: 1 } } });
    for (const [index, b] of reply.content.entries()) {
      if (b.type === "text") {
        ev("content_block_start", { index, content_block: { type: "text", text: "" } });
        for (const word of b.text.match(/\S+\s*/g) ?? []) { if (res.destroyed) return; ev("content_block_delta", { index, delta: { type: "text_delta", text: word } }); await wait(); }
      } else if (b.type === "thinking") {
        ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
        ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: b.thinking } });
        ev("content_block_delta", { index, delta: { type: "signature_delta", signature: "sig" } });
      } else if (b.type === "tool_use") {
        ev("content_block_start", { index, content_block: { ...b, input: {} } });
        ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
      } else ev("content_block_start", { index, content_block: b });
      ev("content_block_stop", { index });
    }
    ev("message_delta", { delta: { stop_reason: reply.stop_reason ?? "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
    ev("message_stop", {});
    res.end();
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests, close: () => { server.closeAllConnections(); server.close(); } };
}

/** A small scripted agent for trying the interface without a real key. */
export const demo: Script = (body) => {
  const last = body.messages.at(-1);
  if (Array.isArray(last.content) && last.content[0]?.type === "tool_result")
    return { delay: 30, content: [{ type: "text", text: `The tool said: ${last.content[0].content}` }] };
  const t = String(last.content).toLowerCase();
  const use = (name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "thinking", thinking: "I should use a tool for this.", signature: "" }, { type: "tool_use", id: `toolu_${body.messages.length}`, name, input }] });
  if (t.startsWith("this chat is being shortened")) return { delay: 40, content: [{ type: "text", text: "They want a garden plan. Tomatoes go in bed A, with basil beside them." }] };
  if (t.includes("write")) return use("write_file", { path: "hello.txt", content: "Hello from Halftone\n" });
  if (t.includes("haunted")) return use("change_look", { theme: "spellbook", colors: { bg: "#120b1c", ink: "#efe6ff", accent: "#9dff57" }, layout: "floating", frame: "neon", emblem: "flame", background: "rain", titleFont: "fantasy", save_as: "Haunted ship" });
  if (t.includes("css")) return use("write_css", { css: ".user{letter-spacing:3px}" });
  if (t.includes("dice")) return use("roll_dice", { count: 2, sides: 6 });
  if (t.includes("remember")) return use("save_note", { text: "Likes short answers" });
  if (t.includes("long")) return { delay: 60, content: [{ type: "text", text: "word ".repeat(400) }] };
  return { delay: 25, content: [{ type: "text", text: "Here is **bold**, `code`, and a list:\n\n- first\n- second\n\n| Name | Value |\n|---|---|\n| a | 1 |\n\n```js\nconsole.log('hi')\n```" }] };
};

if (import.meta.main) console.log(`Stand-in API: ${(await startMock(demo, Number(process.env.PORT) || 4999)).url} (key: test-key)`);
