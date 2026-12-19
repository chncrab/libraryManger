import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, protocol, net, shell } from "electron";
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { callNasCommand, fetchNasCover, nasConnection, nasHasUnsaved, nasOnline, nasSelected, nasSyncInProgress, registerNasIpc, restoreNasOnStartup, suspendNas, validateRestoredNas } from "./nasClient";
import { handleNasChannel } from "./nasBridge";
import { registerUpdateIpc } from "./updateIpc";
import { acknowledgePortableStartup, recoverPortableOnStartup, type PreparedPortableUpdate } from "./portableUpdate";
import { registerBookAiIpc } from "./bookAiIpc";
import { isbnSourceUrl, type IsbnReview } from "../shared/isbn";
import { normalizeIsbn, classifyIsbnLanguage } from "../shared/isbnCore";
import { validateEditionIsbn } from "./services/isbnStorage";
import { lookupIsbn } from "./services/isbnLookup";
import { DiskCache } from "./diskCache";
import { nasLocalLibrary, synchronizeLibrary, type LocalSyncLibrary } from "./nasSync";
import { applySyncSnapshot, captureSync, inspectSyncSnapshot, recoverLibrarySync, SyncError } from "./services/syncSnapshot";
import { openDb, closeDb } from "./db";
import type { DB } from "./db";
import { counts } from "./services/reviewService";
import { libraryCommands } from "./services/libraryCommands";
import { recordActivity } from "./services/activity";
import { prepareReviewIndex } from "./services/reviewStartup";
import { importFileReviews, exportFileReviews, listReviewMarkdown } from "./services/reviewFileTools";
import { setCoverFromFile } from "./services/coverService";
import {
  search as coverSearch,
  detailOf,
  applyCandidate,
  fetchEditionCover,
  enqueue,
  dequeue,
  listQueue,
  booksForCoverBatch,
  batchFetchBookCovers,
  BlockedError,
  MIN_SCORE,
  GAP_MS
} from "./services/coverFetch";
import type { Http } from "./services/coverFetch";
import { backupReviewLibrary, autoBackupWithReviews, listReviewBackups, isReviewSnapshot, restoreReviewLibrary } from "./services/reviewBackup";
import { reconcileReviewFiles } from "./services/reviewFiles";
import { ReviewRuntime } from "./services/reviewRuntime";
import {
  pathsOf,
  ensureStructure,
  isLibrary,
  libraryEmpty,
  survey,
  readConfig,
  loadViewPreferences,
  setViewPreference,
  rememberRoot,
  forgetRecent,
  getAutoBackupConfig,
  setAutoBackupConfig,
  pruneRecent,
  copyLibrary
} from "./services/libraryService";
import {
  exportSkinTemplate,
  installSkinFromPath,
  listInstalledSkins,
  skinsRootOf,
  uninstallSkin
} from "./services/skinService";
import type { LibraryPaths } from "./services/libraryService";
import type { CoverBatchState, CoverCandidate, StartupProgress } from "../shared/types";

const DEV_URL = process.env.VITE_DEV_SERVER_URL || "";

/* 少数机器或远程桌面里 GPU 进程会崩，崩了窗口直接黑屏退出。
   加 --soft 启动参数或 BOOKLIB_SOFTWARE_GL=1 时走软件渲染 */
const SOFT_GL = process.argv.includes("--soft") || process.env.BOOKLIB_SOFTWARE_GL === "1";
const SAFE_SKIN = process.argv.includes("--safe-skin") || process.env.BOOKLIB_SAFE_SKIN === "1";
if (SOFT_GL) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("disable-gpu-compositing");
  console.log("[gpu] 软件渲染");
}

protocol.registerSchemesAsPrivileged([
  { scheme: "cover", privileges: { standard: true, secure: true, supportFetchAPI: true, bypassCSP: true } }
]);

let win: BrowserWindow | null = null;
/* 只有首帧就绪、窗口真正可显示后才允许第二实例把它顶到前面 */
let winReady = false;

/* 书库可以没打开：第一次启动时用户还没选文件夹，界面先把选择页铺出来。
   打开之后 db 与 paths 一起就位，所有服务都靠这两个 */
let db: DB | null = null;
let lib: LibraryPaths | null = null;
let autoBackupTask: Promise<unknown> | null = null;
let libraryBusy = false;
let startupLibrary: Promise<string> | null = null;
let startupProgress: StartupProgress | null = null;

const userData = () => app.getPath("userData");

/** 环境变量里指定了书库就直接开，省得每次开发都要点一遍 */
function rootFromEnv(): string {
  if (process.env.BOOKLIB_ROOT) return path.resolve(process.env.BOOKLIB_ROOT);
  /* 老脚本用 LIBRARY_DB 指到某个具体的库文件，兼容它 */
  if (process.env.LIBRARY_DB) return path.dirname(path.resolve(process.env.LIBRARY_DB));
  return "";
}

function requireDb(): DB {
  if (!db) throw new Error("还没有打开书库");
  return db;
}

function reviewDir(): string {
  return lib ? lib.reviewDir : "";
}

function coverDir(): string {
  return lib ? lib.coverDir : "";
}

function reviewRecoveryDir(): string {
  return lib ? path.join(lib.backupDir, "review-recovery") : "";
}

function announceReviewsChanged(): void {
  win?.webContents.send("library:reviews-changed");
}

function announceReviewsWatch(ok: boolean, msg?: string): void {
  win?.webContents.send("library:reviews-watch", { ok, msg: msg || "" });
}

function announceBackupsChanged(): void {
  win?.webContents.send("backup:changed");
}

const reviewRuntime = new ReviewRuntime(
  () => (db && lib ? { db, dir: lib.reviewDir, recoveryDir: reviewRecoveryDir() } : null),
  (kind, id, r) => {
    win?.webContents.send("reviews:saveState", kind, id, r);
    if (r.ok) announceReviewsChanged();
  }
);

function msgOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

async function flushReviews(why: string): Promise<{ ok: boolean; msg?: string }> {
  try {
    const r = await reviewRuntime.flushAll();
    if (r && r.ok === false) return { ok: false, msg: (r as { msg?: string }).msg || `书评保存失败（${why}）` };
    return { ok: true };
  } catch (e) {
    return { ok: false, msg: msgOf(e) };
  }
}

/* ---- 打开与切换书库 ---- */

type StartupReporter = (percent: number, message: string) => Promise<void>;

async function openLibrary(root: string, report?: StartupReporter, remember = true): Promise<{ ok: boolean; msg?: string; root?: string; books: number }> {
  if (libraryBusy) return { ok: false, msg: "书库正在打开或切换，请稍候", books: db ? counts(db).books : 0 };
  libraryBusy = true;
  try {
    return await openLibraryUnlocked(root, report, remember);
  } finally {
    libraryBusy = false;
  }
}

async function openLibraryUnlocked(root: string, report?: StartupReporter, remember = true): Promise<{ ok: boolean; msg?: string; root?: string; books: number }> {
  const target = path.resolve(root);
  const flushed = await flushReviews("switch");
  if (!flushed.ok) {
    return { ok: false, msg: flushed.msg || "书评还没保存好，先不切换书库", books: db ? counts(db).books : 0 };
  }
  if (autoBackupTask) await autoBackupTask.catch(() => undefined);
  /* 换库时旧目录的监听先停，否则会拿着新库去同步旧路径 */
  stopWatch();
  const prevLib = lib;
  let conn: DB | null = null;
  try {
    if (report) await report(30, "正在打开数据库…");
    const overrideDb = process.env.LIBRARY_DB && path.dirname(path.resolve(process.env.LIBRARY_DB)) === target
      ? path.resolve(process.env.LIBRARY_DB)
      : "";
    const existing = isLibrary(target) || (!!overrideDb && fs.existsSync(overrideDb));
    const p = ensureStructure(target, !existing);
    /* 测试脚本会指定一个单独的 db 文件名，认这个覆盖 */
    if (overrideDb) {
      p.dbFile = overrideDb;
    }
    closeDb();
    db = null;
    lib = null;
    conn = openDb(p.dbFile);
    recoverLibrarySync(conn, p);

    if (report) await report(60, "正在整理书评索引…");
    await prepareReviewIndex(conn, p, existing);

    if (report) await report(80, "正在准备书库…");
    const opened = conn;
    db = opened;
    lib = p;
    conn = null;
    if (remember) rememberRoot(userData(), target);
    startWatch();
    const n = counts(opened).books;
    const backupCfg = getAutoBackupConfig(userData());
    if (backupCfg.enabled) {
      autoBackupTask = autoBackupWithReviews(opened, p.reviewDir, p.backupDir, backupCfg.keep)
        .catch((e) => console.error("[backup] 失败", e))
        .finally(() => {
          autoBackupTask = null;
        });
    } else {
      autoBackupTask = null;
    }
    return { ok: true, root: p.root, books: n };
  } catch (e) {
    if (conn) {
      try {
        closeDb();
      } catch {
        /* 新库没打开成功，关不掉也不影响恢复旧库 */
      }
    }
    db = null;
    lib = null;
    if (prevLib) {
      try {
        const restored = openDb(prevLib.dbFile);
        db = restored;
        lib = prevLib;
        startWatch();
      } catch (re) {
        console.error("[library] 恢复此前书库失败", re);
      }
    }
    return { ok: false, msg: "这个文件夹里的库打不开：" + msgOf(e), books: db ? counts(db).books : 0 };
  }
}

async function reportStartup(percent: number, message: string): Promise<void> {
  startupProgress = { percent, message };
  const contents = win?.webContents;
  if (contents && !contents.isDestroyed()) contents.send("startup:progress", startupProgress);
  await new Promise<void>((resolve) => setImmediate(resolve));
}

async function openStartupLibrary(): Promise<string> {
  try {
    await reportStartup(10, "正在查找书库…");
    const env = rootFromEnv();
    const remembered = readConfig(userData()).root;
    const start = env && isLibrary(env) ? env : remembered && isLibrary(remembered) ? remembered : "";
    if (!start) {
      console.log("[library] 还没有选书库，等界面选择");
      return "";
    }
    const result = await openLibrary(start, reportStartup);
    if (result.ok) {
      console.log(`[library] 已打开 ${result.root}，${result.books} 本`);
      return "";
    }
    console.error("[library] 打开失败", result.msg);
    return result.msg || "书库打开失败，请重新选择书库。";
  } catch (error) {
    console.error("[library] 打开失败", error);
    return "书库打开失败：" + msgOf(error);
  } finally {
    startupProgress = null;
  }
}

async function localLibraryForSync(): Promise<LocalSyncLibrary | null> {
  if (!win) return null;
  let pristine = false;
  if (!db || !lib) {
    const existing = [rootFromEnv(), readConfig(userData()).root].find((root) => root && isLibrary(root));
    let root = existing;
    if (!root) {
      const pick = await dialog.showOpenDialog(win, { title: "选择用于同步的本地书库", properties: ["openDirectory", "createDirectory"] });
      if (pick.canceled || !pick.filePaths[0]) return null;
      root = pick.filePaths[0];
      if (!isLibrary(root)) {
        if (!libraryEmpty(root)) throw new SyncError("请选择已有书库或一个空文件夹");
        const confirm = await dialog.showMessageBox(win, {
          type: "question", message: "在所选目录新建本地书库？", detail: root,
          buttons: ["取消", "新建"], defaultId: 0, cancelId: 0
        });
        if (confirm.response !== 1) return null;
        pristine = true;
      }
    }
    const opened = await openLibrary(root);
    if (!opened.ok) throw new SyncError(opened.msg || "本地书库打不开");
  }
  const paths = lib;
  if (!db || !paths) throw new SyncError("请先打开本地书库");
  const result = await flushReviews("sync");
  if (!result.ok) throw new SyncError(result.msg || "本地书评尚未保存");
  if (autoBackupTask) await autoBackupTask.catch(() => undefined);
  return { db, paths, pristine };
}

let watcher: fs.FSWatcher | null = null;
let watchTimer: NodeJS.Timeout | null = null;
let watchRetryTimer: NodeJS.Timeout | null = null;
let syncing = false;
let syncPending = false;

/**
 * 盯着 reviews 目录。普通事件延后到 2000ms 后统一对账一次。
 * 只处理文件事件，不在 IPC 里做旧式全量 sync；目录没了关掉监听并等轻量 lstat 重试。
 */
function startWatch(): void {
  stopWatch();
  if (!lib) return;
  const dir = lib.reviewDir;
  try {
    if (!fs.lstatSync(dir).isDirectory()) throw new Error("书评目录不可用");
    watcher = fs.watch(dir, { persistent: false }, (_ev, file) => {
      if (file && !/\.md$/i.test(String(file))) return;
      scheduleSync("watch");
    });
    watcher.on("error", (e) => {
      console.error("[watch] 书评目录监听出错", e);
      announceReviewsWatch(false, msgOf(e));
      closeWatcherOnly();
      scheduleWatchRetry();
    });
    announceReviewsWatch(true);
  } catch (e) {
    console.error("[watch] 书评目录监听失败", e);
    announceReviewsWatch(false, msgOf(e));
    scheduleWatchRetry();
  }
}

function closeWatcherOnly(): void {
  if (watcher) {
    try {
      watcher.close();
    } catch {
      /* 关不掉也不影响 */
    }
    watcher = null;
  }
}

function stopWatch(): void {
  closeWatcherOnly();
  if (watchTimer) {
    clearTimeout(watchTimer);
    watchTimer = null;
  }
  if (watchRetryTimer) {
    clearTimeout(watchRetryTimer);
    watchRetryTimer = null;
  }
}

function scheduleWatchRetry(): void {
  if (watchRetryTimer || !lib) return;
  const dir = lib.reviewDir;
  watchRetryTimer = setTimeout(() => {
    watchRetryTimer = null;
    if (!lib || lib.reviewDir !== dir) return;
    try {
      if (!fs.lstatSync(dir).isDirectory()) throw new Error("not dir");
    } catch {
      scheduleWatchRetry();
      return;
    }
    startWatch();
    void runReconcile("recover");
    announceReviewsChanged();
  }, 2000);
}

function scheduleSync(why: string): void {
  if (syncing) {
    syncPending = true;
    return;
  }
  if (watchTimer) clearTimeout(watchTimer);
  watchTimer = setTimeout(() => {
    watchTimer = null;
    void runReconcile(why);
  }, 2000);
}

async function runReconcile(why: string): Promise<void> {
  if (!db || !lib) return;
  if (syncing) {
    syncPending = true;
    return;
  }
  syncing = true;
  try {
    const out = reconcileReviewFiles(db, lib.reviewDir);
    const renamed = Number((out as { renamed?: number } | undefined)?.renamed || 0);
    const removed = Number((out as { removed?: number } | undefined)?.removed || 0);
    const added = Number((out as { added?: number } | undefined)?.added || 0);
    const updated = Number((out as { updated?: number } | undefined)?.updated || 0);
    if (renamed + removed + added + updated) {
      console.log(`[reconcile:${why}] 重命名 ${renamed}，移除 ${removed}，新增 ${added}，更新 ${updated}`);
      announceReviewsChanged();
    }
  } catch (e) {
    console.error(`[reconcile:${why}] 失败`, e);
    announceReviewsWatch(false, msgOf(e));
  } finally {
    syncing = false;
    if (syncPending) {
      syncPending = false;
      scheduleSync("pending");
    }
  }
}

interface WinState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

const winStateFile = () => path.join(userData(), "window.json");

function loadWinState(): WinState {
  const def: WinState = { width: 1480, height: 940 };
  try {
    const s = JSON.parse(fs.readFileSync(winStateFile(), "utf8")) as WinState;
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

function saveWinState(w: BrowserWindow): void {
  try {
    const b = w.getNormalBounds();
    fs.mkdirSync(userData(), { recursive: true });
    fs.writeFileSync(winStateFile(), JSON.stringify({ ...b, maximized: w.isMaximized() }), "utf8");
  } catch {
    /* 记不住尺寸不影响使用 */
  }
}

interface SavedThemeState {
  theme: "light" | "dark";
  bg: string;
  color: string;
  symbolColor: string;
}

const themeStateFile = () => path.join(userData(), "theme.json");

let baseTitleBarSymbolColor = "#f0f0f2";

function windowTitleBar(theme: "light" | "dark"): Electron.TitleBarOverlayOptions {
  return {
    height: 36,
    color: "#00000000",
    symbolColor: theme === "light" ? "#2b2620" : "#f0f0f2"
  };
}

function loadThemeState(): SavedThemeState {
  const fallback: SavedThemeState = { theme: "dark", bg: "#141416", color: "#1b1b1e", symbolColor: "#f0f0f2" };
  try {
    const raw = JSON.parse(fs.readFileSync(themeStateFile(), "utf8")) as Partial<SavedThemeState>;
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

function saveThemeState(st: SavedThemeState): void {
  try {
    fs.mkdirSync(userData(), { recursive: true });
    fs.writeFileSync(themeStateFile(), JSON.stringify(st), "utf8");
  } catch {
    /* 记不住主题色不影响启动 */
  }
}

function createWindow(): void {
  const st = loadWinState();
  const ts = loadThemeState();
  baseTitleBarSymbolColor = ts.symbolColor;
  winReady = false;
  const w = new BrowserWindow({
    width: st.width,
    height: st.height,
    x: st.x,
    y: st.y,
    minWidth: 1040,
    minHeight: 640,
    show: false,
    backgroundColor: ts.bg,
    title: "藏书库",
    autoHideMenuBar: true,
    ...(process.platform === "win32"
      ? {
          icon: path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "build"), "icon.ico"),
          titleBarStyle: "hidden" as const,
          titleBarOverlay: { height: 36, color: "#00000000", symbolColor: ts.symbolColor }
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  win = w;

  /* 最大化时标签要顶到屏幕边，界面需要知道当前是不是最大化 */
  const notifyMaximized = () => {
    if (!w.isDestroyed()) w.webContents.send("app:maximized", w.isMaximized());
  };
  w.on("maximize", notifyMaximized);
  w.on("unmaximize", notifyMaximized);

  /* 首帧就绪前保持隐藏，避免冷启动露出黑色空窗口。
     maximize 会提前显示窗口，所以只能在 ready-to-show 里调用。 */
  let loadFailed = false;
  w.once("ready-to-show", () => {
    if (loadFailed || win !== w || w.isDestroyed()) return;
    winReady = true;
    if (st.maximized) w.maximize();
    w.show();
  });

  const loading = DEV_URL
    ? w.loadURL(DEV_URL)
    : w.loadFile(path.join(__dirname, "..", "..", "dist", "index.html"));
  void loading.catch((error) => {
    if (win !== w || w.isDestroyed()) return;
    loadFailed = true;
    console.error("[startup] 主界面加载失败", error);
    winReady = false;
    dialog.showErrorBox(
      "藏书库无法启动",
      "主界面加载失败：" + (error instanceof Error ? error.message : String(error)) +
        "\n\n请重新启动应用。"
    );
    app.quit();
  });

  w.webContents.setWindowOpenHandler(({ url }) => {
    if (!nasSelected() || /^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  w.webContents.on("will-navigate", (event, url) => {
    if (nasSelected() && url.split("#")[0] !== w.webContents.getURL().split("#")[0]) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  let allowClose = false;
  let closing = false;
  w.on("close", (e) => {
    if (allowClose || appQuitting) {
      saveWinState(w);
      return;
    }
    e.preventDefault();
    if (closing) return;
    closing = true;
    void (async () => {
      try {
        if (!await saveOpenDetail(w) || !await confirmNasClose()) return;
        if (startupLibrary) await startupLibrary;
        const saved = await flushReviews("close");
        if (!saved.ok) {
          await dialog.showMessageBox(w, {
            type: "warning",
            buttons: ["知道了"],
            defaultId: 0,
            cancelId: 0,
            message: "书评还没保存成功",
            detail: (saved.msg || "有些修改没有写进书评文件。") + "\n\n这次关闭已取消，请稍后重试。"
          });
          return;
        }
        if (autoBackupTask) await autoBackupTask.catch(() => undefined);
        allowClose = true;
        saveWinState(w);
        w.close();
      } finally {
        closing = false;
      }
    })();
  });
  w.on("closed", () => {
    if (win !== w) return;
    win = null;
    winReady = false;
  });
}

let appQuitting = false;
let portableUpdate: PreparedPortableUpdate | undefined;

const err = (e: unknown) => ({ ok: false, msg: e instanceof Error ? e.message : String(e) });

/* ---- 封面识别 ---- */

let batchState: CoverBatchState = {
  running: false,
  total: 0,
  done: 0,
  applied: 0,
  queued: 0,
  failed: 0,
  current: "",
  stopReason: ""
};
let batchStopWant = false;

const emitBatch = () => {
  try {
    win?.webContents.send("covers:batchProgress", batchState);
  } catch {
    /* 窗口没了就没人听，不影响批量本身 */
  }
};

/** 正式的网络实现。走 Chromium 的网络栈，系统代理与证书都跟着走 */
function netHttp(): Http {
  return {
    async text(url, headers) {
      const r = await net.fetch(url, { headers, redirect: "follow" });
      return { status: r.status, url: r.url || url, text: await r.text() };
    },
    async bytes(url, headers) {
      const r = await net.fetch(url, { headers, redirect: "follow" });
      const buf = new Uint8Array(await r.arrayBuffer());
      return { status: r.status, url: r.url || url, bytes: buf, contentType: r.headers.get("content-type") || "" };
    }
  };
}

/* 一张 2:3 的小封面，深边加浅底。后面补零撑到 1KB 以上好过体积校验，
   解码器读到 IEND 就停，补的零不碍事。冒烟与截图用它，不联网也能走通落盘 */
const FAKE_PNG = (() => {
  const b64 =
    "iVBORw0KGgoAAAANSUhEUgAAADwAAABaCAIAAABrM6JiAAAAdElEQVR42u3bOQ0AIAAAMcQQJnQgBxGIYEYqAphYeJImJ6AGLsSUvytAH0eX2h4PGhoaGhoaGhp6H937eDxoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaOibaDcz9NIEd3irul9Vf0MAAAAASUVORK5CYII=";
  const head = Buffer.from(b64, "base64");
  const pad = Buffer.alloc(1200 - head.length);
  return new Uint8Array(Buffer.concat([head, pad]));
})();

/**
 * 假数据。BOOKLIB_FAKE_COVER=1 时启用，只在测试里用。
 * 搜索按查询词现造一条同名候选，另加一条带括号后缀的与一条作者条目，
 * 后者是 type 为 a 的，用来确认过滤没漏；详情页与图片也现造。
 * 每五次里有一次只返回弱匹配（书名只剩头两个字），好让待确认队列也能跑到。
 */
function fakeHttp(): Http {
  let hits = 0;
  const subjectHtml = (id: string, title: string) => `<!doctype html><html><head>
<meta property="og:title" content="${title}" />
<meta property="og:image" content="https://img3.doubanio.com/view/subject/l/public/${id}.jpg" />
<meta property="og:url" content="https://book.douban.com/subject/${id}/" />
</head><body><h1 class="title"><span property="v:itemreviewed">${title}</span></h1>
<div id="info">
<span class="pl"> 作者</span>: 某作者<br/>
<span class="pl">出版社:</span> 某出版社<br/>
<span class="pl">出版年:</span> 2019-5-1<br/>
<span class="pl">ISBN:</span> 9787000000001<br/>
<span class="pl">页数:</span> 320<br/>
<span class="pl">装帧:</span> 平装<br/>
<span class="pl">定价:</span> 45.00元<br/>
</div></body></html>`;

  const suggest = (q: string) =>
    JSON.stringify([
      { title: q, url: "https://book.douban.com/subject/9001/", pic: "https://img3.doubanio.com/view/subject/s/public/9001.jpg", author_name: "某作者", year: "2019", type: "b", id: "9001" },
      { title: q + "（新版）", url: "https://book.douban.com/subject/9002/", pic: "https://img3.doubanio.com/view/subject/s/public/9002.jpg", author_name: "另一个人", year: "2021", type: "b", id: "9002" },
      { title: q, url: "https://book.douban.com/author/1/", pic: "https://img3.doubanio.com/view/celebrity/m/public/p1.jpg", type: "a", id: "1" }
    ]);

  /* 站内搜索页。查询词以「台版」开头时 suggest 给空数组，只有这条路有结果，
     用来验 suggest 没收录时的回落，跟真站上搜繁体书的情形一个样 */
  const siteHtml = (q: string) => {
    const items = [
      {
        abstract: "某作者 / 某出版社 / 2018-10-18 / NTD450",
        cover_url: "https://img3.doubanio.com/view/subject/m/public/9101.jpg",
        id: 9101,
        title: q,
        url: "https://book.douban.com/subject/9101/"
      },
      {
        abstract: "另一个人 / 另一家出版社 / 2016-1-14 / JPY 1296",
        cover_url: "https://img3.doubanio.com/view/subject/m/public/9102.jpg",
        id: 9102,
        title: q + " : 副标题",
        url: "https://book.douban.com/subject/9102/"
      }
    ];
    return `<html><body><script>window.__DATA__ = ${JSON.stringify({ count: items.length, items })};</script></body></html>`;
  };

  return {
    async text(url) {
      if (url.includes("/j/subject_suggest")) {
        const q = decodeURIComponent((url.split("q=")[1] || "").split("&")[0]);
        hits++;
        if (q.startsWith("台版")) return { status: 200, url, text: "[]" };
        /* 每五次弱一次：书名只留头两个字，打 35 分，落在阈值下面进队列 */
        if (hits % 5 === 0) {
          return {
            status: 200,
            url,
            text: JSON.stringify([
              {
                title: q.slice(0, 2),
                url: "https://book.douban.com/subject/9003/",
                pic: "https://img3.doubanio.com/view/subject/s/public/9003.jpg",
                author_name: "不像的人",
                year: "1999",
                type: "b",
                id: "9003"
              }
            ])
          };
        }
        return { status: 200, url, text: suggest(q) };
      }
      if (url.includes("/subject_search")) {
        const q = decodeURIComponent((url.split("search_text=")[1] || "").split("&")[0]);
        return { status: 200, url, text: siteHtml(q) };
      }
      if (url.includes("/isbn/")) {
        return { status: 200, url: "https://book.douban.com/subject/9001/", text: subjectHtml("9001", "按ISBN找到的书") };
      }
      const m = url.match(/subject\/(\d+)/);
      return { status: 200, url, text: m ? subjectHtml(m[1], "假书名") : "" };
    },
    async bytes(url) {
      if (url.includes("broken")) return { status: 200, url, bytes: new Uint8Array(10), contentType: "image/png" };
      if (url.includes("notimage")) return { status: 200, url, bytes: FAKE_PNG, contentType: "text/html" };
      return { status: 200, url, bytes: FAKE_PNG, contentType: "image/png" };
    }
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 每回真往豆瓣发请求之前先等够间隔。一次搜索背后往往连着好几次请求，
 * 联想接口、站内搜索、详情页、封面图各算一次，只在每本书之间停是不够的，
 * 挡的就是这一串连发。单本搜封面、队列重试与批量都走这里，一并受管。
 */
let lastHitAt = 0;
async function pace(): Promise<void> {
  const rest = GAP_MS - (Date.now() - lastHitAt);
  if (rest > 0) await sleep(rest);
  lastHitAt = Date.now();
}

function paced(inner: Http): Http {
  return {
    async text(url, headers) {
      await pace();
      return inner.text(url, headers);
    },
    async bytes(url, headers) {
      await pace();
      return inner.bytes(url, headers);
    }
  };
}

/** 不加间隔的那一份。缩略图预览一次要十几张，走图床，不参与排队 */
const rawHttp = (): Http => (process.env.BOOKLIB_FAKE_COVER === "1" ? fakeHttp() : netHttp());
const httpImpl = (): Http => paced(rawHttp());

/**
 * 撞上豆瓣拦截时给界面与批量用的一句话。软限流是它把「搜索访问太频繁」
 * 写进 200 的响应体里，与 403、418 那种硬挡不同，提示要分得开，
 * 不然用户以为是书不存在或者软件坏了。
 */
function blockMsg(e: BlockedError): string {
  if (e.soft) return "豆瓣限制了搜索频率（" + e.detail + "），过一会儿再试，或者直接把 ISBN 粘进来";
  return "豆瓣拦了一下（" + e.code + "），过一会儿再试";
}

/**
 * 批量跑一遍缺封面的书。串行，两次请求之间由 pace 隔开，撞上限速就整批停，
 * 剩下的一本不动、留在库里等下次。已经排进队列的也算处理过，不会重复弹。
 */
async function runCoverBatch(backfill: boolean): Promise<void> {
  if (!lib) return;
  const dir = lib.coverDir;
  const conn = requireDb();
  const books = booksForCoverBatch(conn);

  batchStopWant = false;
  batchState = {
    running: true,
    total: books.length,
    done: 0,
    applied: 0,
    queued: 0,
    failed: 0,
    current: "",
    stopReason: ""
  };
  emitBatch();
  if (!books.length) {
    batchState = { ...batchState, running: false, stopReason: "没有缺封面的书" };
    emitBatch();
    return;
  }

  const http = httpImpl();
  for (const b of books) {
    if (batchStopWant) {
      batchState = { ...batchState, stopReason: "手动停了" };
      break;
    }
    batchState = { ...batchState, current: b.title };
    emitBatch();

    try {
      const res = await batchFetchBookCovers(conn, http, b, { coversDir: dir, backfill });
      if (res.outcome === "applied") {
        batchState = { ...batchState, applied: batchState.applied + 1, done: batchState.done + 1 };
      } else if (res.outcome === "queued") {
        batchState = { ...batchState, queued: batchState.queued + 1, done: batchState.done + 1 };
      } else if (res.outcome === "failed") {
        batchState = { ...batchState, failed: batchState.failed + 1, queued: batchState.queued + 1, done: batchState.done + 1 };
      } else {
        batchState = { ...batchState, done: batchState.done + 1 };
      }
    } catch (e) {
      if (e instanceof BlockedError) {
        batchState = {
          ...batchState,
          stopReason: blockMsg(e) + "，剩下的没动",
          failed: batchState.failed + 1,
          done: batchState.done + 1
        };
        break;
      }
      batchState = { ...batchState, failed: batchState.failed + 1, done: batchState.done + 1 };
    }
    emitBatch();
  }

  batchState = {
    ...batchState,
    running: false,
    current: "",
    stopReason: batchState.stopReason || "跑完了"
  };
  emitBatch();
}

function saveOpenDetail(window: BrowserWindow | null): Promise<boolean> {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed() || !winReady) return Promise.resolve(true);
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannelMain();
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      port1.removeAllListeners();
      port1.close();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 20_000);
    port1.once("message", event => finish(event.data === true));
    port1.once("close", () => finish(false));
    port1.start();
    try { window.webContents.postMessage("window:saveDetailBeforeClose", null, [port2]); }
    catch { port2.close(); finish(false); }
  });
}

async function confirmNasClose(): Promise<boolean> {
  if (!win || win.isDestroyed() || !nasHasUnsaved()) return true;
  const options = {
    type: "warning" as const, message: "NAS 还有未保存或待确认的修改",
    detail: "留在当前窗口可以检查草稿和保存结果。",
    buttons: ["继续编辑", "仍然关闭"], defaultId: 0, cancelId: 0, noLink: true
  };
  const result = await dialog.showMessageBox(win, options);
  return result.response === 1;
}

function registerIpc(): void {
  registerBookAiIpc(() => win);
  const isbnCache = new DiskCache(path.join(userData(), "isbn-cache"), 20 * 1024 * 1024, 800 * 1024);
  let isbnRequest: { id: string; controller: AbortController } | undefined;
  const isbnWindow = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== win?.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法访问 ISBN 查询");
  };
  ipcMain.handle("isbn:lookup", async (event, query: unknown, id: string) => {
    isbnWindow(event);
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw new Error("无效的查询请求");
    isbnRequest?.controller.abort();
    const request = { id, controller: new AbortController() };
    isbnRequest = request;
    try {
      return await lookupIsbn(query, isbnCache, request.controller.signal, process.env.BOOKLIB_GOOGLE_BOOKS_API_KEY);
    } finally {
      if (isbnRequest === request) isbnRequest = undefined;
    }
  });
  ipcMain.handle("isbn:cancel", (event, id: string) => {
    isbnWindow(event);
    if (isbnRequest?.id === id) isbnRequest.controller.abort();
  });
  ipcMain.handle("isbn:openSource", async (event, url: string) => {
    isbnWindow(event);
    if (typeof url === "string" && url.length <= 1500 && isbnSourceUrl(url)) await shell.openExternal(url);
  });
  ipcMain.handle("isbn:review", (event, update?: IsbnReview) => {
    isbnWindow(event);
    const connection = nasConnection();
    const scope = connection ? JSON.stringify(["isbn-review", connection.address, connection.id || connection.username])
      : lib ? JSON.stringify(["isbn-review", lib.root]) : "";
    if (!scope) return [];
    const cached = isbnCache.read(scope, "pending");
    let reviews: IsbnReview[] = [];
    if (cached) {
      try { const value = JSON.parse(cached.toString("utf8")); if (Array.isArray(value)) reviews = value; }
      catch { /* 可重新查询公开候选 */ }
    }
    if (update && typeof update.id === "string" && update.id.length <= 128 && typeof update.title === "string" &&
        typeof update.author === "string" && Array.isArray(update.candidates)) {
      const candidates = update.candidates.slice(0, 16).flatMap(value => {
        if (typeof value?.isbn !== "string" || value.isbn.length > 100 || !normalizeIsbn(value.isbn) ||
            classifyIsbnLanguage(value.evidence?.language ?? "") !== "simplified") return [];
        const edition = validateEditionIsbn({
          ...value, evidence: { ...value.evidence, sources: Array.isArray(value.evidence?.sources) ? value.evidence.sources.slice(0, 1) : [] }
        });
        return edition ? [edition] : [];
      });
      reviews = reviews.filter(row => row.id !== update.id);
      if (candidates.length) reviews.unshift({
        id: update.id, title: update.title.slice(0, 160), author: update.author.slice(0, 100),
        volume: typeof update.volume === "number" && Number.isFinite(update.volume) ? update.volume : null, candidates
      });
      reviews = reviews.slice(0, 40);
      isbnCache.write(scope, "pending", Buffer.from(JSON.stringify(reviews)));
    }
    return reviews;
  });
  registerUpdateIpc(() => win, async () => {
    if (libraryBusy || syncing || nasSyncInProgress()) return { ok: false, msg: "请等待书库切换或同步完成，再安装更新" };
    if (nasHasUnsaved()) return { ok: false, msg: "请先处理 NAS 中未保存或待确认的修改" };
    const saved = await flushReviews("update");
    if (!saved.ok) return saved;
    const remote = nasConnection();
    if (remote && nasOnline() && remote.grants?.metadata !== false) {
      try {
        const flushed = await callNasCommand<{ ok: boolean; msg?: string }>("reviews:flush");
        if (!flushed.ok) return flushed;
      } catch {
        return { ok: false, msg: "暂时无法确认 NAS 书评已保存，请恢复连接后重试" };
      }
    }
    if (autoBackupTask) await autoBackupTask.catch(() => undefined);
    return saved;
  }, (prepared) => {
    portableUpdate?.cancel();
    portableUpdate = prepared;
    app.quit();
  }, () => {
    const config = readConfig(userData());
    return [lib?.root || "", rootFromEnv() || "", config.root, ...config.recent];
  });
  ipcMain.on("startup:presented", (event) => {
    if (win?.webContents !== event.sender || event.senderFrame?.parent !== null) return;
    acknowledgePortableStartup();
    validateRestoredNas();
  });
  const handle: typeof ipcMain.handle = (channel, run) => ipcMain.handle(channel, (event, ...args) => {
    if (!nasSelected() || channel === "startup:open") return run(event, ...args);
    if (!win || event.sender !== win.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法访问 NAS 书库");
    return handleNasChannel(channel, args, { win, openLocal: openLibrary, runLocal: () => run(event, ...args) });
  });
  const D = requireDb;

  // 界面偏好属于当前 Windows 客户端，连接 NAS 时也在本机读写。
  ipcMain.handle("viewPrefs:load", (event, legacy: unknown) => {
    if (event.sender !== win?.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法读取视图配置");
    return loadViewPreferences(userData(), legacy);
  });
  ipcMain.handle("viewPrefs:set", (event, key: unknown, value: unknown) => {
    if (event.sender !== win?.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法保存视图配置");
    return setViewPreference(userData(), key, value);
  });

  handle("startup:open", async ({ sender }) => {
    if (sender !== win?.webContents) throw new Error("未找到启动窗口");
    if (startupProgress) sender.send("startup:progress", startupProgress);
    const nasError = await restoreNasOnStartup(sender, () => { void reportStartup(30, "正在连接 NAS…"); });
    if (nasConnection()) return { hasLibrary: true, error: "" };
    if (nasError) return { hasLibrary: false, error: "", nasError };
    startupLibrary ??= openStartupLibrary();
    const error = await startupLibrary;
    return { hasLibrary: !!db && !!lib, error };
  });

  handle("app:windowTheme", (event, payload: unknown) => {
    if (!win || event.sender !== win.webContents) return;
    const hex = (v: unknown, def: string) => (typeof v === "string" && /^#[\da-f]{6}$/i.test(v) ? v : def);
    let next: SavedThemeState;
    if (payload === "light" || payload === "dark") {
      const base = windowTitleBar(payload);
      next = {
        theme: payload,
        bg: payload === "light" ? "#f4eee2" : "#141416",
        color: String(base.color),
        symbolColor: String(base.symbolColor)
      };
    } else if (payload && typeof payload === "object") {
      const p = payload as { theme?: unknown; bg?: unknown; color?: unknown; symbolColor?: unknown };
      const theme = p.theme === "light" ? "light" : "dark";
      const base = windowTitleBar(theme);
      next = {
        theme,
        bg: hex(p.bg, theme === "light" ? "#f4eee2" : "#141416"),
        color: hex(p.color, String(base.color)),
        symbolColor: hex(p.symbolColor, String(base.symbolColor))
      };
    } else {
      return;
    }
    saveThemeState(next);
    baseTitleBarSymbolColor = next.symbolColor;
    if (process.platform === "win32") win.setTitleBarOverlay({ height: 36, color: "#00000000", symbolColor: next.symbolColor });
  });

  handle("app:titleBarSymbol", (_event, symbolColor: unknown) => {
    if (!win || win.isDestroyed() || process.platform !== "win32") return;
    if (typeof symbolColor === "string" && /^#[\da-f]{6}$/i.test(symbolColor)) {
      win.setTitleBarOverlay({ height: 36, color: "#00000000", symbolColor });
    } else if (symbolColor == null) {
      win.setTitleBarOverlay({ height: 36, color: "#00000000", symbolColor: baseTitleBarSymbolColor });
    }
  });

  handle("app:isMaximized", (event) => {
    return BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false;
  });

  handle("app:saveAnnualPng", async (event, year: unknown, bytes: unknown) => {
    if (!win || event.sender !== win.webContents || event.senderFrame?.parent !== null) return false;
    if (typeof year !== "number" || !Number.isInteger(year) || year < 1000 || year > 9999 ||
        !(bytes instanceof Uint8Array) || bytes.length < 24 || bytes.length > 16 * 1024 * 1024 ||
        Buffer.from(bytes.subarray(0, 8)).toString("hex") !== "89504e470d0a1a0a") throw new Error("年报图片格式无效");
    const target = await dialog.showSaveDialog(win, {
      defaultPath: `藏书库-${year}阅读回顾.png`, filters: [{ name: "PNG 图片", extensions: ["png"] }]
    });
    if (target.canceled || !target.filePath) return false;
    await fs.promises.writeFile(target.filePath, bytes);
    return true;
  });

  handle("app:info", () => {
    const base = {
      version: app.getVersion(),
      hasLibrary: !!db && !!lib,
      libraryRoot: lib?.root || "",
      dbFile: lib?.dbFile || "",
      reviewDir: lib?.reviewDir || ""
    };
    if (!db) return { ...base, books: 0, reviews: 0, orphans: 0, bookCount: 0, reviewCount: 0, orphanCount: 0 };
    const c = counts(db);
    return { ...base, ...c, bookCount: c.books, reviewCount: c.reviews, orphanCount: c.orphans };
  });

  /* ---- 书库本身 ---- */
  handle("library:info", () => {
    if (!lib) return { hasLibrary: false, root: "", recent: [], covers: 0, reviews: 0, books: 0 };
    const s = survey(lib.root);
    return {
      hasLibrary: true,
      root: lib.root,
      recent: [],
      covers: s.covers,
      reviews: s.reviews,
      books: db ? counts(db).books : 0
    };
  });
  handle("library:recent", () => {
    const c = pruneRecent(readConfig(userData()));
    return c.recent.map((r) => ({ root: r, ...survey(r) }));
  });
  /* 选一个文件夹当书库。里面有库就直接开，空的或不是库就问一句在原地新建 */
  handle("library:choose", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "选择书库文件夹",
      message: "书、封面、书评都存在这个文件夹里，换机器时整个搬走就行",
      buttonLabel: "用这个文件夹",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, msg: "没有选择文件夹" };
    const pick = r.filePaths[0];
    if (!isLibrary(pick)) {
      const sure = await dialog.showMessageBox(win!, {
        type: "question",
        buttons: ["取消", "在这里新建书库"],
        defaultId: 1,
        cancelId: 0,
        message: "这个文件夹里还没有书库",
        detail: libraryEmpty(pick)
          ? pick + "\n\n会在这里建一个空书库，之后加的书、封面、书评都装进这个文件夹。"
          : pick + "\n\n这个文件夹里已经有别的东西。新建书库会往里面加 library.db、covers、reviews 几个条目，原有文件不动。"
      });
      if (sure.response !== 1) return { ok: false, msg: "已取消" };
    }
    return openLibrary(pick);
  });
  handle("library:open", (_e, root: string) => {
    if (!root || !isLibrary(root)) return { ok: false, msg: "这个位置没有书库", books: 0 };
    return openLibrary(root);
  });
  /* 默认位置：文档目录下的「我的书库」，没有就建 */
  handle("library:default", () => {
    const target = path.join(app.getPath("documents"), "我的书库");
    return openLibrary(target);
  });
  handle("library:defaultPath", () => path.join(app.getPath("documents"), "我的书库"));
  handle("library:forgetRecent", (_e, root: string) => {
    const c = forgetRecent(userData(), root);
    return c.recent.map((r) => ({ root: r, ...survey(r) }));
  });
  handle("library:reveal", async () => {
    if (!lib) return false;
    await shell.openPath(lib.root);
    return true;
  });
  handle("library:copyTo", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "选择书库导出目录",
      buttonLabel: "导出到此处",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0] || !lib) return null;
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const target = path.join(r.filePaths[0], "我的书库-" + stamp);
    try {
      return { ...copyLibrary(lib.root, target), dir: target };
    } catch (e) {
      return err(e);
    }
  });
  handle("library:migrate", async () => {
    if (!lib) return { ok: false, msg: "当前未加载书库" };
    if (libraryBusy) return { ok: false, msg: "书库正在打开或切换，请稍候" };
    const r = await dialog.showOpenDialog(win!, {
      title: "选择书库迁移目标目录",
      message: "会把书目索引、封面和书评完整复制到新目录并切换过去，原目录保留不删",
      buttonLabel: "迁移到此目录",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const pick = path.resolve(r.filePaths[0]);
    if (pick === path.resolve(lib.root)) return { ok: false, msg: "目标不能与当前书库相同" };
    if (pick.startsWith(path.resolve(lib.root) + path.sep)) return { ok: false, msg: "不能迁移到当前书库内部" };
    if (isLibrary(pick)) return { ok: false, msg: "目标目录内已有书库，若需打开请使用「切换书库」" };
    if (!libraryEmpty(pick)) {
      const sure = await dialog.showMessageBox(win!, {
        type: "question",
        buttons: ["取消", "继续迁移"],
        defaultId: 1,
        cancelId: 0,
        message: "目标目录非空，仍要迁移至此目录？",
        detail: pick + "\n\n迁移会在此写入 library.db、covers、reviews 等文件，原有无关文件不会删除。"
      });
      if (sure.response !== 1) return { ok: false, msg: "已取消" };
    }
    libraryBusy = true;
    const savedLib = lib;
    try {
      const flushed = await flushReviews("migrate");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评尚未保存完成，暂不能迁移" };
      if (autoBackupTask) await autoBackupTask.catch(() => undefined);
      stopWatch();
      closeDb();
      db = null;
      lib = null;
      const copied = copyLibrary(savedLib.root, pick);
      if (!copied.ok) {
        try {
          db = openDb(savedLib.dbFile);
          lib = savedLib;
          startWatch();
        } catch (re) {
          console.error("[library] 迁移失败后重连原库失败", re);
        }
        return copied;
      }
      const opened = await openLibraryUnlocked(pick);
      if (!opened.ok) return { ok: false, msg: opened.msg || "已复制但切换新书库失败" };
      return { ok: true, dir: pick, oldDir: savedLib.root, files: copied.files };
    } catch (e) {
      return err(e);
    } finally {
      libraryBusy = false;
    }
  });

  const commands = libraryCommands({
    D, paths: () => lib, reviewRuntime, flushReviews,
    notify: (channel, ...args) => win?.webContents.send(channel, ...args)
  });
  for (const [channel, run] of Object.entries(commands)) {
    handle(channel, (_event, ...args) => recordActivity(D, "local", channel, args, () => Reflect.apply(run, undefined, args)));
  }

  /**
   * 改系列名。先落暂存的正文，再改库；原名换了就定点刷新系列总评头部，
   * 正文与元数据保留。文件出错不影响库里已经是新名字。
   */

  /* 图片类型字段选一张本地图。文件名由字段与书派生，换图时同名覆盖，不留旧图 */
  handle("fields:pickImage", async (_e, fieldKey: string, bookId: string) => {
    const r = await dialog.showOpenDialog(win!, {
      title: "选择图片",
      properties: ["openFile"],
      filters: [{ name: "图片", extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp"] }]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, msg: "没有选择图片" };
    const dir = coverDir();
    if (!dir) return { ok: false, msg: "还没有打开书库" };
    const src = r.filePaths[0];
    const ext = (path.extname(src) || ".jpg").toLowerCase();
    const base = ("字段-" + fieldKey + "-" + String(bookId || "x").slice(0, 8)).replace(/[\\/:*?"<>|]/g, "_");
    const name = base + ext;
    try {
      fs.mkdirSync(dir, { recursive: true });
      /* 扩展名换过时上一张会留在原地，顺手清掉同名的其他后缀 */
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith(base + ".") && f !== name) fs.rmSync(path.join(dir, f), { force: true });
      }
      fs.copyFileSync(src, path.join(dir, name));
    } catch (e) {
      return err(e);
    }
    return { ok: true, name };
  });

  handle("covers:pick", async (_e, bookId: string, editionId?: string) => {
    const r = await dialog.showOpenDialog(win!, {
      title: "选择封面图片",
      properties: ["openFile"],
      filters: [{ name: "图片", extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp"] }]
    });
    if (r.canceled || !r.filePaths[0] || !lib) return { ok: false, msg: "没有选择图片" };
    try {
      return setCoverFromFile(D(), bookId, r.filePaths[0], lib.coverDir, editionId || undefined);
    } catch (e) {
      return err(e);
    }
  });

  /* ---- 封面识别。网络一律在主进程发，图片站认 Referer，界面直连会被 418 挡掉 ---- */

  const http = httpImpl();

  handle("covers:search", async (_e, q: string) => {
    if (!lib) return { ok: false, candidates: [], msg: "还没有打开书库" };
    try {
      const r = await coverSearch(D(), http, String(q || ""));
      return { ok: true, candidates: r.list, cached: r.cached };
    } catch (e) {
      if (e instanceof BlockedError) return { ok: false, candidates: [], msg: blockMsg(e) };
      return { ok: false, candidates: [], msg: e instanceof Error ? e.message : String(e) };
    }
  });

  handle("covers:detail", async (_e, id: string) => {
    if (!lib) return null;
    try {
      return await detailOf(D(), http, String(id || ""));
    } catch {
      return null;
    }
  });

  /* 候选缩略图转成 data URL 再给界面。豆瓣图片站要 Referer，img 标签直连一律 418 */
  handle("covers:thumb", async (_e, url: string) => {
    const u = String(url || "");
    if (!/^https?:\/\//i.test(u)) return "";
    try {
      /* 预览图一次要十几张，排队等间隔半天出不来，图床也不吃这套限速，走不加间隔那份 */
      const r = await rawHttp().bytes(u, { "User-Agent": "Mozilla/5.0", Referer: "https://book.douban.com/" });
      if (r.status !== 200 || !r.bytes.byteLength) return "";
      const ct = String(r.contentType || "image/jpeg").split(";")[0].trim() || "image/jpeg";
      return "data:" + ct + ";base64," + Buffer.from(r.bytes).toString("base64");
    } catch {
      return "";
    }
  });

  handle("covers:apply", async (_e, bookId: string, hit: CoverCandidate, backfill: boolean, editionId?: string) => {
    if (!lib) return { ok: false, msg: "还没有打开书库" };
    try {
      return await applyCandidate(D(), http, bookId, hit, { coversDir: lib.coverDir, backfill: !!backfill, editionId: editionId || undefined });
    } catch (e) {
      return err(e);
    }
  });

  handle("covers:fetchEdition", async (_e, bookId: string, editionId: string) => {
    if (!lib) return { ok: false, msg: "还没有打开书库" };
    try {
      return await fetchEditionCover(D(), http, bookId, editionId, lib.coverDir);
    } catch (e) {
      if (e instanceof BlockedError) return { ok: false, msg: blockMsg(e) };
      return err(e);
    }
  });

  handle("covers:queue", () => {
    if (!lib) return [];
    try {
      return listQueue(D());
    } catch {
      return [];
    }
  });

  handle("covers:queueAccept", async (_e, bookId: string, backfill: boolean) => {
    if (!lib) return { ok: false, msg: "还没有打开书库" };
    const item = listQueue(D()).find((x) => x.bookId === bookId);
    if (!item || !item.candidate) return { ok: false, msg: "队列里没有这一条" };
    try {
      const r = await applyCandidate(D(), http, bookId, item.candidate, {
        coversDir: lib.coverDir,
        backfill: !!backfill
      });
      if (r.ok) dequeue(D(), bookId);
      return r;
    } catch (e) {
      return err(e);
    }
  });

  handle("covers:queueSkip", (_e, bookId: string) => {
    if (!lib) return { ok: false };
    try {
      dequeue(D(), bookId);
      return { ok: true };
    } catch (e) {
      return err(e);
    }
  });

  handle("covers:batchStart", async (_e, backfill: boolean) => {
    if (!lib) return { ...batchState, stopReason: "还没有打开书库" };
    if (batchState.running) return batchState;
    void runCoverBatch(!!backfill);
    return batchState;
  });

  handle("covers:batchStop", () => {
    batchStopWant = true;
    return batchState;
  });

  handle("covers:batchState", () => batchState);

  /* ---- 书评导入导出：目录固定是书库里的 reviews ---- */
  const ioFail = (e: unknown) => ({ ...err(e), added: 0, updated: 0, orphan: 0, skipped: 0, written: 0, msgs: [] as string[] });
  handle("reviews:importFiles", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "选择书评 Markdown 文件",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }]
    });
    if (r.canceled || !r.filePaths.length) return null;
    try {
      return importFileReviews(D(), reviewDir(), r.filePaths);
    } catch (e) {
      return ioFail(e);
    }
  });
  handle("reviews:importFolder", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "选择放着书评 md 的文件夹",
      properties: ["openDirectory"]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      return importFileReviews(D(), reviewDir(), listReviewMarkdown(r.filePaths[0]));
    } catch (e) {
      return ioFail(e);
    }
  });
  /* 导出到书库以外的地方，当一份可读的备份 */
  handle("reviews:export", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "把书评导出到哪里",
      buttonLabel: "导出到这里",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      return exportFileReviews(D(), reviewDir(), r.filePaths[0]);
    } catch (e) {
      return ioFail(e);
    }
  });

  /* 按书目和系列重命名 Markdown，系列标签同步使用书库显示名。 */

  /* 现有书评一次性补齐开头那块标签。只动开头，正文不动，动手前整目录备份一份 */

  /* 撤销标签：删掉开头那块，并把开关关掉，之后不再自动写 */

  handle("reviews:openDir", async () => {
    const dir = reviewDir();
    if (!dir) return false;
    try {
      if (!fs.lstatSync(dir).isDirectory()) return false;
    } catch {
      return false;
    }
    await shell.openPath(dir);
    return true;
  });

  /* ---- 备份恢复 ---- */
  handle("backup:now", async () => {
    if (!lib) return null;
    const flushed = await flushReviews("backup");
    if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存成功" };
    const r = await dialog.showOpenDialog(win!, {
      title: "选择备份保存到哪里",
      buttonLabel: "备份到这个文件夹",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0] || !lib) return null;
    try {
      const file = await backupReviewLibrary(D(), lib.reviewDir, r.filePaths[0]);
      announceBackupsChanged();
      announceReviewsChanged();
      return { ok: true, file };
    } catch (e) {
      return err(e);
    }
  });
  handle("backup:openDir", async () => {
    if (!lib) return false;
    fs.mkdirSync(lib.backupDir, { recursive: true });
    await shell.openPath(lib.backupDir);
    return true;
  });
  handle("backup:list", () => (lib ? listReviewBackups(lib.backupDir) : []));
  handle("backup:getConfig", () => getAutoBackupConfig(userData()));
  handle("backup:setConfig", (_e, patch: { enabled?: boolean; keep?: number }) =>
    setAutoBackupConfig(userData(), patch || {})
  );

  /* ---- 外置主题与控件样式包 ---- */
  const installSkinWithConfirm = async (sourcePath: string, overwrite?: boolean) => {
    const first = installSkinFromPath(userData(), sourcePath, !!overwrite);
    if (!first.conflict || overwrite || !win) return first;
    const ask = await dialog.showMessageBox(win, {
      type: "question",
      buttons: ["取消", "覆盖更新"],
      defaultId: 1,
      cancelId: 0,
      message: `已安装皮肤包「${first.existingName || ""}」`,
      detail: `当前版本：${first.existingVersion || "未知"}\n新包名称：${first.incomingName || ""}（${first.incomingVersion || "1.0.0"}）\n\n要覆盖更新已有皮肤包吗？`
    });
    if (ask.response !== 1) return { ok: false, canceled: true };
    return installSkinFromPath(userData(), sourcePath, true);
  };

  handle("skins:list", () => listInstalledSkins(userData(), SAFE_SKIN));
  handle("skins:installZip", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "安装皮肤包 (.zip)",
      buttonLabel: "安装皮肤包",
      filters: [{ name: "ZIP 皮肤包", extensions: ["zip"] }],
      properties: ["openFile"]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    return installSkinWithConfirm(r.filePaths[0]);
  });
  handle("skins:installDir", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "导入皮肤文件夹",
      buttonLabel: "导入这个文件夹",
      properties: ["openDirectory"]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    return installSkinWithConfirm(r.filePaths[0]);
  });
  handle("skins:installPath", (_e, sourcePath: string, overwrite?: boolean) =>
    installSkinWithConfirm(sourcePath, overwrite)
  );
  handle("skins:uninstall", (_e, id: string) => uninstallSkin(userData(), id));
  handle("skins:openDir", async () => {
    const dir = skinsRootOf(userData());
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return true;
  });
  handle("skins:exportTemplate", async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: "选择皮肤模板导出位置",
      buttonLabel: "导出模板到此处",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    const out = exportSkinTemplate(r.filePaths[0]);
    if (out.ok && out.dir) await shell.openPath(out.dir);
    return out;
  });
  handle("backup:restore", async (_e, filePath?: string) => {
    if (!lib) return null;
    let pick = typeof filePath === "string" && filePath.trim() ? path.resolve(filePath.trim()) : "";
    if (!pick) {
      const r = await dialog.showOpenDialog(win!, {
        title: "选择要恢复的备份",
        properties: ["openFile"],
        filters: [
          { name: "书库备份", extensions: ["db", "sqlite", "bak", "booklib-sync"] },
          { name: "同步快照", extensions: ["booklib-sync"] }
        ]
      });
      if (r.canceled || !r.filePaths[0]) return null;
      pick = r.filePaths[0];
    } else if (!fs.existsSync(pick)) {
      return { ok: false, msg: "备份文件不存在" };
    }
    const syncSnapshot = path.extname(pick).toLowerCase() === ".booklib-sync";
    const snapshot = !syncSnapshot && isReviewSnapshot(pick);
    const sure = await dialog.showMessageBox(win!, {
      type: "warning",
      buttons: ["取消", "覆盖并重启"],
      defaultId: syncSnapshot ? 0 : 1,
      cancelId: 0,
      message: syncSnapshot ? "用这份快照恢复书库、封面和书评？" : snapshot
        ? "用这份备份覆盖当前数据库和书评目录？" : "用这份备份覆盖当前数据库？",
      detail:
        pick +
        "\n\n" +
        (syncSnapshot ? "书目、封面和书评都会恢复。" : snapshot ? "数据库和书评目录会一起被替换。" : "只替换数据库文件，不会改动书评目录。") +
        "\n当前库会先自动备份一份到 backups 目录，然后软件重启。"
    });
    if (sure.response !== 1) return { ok: false, msg: "已取消" };
    const flushed = await flushReviews("restore");
    if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存成功" };
    if (autoBackupTask) await autoBackupTask.catch(() => undefined);
    const savedLib = lib;
    const target = savedLib.dbFile;
    try {
      if (syncSnapshot) {
        stopWatch();
        const conn = D();
        applySyncSnapshot(conn, savedLib, pick, inspectSyncSnapshot(pick), captureSync(conn, savedLib).hash);
        app.relaunch();
        app.exit(0);
        return { ok: true, msg: "正在重启" };
      }
      await backupReviewLibrary(D(), savedLib.reviewDir, savedLib.backupDir, "migration");
      const flushedAgain = await flushReviews("restore");
      if (!flushedAgain.ok) return { ok: false, msg: flushedAgain.msg || "书评还没保存成功" };
      stopWatch();
      closeDb();
      db = null;
      restoreReviewLibrary(pick, target, savedLib.reviewDir);
      app.relaunch();
      app.exit(0);
      return { ok: true, msg: "正在重启" };
    } catch (e) {
      try {
        const restored = openDb(target);
        db = restored;
        lib = savedLib;
        startWatch();
      } catch (re) {
        console.error("[backup] 恢复失败后重连书库失败", re);
      }
      return err(e);
    }
  });

}

/* 单实例：第二次点图标只是把已有窗口顶到前面，不另起一个进程去抢数据库 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    /* 首帧前的窗口还藏着，不能为了第二次点击把它提前显示成空白 */
    if (win && !win.isDestroyed() && winReady) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

  app.setAppUserModelId("cn.chncrab.booklib");

  app.whenReady().then(async () => {
    try {
      if (await recoverPortableOnStartup()) {
        app.exit(0);
        return;
      }
    } catch (error) {
      dialog.showErrorBox("无法自动恢复便携版", error instanceof Error ? error.message : String(error));
    }
    protocol.handle("cover", (req) => {
      const url = new URL(req.url);
      const version = url.searchParams.get("v")?.slice(0, 100) || "";
      const retry = url.searchParams.has("retry");
      if (url.hostname === "nas") return fetchNasCover(url.pathname.slice(1), version, retry);
      const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
      if (nasSelected()) return fetchNasCover(Buffer.from(name).toString("base64url"), version, retry);
      const base = lib ? lib.coverDir : "";
      if (!base) return new Response("", { status: 404 });
      const file = path.join(base, path.basename(name));
      if (!fs.existsSync(file)) return new Response("", { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });

    registerIpc();
    registerNasIpc((event) => event.sender === win?.webContents, async (account, direction) => {
      if (!win) throw new SyncError("未找到书库窗口");
      try {
        return await synchronizeLibrary(win, account, direction, async () => {
          const local = await localLibraryForSync();
          if (local) stopWatch();
          return local;
        });
      } finally { if (lib) startWatch(); }
    }, async (account) => {
      if (!account.grants?.reading) throw new SyncError("当前账号没有个人阅读权限");
      const folder = nasLocalLibrary(account);
      if (!isLibrary(folder)) throw new SyncError("还没有此账号的本地副本，请先完成一次同步");
      const opened = await openLibrary(folder, undefined, false);
      if (!opened.ok) throw new SyncError(opened.msg || "本地副本打不开");
    });

    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });

  let quitAllowed = false;
  let quitFlushing = false;
  app.on("before-quit", (e) => {
    if (quitAllowed) {
      return;
    }
    e.preventDefault();
    if (quitFlushing) return;
    quitFlushing = true;
    void (async () => {
      try {
        if (!await saveOpenDetail(win) || !await confirmNasClose()) return;
        if (startupLibrary) await startupLibrary;
        const saved = await flushReviews("quit");
        if (!saved.ok) {
          await dialog.showMessageBox({
            type: "warning",
            buttons: ["知道了"],
            defaultId: 0,
            cancelId: 0,
            message: "书评还没保存成功",
            detail: (saved.msg || "有些修改没有写进书评文件。") + "\n\n这次退出已取消，请稍后重试。"
          });
          return;
        }
        if (autoBackupTask) await autoBackupTask.catch(() => undefined);
        if (portableUpdate) {
          try { await portableUpdate.start(); }
          catch (error) {
            dialog.showErrorBox("无法启动便携版更新", error instanceof Error ? error.message : String(error));
            return;
          }
          portableUpdate = undefined;
        }
        await suspendNas();
        appQuitting = true;
        quitAllowed = true;
        app.quit();
      } finally {
        if (!quitAllowed && portableUpdate) {
          try { portableUpdate.cancel(); }
          finally { portableUpdate = undefined; }
        }
        quitFlushing = false;
      }
    })();
  });

  app.on("will-quit", () => {
    stopWatch();
    closeDb();
  });
}
