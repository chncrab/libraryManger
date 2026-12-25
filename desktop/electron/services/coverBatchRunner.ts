import type { DB } from "../db";
import type { CoverBatchState } from "../../shared/types";
import { batchFetchBookCovers, BlockedError, booksForCoverBatch, GAP_MS, type Http } from "./coverFetch";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 串行限速包装：确保每次真实发往豆瓣的请求之间至少相隔 gapMs。
 * 桌面端与 NAS 服务端共用同一份限速实现。
 */
export function createPacedHttp(inner: Http, gapMs = GAP_MS): Http {
  let lastHit = 0;
  async function pace(): Promise<void> {
    const at = Math.max(Date.now(), lastHit + gapMs);
    lastHit = at;
    const rest = at - Date.now();
    if (rest > 0) await sleep(rest);
  }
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

export interface CoverBatchRunnerOptions {
  getDb: () => DB;
  getCoverDir: () => string;
  getHttp: () => Http;
  formatBlocked: (error: BlockedError) => string;
  formatError?: (error: unknown) => string;
  onProgress: (state: CoverBatchState) => void;
}

export interface CoverBatchRunner {
  start: (backfill: boolean) => CoverBatchState;
  stop: () => CoverBatchState;
  getState: () => CoverBatchState;
}

/**
 * 批量封面抓取状态机（桌面端与 NAS 服务端共用）：
 * 串行遍历缺封面书目，遇到豆瓣限流立即整批停止并保留剩余书目。
 */
export function createCoverBatchRunner(options: CoverBatchRunnerOptions): CoverBatchRunner {
  let state: CoverBatchState = {
    running: false,
    total: 0,
    done: 0,
    applied: 0,
    queued: 0,
    failed: 0,
    current: "",
    stopReason: ""
  };
  let stopWant = false;

  const emit = () => options.onProgress({ ...state });

  async function run(backfill: boolean): Promise<void> {
    const dir = options.getCoverDir();
    if (!dir) return;
    const conn = options.getDb();
    const books = booksForCoverBatch(conn);

    stopWant = false;
    state = {
      running: true,
      total: books.length,
      done: 0,
      applied: 0,
      queued: 0,
      failed: 0,
      current: "",
      stopReason: ""
    };
    emit();

    try {
      if (!books.length) return;
      const http = options.getHttp();
      for (const b of books) {
        if (stopWant || conn !== options.getDb()) {
          state = { ...state, stopReason: "手动停了" };
          break;
        }
        state = { ...state, current: b.title };
        emit();

        try {
          const res = await batchFetchBookCovers(conn, http, b, { coversDir: dir, backfill });
          if (conn !== options.getDb()) break;
          if (res.outcome === "applied") {
            state = { ...state, applied: state.applied + 1, done: state.done + 1 };
          } else if (res.outcome === "queued") {
            state = { ...state, queued: state.queued + 1, done: state.done + 1 };
          } else if (res.outcome === "failed") {
            state = { ...state, failed: state.failed + 1, queued: state.queued + 1, done: state.done + 1 };
          } else {
            state = { ...state, done: state.done + 1 };
          }
        } catch (e) {
          if (e instanceof BlockedError) {
            state = {
              ...state,
              stopReason: options.formatBlocked(e) + "，剩下的没动",
              failed: state.failed + 1,
              done: state.done + 1
            };
            break;
          }
          state = { ...state, failed: state.failed + 1, done: state.done + 1 };
        }
        emit();
      }
    } finally {
      state = {
        ...state,
        running: false,
        current: "",
        stopReason: state.stopReason || (books.length ? "跑完了" : "没有缺封面的书")
      };
      emit();
    }
  }

  return {
    start(backfill: boolean) {
      if (!state.running) {
        void run(!!backfill).catch((e) => {
          const reason = options.formatError
            ? options.formatError(e)
            : (e instanceof Error ? e.message : String(e));
          state = { ...state, running: false, current: "", stopReason: reason };
          emit();
        });
      }
      return { ...state };
    },
    stop() {
      stopWant = true;
      return { ...state };
    },
    getState() {
      return { ...state };
    }
  };
}
