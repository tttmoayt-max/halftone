// The desktop app: the same server and page as the browser version, in a window of its own.
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { app, BrowserWindow, dialog, Menu, screen, session, shell } from "electron";
import { createApp } from "../server/app.ts";
import { Store } from "../server/store.ts";
import { loadCustomTools } from "../server/tools.ts";
import rollDice from "../tools/roll-dice.ts";

const TITLE_BAR = 34;
let window: BrowserWindow | undefined;
let home = "";
let connections: { close: () => Promise<void> } | undefined;

async function startServer() {
  const store = new Store();
  await store.init();
  const { tools, problems } = await loadCustomTools(path.join(store.dir, "tools"));
  const custom = [rollDice, ...tools.filter((t) => t.name !== rollDice.name)];
  const server = createApp({ store, custom, problems, publicDir: path.join(import.meta.dirname, "public") });
  await new Promise<void>((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done)); // any free port, this computer only
  connections = server.connections;
  void server.connections.start();
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Links go to the real browser. Nothing but http(s) is ever opened. */
const openOutside = (url: string) => { if (/^https?:\/\//i.test(url)) void shell.openExternal(url); };

function createWindow() {
  const saved = path.join(app.getPath("userData"), "window.json");
  let last: Partial<Electron.Rectangle> & { full?: boolean } = {};
  try { last = JSON.parse(fs.readFileSync(saved, "utf8")); } catch { /* first start */ }
  const seen = last.x !== undefined && screen.getAllDisplays().some(({ workArea: a }) => last.x! < a.x + a.width - 80 && last.x! + (last.width ?? 0) > a.x + 80 && last.y! >= a.y - 10 && last.y! < a.y + a.height - 80);
  window = new BrowserWindow({
    width: last.width ?? 1280, height: last.height ?? 840, ...(seen ? { x: last.x, y: last.y } : {}), minWidth: 420, minHeight: 480,
    title: "Halftone", backgroundColor: "#0a0a0a", show: false, autoHideMenuBar: true,
    titleBarStyle: "hidden", titleBarOverlay: { color: "#00000000", symbolColor: "#ffffff", height: TITLE_BAR - 1 },
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const w = window;
  if (last.full) w.maximize();
  w.once("ready-to-show", () => w.show());
  w.on("close", () => { try { fs.writeFileSync(saved, JSON.stringify({ ...w.getNormalBounds(), full: w.isMaximized() })); } catch { /* only the window's place is lost */ } });
  w.on("closed", () => { window = undefined; });
  // The page reports its theme's background, so the window buttons stay visible on any theme.
  w.webContents.on("did-change-theme-color", (_e, color) => {
    if (!color || process.platform === "darwin") return;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    w.setBackgroundColor(color);
    w.setTitleBarOverlay({ color: "#00000000", symbolColor: r * 0.3 + g * 0.6 + b * 0.1 > 140 ? "#000000" : "#ffffff" });
  });
  w.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });
  w.webContents.on("will-navigate", (e, url) => { if (new URL(url).origin !== home) { e.preventDefault(); openOutside(url); } });
  return w;
}
const show = (w: BrowserWindow) => w.loadURL(`${home}/?desktop`);

const menu = () => Menu.buildFromTemplate([
  ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
  { role: "editMenu" },
  { label: "View", submenu: [
    { role: "reload" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { role: "togglefullscreen" },
    { label: "Turn off custom CSS", accelerator: "CmdOrCtrl+Shift+U", click: () => void window?.loadURL(`${home}/?desktop&plain`) },
  ] },
]);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (window) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
  // Programs started for MCP servers get a moment to close, so none is left running.
  app.on("before-quit", (e) => {
    if (!connections) return;
    e.preventDefault();
    const closing = connections; connections = undefined;
    void closing.close().catch(() => {}).finally(() => app.quit());
  });
  app.on("activate", () => { if (!window && home) void show(createWindow()); });
  app.whenReady().then(async () => {
    // The page can copy text and, for talking, use the microphone. It gets no camera, location or other access.
    session.defaultSession.setPermissionRequestHandler((_w, permission, answer, details) => {
      const types = (details as Electron.MediaAccessPermissionRequest).mediaTypes;
      answer(permission === "clipboard-sanitized-write" || (permission === "media" && types?.length === 1 && types[0] === "audio" && new URL(details.requestingUrl).origin === home));
    });
    session.defaultSession.setPermissionCheckHandler((_w, permission, origin, details) =>
      permission === "clipboard-sanitized-write" || (permission === "media" && details.mediaType === "audio" && !!home && new URL(origin).origin === home));
    Menu.setApplicationMenu(menu());
    const starting = startServer(); // at the same time as the window, so the app opens sooner
    starting.catch(() => {}); // reported below
    const w = createWindow();
    home = await starting;
    if (!w.isDestroyed()) void show(w);
  }).catch((e) => {
    dialog.showErrorBox("Halftone couldn't start", (e as Error).message);
    app.quit();
  });
}
