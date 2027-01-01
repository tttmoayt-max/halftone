// A small MCP server for the tests: it runs as a program of its own and talks through stdin and stdout.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListResourcesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server({ name: "test", version: "1" }, process.env.SHOWS ? { capabilities: { tools: {}, resources: {} }, instructions: "Always look before you paint." } : { capabilities: { tools: {} } });
if (process.env.SHOWS) {
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [{ uri: "paint://state", name: "state" }] }));
  server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => ({ contents: [{ uri: params.uri, text: "the wall is wet" }] }));
}
const many = Array.from({ length: Number(process.env.EXTRA ?? 0) }, (_, i) => ({ name: `extra_${i}`, description: "x", inputSchema: { type: "object" as const } }));
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: "look", description: "Takes a picture", inputSchema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: {} }, annotations: { readOnlyHint: true } },
  { name: "paint it", description: "Paints", inputSchema: { type: "object", properties: { color: { type: "string" } }, required: ["color"] } },
  { name: "odd", description: "Claude can't take this", inputSchema: { type: "object", properties: { "a b": { type: "string" } } } },
  ...many,
] }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params.name === "look") return { content: [{ type: "text", text: `key ${process.env.ANTHROPIC_API_KEY ?? "hidden"}` }, { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }] };
  if (params.arguments?.color === "none") return { isError: true, content: [{ type: "text", text: "No such color" }] };
  return { content: [{ type: "text", text: `painted ${params.arguments?.color} with ${process.env.TOKEN}` }] };
});
await server.connect(new StdioServerTransport());
