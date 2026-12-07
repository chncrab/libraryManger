import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { openLibraryDb } from "../../desktop/electron/db";
import { facets, getBook, listBooks } from "../../desktop/electron/services/bookService";
import { categoryTree } from "../../desktop/electron/services/categoryService";
import { listFields } from "../../desktop/electron/services/fieldService";
import { attachedReview, searchReviewText } from "../../desktop/electron/services/libraryReads";
import { ensureStructure, pathsOf } from "../../desktop/electron/services/libraryService";
import { readStats, readTimeline } from "../../desktop/electron/services/readService";
import { readIndexedReview } from "../../desktop/electron/services/reviewFileEdits";
import { listReviews } from "../../desktop/electron/services/reviewService";
import { prepareReviewIndex } from "../../desktop/electron/services/reviewStartup";
import { listSeries, oneSeries, seriesBooks } from "../../desktop/electron/services/seriesService";
import { readViews } from "../../desktop/electron/services/viewService";
import { NAS_API_PATH, NAS_API_VERSION } from "../../desktop/shared/nas";
import type { BookQuery, ReviewRow, SeriesQuery } from "../../desktop/shared/types";
import { bookAssets, openAsset, withCover } from "./assets";
import { seedDemo } from "./demo";
import { createCommandService } from "./commands";
import { CommandError as RequestError } from "./requestError";
import { openAccounts } from "./accounts";
import { BODY_LIMIT, bodyJson, credentials, json, SESSION_TTL } from "./http";
import { createWebAccounts } from "./webAccounts";
import { createSyncService } from "./sync";
import { captureSync, recoverLibrarySync, SYNC_CHUNK } from "../../desktop/electron/services/syncSnapshot";

const COMMAND_LIMIT = 82 * 1024 * 1024;
const LOGIN_WINDOW = 60 * 1000;

function missing(): never {
  throw new RequestError(404, "找不到请求的资源");
}

function number(raw: string, min: number, max: number): number {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RequestError(400, "数字参数无效");
  }
  return value;
}

function text(value: string, limit = 256): string {
  if (value.length > limit || /[\u0000-\u001f]/.test(value)) {
    throw new RequestError(400, "文字参数无效");
  }
  return value;
}

function hash(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function openPaths(root: string, demo: boolean) {
  const candidate = pathsOf(root);
  const marker = path.join(candidate.root, ".booklib-demo");
  const existing = fs.existsSync(candidate.dbFile);
  if (existing && !fs.lstatSync(candidate.dbFile).isFile()) {
    throw new Error("资料库的 library.db 必须是普通文件");
  }
  if (demo) {
    if (existing && !fs.existsSync(marker)) {
      throw new Error("演示模式只能打开已初始化的演示卷");
    }
    fs.mkdirSync(candidate.root, { recursive: true });
    if (!fs.existsSync(marker)) {
      // Write the marker before creating the SQLite file so a startup can be retried.
      if (fs.readdirSync(candidate.root).length > 0) throw new Error("演示模式需要空的数据目录");
      fs.writeFileSync(marker, "booklib demo\n", { flag: "wx" });
    }
  } else if (!existing) {
    throw new Error("BOOKLIB_DATA 中没有 library.db");
  }
  for (const dir of [candidate.root, candidate.coverDir, candidate.reviewDir, candidate.backupDir]) {
    if (fs.existsSync(dir) && !fs.lstatSync(dir).isDirectory()) {
      throw new Error("书库数据目录需要使用真实目录");
    }
  }
  return { paths: ensureStructure(root, !existing), existing };
}

const reviewKinds: readonly ReviewRow["kind"][] = ["book", "series", "draft", "orphan"];

async function start(): Promise<void> {
  const demo = process.env.BOOKLIB_DEMO === "1";
  const username = process.env.BOOKLIB_USERNAME || "booklib";
  const password = process.env.BOOKLIB_PASSWORD || "";
  if (password.length < 12 || password.length > 512) {
    throw new Error("BOOKLIB_PASSWORD 必须为 12 至 512 个字符");
  }
  const port = number(process.env.BOOKLIB_PORT || "8080", 1, 65535);
  const name = (process.env.BOOKLIB_NAME || (demo ? "演示书库" : "藏书库")).slice(0, 100);
  const { paths, existing } = openPaths(process.env.BOOKLIB_DATA || "/data", demo);
  const accounts = await openAccounts(paths.root, username, password);
  type Account = ReturnType<typeof accounts.owner>;
  async function openContext(library: typeof paths, libraryName: string, existed: boolean, seed = false, newAccount = false) {
    const db = openLibraryDb(library.dbFile);
    try {
      recoverLibrarySync(db, library);
      const demoSeeded = path.join(library.root, ".booklib-demo-seeded");
      if (seed && !fs.existsSync(demoSeeded)) {
        seedDemo(db, library);
        fs.writeFileSync(demoSeeded, "booklib demo initialized\n", { flag: "wx" });
      }
      await prepareReviewIndex(db, library, existed, "server");
      readViews(db);
      const initial = path.join(library.backupDir, ".sync-pristine");
      if (newAccount && !existed) fs.writeFileSync(initial, captureSync(db, library).hash, { flag: "wx", mode: 0o600 });
      const service = createCommandService(db, library);
      return { name: libraryName, paths: library, service, sync: createSyncService(library, service, fs.existsSync(initial) ? fs.readFileSync(initial, "utf8") : "") };
    } catch (error) { db.close(); throw error; }
  }
  type Context = Awaited<ReturnType<typeof openContext>>;
  const contexts = new Map<string, Promise<Context>>();
  contexts.set(accounts.owner().id, Promise.resolve(await openContext(paths, name, existing, demo)));
  function contextFor(account: Account): Promise<Context> {
    const opened = contexts.get(account.id);
    if (opened) return opened;
    const root = accounts.root(account);
    const existed = fs.existsSync(pathsOf(root).dbFile);
    const pending = openContext(ensureStructure(root), account.username + "的书库", existed, false, true);
    contexts.set(account.id, pending);
    void pending.catch(() => contexts.delete(account.id));
    return pending;
  }
  const sessions = new Map<string, {
    accountId: string; context: Context; expiry: number;
    commands: ReturnType<Context["service"]["createSession"]>;
  }>();
  const attempts = new Map<string, { count: number; until: number }>();
  let pendingAuthentication = 0;
  async function authenticateRequest<T>(req: IncomingMessage, purpose: string, limit: number, run: () => Promise<T>) {
    const key = purpose + ":" + (req.socket.remoteAddress || "unknown");
    const now = Date.now();
    const previous = attempts.get(key);
    const attempt = previous && previous.until > now ? previous : { count: 0, until: now + LOGIN_WINDOW };
    if (attempt.count >= limit || (!previous && attempts.size >= 1024) || pendingAuthentication >= 16) {
      throw new RequestError(429, "尝试次数过多，请稍后再试");
    }
    attempt.count++;
    attempts.set(key, attempt);
    pendingAuthentication++;
    try { return await run(); }
    finally { pendingAuthentication--; }
  }
  async function authenticate(req: IncomingMessage): Promise<Account> {
    const account = await authenticateRequest(req, "login", 12, async () => {
      const supplied = await credentials(req);
      return accounts.authenticate(supplied.username, supplied.password);
    });
    if (!account) throw new RequestError(401, "账号或密码错误，或账号已停用");
    attempts.delete("login:" + (req.socket.remoteAddress || "unknown"));
    return account;
  }
  function closeSession(key: string): void {
    const session = sessions.get(key);
    if (!session) return;
    sessions.delete(key);
    try { session.commands.close(); }
    catch { console.error("退出会话时保存书评失败"); }
    try { session.context.sync.closeSession(key); }
    catch { console.error("退出会话时清理同步任务失败"); }
  }
  function revokeDesktop(accountId: string, except?: string): void {
    for (const [key, session] of sessions) {
      if (session.accountId === accountId && key !== except) closeSession(key);
    }
  }
  const registrationOpen = () => process.env.BOOKLIB_REGISTRATION !== "0";
  const web = createWebAccounts(accounts, authenticate, registrationOpen, (accountId, removed) => {
    revokeDesktop(accountId);
    if (!removed) return;
    const context = contexts.get(accountId);
    contexts.delete(accountId);
    void context?.then(closeContext).catch(() => console.error("关闭已删除账号的书库失败"));
  });
  const maintenance = setInterval(() => {
    const now = Date.now();
    for (const [key, session] of sessions) {
      if (session.expiry <= now) closeSession(key);
    }
    web.prune();
    for (const [key, attempt] of attempts) if (attempt.until <= now) attempts.delete(key);
  }, LOGIN_WINDOW);
  maintenance.unref();

  function catalogQuery(url: URL, db: ReturnType<typeof openLibraryDb>): { query: BookQuery & SeriesQuery; offset: number; limit: number } {
    const get = (key: string) => url.searchParams.get(key) || "";
    const presetId = text(get("view"));
    const preset = presetId ? readViews(db).views.find((view) => view.id === presetId)?.filter : undefined;
    if (presetId && !preset) missing();
    const media = text(get("media"));
    const category = text(get("category"));
    return {
      query: {
        q: text(get("q")).trim(),
        media: preset?.media || media,
        categories: category ? [category] : [],
        presetQ: preset?.keywords.join(" "),
        presetCategories: preset?.categories,
        presetRead: preset?.read
      },
      offset: number(get("offset") || "0", 0, Number.MAX_SAFE_INTEGER),
      limit: number(get("limit") || "48", 1, 120)
    };
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url || "/", "http://booklib.invalid");
    const route = url.pathname;
    const method = req.method;
    if (method === "GET" && route === "/healthz") {
      return json(res, 200, { status: "ok" });
    }
    if (await web.handle(req, res, route)) return;
    if (method === "POST" && route === "/register") {
      if (!registrationOpen()) throw new RequestError(403, "当前服务未开放注册");
      await authenticateRequest(req, "register", 6, async () => {
        const supplied = await credentials(req);
        await accounts.register(supplied.username.trim(), supplied.password);
      });
      return json(res, 201, { ok: true });
    }
    if (method === "GET" && route === NAS_API_PATH) {
      return json(res, 200, { version: NAS_API_VERSION });
    }
    if (method === "POST" && route === NAS_API_PATH + "/session") {
      const account = await authenticate(req);
      const context = await contextFor(account);
      if (!accounts.isCurrent(account)) throw new RequestError(401, "账号已变化，请重新登录");
      if (sessions.size >= 128) throw new RequestError(429, "会话过多，请退出其他会话后重试");
      const token = randomBytes(32).toString("base64url");
      sessions.set(hash(token).toString("hex"), {
        accountId: account.id, context, expiry: Date.now() + SESSION_TTL,
        commands: context.service.createSession(account.id === accounts.owner().id)
      });
      return json(res, 200, { token, library: { id: accounts.libraryId(account), name: context.name, readOnly: false } });
    }
    if (!route.startsWith(NAS_API_PATH + "/")) missing();
    const header = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || "");
    const session = header && hash(header[1]).toString("hex");
    const peer = session ? sessions.get(session) : undefined;
    if (!session || !peer || peer.expiry <= Date.now()) {
      throw new RequestError(401, "请登录书库");
    }
    if (method === "DELETE" && route === NAS_API_PATH + "/session") {
      closeSession(session);
      res.writeHead(204).end();
      return;
    }
    if (method === "POST" && route === NAS_API_PATH + "/account/password") {
      await authenticateRequest(req, "password:" + peer.accountId, 8, async () => {
        const value = await bodyJson(req, BODY_LIMIT) as { current?: unknown; next?: unknown } | null;
        if (typeof value?.current !== "string" || typeof value.next !== "string" || value.current.length > 512) {
          throw new RequestError(400, "密码格式无效");
        }
        if (!sessions.has(session)) throw new RequestError(401, "请登录书库");
        await accounts.changePassword(peer.accountId, value.current, value.next);
        revokeDesktop(peer.accountId, session);
        web.revoke(peer.accountId);
      });
      return json(res, 200, { ok: true });
    }
    if (method === "POST" && route === NAS_API_PATH + "/commands") {
      const body = await bodyJson(req, COMMAND_LIMIT);
      if (!sessions.has(session)) throw new RequestError(401, "请登录书库");
      return json(res, 200, await peer.commands.call(body));
    }
    if (method === "POST" && route.startsWith(NAS_API_PATH + "/sync/")) {
      const body = await bodyJson(req, Math.ceil(SYNC_CHUNK / 3) * 4 + BODY_LIMIT);
      if (!sessions.has(session)) throw new RequestError(401, "请登录书库");
      return json(res, 200, await peer.context.sync.request(session, route.slice((NAS_API_PATH + "/sync/").length), body));
    }
    if (method === "GET" && route === NAS_API_PATH + "/events") {
      return json(res, 200, { events: peer.commands.events(), generation: peer.context.service.revision() });
    }
    if (method !== "GET") throw new RequestError(405, "请通过书库命令接口提交修改");
    const parts = route.slice(NAS_API_PATH.length + 1).split("/").map(decodeURIComponent);
    const [resource, id, kindId] = parts;
    const { service, paths, name } = peer.context;
    const db = service.database();
    const fields = listFields(db);
    if (parts.length === 1) {
      switch (resource) {
        case "library": return json(res, 200, { name, readOnly: false });
        case "metadata": return json(res, 200, { categories: categoryTree(db), facets: facets(db), fields, views: readViews(db) });
        case "books": {
          const { query, offset, limit } = catalogQuery(url, db);
          const result = listBooks(db, { ...query, offset, limit });
          return json(res, 200, { total: result.total, rows: result.rows.map((book) => bookAssets(book, fields)) });
        }
        case "series": {
          const { query, offset, limit } = catalogQuery(url, db);
          const series = listSeries(db, { ...query, includeAuthor: true });
          return json(res, 200, { total: series.length, rows: series.slice(offset, offset + limit).map(withCover) });
        }
        case "reviews": {
          const query = text(url.searchParams.get("q") || "").trim();
          const list = listReviews(db);
          const matched = new Set(searchReviewText(db, paths.reviewDir, query, list));
          const needle = query.toLowerCase();
          const rows = query ? list.filter((row) =>
            matched.has(row.kind + ":" + row.id) ||
            [row.title, row.author, row.seriesLabel].some((value) => value?.toLowerCase().includes(needle))
          ) : list;
          return json(res, 200, rows.map((row) => ({ ...row, md: "" })));
        }
        case "timeline": return json(res, 200, readTimeline(db).map(withCover));
        case "stats": return json(res, 200, readStats(db));
      }
    }
    if (parts.length === 2 && id) {
      switch (resource) {
        case "books": {
          const book = getBook(db, text(id));
          if (!book) missing();
          return json(res, 200, { book: bookAssets(book, fields), review: attachedReview(db, paths.reviewDir, { bookId: id }) });
        }
        case "series": {
          const seriesId = number(id, 1, Number.MAX_SAFE_INTEGER);
          if (!oneSeries(db, seriesId)) missing();
          return json(res, 200, {
            books: seriesBooks(db, seriesId).map((book) => bookAssets(book, fields)),
            review: attachedReview(db, paths.reviewDir, { seriesId })
          });
        }
        case "assets": {
          const asset = openAsset(paths.coverDir, id);
          if (!asset) missing();
          res.writeHead(200, { "content-type": asset.type, "content-length": asset.bytes.length }).end(asset.bytes);
          return;
        }
      }
    }
    if (parts.length === 3 && resource === "reviews" && reviewKinds.includes(id as ReviewRow["kind"])) {
      const review = readIndexedReview(db, paths.reviewDir, id, number(kindId, 1, Number.MAX_SAFE_INTEGER));
      if (!review) missing();
      return json(res, 200, review);
    }
    missing();
  }

  const server = createServer({ requestTimeout: 15_000, maxHeaderSize: 8192 }, (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    void route(req, res).catch((error: unknown) => {
      if (error instanceof RequestError) return json(res, error.status, { error: error.message });
      if (error instanceof URIError) return json(res, 400, { error: "地址格式无效" });
      console.error("书库请求处理失败", error instanceof Error ? error.name : "UnknownError");
      return json(res, 500, { error: "书库请求处理失败" });
    });
  });
  server.once("error", (error) => {
    clearInterval(maintenance);
    void shutdown();
    console.error("书库服务无法监听端口", (error as NodeJS.ErrnoException).code);
    process.exitCode = 1;
  });
  const autoBackup = () => {
    for (const pending of contexts.values()) {
      void pending.then(({ service }) => service.autoBackup()).catch(() => console.error("自动备份失败"));
    }
  };
  const backupTimer = setInterval(autoBackup, 24 * 60 * 60 * 1000);
  backupTimer.unref();
  server.listen(port, "0.0.0.0", () => {
    console.log("书库服务已就绪，容器端口 " + port);
    autoBackup();
  });
  async function closeContext({ service, sync }: Context): Promise<void> {
    try { await service.shutdown(); }
    finally {
      try { sync.close(); }
      finally { service.database().close(); }
    }
  }
  async function shutdown(): Promise<void> {
    const results = await Promise.allSettled([...contexts.values()].map((pending) => pending.then(closeContext)));
    if (results.some((result) => result.status === "rejected")) process.exitCode = 1;
  }
  function stop(): void {
    clearInterval(maintenance);
    clearInterval(backupTimer);
    server.close(() => {
      void shutdown();
    });
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}

void start().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "书库启动失败");
  process.exitCode = 1;
});
