import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

/** Builds the page into a folder the server can serve. */
export async function buildWeb(root: string, publicDir: string) {
  await build({
    entryPoints: [path.join(root, "web", "main.tsx")], outfile: path.join(publicDir, "main.js"),
    bundle: true, minify: true, format: "esm", target: "es2022", jsx: "automatic", jsxImportSource: "preact", logLevel: "warning",
  });
  // The speech engine. Its plain version is enough, and much smaller than the one for graphics cards.
  await build({
    entryPoints: [path.join(root, "web", "voice-worker.ts")], outfile: path.join(publicDir, "voice-worker.js"),
    bundle: true, minify: true, format: "esm", target: "es2022", conditions: ["browser"], alias: { "onnxruntime-web/webgpu": "onnxruntime-web/wasm" }, legalComments: "none", logLevel: "error",
  });
  for (const f of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) await fs.copyFile(path.join(root, "node_modules/onnxruntime-web/dist", f), path.join(publicDir, f));
  for (const f of ["voice-mic.js", "index.html", "style.css", "looks.css", "saver.css", "home.css", "icon.svg"]) await fs.copyFile(path.join(root, "web", f), path.join(publicDir, f));
  const fonts = {
    "exo-2": "@fontsource-variable/exo-2/files/exo-2-latin-wght-normal", "pixelify-sans": "@fontsource-variable/pixelify-sans/files/pixelify-sans-latin-wght-normal",
    fredoka: "@fontsource-variable/fredoka/files/fredoka-latin-wght-normal", cinzel: "@fontsource-variable/cinzel/files/cinzel-latin-wght-normal",
    "source-serif": "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal", "source-serif-italic": "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic",
    hanken: "@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal",
    "patrick-hand": "@fontsource/patrick-hand/files/patrick-hand-latin-400-normal", vt323: "@fontsource/vt323/files/vt323-latin-400-normal",
  };
  for (const [name, file] of Object.entries(fonts)) await fs.copyFile(path.join(root, "node_modules", `${file}.woff2`), path.join(publicDir, `${name}.woff2`));
}
