# Halftone design

This is the first version's design. Since then Halftone has become a desktop app, themes have gained color and shapes, and agents can restyle the app. The README describes it as it is now.

**Intent:** an open source, black-and-white AI agent app. People bring their own Claude API key and can customize every part of the agent and the look.

**Goals**
- Runs on your own computer, used in the browser. The key stays on that computer and is sent only to Anthropic.
- Many agents: name, icon, instructions, model, thinking effort, tools. Export and import as files.
- Tools: web search, web page reading, saved notes, files in one chosen folder, drop-in custom tools.
- The agent asks before it changes any file.
- Black, white and gray only. Light/dark, font, text size, spacing, corners.
- MIT license.

**Not in version 1:** user accounts, cloud hosting, running shell commands.

**Approaches considered**
1. Local server plus browser interface (chosen): the key never reaches page code, and file tools are possible.
2. Browser-only page: simplest to host, but exposes the key to the page and cannot use a folder safely.
3. Installed desktop app: nicer launch, but heavy to build, sign and contribute to.

**Builder's calls:** TypeScript on Node 22.18+ with no server build step; Preact interface bundled by esbuild at startup; JSON files in `~/.halftone`; name "Halftone"; Claude Opus 5.6 as the default model.
