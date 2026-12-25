import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db";
import { closeDb, openDb } from "./db";
import { registerBookAiIpc } from "./bookAiIpc";
import type { DesktopCoverController } from "./coverBatch";
import { blockMsg } from "./coverBatch";
import { DiskCache } from "./diskCache";
import { handleNasChannel } from "./nasBridge";
import {
  callNasCommand,
  nasConnection,
  nasHasUnsaved,
  nasOnline,
  nasSelected,
  nasSyncInProgress,
  restoreNasOnStartup,
  validateRestoredNas
} from "./nasClient";
import { acknowledgePortableStartup, type PreparedPortableUpdate } from "./portableUpdate";
import { registerUpdateIpc } from "./updateIpc";
import { saveThemeState, windowTitleBar, type SavedThemeState } from "./windowState";
import { recordActivity } from "./services/activity";
import {
  applyCandidate,
  BlockedError,
  dequeue,
  detailOf,
  fetchEditionCover,
  listQueue,
  search as coverSearch
} from "./services/coverFetch";
import { setCoverFromFile } from "./services/coverService";
import { validateEditionIsbn } from "./services/isbnStorage";
import { lookupIsbn } from "./services/isbnLookup";
import { libraryCommands } from "./services/libraryCommands";
import {
  copyLibrary,
  forgetRecent,
  getAutoBackupConfig,
  isLibrary,
  libraryEmpty,
  loadViewPreferences,
  pruneRecent,
  readConfig,
  setAutoBackupConfig,
  setViewPreference,
  survey,
  type LibraryPaths
} from "./services/libraryService";
import {
  backupReviewLibrary,
  isReviewSnapshot,
  listReviewBackups,
  restoreReviewLibrary
} from "./services/reviewBackup";
import { exportFileReviews, importFileReviews, listReviewMarkdown } from "./services/reviewFileTools";
import type { ReviewRuntime } from "./services/reviewRuntime";
import { counts } from "./services/reviewService";
import {
  exportSkinTemplate,
  installSkinFromPath,
  listInstalledSkins,
  skinsRootOf,
  uninstallSkin
} from "./services/skinService";
import { applySyncSnapshot, captureSync, inspectSyncSnapshot } from "./services/syncSnapshot";
import { isbnSourceUrl, type IsbnReview } from "../shared/isbn";
import { classifyIsbnLanguage, normalizeIsbn } from "../shared/isbnCore";
import type { CoverCandidate, StartupProgress } from "../shared/types";

export interface MainIpcContext {
  safeSkin: boolean;
  userData: () => string;
  rootFromEnv: () => string;
  getWin: () => BrowserWindow | null;
  getDb: () => DB | null;
  setDb: (db: DB | null) => void;
  requireDb: () => DB;
  getLib: () => LibraryPaths | null;
  setLib: (lib: LibraryPaths | null) => void;
  isLibraryBusy: () => boolean;
  setLibraryBusy: (busy: boolean) => void;
  isReviewSyncing: () => boolean;
  waitAutoBackup: () => Promise<void>;
  getStartupProgress: () => StartupProgress | null;
  ensureStartupLibrary: () => Promise<string>;
  reportStartup: (percent: number, message: string) => Promise<void>;
  getBaseTitleBarSymbolColor: () => string;
  setBaseTitleBarSymbolColor: (color: string) => void;
  openLibrary: (root: string, report?: (percent: number, message: string) => Promise<void>, remember?: boolean) => Promise<{ ok: boolean; msg?: string; root?: string; books: number }>;
  openLibraryUnlocked: (root: string, report?: (percent: number, message: string) => Promise<void>, remember?: boolean) => Promise<{ ok: boolean; msg?: string; root?: string; books: number }>;
  startWatch: () => void;
  stopWatch: () => void;
  reviewRuntime: ReviewRuntime;
  flushReviews: (why: string) => Promise<{ ok: boolean; msg?: string }>;
  announceReviewsChanged: () => void;
  announceBackupsChanged: () => void;
  covers: DesktopCoverController;
  schedulePortableUpdate: (prepared: PreparedPortableUpdate) => void;
}

const err = (e: unknown) => ({ ok: false, msg: e instanceof Error ? e.message : String(e) });

export function registerIpc(ctx: MainIpcContext): void {
  const { userData, requireDb: D, reviewRuntime, flushReviews, covers } = ctx;
  const reviewDir = () => ctx.getLib()?.reviewDir || "";
  const coverDir = () => ctx.getLib()?.coverDir || "";

  registerBookAiIpc(ctx.getWin);
  const isbnCache = new DiskCache(path.join(userData(), "isbn-cache"), 20 * 1024 * 1024, 800 * 1024);
  let isbnRequest: { id: string; controller: AbortController } | undefined;
  const isbnWindow = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== ctx.getWin()?.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法访问 ISBN 查询");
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
    const lib = ctx.getLib();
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

  registerUpdateIpc(ctx.getWin, async () => {
    if (ctx.isLibraryBusy() || ctx.isReviewSyncing() || nasSyncInProgress()) return { ok: false, msg: "请等待书库切换或同步完成，再安装更新" };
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
    await ctx.waitAutoBackup();
    return saved;
  }, (prepared) => {
    ctx.schedulePortableUpdate(prepared);
    app.quit();
  }, () => {
    const config = readConfig(userData());
    return [ctx.getLib()?.root || "", ctx.rootFromEnv() || "", config.root, ...config.recent];
  });

  ipcMain.on("startup:presented", (event) => {
    if (ctx.getWin()?.webContents !== event.sender || event.senderFrame?.parent !== null) return;
    acknowledgePortableStartup();
    validateRestoredNas();
  });

  const handle: typeof ipcMain.handle = (channel, run) => ipcMain.handle(channel, (event, ...args) => {
    if (!nasSelected() || channel === "startup:open") return run(event, ...args);
    const win = ctx.getWin();
    if (!win || event.sender !== win.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法访问 NAS 书库");
    return handleNasChannel(channel, args, { win, openLocal: ctx.openLibrary, runLocal: () => run(event, ...args) });
  });

  // 界面偏好属于当前 Windows 客户端，连接 NAS 时也在本机读写。
  ipcMain.handle("viewPrefs:load", (event, legacy: unknown) => {
    if (event.sender !== ctx.getWin()?.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法读取视图配置");
    return loadViewPreferences(userData(), legacy);
  });
  ipcMain.handle("viewPrefs:set", (event, key: unknown, value: unknown) => {
    if (event.sender !== ctx.getWin()?.webContents || event.senderFrame?.parent !== null) throw new Error("窗口无法保存视图配置");
    return setViewPreference(userData(), key, value);
  });

  handle("startup:open", async ({ sender }) => {
    if (sender !== ctx.getWin()?.webContents) throw new Error("未找到启动窗口");
    const progress = ctx.getStartupProgress();
    if (progress) sender.send("startup:progress", progress);
    const nasError = await restoreNasOnStartup(sender, () => { void ctx.reportStartup(30, "正在连接 NAS…"); });
    if (nasConnection()) return { hasLibrary: true, error: "" };
    if (nasError) return { hasLibrary: false, error: "", nasError };
    const error = await ctx.ensureStartupLibrary();
    return { hasLibrary: !!ctx.getDb() && !!ctx.getLib(), error };
  });

  handle("app:windowTheme", (event, payload: unknown) => {
    const win = ctx.getWin();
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
    saveThemeState(userData(), next);
    ctx.setBaseTitleBarSymbolColor(next.symbolColor);
    if (process.platform === "win32") win.setTitleBarOverlay({ height: 36, color: "#00000000", symbolColor: next.symbolColor });
  });

  handle("app:titleBarSymbol", (_event, symbolColor: unknown) => {
    const win = ctx.getWin();
    if (!win || win.isDestroyed() || process.platform !== "win32") return;
    if (typeof symbolColor === "string" && /^#[\da-f]{6}$/i.test(symbolColor)) {
      win.setTitleBarOverlay({ height: 36, color: "#00000000", symbolColor });
    } else if (symbolColor == null) {
      win.setTitleBarOverlay({ height: 36, color: "#00000000", symbolColor: ctx.getBaseTitleBarSymbolColor() });
    }
  });

  handle("app:isMaximized", (event) => BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false);

  handle("app:saveAnnualPng", async (event, year: unknown, bytes: unknown) => {
    const win = ctx.getWin();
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
    const db = ctx.getDb();
    const lib = ctx.getLib();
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
    const lib = ctx.getLib();
    const db = ctx.getDb();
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
  handle("library:choose", async () => {
    const win = ctx.getWin()!;
    const r = await dialog.showOpenDialog(win, {
      title: "选择书库文件夹",
      message: "书、封面、书评都存在这个文件夹里，换机器时整个搬走就行",
      buttonLabel: "用这个文件夹",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, msg: "没有选择文件夹" };
    const pick = r.filePaths[0];
    if (!isLibrary(pick)) {
      const sure = await dialog.showMessageBox(win, {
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
    return ctx.openLibrary(pick);
  });
  handle("library:open", (_e, root: string) => {
    if (!root || !isLibrary(root)) return { ok: false, msg: "这个位置没有书库", books: 0 };
    return ctx.openLibrary(root);
  });
  handle("library:default", () => ctx.openLibrary(path.join(app.getPath("documents"), "我的书库")));
  handle("library:defaultPath", () => path.join(app.getPath("documents"), "我的书库"));
  handle("library:forgetRecent", (_e, root: string) => {
    const c = forgetRecent(userData(), root);
    return c.recent.map((r) => ({ root: r, ...survey(r) }));
  });
  handle("library:reveal", async () => {
    const lib = ctx.getLib();
    if (!lib) return false;
    await shell.openPath(lib.root);
    return true;
  });
  handle("library:copyTo", async () => {
    const lib = ctx.getLib();
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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
    const lib = ctx.getLib();
    const win = ctx.getWin()!;
    if (!lib) return { ok: false, msg: "当前未加载书库" };
    if (ctx.isLibraryBusy()) return { ok: false, msg: "书库正在打开或切换，请稍候" };
    const r = await dialog.showOpenDialog(win, {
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
      const sure = await dialog.showMessageBox(win, {
        type: "question",
        buttons: ["取消", "继续迁移"],
        defaultId: 1,
        cancelId: 0,
        message: "目标目录非空，仍要迁移至此目录？",
        detail: pick + "\n\n迁移会在此写入 library.db、covers、reviews 等文件，原有无关文件不会删除。"
      });
      if (sure.response !== 1) return { ok: false, msg: "已取消" };
    }
    ctx.setLibraryBusy(true);
    const savedLib = lib;
    try {
      const flushed = await flushReviews("migrate");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评尚未保存完成，暂不能迁移" };
      await ctx.waitAutoBackup();
      ctx.stopWatch();
      closeDb();
      ctx.setDb(null);
      ctx.setLib(null);
      const copied = copyLibrary(savedLib.root, pick);
      if (!copied.ok) {
        try {
          ctx.setDb(openDb(savedLib.dbFile));
          ctx.setLib(savedLib);
          ctx.startWatch();
        } catch (re) {
          console.error("[library] 迁移失败后重连原库失败", re);
        }
        return copied;
      }
      const opened = await ctx.openLibraryUnlocked(pick);
      if (!opened.ok) return { ok: false, msg: opened.msg || "已复制但切换新书库失败" };
      return { ok: true, dir: pick, oldDir: savedLib.root, files: copied.files };
    } catch (e) {
      return err(e);
    } finally {
      ctx.setLibraryBusy(false);
    }
  });

  const commands = libraryCommands({
    D, paths: ctx.getLib, reviewRuntime, flushReviews,
    notify: (channel, ...args) => ctx.getWin()?.webContents.send(channel, ...args)
  });
  for (const [channel, run] of Object.entries(commands)) {
    handle(channel, (_event, ...args) => recordActivity(D, "local", channel, args, () => Reflect.apply(run, undefined, args)));
  }

  /* 图片类型字段选一张本地图 */
  handle("fields:pickImage", async (_e, fieldKey: string, bookId: string) => {
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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
    const lib = ctx.getLib();
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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

  /* ---- 封面识别 ---- */
  handle("covers:search", async (_e, q: string) => {
    if (!ctx.getLib()) return { ok: false, candidates: [], msg: "还没有打开书库" };
    try {
      const r = await coverSearch(D(), covers.pacedHttp(), String(q || ""));
      return { ok: true, candidates: r.list, cached: r.cached };
    } catch (e) {
      if (e instanceof BlockedError) return { ok: false, candidates: [], msg: blockMsg(e) };
      return { ok: false, candidates: [], msg: e instanceof Error ? e.message : String(e) };
    }
  });

  handle("covers:detail", async (_e, id: string) => {
    if (!ctx.getLib()) return null;
    try {
      return await detailOf(D(), covers.pacedHttp(), String(id || ""));
    } catch {
      return null;
    }
  });

  handle("covers:thumb", async (_e, url: string) => {
    const u = String(url || "");
    if (!/^https?:\/\//i.test(u)) return "";
    try {
      const r = await covers.rawHttp().bytes(u, { "User-Agent": "Mozilla/5.0", Referer: "https://book.douban.com/" });
      if (r.status !== 200 || !r.bytes.byteLength) return "";
      const ct = String(r.contentType || "image/jpeg").split(";")[0].trim() || "image/jpeg";
      return "data:" + ct + ";base64," + Buffer.from(r.bytes).toString("base64");
    } catch {
      return "";
    }
  });

  handle("covers:apply", async (_e, bookId: string, hit: CoverCandidate, backfill: boolean, editionId?: string) => {
    const lib = ctx.getLib();
    if (!lib) return { ok: false, msg: "还没有打开书库" };
    try {
      return await applyCandidate(D(), covers.pacedHttp(), bookId, hit, { coversDir: lib.coverDir, backfill: !!backfill, editionId: editionId || undefined });
    } catch (e) {
      return err(e);
    }
  });

  handle("covers:fetchEdition", async (_e, bookId: string, editionId: string) => {
    const lib = ctx.getLib();
    if (!lib) return { ok: false, msg: "还没有打开书库" };
    try {
      return await fetchEditionCover(D(), covers.pacedHttp(), bookId, editionId, lib.coverDir);
    } catch (e) {
      if (e instanceof BlockedError) return { ok: false, msg: blockMsg(e) };
      return err(e);
    }
  });

  handle("covers:queue", () => {
    if (!ctx.getLib()) return [];
    try {
      return listQueue(D());
    } catch {
      return [];
    }
  });

  handle("covers:queueAccept", async (_e, bookId: string, backfill: boolean) => {
    const lib = ctx.getLib();
    if (!lib) return { ok: false, msg: "还没有打开书库" };
    const item = listQueue(D()).find((x) => x.bookId === bookId);
    if (!item || !item.candidate) return { ok: false, msg: "队列里没有这一条" };
    try {
      const r = await applyCandidate(D(), covers.pacedHttp(), bookId, item.candidate, {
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
    if (!ctx.getLib()) return { ok: false };
    try {
      dequeue(D(), bookId);
      return { ok: true };
    } catch (e) {
      return err(e);
    }
  });

  handle("covers:batchStart", async (_e, backfill: boolean) => {
    if (!ctx.getLib()) return { ...covers.batch.getState(), stopReason: "还没有打开书库" };
    return covers.batch.start(!!backfill);
  });

  handle("covers:batchStop", () => covers.batch.stop());
  handle("covers:batchState", () => covers.batch.getState());

  /* ---- 书评导入导出 ---- */
  const ioFail = (e: unknown) => ({ ...err(e), added: 0, updated: 0, orphan: 0, skipped: 0, written: 0, msgs: [] as string[] });
  handle("reviews:importFiles", async () => {
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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
  handle("reviews:export", async () => {
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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
    const lib = ctx.getLib();
    if (!lib) return null;
    const flushed = await flushReviews("backup");
    if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存成功" };
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
      title: "选择备份保存到哪里",
      buttonLabel: "备份到这个文件夹",
      properties: ["openDirectory", "createDirectory"]
    });
    if (r.canceled || !r.filePaths[0] || !ctx.getLib()) return null;
    try {
      const file = await backupReviewLibrary(D(), lib.reviewDir, r.filePaths[0]);
      ctx.announceBackupsChanged();
      ctx.announceReviewsChanged();
      return { ok: true, file };
    } catch (e) {
      return err(e);
    }
  });
  handle("backup:openDir", async () => {
    const lib = ctx.getLib();
    if (!lib) return false;
    fs.mkdirSync(lib.backupDir, { recursive: true });
    await shell.openPath(lib.backupDir);
    return true;
  });
  handle("backup:list", () => {
    const lib = ctx.getLib();
    return lib ? listReviewBackups(lib.backupDir) : [];
  });
  handle("backup:getConfig", () => getAutoBackupConfig(userData()));
  handle("backup:setConfig", (_e, patch: { enabled?: boolean; keep?: number }) =>
    setAutoBackupConfig(userData(), patch || {})
  );

  /* ---- 外置主题与控件样式包 ---- */
  const installSkinWithConfirm = async (sourcePath: string, overwrite?: boolean) => {
    const win = ctx.getWin();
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

  handle("skins:list", () => listInstalledSkins(userData(), ctx.safeSkin));
  handle("skins:installZip", async () => {
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
      title: "安装皮肤包 (.zip)",
      buttonLabel: "安装皮肤包",
      filters: [{ name: "ZIP 皮肤包", extensions: ["zip"] }],
      properties: ["openFile"]
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    return installSkinWithConfirm(r.filePaths[0]);
  });
  handle("skins:installDir", async () => {
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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
    const r = await dialog.showOpenDialog(ctx.getWin()!, {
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
    const lib = ctx.getLib();
    const win = ctx.getWin()!;
    if (!lib) return null;
    let pick = typeof filePath === "string" && filePath.trim() ? path.resolve(filePath.trim()) : "";
    if (!pick) {
      const r = await dialog.showOpenDialog(win, {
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
    const sure = await dialog.showMessageBox(win, {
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
    await ctx.waitAutoBackup();
    const savedLib = lib;
    const target = savedLib.dbFile;
    try {
      if (syncSnapshot) {
        ctx.stopWatch();
        const conn = D();
        applySyncSnapshot(conn, savedLib, pick, inspectSyncSnapshot(pick), captureSync(conn, savedLib).hash);
        app.relaunch();
        app.exit(0);
        return { ok: true, msg: "正在重启" };
      }
      await backupReviewLibrary(D(), savedLib.reviewDir, savedLib.backupDir, "migration");
      const flushedAgain = await flushReviews("restore");
      if (!flushedAgain.ok) return { ok: false, msg: flushedAgain.msg || "书评还没保存成功" };
      ctx.stopWatch();
      closeDb();
      ctx.setDb(null);
      restoreReviewLibrary(pick, target, savedLib.reviewDir);
      app.relaunch();
      app.exit(0);
      return { ok: true, msg: "正在重启" };
    } catch (e) {
      try {
        const restored = openDb(target);
        ctx.setDb(restored);
        ctx.setLib(savedLib);
        ctx.startWatch();
      } catch (re) {
        console.error("[backup] 恢复失败后重连书库失败", re);
      }
      return err(e);
    }
  });
}
