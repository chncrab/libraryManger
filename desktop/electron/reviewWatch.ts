import fs from "node:fs";
import type { DB } from "./db";
import type { LibraryPaths } from "./services/libraryService";
import { reconcileReviewFiles } from "./services/reviewFiles";

export interface ReviewWatcherDeps {
  getDb: () => DB | null;
  getLib: () => LibraryPaths | null;
  onChanged: () => void;
  onWatchStatus: (ok: boolean, msg?: string) => void;
}

export interface ReviewWatcher {
  start: () => void;
  stop: () => void;
  scheduleSync: (why: string) => void;
  runReconcile: (why: string) => Promise<void>;
  isSyncing: () => boolean;
}

function msgOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * 盯着 reviews 目录。普通事件延后到 2000ms 后统一对账一次。
 * 只处理文件事件，不在 IPC 里做旧式全量 sync；目录没了关掉监听并等轻量 lstat 重试。
 */
export function createReviewWatcher(deps: ReviewWatcherDeps): ReviewWatcher {
  let watcher: fs.FSWatcher | null = null;
  let watchTimer: NodeJS.Timeout | null = null;
  let watchRetryTimer: NodeJS.Timeout | null = null;
  let syncing = false;
  let syncPending = false;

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

  function stop(): void {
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
    const lib = deps.getLib();
    if (watchRetryTimer || !lib) return;
    const dir = lib.reviewDir;
    watchRetryTimer = setTimeout(() => {
      watchRetryTimer = null;
      const currentLib = deps.getLib();
      if (!currentLib || currentLib.reviewDir !== dir) return;
      try {
        if (!fs.lstatSync(dir).isDirectory()) throw new Error("not dir");
      } catch {
        scheduleWatchRetry();
        return;
      }
      start();
      void runReconcile("recover");
      deps.onChanged();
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
    const db = deps.getDb();
    const lib = deps.getLib();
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
        deps.onChanged();
      }
    } catch (e) {
      console.error(`[reconcile:${why}] 失败`, e);
      deps.onWatchStatus(false, msgOf(e));
    } finally {
      syncing = false;
      if (syncPending) {
        syncPending = false;
        scheduleSync("pending");
      }
    }
  }

  function start(): void {
    stop();
    const lib = deps.getLib();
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
        deps.onWatchStatus(false, msgOf(e));
        closeWatcherOnly();
        scheduleWatchRetry();
      });
      deps.onWatchStatus(true);
    } catch (e) {
      console.error("[watch] 书评目录监听失败", e);
      deps.onWatchStatus(false, msgOf(e));
      scheduleWatchRetry();
    }
  }

  return {
    start,
    stop,
    scheduleSync,
    runReconcile,
    isSyncing: () => syncing
  };
}
