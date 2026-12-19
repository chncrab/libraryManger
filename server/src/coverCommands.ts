import type { DB } from "../../desktop/electron/db";
import type { LibraryPaths } from "../../desktop/electron/services/libraryService";
import {
  applyCandidate, batchFetchBookCovers, BlockedError, booksForCoverBatch, dequeue, detailOf, fetchEditionCover, GAP_MS,
  listQueue, search, type Http
} from "../../desktop/electron/services/coverFetch";
import type { CoverBatchState, CoverCandidate } from "../../desktop/shared/types";
import { imageMime } from "./assets";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function douban(url: string, headers: Record<string, string>, max: number) {
  for (let redirect = 0; redirect < 4; redirect++) {
    const target = new URL(url);
    const validHost = /^(?:book|www|search)\.douban\.com$/i.test(target.hostname) ||
      /^img\d*\.doubanio\.com$/i.test(target.hostname);
    if (target.protocol !== "https:" || !validHost || target.port || target.username || target.password) {
      throw new Error("图片来源不受支持");
    }
    const response = await fetch(target, { headers, redirect: "manual", signal: AbortSignal.timeout(14_000) });
    const location = response.headers.get("location");
    if (location && response.status >= 300 && response.status < 400) {
      if (response.body) await response.body.cancel();
      url = new URL(location, target).href;
      continue;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    if (response.body) {
      const reader = response.body.getReader();
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          if (size > max) {
            await reader.cancel();
            throw new Error("豆瓣返回的数据过大");
          }
          chunks.push(Buffer.from(part.value));
        }
      } finally { reader.releaseLock(); }
    }
    return { url: target.href, status: response.status, bytes: Buffer.concat(chunks), contentType: response.headers.get("content-type") || "" };
  }
  throw new Error("图片来源重定向过多");
}

function message(error: unknown): string {
  if (error instanceof BlockedError) return error.soft ? "豆瓣限制了搜索频率，请稍后再试" : "豆瓣拒绝了请求，请稍后再试";
  return error instanceof Error ? error.message : "封面请求失败";
}

export function coverCommands(D: () => DB, paths: LibraryPaths, notify: (channel: string, ...args: unknown[]) => void) {
  let state: CoverBatchState = { running: false, total: 0, done: 0, applied: 0, queued: 0, failed: 0, current: "", stopReason: "" };
  let stop = false;
  let lastHit = 0;
  const emit = () => notify("covers:batchProgress", { ...state });

  async function pace() {
    const at = Math.max(Date.now(), lastHit + GAP_MS);
    lastHit = at;
    if (at > Date.now()) await sleep(at - Date.now());
  }
  const http: Http = {
    async text(url, headers = {}) {
      await pace();
      const response = await douban(url, headers, 2 * 1024 * 1024);
      return { status: response.status, url: response.url, text: response.bytes.toString("utf8") };
    },
    async bytes(url, headers = {}) {
      await pace();
      return douban(url, headers, 12 * 1024 * 1024);
    }
  };
  async function apply(bookId: string, hit: CoverCandidate, backfill: boolean, editionId?: string) {
    try {
      return await applyCandidate(D(), http, bookId, hit, { coversDir: paths.coverDir, backfill: !!backfill, editionId: editionId || undefined });
    } catch (error) { return { ok: false, msg: message(error) }; }
  }
  async function batch(backfill: boolean) {
    const db = D();
    const books = booksForCoverBatch(db);
    stop = false;
    state = { running: true, total: books.length, done: 0, applied: 0, queued: 0, failed: 0, current: "", stopReason: "" };
    emit();
    try {
      for (const book of books) {
        if (stop || db !== D()) { state.stopReason = "手动停了"; break; }
        state.current = book.title;
        emit();
        try {
          const res = await batchFetchBookCovers(db, http, book, { coversDir: paths.coverDir, backfill });
          if (db !== D()) break;
          if (res.outcome === "applied") state.applied++;
          else if (res.outcome === "queued") state.queued++;
          else if (res.outcome === "failed") { state.failed++; state.queued++; }
        } catch (error) {
          state.failed++;
          if (error instanceof BlockedError) { state.stopReason = message(error) + "，剩下的没动"; state.done++; break; }
        }
        state.done++;
        emit();
      }
    } finally {
      state = { ...state, running: false, current: "", stopReason: state.stopReason || (books.length ? "跑完了" : "没有缺封面的书") };
      emit();
    }
  }

  return {
    "covers:search": async (q: string) => {
      try {
        const result = await search(D(), http, String(q || ""));
        return { ok: true, candidates: result.list, cached: result.cached };
      } catch (error) { return { ok: false, candidates: [], msg: message(error) }; }
    },
    "covers:detail": async (id: string) => {
      try { return await detailOf(D(), http, String(id || "")); } catch { return null; }
    },
    "covers:thumb": async (url: string) => {
      try {
        const response = await douban(url, { Referer: "https://book.douban.com/", "User-Agent": "Mozilla/5.0" }, 3 * 1024 * 1024);
        const type = imageMime(response.bytes);
        return response.status === 200 && type ? "data:" + type + ";base64," + response.bytes.toString("base64") : "";
      } catch { return ""; }
    },
    "covers:apply": apply,
    "covers:fetchEdition": async (bookId: string, editionId: string) => {
      try {
        return await fetchEditionCover(D(), http, String(bookId || ""), String(editionId || ""), paths.coverDir);
      } catch (error) { return { ok: false, msg: message(error) }; }
    },
    "covers:queue": () => listQueue(D()),
    "covers:queueAccept": async (bookId: string, backfill: boolean) => {
      const item = listQueue(D()).find((candidate) => candidate.bookId === bookId)?.candidate;
      if (!item) return { ok: false, msg: "队列里没有这一条" };
      const result = await apply(bookId, item, backfill);
      if (result.ok) dequeue(D(), bookId);
      return result;
    },
    "covers:queueSkip": (bookId: string) => { dequeue(D(), bookId); return { ok: true }; },
    "covers:batchStart": (backfill: boolean) => {
      if (!state.running) void batch(!!backfill).catch((error) => { state = { ...state, running: false, stopReason: message(error) }; emit(); });
      return { ...state };
    },
    "covers:batchStop": () => { stop = true; return { ...state }; },
    "covers:batchState": () => ({ ...state })
  };
}
