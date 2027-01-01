import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";
import { buildWeb } from "./build-web.ts";
import { Store } from "./store.ts";
import { loadCustomTools } from "./tools.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT) || 4141;
const publicDir = path.join(root, "node_modules", ".halftone", String(port)); // separate, so two copies don't mix
await buildWeb(root, publicDir);

const store = new Store();
await store.init();
const { tools, problems } = await loadCustomTools(path.join(root, "tools"));
for (const p of problems) console.warn(`Skipped a tool. ${p}`);

const server = createApp({ store, custom: tools, problems, publicDir });
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE"
    ? `Port ${port} is in use. Halftone may already be running: http://localhost:${port}\nTo use another port, set PORT before starting.`
    : e.message);
  process.exit(1);
});
void server.connections.start();
for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => void server.connections.close().finally(() => process.exit(0)));
server.listen(port, "127.0.0.1", () => console.log(`Halftone is ready: http://localhost:${port}`));
