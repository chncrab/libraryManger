import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { NAS_API_PATH, NAS_API_VERSION } from "../shared/nas";
import { formatReleaseVersion, parseReleaseVersion } from "../shared/version";
import type { ServerVersionStatus } from "../shared/updates";
import type { NasActivity, NasAppearance, NasConnection, NasProfile, NasProfilePatch, NasResult, NasStatus, NasSyncDirection, NasSyncResult } from "../shared/nas";
import { hasNasLocalCopy, lastReadingSync, type SyncOutcome } from "./nasSync";
import { SyncError } from "./services/syncSnapshot";
import { NAS_READ_COMMANDS, type NasEvent } from "../shared/nasCommands";
import { disableNasResume, nasLoginPassword, readNasLogin, rememberNasLogin, rememberNasNickname, savedNasAccounts } from "./nasCredentials";
import { makePollSchedule, nasPollInterval } from "./pollSchedule";
import { retryOperation } from "./retryOperation";
import { cacheNasLogin, cacheScope, cachedNasLogin, clearNasCache, NAS_CACHE_LIMIT, nasCacheBytes,
  readNasCache, readNasConfirmation, readNasCoverBytes, writeNasCache, writeNasConfirmation, writeNasCoverBytes } from "./nasDiskCache";

type Revisions = { generation?: number; catalogGeneration?: number; instance?: string };
type PendingCommand = { replay: () => Promise<void>; cancel: () => void };

type FailureCode = Extract<NasResult<unknown>, { ok: false }>["code"];

class NasFailure extends Error {
  constructor(readonly code: FailureCode, message: string) {
    super(message);
  }
}

type CachedCover = { bytes: Uint8Array<ArrayBuffer>; type: string; version: string; etag?: string; checkedAt: number };
type TableWriteHistory = { last: string; bases: string[] };
type NasSession = {
  origin: string;
  token: string;
  controller: AbortController;
  details: NasConnection;
  window: WebContents;
  books: Map<string, string>;
  tableWrites: Map<string, TableWriteHistory>;
  online: boolean;
  reconnecting: boolean;
  syncing: boolean;
  synced: boolean;
  covering: boolean;
  needsRefresh: boolean;
  coverBytes: number;
  covers: Map<string, CachedCover>;
  coverRequests: Map<string, Promise<CachedCover | undefined>>;
  coverEpoch: number;
  validateCoversAfter: number;
  poller?: ReturnType<typeof makePollSchedule>;
  stopWatchingWindow?: () => void;
  syncGeneration?: number;
  observedGeneration?: number;
  revisions: Revisions;
  activity: NasActivity;
  pending: Set<PendingCommand>;
  writing: number;
  cacheEpoch: number;
  resume?: () => string;
};
let session: NasSession | undefined;
let connecting: AbortController | undefined;
let selected = false;
let restoring: Promise<string> | undefined;
let rendererUnsaved = false;
const EVENT_NAMES = new Set(["library:reviews-changed", "reviews:saveState", "cats:changed", "backup:changed", "covers:batchProgress"]);
const CACHEABLE_COMMANDS = new Set([
  "books:list", "books:get", "books:facets", "books:countries", "series:avg", "series:list", "series:books", "series:review",
  "reviews:list", "reviews:read", "reviews:search", "reviews:fileName", "reviews:dirInfo", "read:timeline", "read:stats",
  "series:readingOrder", "read:history", "read:recommendations", "read:annual", "read:home", "read:analytics", "read:analyticsDetails", "authors:works",
  "notes:list", "notes:get", "notes:byReview", "notes:forBook", "notes:forReading",
  "data:info", "cats:tree", "fields:list", "views:list", "covers:thumb", "covers:detail", "covers:queue", "covers:batchState"
]);

export const nasSelected = () => selected;
export const nasConnection = () => session?.details || null;
export const nasOnline = () => session?.online === true;
export function validateRestoredNas(): void {
  if (session?.resume) void session.poller?.trigger();
}
export const nasSyncInProgress = () => session?.syncing === true;
export const nasHasUnsaved = () => rendererUnsaved || (!!session && (session.writing > 0 || session.pending.size > 0));

function privateHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "::1") return true;
  if (isIP(host) === 6) return /^f[cd]/i.test(host);
  if (isIP(host) !== 4) return false;
  const [first, second] = host.split(".").map(Number);
  return first === 127 || first === 10 || (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31);
}

function originOf(value: unknown): string {
  if (typeof value === "string" && value.length <= 512) {
    let url: URL | undefined;
    try {
      const input = value.trim();
      const lan = /^(?:localhost|\[[\da-f:]+\]|\d{1,3}(?:\.\d{1,3}){3}):\d+$/i.test(input);
      url = new URL(lan ? "http://" + input : input);
    } catch {
      // The message below also covers omitted schemes.
    }
    if (url && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) {
      if (url.protocol === "https:") return url.origin;
      if (url.protocol === "http:" && privateHost(url.hostname) && !app.isPackaged && process.env.BOOKLIB_NAS_DEV_HTTP === "1") {
        return url.origin;
      }
      throw new NasFailure("request", "请使用 HTTPS 地址。测试用本机或内网 HTTP 需要开启开发配置。");
    }
  }
  throw new NasFailure("request", "请输入服务地址，例如 https://books.example.com");
}

function fetchNas(origin: string, pathname: string, options: RequestInit = {}, signal?: AbortSignal, deadline = 8_000): Promise<Response> {
  const timeout = AbortSignal.timeout(deadline);
  return fetch(origin + pathname, {
    ...options,
    redirect: "error",
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout
  });
}

async function jsonResponse<T>(response: Response): Promise<T> {
  if (response.status === 401) throw new NasFailure("auth", "登录已失效，请重新登录");
  if (response.status === 429) throw new NasFailure("request", "请求过多，请稍后重试");
  if (response.status === 404) throw new NasFailure("request", "未找到书库服务或请求的内容");
  if (!response.ok) {
    const fallback = "书库未能处理请求，请重试";
    let message = fallback;
    if (response.headers.get("content-type")?.startsWith("application/json")) {
      const body = (await response.text()).slice(0, 400);
      try {
        const error = JSON.parse(body).error;
        if (typeof error === "string") message = error.slice(0, 180);
      } catch { /* 非书库错误使用统一提示 */ }
    }
    throw new NasFailure("request", message);
  }
  if (!response.headers.get("content-type")?.startsWith("application/json") || !response.body) {
    throw new NasFailure("version", "此地址未返回藏书库 API 数据");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 20 * 1024 * 1024) {
        await reader.cancel();
        throw new NasFailure("request", "书库返回的数据过大，请缩小查询范围");
      }
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
  } finally {
    reader.releaseLock();
  }
}

async function checkVersion(origin: string, signal?: AbortSignal): Promise<{ version: number; serverVersion?: string }> {
  const response = await fetchNas(origin, NAS_API_PATH, {}, signal);
  unavailable(response);
  if (response.status === 404) throw new NasFailure("version", "服务端不支持 v1 接口");
  const status = await jsonResponse<{ version?: number; serverVersion?: unknown }>(response);
  if (status?.version !== NAS_API_VERSION) {
    throw new NasFailure("version", "服务端版本与当前 Windows 客户端不兼容");
  }
  const release = parseReleaseVersion(status.serverVersion);
  return {
    version: NAS_API_VERSION,
    serverVersion: release ? formatReleaseVersion(release) : undefined
  };
}

export async function readNasServerVersion(): Promise<ServerVersionStatus> {
  const current = session;
  if (!current) return { state: "disconnected" };
  try {
    const { serverVersion } = await checkVersion(current.origin, current.controller.signal);
    if (session === current) {
      return serverVersion ? { state: "available", version: serverVersion } : { state: "unreported" };
    }
  } catch {
    if (session === current) return { state: "unreachable" };
  }
  return { state: session ? "unreachable" : "disconnected" };
}

function resetSession(cancelConnection = true): typeof session {
  if (cancelConnection) {
    connecting?.abort();
    connecting = undefined;
  }
  const previous = session;
  session = undefined;
  previous?.poller?.stop();
  previous?.stopWatchingWindow?.();
  previous?.controller.abort();
  for (const command of previous?.pending || []) command.cancel();
  previous?.covers.clear();
  return previous;
}

function expire(current: NonNullable<typeof session>): void {
  if (session !== current) return;
  try { disableNasResume(); } catch { /* The revoked session is still discarded. */ }
  clearNasCache(cacheScope(current.details));
  resetSession();
  if (!current.window.isDestroyed()) current.window.send("nas:expired");
}

function emit(current: NonNullable<typeof session>, events: NasEvent[] = []): void {
  if (current !== session || current.window.isDestroyed() || !Array.isArray(events)) return;
  for (const event of events) {
    if (event && EVENT_NAMES.has(event.type) && Array.isArray(event.args)) {
      if (event.type === "covers:batchProgress") updateCoverActivity(current, event.args[0]);
      current.window.send(event.type, ...event.args);
    }
  }
}

function sendStatus(current: NonNullable<typeof session>): void {
  if (current !== session || current.window.isDestroyed()) return;
  const status: NasStatus = current.syncing ? "syncing"
    : !current.online ? (current.reconnecting ? "connecting" : "offline")
    : current.synced ? "synced" : "connected";
  current.window.send("nas:status", status);
}

function activity(current: NasSession, patch: NasActivity): void {
  Object.assign(current.activity, patch);
  if (current === session && !current.window.isDestroyed()) current.window.send("nas:activity", current.activity);
}

function updateCoverActivity(current: NasSession, value: unknown): void {
  if (!value || typeof value !== "object" || !("running" in value) || typeof value.running !== "boolean") return;
  if (current.covering !== value.running) {
    current.covering = value.running;
    current.poller?.reschedule();
  }
}

function offline(current: NasSession): void {
  current.online = false;
  current.synced = false;
  current.needsRefresh = true;
}

function checkReadAccess(current: NasSession, response: Response): void {
  if (response.status === 401 || response.status === 403) {
    void response.body?.cancel().catch(() => undefined);
    expire(current);
    throw new NasFailure("auth", "当前 NAS 登录或浏览权限已失效，请重新登录");
  }
}

function confirmed(current: NasSession, refreshed = false): void {
  const checkedAt = Date.now();
  activity(current, { confirmedAt: checkedAt, ...(refreshed ? { refreshedAt: checkedAt } : {}) });
  writeNasConfirmation(cacheScope(current.details), checkedAt);
}

function browseCache<T>(current: NasSession, key: string): T {
  const entry = readNasCache<{ value: T }>(cacheScope(current.details), key);
  if (entry && Object.hasOwn(entry, "value")) return entry.value;
  throw new NasFailure("connection", "此内容尚无可用缓存，联网后可查看");
}

function browseKey(name: string, args: unknown[]): string {
  return JSON.stringify([name, args], (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : value);
}

function unavailable(response: Response): void {
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("NAS temporarily unavailable");
  }
}

function refreshNas(current: NasSession): Promise<void> | undefined {
  if (current !== session) return;
  current.validateCoversAfter = Date.now();
  current.needsRefresh = true;
  return current.poller?.trigger();
}

function poll(current: NasSession): void {
  const browser = BrowserWindow.fromWebContents(current.window);
  const interval = () => nasPollInterval(current.syncing || current.covering || current.writing > 0,
    !!browser && !browser.isDestroyed() && browser.isFocused() && browser.isVisible() && !browser.isMinimized());
  current.poller = makePollSchedule(async () => {
    if (current !== session) return true;
    if (!current.online) {
      current.reconnecting = true;
      sendStatus(current);
    }
    try {
      if (current.resume) {
        if (connecting) return false;
        const { username } = current.details;
        let authenticated: Awaited<ReturnType<typeof authenticateNas>>;
        try {
          authenticated = await authenticateNas(current.origin, username, current.resume(), current.controller.signal);
        } catch (error) {
          if (error instanceof NasFailure && (error.code === "auth" || error.code === "version")) expire(current);
          return false;
        }
        if (current !== session || connecting) return false;
        const oldScope = cacheScope(current.details);
        current.token = authenticated.token;
        current.details = authenticated.details;
        current.revisions = authenticated.revisions;
        current.resume = undefined;
        current.cacheEpoch++;
        current.coverEpoch++;
        current.covers.clear();
        current.coverBytes = 0;
        if (oldScope !== cacheScope(current.details)) {
          clearNasCache(oldScope);
          current.tableWrites.clear();
        }
        cacheNasLogin(current.details);
        current.window.send("nas:connection", current.details);
      }
      const response = await fetchNas(current.origin, NAS_API_PATH + "/events", {
        headers: { authorization: "Bearer " + current.token }
      }, current.controller.signal);
      checkReadAccess(current, response);
      const data = await jsonResponse<{ events: NasEvent[] } & Revisions>(response);
      if (current !== session || current.window.isDestroyed()) return true;
      emit(current, data.events);
      const previous = current.revisions;
      const instanceChanged = data.instance !== previous.instance;
      if (instanceChanged) {
        current.validateCoversAfter = Date.now();
        current.tableWrites.clear();
      }
      const changed = instanceChanged || data.catalogGeneration !== previous.catalogGeneration ||
        data.generation !== previous.generation;
      current.revisions = { instance: data.instance, catalogGeneration: data.catalogGeneration, generation: data.generation };
      if (typeof data.generation === "number") {
        current.observedGeneration = data.generation;
        if (current.syncGeneration !== undefined && current.observedGeneration > current.syncGeneration) current.synced = false;
      }
      current.online = true;
      for (const command of current.pending) {
        await command.replay();
        if (current !== session) return true;
        if (!current.online) return false;
      }
      if (current.needsRefresh || changed) {
        current.cacheEpoch++;
        current.needsRefresh = false;
        current.books.clear();
        current.window.send("nas:refreshRequired");
        confirmed(current, true);
      }
      return true;
    } catch {
      offline(current);
      return false;
    } finally {
      current.reconnecting = false;
      sendStatus(current);
    }
  }, interval);
  const focus = () => { void current.poller?.trigger(); };
  const reschedule = () => current.poller?.reschedule();
  browser?.on("focus", focus);
  browser?.on("blur", reschedule).on("minimize", reschedule).on("restore", reschedule)
    .on("hide", reschedule).on("show", reschedule);
  current.stopWatchingWindow = () => {
    if (!browser || browser.isDestroyed()) return;
    browser.removeListener("focus", focus).removeListener("blur", reschedule).removeListener("minimize", reschedule)
      .removeListener("restore", reschedule).removeListener("hide", reschedule).removeListener("show", reschedule);
  };
}

async function revoke(previous: typeof session): Promise<void> {
  if (!previous?.token) return;
  try {
    await fetchNas(previous.origin, NAS_API_PATH + "/session", {
      method: "DELETE",
      headers: { authorization: "Bearer " + previous.token }
    }, undefined, 2_500);
  } catch {
    // When a server is offline, it expires the session on its own.
  }
}

export function disconnectNas(): Promise<void> {
  disableNasResume();
  const previous = resetSession();
  selected = false;
  return revoke(previous);
}

export function suspendNas(): Promise<void> {
  return revoke(resetSession());
}

function savedPassword(address: string, username: string): string {
  const saved = readNasLogin(address, username);
  if (!saved) {
    throw new NasFailure("request", "请输入有效的账号和密码");
  }
  try {
    return nasLoginPassword(saved);
  } catch {
    throw new NasFailure("auth", "无法读取保存的密码，请重新输入密码");
  }
}

async function authenticateNas(origin: string, username: string, password: string, signal: AbortSignal) {
  const { serverVersion } = await checkVersion(origin, signal);
  const response = await fetchNas(origin, NAS_API_PATH + "/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password })
  }, signal);
  if (response.status === 401 || response.status === 403) throw new NasFailure("auth", "账号或密码错误，请重新输入密码");
  unavailable(response);
  const data = await jsonResponse<{ token?: string; library?: Pick<NasConnection, "id" | "name" | "readOnly" | "layout"> } &
    Pick<NasConnection, "profile" | "grants" | "admin" | "owner" | "appearance"> & Revisions>(response);
  if (data?.library?.readOnly !== false || typeof data.library.name !== "string" ||
      typeof data.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(data.token)) {
    throw new NasFailure("version", "服务端未返回有效的读写书库会话");
  }
  if (signal.aborted) throw new NasFailure("connection", "连接已取消");
  const details: NasConnection = { ...data.library, address: origin, username, serverVersion,
    profile: data.profile, grants: data.grants, admin: data.admin, owner: data.owner, appearance: data.appearance };
  details.lastSyncedAt = lastReadingSync(details);
  return { details, token: data.token,
    revisions: { instance: data.instance, catalogGeneration: data.catalogGeneration, generation: data.generation } };
}

function makeSession(window: WebContents, details: NasConnection, controller: AbortController, token: string,
  revisions: Revisions): NasSession {
  return { origin: details.address, token, controller, details, window, books: new Map(), tableWrites: new Map(),
    online: !!token, reconnecting: false, syncing: false, synced: false,
    covering: false, needsRefresh: !token, covers: new Map(), coverRequests: new Map(), coverBytes: 0, revisions,
    activity: { confirmedAt: readNasConfirmation(cacheScope(details)) },
    pending: new Set(), writing: 0, cacheEpoch: 0, coverEpoch: 0, validateCoversAfter: 0 };
}

async function connectNas(window: WebContents, origin: string, username: string, password: string): Promise<NasConnection> {
  connecting?.abort();
  const controller = new AbortController();
  connecting = controller;
  try {
    const { details, token, revisions } = await authenticateNas(origin, username, password, controller.signal);
    void revoke(resetSession(false));
    session = makeSession(window, details, controller, token, revisions);
    cacheNasLogin(details);
    confirmed(session);
    selected = true;
    poll(session);
    return details;
  } finally {
    if (connecting === controller) connecting = undefined;
  }
}

export function restoreNasOnStartup(window: WebContents, started: () => void): Promise<string> {
  if (restoring) return restoring;
  const saved = readNasLogin();
  if (!saved?.resume || session) return Promise.resolve("");
  restoring = (async () => {
    started();
    try {
      const origin = originOf(saved.address);
      const password = savedPassword(origin, saved.username);
      const cached = cachedNasLogin(origin, saved.username);
      if (cached) {
        const current = session = makeSession(window, cached, new AbortController(), "", {});
        current.resume = () => savedPassword(origin, saved.username);
        selected = true;
        poll(current);
        return "";
      }
      await connectNas(window, origin, saved.username, password);
      return "";
    } catch (error) {
      if (error instanceof NasFailure && ["auth", "version"].includes(error.code)) {
        try { disableNasResume(); } catch { /* Login will still require credentials. */ }
      }
      const reason = error instanceof NasFailure ? error.message : "请检查服务和网络后重试";
      return "无法自动连接 NAS。" + reason;
    }
  })().finally(() => { restoring = undefined; });
  return restoring;
}

const bookVersion = (book: unknown): string => createHash("sha256").update(JSON.stringify(book)).digest("base64url");

function rememberBooks(current: NonNullable<typeof session>, value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) rememberBooks(current, item);
  } else if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    if (typeof item.id === "string" && typeof item.coverV === "string" && Array.isArray(item.authors)) {
      current.books.set(item.id, bookVersion(value));
      if (current.books.size > 6000) current.books.delete(current.books.keys().next().value || "");
    } else {
      if (item.rows) rememberBooks(current, item.rows);
      if (item.book) rememberBooks(current, item.book);
    }
  }
}

const SERIAL_BOOK_WRITES = /^books:(update|delete|setRating|setRead)$/;
const pendingBookCommands = new Map<string, Promise<unknown>>();

export function callNasCommand<T = unknown>(name: string, args: unknown[] = [], expectedBook?: unknown, tableEdit = false): Promise<T> {
  const id = typeof args[0] === "string" ? args[0] : "";
  if (!id || !SERIAL_BOOK_WRITES.test(name)) return sendNasCommand(name, args);
  const current = session;
  const expected = expectedBook ? bookVersion(expectedBook) : undefined;
  const key = (current?.token || "") + ":" + id;
  const previous = pendingBookCommands.get(key);
  const task = (previous?.catch(() => undefined) || Promise.resolve()).then(async () => {
    if (current !== session) throw new NasFailure("connection", "NAS 书库已切换");
    if (!current || !tableEdit || name !== "books:update" || !expected) return sendNasCommand<T>(name, args, expected);

    // A second cell may open before the first cell's save refreshes the row.
    // Advance only through versions acknowledged for this session's table writes.
    const history = current.tableWrites.get(id);
    const continues = history && (history.last === expected || history.bases.includes(expected));
    const version = continues ? history.last : expected;
    try {
      const saved = await sendNasCommand<T>(name, args, version);
      current.tableWrites.delete(id);
      if (saved && typeof saved === "object" && "id" in saved && saved.id === id) {
        const bases = continues ? [...history.bases] : [];
        if (!bases.includes(version)) bases.push(version);
        current.tableWrites.set(id, { last: bookVersion(saved), bases: bases.slice(-32) });
        if (current.tableWrites.size > 256) current.tableWrites.delete(current.tableWrites.keys().next().value!);
      }
      return saved;
    } catch (error) {
      current.tableWrites.delete(id);
      throw error;
    }
  });
  pendingBookCommands.set(key, task);
  void task.finally(() => {
    if (pendingBookCommands.get(key) === task) pendingBookCommands.delete(key);
  }).catch(() => undefined);
  return task;
}

function waitForCommand<T>(current: NasSession, send: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      clearTimeout(timeout);
      current.pending.delete(command);
    };
    const command: PendingCommand = {
      async replay() {
        try {
          const result = await send();
          finish();
          resolve(result);
        } catch (error) {
          if (!(error instanceof NasFailure) && current === session) {
            offline(current);
            return;
          }
          finish();
          reject(error);
        }
      },
      cancel() {
        finish();
        reject(new NasFailure("connection", "未能确认 NAS 是否已保存，请核对服务器上的记录"));
      }
    };
    const timeout = setTimeout(command.cancel, 120_000);
    timeout.unref();
    current.pending.add(command);
    activity(current, { save: "pending", error: undefined });
    void current.poller?.trigger();
  });
}

async function sendNasCommand<T = unknown>(name: string, args: unknown[], expectedVersion?: string): Promise<T> {
  const current = session;
  if (!current) throw new NasFailure("auth", "请重新登录 NAS");
  const id = typeof args[0] === "string" ? args[0] : "";
  const versioned = !!id && SERIAL_BOOK_WRITES.test(name);
  const write = !NAS_READ_COMMANDS.has(name);
  const cacheKey = CACHEABLE_COMMANDS.has(name) ? browseKey(name, args) : undefined;
  const scope = cacheScope(current.details);
  const cacheEpoch = current.cacheEpoch;
  const tracksSave = write && !name.startsWith("files:") && name !== "reviews:flush" &&
    (name !== "reviews:stage" || args[3] === true);
  if (!write && !current.online) {
    if (cacheKey) return browseCache<T>(current, cacheKey);
    throw new NasFailure("connection", "请连接 NAS 后查看此内容");
  }
  if (write && (!current.online || current.pending.size)) {
    throw new NasFailure("connection", "NAS 暂停写入，请恢复连接并确认在途保存后重试");
  }
  if (versioned && !expectedVersion && !current.books.has(id)) await callNasCommand("books:get", [id]);
  if (current !== session || (write && (!current.online || current.pending.size))) {
    throw new NasFailure("connection", "NAS 连接已变化，请核对后重试");
  }
  const body = JSON.stringify({
    name,
    args: args.map((arg) => arg ?? null),
    key: write ? randomUUID() : undefined,
    bookVersion: versioned ? expectedVersion ?? current.books.get(id) : undefined
  });
  const send = async () => {
    if (current !== session || current.controller.signal.aborted) throw new NasFailure("connection", "NAS 书库已切换");
    const response = await fetchNas(current.origin, NAS_API_PATH + "/commands", {
      method: "POST",
      headers: { authorization: "Bearer " + current.token, "content-type": "application/json" },
      body
    }, current.controller.signal, 90_000);
    if (cacheKey) checkReadAccess(current, response);
    else if (response.status === 401) expire(current);
    unavailable(response);
    return jsonResponse<{ value?: T; events: NasEvent[] }>(response);
  };
  if (write) {
    current.writing++;
    current.poller?.reschedule();
    if (tracksSave) activity(current, { save: "saving", error: undefined });
  }
  try {
    let data;
    try {
      data = await retryOperation(send, (error) => !(error instanceof NasFailure) && current === session &&
        !(error instanceof Error && error.name === "TimeoutError"));
    } catch (error) {
      if (error instanceof NasFailure || !write || current !== session) throw error;
      offline(current);
      sendStatus(current);
      data = await waitForCommand(current, send);
    }
    if (current !== session) throw new NasFailure("connection", "NAS 书库已切换");
    if (cacheKey && current.cacheEpoch === cacheEpoch && data.value !== undefined) {
      writeNasCache(scope, cacheKey, { value: data.value });
    }
    if (versioned || name === "covers:upload" || name === "covers:reset" || name === "covers:apply" ||
        name === "covers:setDefaultEdition" || name === "covers:fetchEdition") current.books.delete(id);
    if (name === "backup:restore") {
      current.books.clear();
      current.tableWrites.clear();
    }
    if (!NAS_READ_COMMANDS.has(name) && !/^(files:|reviews:flush)/.test(name)) current.synced = false;
    rememberBooks(current, data.value);
    if (/^covers:batch(?:Start|Stop|State)$/.test(name)) updateCoverActivity(current, data.value);
    emit(current, data.events);
    if (tracksSave) {
      const value = data.value as { ok?: boolean; msg?: string } | false | null;
      if (value === null || value === false || value?.ok === false) {
        activity(current, { save: "error", error: (value && value.msg) || "操作未保存" });
      } else activity(current, { save: "saved", error: undefined });
    }
    sendStatus(current);
    return data.value as T;
  } catch (error) {
    const message = error instanceof NasFailure ? error.message : "连接 NAS 失败，请检查服务后重试";
    if (!(error instanceof NasFailure)) {
      const failure = error as { name?: string; cause?: { code?: string } };
      console.warn("[nas] 请求失败", name, failure.name, failure.cause?.code || "");
      offline(current);
      sendStatus(current);
      if (cacheKey && current === session) return browseCache<T>(current, cacheKey);
    }
    if (session === current && !current.window.isDestroyed()) current.window.send("nas:notice", message);
    if (write) activity(current, { save: "error", error: message });
    throw new NasFailure(error instanceof NasFailure ? error.code : "connection", message);
  } finally {
    if (write) {
      current.writing--;
      current.poller?.reschedule();
    }
  }
}

function readPath(operation: string, value: unknown): string {
  switch (operation) {
    case "metadata":
    case "timeline":
    case "stats":
      return "/" + operation;
    case "books":
    case "series": {
      const query = new URLSearchParams();
      if (value && typeof value === "object") {
        const args = value as Record<string, unknown>;
        for (const key of ["q", "media", "category", "view", "limit", "offset"]) {
          const part = args[key];
          if (typeof part === "number") query.set(key, String(part));
          if (typeof part === "string") query.set(key, part.slice(0, 256));
        }
      }
      return "/" + operation + "?" + query.toString();
    }
    case "reviews":
      return "/reviews?" + new URLSearchParams({ q: typeof value === "string" ? value.slice(0, 256) : "" });
    case "book":
      if (typeof value === "string" && value.length <= 256 && value && value !== "." && value !== "..") {
        return "/books/" + encodeURIComponent(value);
      }
      break;
    case "seriesDetail":
      if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return "/series/" + value;
      break;
    case "review":
      if (value && typeof value === "object" && "kind" in value && "id" in value &&
          typeof value.kind === "string" && /^(book|series|draft|orphan)$/.test(value.kind) &&
          typeof value.id === "number" && Number.isSafeInteger(value.id) && value.id > 0) {
        return "/reviews/" + value.kind + "/" + value.id;
      }
      break;
  }
  throw new NasFailure("request", "书库请求无效");
}

export function registerNasIpc(ownsWindow: (event: IpcMainInvokeEvent) => boolean,
  synchronize: (account: NasConnection, direction: NasSyncDirection) => Promise<SyncOutcome>,
  openOffline: (account: NasConnection) => Promise<void>): void {
  function allow(event: IpcMainInvokeEvent): boolean {
    return ownsWindow(event) && event.senderFrame?.parent === null;
  }

  async function result<T>(event: IpcMainInvokeEvent, run: () => Promise<T>): Promise<NasResult<T>> {
    if (!allow(event)) return { ok: false, code: "request", message: "窗口无法连接书库" };
    try {
      return { ok: true, value: await run() };
    } catch (error) {
      if (error instanceof NasFailure) return { ok: false, code: error.code, message: error.message };
      if (error instanceof SyncError) return { ok: false, code: "request", message: error.message };
      return { ok: false, code: "connection", message: "连接书库失败，请检查地址和网络后重试" };
    }
  }

  ipcMain.handle("nas:probe", (event, address: unknown) =>
    result(event, () => checkVersion(originOf(address)))
  );
  ipcMain.handle("nas:login", (event, address: unknown, username: unknown, password: unknown) =>
    result<NasConnection>(event, async () => {
      const origin = originOf(address);
      if (session?.syncing) throw new NasFailure("request", "请等待同步完成再切换账号");
      if (typeof username !== "string" || !username || username.length > 100 ||
          typeof password !== "string" || password.length > 512) {
        throw new NasFailure("request", "请输入有效的账号和密码");
      }
      const secret = password || savedPassword(origin, username);
      const connection = await connectNas(event.sender, origin, username, secret);
      try {
        rememberNasLogin(origin, username, secret, connection.profile?.nickname);
      } catch {
        try { disableNasResume(); } catch { /* 存储暂时不可写 */ }
        return { ...connection, notice: "已连接 NAS。无法保存加密密码，下次请手动登录。" };
      }
      return connection;
    })
  );
  ipcMain.handle("nas:logout", async (event) => {
    if (session?.syncing) throw new Error("请等待同步完成再退出账号");
    if (allow(event)) await disconnectNas();
  });
  ipcMain.handle("nas:current", (event) => allow(event) && session
    ? { ...session.details, offline: !session.online, confirmedAt: session.activity.confirmedAt } : null);
  ipcMain.handle("nas:refresh", async (event) => {
    if (allow(event) && session) await refreshNas(session);
  });
  ipcMain.handle("nas:cacheInfo", (event) => result(event, async () => {
    const current = session;
    if (!current) throw new NasFailure("auth", "请先登录 NAS");
    return { bytes: nasCacheBytes(cacheScope(current.details)), limit: NAS_CACHE_LIMIT, confirmedAt: current.activity.confirmedAt };
  }));
  ipcMain.handle("nas:clearCache", (event) => result(event, async () => {
    const current = session;
    if (!current) throw new NasFailure("auth", "请先登录 NAS");
    current.cacheEpoch++;
    if (!clearNasCache(cacheScope(current.details))) throw new NasFailure("request", "无法清理缓存，请稍后重试");
    current.coverEpoch++;
    current.covers.clear();
    current.coverBytes = 0;
    return true as const;
  }));
  ipcMain.on("nas:unsaved", (event, value: unknown) => {
    if (ownsWindow(event) && event.senderFrame?.parent === null) rendererUnsaved = value === true;
  });
  ipcMain.handle("nas:hasLegacyCopy", (event) => !!(allow(event) && session && hasNasLocalCopy(session.details)));
  ipcMain.handle("nas:savedLogin", (event) => {
    const saved = allow(event) && readNasLogin();
    return saved ? { address: saved.address, username: saved.username } : null;
  });
  ipcMain.handle("nas:savedAccounts", (event) => allow(event) ? savedNasAccounts() : []);
  ipcMain.handle("nas:sync", (event, direction: unknown) => result<NasSyncResult>(event, async () => {
    const current = session;
    if (!current) throw new NasFailure("auth", "请先登录 NAS");
    if (direction !== "auto" && direction !== "push" && direction !== "pull") throw new SyncError("请选择同步方向");
    if (current.syncing) throw new SyncError("正在同步，请稍候");
    if (!current.online || current.pending.size) throw new SyncError("请恢复 NAS 连接并确认在途保存后再同步");
    current.syncing = true;
    current.poller?.reschedule();
    sendStatus(current);
    try {
      const { generation, ...value } = await synchronize(current.details, direction);
      current.syncGeneration = generation;
      current.synced = value.synced && (generation === undefined || (current.observedGeneration ?? 0) <= generation);
      if (value.changedNas) {
        current.books.clear();
        current.tableWrites.clear();
      }
      if (value.syncedAt) current.details.lastSyncedAt = value.syncedAt;
      return value;
    } catch (error) {
      current.synced = false;
      if (error instanceof NasFailure || error instanceof SyncError) throw error;
      throw new SyncError("同步未完成。" + (error instanceof Error ? error.message : "请重试"));
    } finally {
      current.syncing = false;
      current.poller?.reschedule();
      sendStatus(current);
    }
  }));
  ipcMain.handle("nas:changePassword", (event, old: unknown, next: unknown) => result(event, async () => {
    const current = session;
    if (!current) throw new NasFailure("auth", "请先登录 NAS");
    if (current.syncing) throw new NasFailure("request", "请等待同步完成再修改密码");
    if (typeof old !== "string" || old.length > 512 || typeof next !== "string" || next.length < 12 || next.length > 512) {
      throw new NasFailure("request", "新密码须为 12 至 512 个字符");
    }
    await nasSessionRequest<{ ok: true }>("/account/password", { current: old, next });
    if (session !== current) return {};
    try { rememberNasLogin(current.origin, current.details.username, next, current.details.profile?.nickname); }
    catch {
      try { disableNasResume(); } catch { /* 加密存储不可写 */ }
      return { notice: "密码已修改。本机未能更新保存的密码，请在下次登录时输入新密码。" };
    }
    return {};
  }));
  async function loadProfile(patch?: NasProfilePatch): Promise<NasProfile> {
    const current = session;
    if (!current) throw new NasFailure("auth", "请先登录 NAS");
    const profile = await nasSessionRequest<NasProfile>("/account/profile", patch);
    const changed = profile.nickname !== current.details.profile?.nickname;
    current.details.profile = profile;
    try { if (changed) rememberNasNickname(current.origin, current.details.username, profile.nickname); }
    catch { /* Existing saved login can still reconnect. */ }
    return profile;
  }
  ipcMain.handle("nas:getProfile", (event) => result(event, () => loadProfile()));
  ipcMain.handle("nas:updateProfile", (event, patch: NasProfilePatch) => result(event, () => {
    if (!patch || typeof patch !== "object" || (typeof patch.avatar === "string" && patch.avatar.length > 640 * 1024)) {
      throw new NasFailure("request", "请选择小于 480 KB 的头像图片");
    }
    return loadProfile(patch);
  }));
  ipcMain.handle("nas:saveAppearance", (event, appearance: NasAppearance) => result(event, async () => {
    const current = session;
    if (!current) throw new NasFailure("auth", "请先登录 NAS");
    const saved = await nasSessionRequest<{ ok: true }>("/account/appearance", appearance);
    current.details.appearance = appearance;
    return saved;
  }));
  ipcMain.handle("nas:openOffline", (event) => result(event, async (): Promise<true> => {
    const current = session;
    if (!current || current.syncing || current.pending.size || !hasNasLocalCopy(current.details)) {
      throw new NasFailure("request", "没有可打开的本地副本，或尚有操作待确认");
    }
    await openOffline(current.details);
    if (session !== current) throw new NasFailure("connection", "NAS 账号已切换");
    await disconnectNas();
    return true;
  }));
  ipcMain.handle("nas:read", (event, operation: string, args: unknown) => result(event, async () => {
    const current = session;
    if (!current) throw new NasFailure("auth", "登录已失效，请重新登录");
    const route = readPath(operation, args);
    const key = "read:" + route;
    if (!current.online) return browseCache(current, key);
    const cacheEpoch = current.cacheEpoch;
    try {
      const response = await fetchNas(current.origin, NAS_API_PATH + route, {
        headers: { authorization: "Bearer " + current.token }
      }, current.controller.signal);
      checkReadAccess(current, response);
      unavailable(response);
      const value = await jsonResponse(response);
      if (session !== current) throw new NasFailure("connection", "NAS 书库已切换");
      if (current.cacheEpoch === cacheEpoch) writeNasCache(cacheScope(current.details), key, { value });
      return value;
    } catch (error) {
      if (error instanceof NasFailure || session !== current) throw error;
      offline(current);
      sendStatus(current);
      return browseCache(current, key);
    }
  }));
}

export async function nasSessionRequest<T>(pathname: string, data?: unknown): Promise<T> {
  const current = session;
  if (!current) throw new NasFailure("auth", "请先登录 NAS");
  if (!current.online || (data !== undefined && current.pending.size)) {
    throw new NasFailure("connection", "请恢复 NAS 连接后重试");
  }
  try {
    const response = await fetchNas(current.origin, NAS_API_PATH + pathname, {
      method: data === undefined ? "GET" : "POST",
      headers: { authorization: "Bearer " + current.token, "content-type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data)
    }, current.controller.signal, 90_000);
    if (response.status === 401) expire(current);
    const value = await jsonResponse<T>(response);
    if (session !== current) throw new NasFailure("connection", "NAS 书库已切换");
    return value;
  } catch (error) {
    if (error instanceof NasFailure) throw error;
    offline(current);
    throw new NasFailure("connection", "连接 NAS 失败，请检查服务后重试");
  } finally { sendStatus(current); }
}

const COVER_CACHE_LIMIT = 64 * 1024 * 1024;
const COVER_BACKGROUND_LIMIT = 4;

function rememberCover(current: NasSession, id: string, cover: CachedCover): void {
  const previous = current.covers.get(id);
  if (previous) {
    current.coverBytes -= previous.bytes.byteLength;
    current.covers.delete(id);
  }
  current.covers.set(id, cover);
  current.coverBytes += cover.bytes.byteLength;
  for (const [oldId, item] of current.covers) {
    if (current.coverBytes <= COVER_CACHE_LIMIT) break;
    current.covers.delete(oldId);
    current.coverBytes -= item.bytes.byteLength;
  }
}

function coverResponse(cover: CachedCover): Response {
  return new Response(cover.bytes, {
    headers: {
      "content-type": cover.type, "content-length": String(cover.bytes.byteLength),
      "cache-control": "no-store", "x-content-type-options": "nosniff"
    }
  });
}

async function loadCover(current: NasSession, id: string, version: string, cached?: CachedCover): Promise<CachedCover | undefined> {
  const response = await fetchNas(current.origin, NAS_API_PATH + "/assets/" + id, {
    headers: { authorization: "Bearer " + current.token, ...(cached?.etag ? { "if-none-match": cached.etag } : {}) }
  }, current.controller.signal);
  checkReadAccess(current, response);
  unavailable(response);
  if (response.status === 304 && cached) return { ...cached, version, checkedAt: Date.now() };
  const type = response.headers.get("content-type");
  const size = Number(response.headers.get("content-length"));
  if (!response.ok || !response.body || !type || !/^image\/(png|jpeg|gif|webp|bmp)$/.test(type) ||
      !Number.isSafeInteger(size) || size < 1 || size > 12 * 1024 * 1024) {
    if (response.body) void response.body.cancel().catch(() => undefined);
    return;
  }
  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (offset + chunk.value.byteLength > size) {
        await reader.cancel();
        return;
      }
      bytes.set(chunk.value, offset);
      offset += chunk.value.byteLength;
    }
  } finally { reader.releaseLock(); }
  if (offset !== size) return;
  return { bytes, type, version, etag: response.headers.get("etag") || undefined, checkedAt: Date.now() };
}

function coverFromDisk(scope: string, id: string): CachedCover | undefined {
  const file = readNasCoverBytes(scope, id);
  if (!file) return;
  const cut = file.indexOf(10);
  if (cut < 0 || cut > 2048 || cut === file.length - 1) return;
  try {
    const { type, etag, version, checkedAt } = JSON.parse(file.subarray(0, cut).toString("utf8"));
    if (!/^image\/(png|jpeg|gif|webp|bmp)$/.test(type) || typeof version !== "string") return;
    return { bytes: new Uint8Array(file.subarray(cut + 1)), type, version,
      etag: typeof etag === "string" && /^[\x20-\x7e]{1,512}$/.test(etag) ? etag : undefined,
      checkedAt: Number.isFinite(checkedAt) && checkedAt <= Date.now() ? checkedAt : 0 };
  } catch {
    return;
  }
}

export async function fetchNasCover(id: string, version = "", retry = false): Promise<Response> {
  const current = session;
  if (!current || !/^[A-Za-z0-9_-]{1,340}$/.test(id)) return new Response(null, { status: 404 });
  const scope = cacheScope(current.details);
  const cached = current.covers.get(id) ?? coverFromDisk(scope, id);
  const matching = cached && (!version || cached.version === version) ? cached : undefined;
  if (matching) rememberCover(current, id, matching);
  if (!current.online) return matching ? coverResponse(matching) : new Response(null, { status: 404 });

  const deadline = Math.max(current.validateCoversAfter, Date.now() - (version && version !== "0" ? 5 * 60_000 : 15_000));
  if (!retry && matching && (matching.checkedAt >= deadline || current.coverRequests.size >= COVER_BACKGROUND_LIMIT)) {
    return coverResponse(matching);
  }
  const epoch = current.coverEpoch;
  const key = `${epoch}:${id}:${version}`;
  let request = current.coverRequests.get(key);
  if (!request) {
    request = loadCover(current, id, version, cached).then((cover) => {
      if (cover && current === session && current.coverEpoch === epoch) {
        rememberCover(current, id, cover);
        if (cover.bytes !== cached?.bytes || cover.version !== cached.version) {
          const header = Buffer.from(JSON.stringify({ type: cover.type, version, etag: cover.etag, checkedAt: cover.checkedAt }) + "\n");
          writeNasCoverBytes(scope, id, Buffer.concat([header, cover.bytes]));
        }
      }
      return cover;
    }).finally(() => current.coverRequests.delete(key));
    current.coverRequests.set(key, request);
  }
  if (!retry && matching) {
    void request.catch(() => undefined);
    return coverResponse(matching);
  }
  try {
    const cover = await request;
    return cover && current === session && current.coverEpoch === epoch
      ? coverResponse(cover) : new Response(null, { status: 404 });
  } catch {
    return matching && current === session && current.coverEpoch === epoch
      ? coverResponse(matching) : new Response(null, { status: 502 });
  }
}
