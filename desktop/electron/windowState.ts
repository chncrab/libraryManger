import fs from "node:fs";
import path from "node:path";
import type { BrowserWindow } from "electron";

export interface WinState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export interface SavedThemeState {
  theme: "light" | "dark";
  bg: string;
  color: string;
  symbolColor: string;
}

const winStateFile = (userDataDir: string) => path.join(userDataDir, "window.json");
const themeStateFile = (userDataDir: string) => path.join(userDataDir, "theme.json");

export function loadWinState(userDataDir: string): WinState {
  const def: WinState = { width: 1480, height: 940 };
  try {
    const s = JSON.parse(fs.readFileSync(winStateFile(userDataDir), "utf8")) as WinState;
    /* 换了显示器之后旧坐标可能落在屏幕外，宽高兜个底 */
    return {
      width: Math.max(1040, Math.min(s.width || def.width, 4000)),
      height: Math.max(640, Math.min(s.height || def.height, 3000)),
      x: typeof s.x === "number" ? s.x : undefined,
      y: typeof s.y === "number" ? s.y : undefined,
      maximized: !!s.maximized
    };
  } catch {
    return def;
  }
}

export function saveWinState(userDataDir: string, w: BrowserWindow): void {
  try {
    const b = w.getNormalBounds();
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(winStateFile(userDataDir), JSON.stringify({ ...b, maximized: w.isMaximized() }), "utf8");
  } catch {
    /* 记不住尺寸不影响使用 */
  }
}

export function windowTitleBar(theme: "light" | "dark"): Electron.TitleBarOverlayOptions {
  return {
    height: 36,
    color: "#00000000",
    symbolColor: theme === "light" ? "#2b2620" : "#f0f0f2"
  };
}

export function loadThemeState(userDataDir: string): SavedThemeState {
  const fallback: SavedThemeState = { theme: "dark", bg: "#141416", color: "#1b1b1e", symbolColor: "#f0f0f2" };
  try {
    const raw = JSON.parse(fs.readFileSync(themeStateFile(userDataDir), "utf8")) as Partial<SavedThemeState>;
    const theme = raw.theme === "light" ? "light" : "dark";
    const base = windowTitleBar(theme);
    const hex = (v: unknown, def: string) => (typeof v === "string" && /^#[\da-f]{6}$/i.test(v) ? v : def);
    return {
      theme,
      bg: hex(raw.bg, theme === "light" ? "#f4eee2" : "#141416"),
      color: hex(raw.color, String(base.color)),
      symbolColor: hex(raw.symbolColor, String(base.symbolColor))
    };
  } catch {
    return fallback;
  }
}

export function saveThemeState(userDataDir: string, st: SavedThemeState): void {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(themeStateFile(userDataDir), JSON.stringify(st), "utf8");
  } catch {
    /* 记不住主题色不影响启动 */
  }
}
