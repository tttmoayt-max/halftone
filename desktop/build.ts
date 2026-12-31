// Gets the desktop app ready in dist/. electron-builder then packs that folder (npm run dist).
import fs from "node:fs/promises";
import path from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { build } from "esbuild";
import { buildWeb } from "../server/build-web.ts";

const root = path.join(import.meta.dirname, "..");
const out = path.join(root, "dist");
await fs.rm(out, { recursive: true, force: true });
await buildWeb(root, path.join(out, "public"));
await build({
  entryPoints: [path.join(root, "desktop", "main.ts")], outfile: path.join(out, "main.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node24", external: ["electron"], minify: true, legalComments: "none", logLevel: "warning",
  // Some packages inside still use require(), which ES modules don't have on their own.
  banner: { js: 'import{createRequire as __r}from"node:module";const require=__r(import.meta.url);' },
});

/** The app icon: white halftone dots on a black rounded square, drawn here so there's no picture file to keep in step. */
function icon(size: number) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  const radii = [[3.8, 3, 2], [3, 2, 1.3], [2, 1.3, 0.8]];
  const k = 32 / size, edge = (d: number) => Math.min(1, Math.max(0, 0.5 - d / k)); // smooth edges
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = (x + 0.5) * k, py = (y + 0.5) * k;
    const box = Math.hypot(Math.max(Math.abs(px - 16) - 8.4, 0), Math.max(Math.abs(py - 16) - 8.4, 0)) - 7;
    let white = 0;
    for (let i = 0; i < 9; i++) white = Math.max(white, edge(Math.hypot(px - (8.5 + (i % 3) * 7.5), py - (8.5 + Math.floor(i / 3) * 7.5)) - radii[Math.floor(i / 3)][i % 3]));
    const v = Math.round(10 + white * 245), at = y * (size * 4 + 1) + 1 + x * 4;
    rows.set([v, v, v, Math.round(edge(box) * 255)], at);
  }
  const part = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 6], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(rows)), part("IEND", Buffer.alloc(0))]);
}
await fs.writeFile(path.join(out, "icon.png"), icon(512));

// The fonts and libraries inside the app ask for their licenses to travel with them.
const { dependencies } = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const licenses = [];
for (const name of ["", ...Object.keys(dependencies)]) {
  const dir = name ? path.join(root, "node_modules", name) : root;
  const file = (await fs.readdir(dir)).find((f) => /^licen[sc]e/i.test(f));
  licenses.push(`${name || "Halftone"}\n\n${file ? await fs.readFile(path.join(dir, file), "utf8") : "See the package's page on npmjs.com."}`);
}
await fs.writeFile(path.join(out, "licenses.txt"), licenses.join("\n\n----------------\n\n"));
console.log("Ready in dist/");
