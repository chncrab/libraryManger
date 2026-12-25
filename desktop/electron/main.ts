import { app, BrowserWindow, dialog, MessageChannelMain, net, protocol, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createDesktopCoverController } from "./coverBatch";
import { closeDb, openDb, type DB } from "./db";
import { registerIpc } from "./ipcRegister";
import { fetchNasCover, nasHasUnsaved, nasSelected, registerNasIpc, suspendNas } from "./nasClient";
import { nasLocalLibrary, synchronizeLibrary, type LocalSyncLibrary } from "./nasSync";
import { recoverPortableOnStartup, type PreparedPortableUpdate } from "./portableUpdate";
import { createReviewWatcher } from "./reviewWatch";
import { loadThemeState, loadWinState, saveWinState } from "./windowState";
import { ensureStructure, getAutoBackupConfig, isLibrary, libraryEmpty, readConfig, rememberRoot, type LibraryPaths } from "./services/libraryService";
import { autoBackupWithReviews } from "./services/reviewBackup";
import { ReviewRuntime } from "./services/reviewRuntime";
import { counts } from "./services/reviewService";
import { prepareReviewIndex } from "./services/reviewStartup";
import { recoverLibrarySync, SyncError } from "./services/syncSnapshot";
import type { StartupProgress } from "../shared/types";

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
let db: DB | null = null;
let lib: LibraryPaths | null = null;
let autoBackupTask: Promise<unknown> | null = null;
let libraryBusy = false;
let startupLibrary: Promise<string> | null = null;
let startupProgress: StartupProgress | null = null;
let baseTitleBarSymbolColor = "#f0f0f2";
let appQuitting = false;
let portableUpdate: PreparedPortableUpdate | undefined;

const userData = () => app.getPath("userData");
const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function rootFromEnv(): string {
  if (process.env.BOOKLIB_ROOT) return path.resolve(process.env.BOOKLIB_ROOT);
  if (process.env.LIBRARY_DB) return path.dirname(path.resolve(process.env.LIBRARY_DB));
  return "";
}

function requireDb(): DB {
  if (!db) throw new Error("还没有打开书库");
  return db;
}

const reviewRecoveryDir = () => (lib ? path.join(lib.backupDir, "review-recovery") : "");
const announceReviewsChanged = () => { win?.webContents.send("library:reviews-changed"); };
const announceReviewsWatch = (ok: boolean, msg?: string) => { win?.webContents.send("library:reviews-watch", { ok, msg: msg || "" }); };
const announceBackupsChanged = () => { win?.webContents.send("backup:changed"); };

const reviewRuntime = new ReviewRuntime(
  () => (db && lib ? { db, dir: lib.reviewDir, recoveryDir: reviewRecoveryDir() } : null),
  (kind, id, r) => {
    win?.webContents.send("reviews:saveState", kind, id, r);
    if (r.ok) announceReviewsChanged();
  }
);

const reviewWatcher = createReviewWatcher({
  getDb: () => db,
  getLib: () => lib,
  onChanged: announceReviewsChanged,
  onWatchStatus: announceReviewsWatch
});

const covers = createDesktopCoverController({
  getDb: requireDb,
  getCoverDir: () => lib?.coverDir || "",
  emitProgress: (state) => {
    try {
      win?.webContents.send("covers:batchProgress", state);
    } catch {
      /* 窗口没了就没人听，不影响批量本身 */
    }
  }
});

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
  reviewWatcher.stop();
  const prevLib = lib;
  let conn: DB | null = null;
  try {
    if (report) await report(30, "正在打开数据库…");
    const overrideDb = process.env.LIBRARY_DB && path.dirname(path.resolve(process.env.LIBRARY_DB)) === target
      ? path.resolve(process.env.LIBRARY_DB)
      : "";
    const existing = isLibrary(target) || (!!overrideDb && fs.existsSync(overrideDb));
    const p = ensureStructure(target, !existing);
    if (overrideDb) p.dbFile = overrideDb;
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
    reviewWatcher.start();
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
        db = openDb(prevLib.dbFile);
        lib = prevLib;
        reviewWatcher.start();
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
  const result = await dialog.showMessageBox(win, {
    type: "warning" as const,
    message: "NAS 还有未保存或待确认的修改",
    detail: "留在当前窗口可以检查草稿和保存结果。",
    buttons: ["继续编辑", "仍然关闭"],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  return result.response === 1;
}

function createWindow(): void {
  const st = loadWinState(userData());
  const ts = loadThemeState(userData());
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

  const notifyMaximized = () => {
    if (!w.isDestroyed()) w.webContents.send("app:maximized", w.isMaximized());
  };
  w.on("maximize", notifyMaximized);
  w.on("unmaximize", notifyMaximized);

  let loadFailed = false;
  w.once("ready-to-show", () => {
    if (loadFailed || win !== w || w.isDestroyed()) return;
    winReady = true;
    if (process.env.BOOKLIB_HEADLESS !== "1") {
      if (st.maximized) w.maximize();
      w.show();
    }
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
      "主界面加载失败：" + msgOf(error) + "\n\n请重新启动应用。"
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
      saveWinState(userData(), w);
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
        saveWinState(userData(), w);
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

/* 单实例：第二次点图标只是把已有窗口顶到前面，不另起一个进程去抢数据库 */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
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
      dialog.showErrorBox("无法自动恢复便携版", msgOf(error));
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

    registerIpc({
      safeSkin: SAFE_SKIN,
      userData,
      rootFromEnv,
      getWin: () => win,
      getDb: () => db,
      setDb: (next) => { db = next; },
      requireDb,
      getLib: () => lib,
      setLib: (next) => { lib = next; },
      isLibraryBusy: () => libraryBusy,
      setLibraryBusy: (busy) => { libraryBusy = busy; },
      isReviewSyncing: reviewWatcher.isSyncing,
      waitAutoBackup: async () => { if (autoBackupTask) await autoBackupTask.catch(() => undefined); },
      getStartupProgress: () => startupProgress,
      ensureStartupLibrary: () => {
        startupLibrary ??= openStartupLibrary();
        return startupLibrary;
      },
      reportStartup,
      getBaseTitleBarSymbolColor: () => baseTitleBarSymbolColor,
      setBaseTitleBarSymbolColor: (color) => { baseTitleBarSymbolColor = color; },
      openLibrary,
      openLibraryUnlocked,
      startWatch: reviewWatcher.start,
      stopWatch: reviewWatcher.stop,
      reviewRuntime,
      flushReviews,
      announceReviewsChanged,
      announceBackupsChanged,
      covers,
      schedulePortableUpdate: (prepared) => {
        portableUpdate?.cancel();
        portableUpdate = prepared;
      }
    });

    registerNasIpc((event) => event.sender === win?.webContents, async (account, direction) => {
      if (!win) throw new SyncError("未找到书库窗口");
      try {
        return await synchronizeLibrary(win, account, direction, async () => {
          const local = await localLibraryForSync();
          if (local) reviewWatcher.stop();
          return local;
        });
      } finally { if (lib) reviewWatcher.start(); }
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
    if (quitAllowed) return;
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
            dialog.showErrorBox("无法启动便携版更新", msgOf(error));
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
    reviewWatcher.stop();
    closeDb();
  });
}
