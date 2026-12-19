import { createHash, randomBytes, randomUUID } from "node:crypto";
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
import { databaseStamp } from "./databaseStamp";
import { readIndexedReview } from "../../desktop/electron/services/reviewFileEdits";
import { listReviews } from "../../desktop/electron/services/reviewService";
import { prepareReviewIndex } from "../../desktop/electron/services/reviewStartup";
import { listSeries, oneSeries, seriesBooks } from "../../desktop/electron/services/seriesService";
import { readViews } from "../../desktop/electron/services/viewService";
import { installSkinUpload, listInstalledSkins, uninstallSkin } from "../../desktop/electron/services/skinService";
import { NAS_API_PATH, NAS_API_VERSION } from "../../desktop/shared/nas";
import type { BookQuery, ReviewRow, SeriesQuery } from "../../desktop/shared/types";
import { bookAssets, openAsset, withCover } from "./assets";
import { seedDemo } from "./demo";
import { createCommandService } from "./commands";
import { clearAccountActivity } from "../../desktop/electron/services/activity";
import { CommandError as RequestError } from "./requestError";
import { accountGrants, AVATAR_LIMIT, openAccounts, type LibrarySetup } from "./accounts";
import { BODY_LIMIT, bodyJson, credentials, json, SESSION_TTL } from "./http";
import { createWebAccounts } from "./webAccounts";
import { recoverLibrarySync } from "../../desktop/electron/services/syncSnapshot";
import { listReading, parseReadingRecords, putReading, readingRevision } from "./reading";
import type { NasProfilePatch } from "../../desktop/shared/nas";

const COMMAND_LIMIT = 82 * 1024 * 1024;
const LOGIN_WINDOW = 60 * 1000;
const { version: serverVersion } = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../package.json"), "utf8")) as { version: string };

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
  const password = process.env.BOOKLIB_SETUP_CODE || process.env.BOOKLIB_PASSWORD || "";
  const port = number(process.env.BOOKLIB_PORT || "8080", 1, 65535);
  const name = (process.env.BOOKLIB_NAME || (demo ? "演示书库" : "藏书库")).slice(0, 100);
  const { paths, existing } = openPaths(process.env.BOOKLIB_DATA || "/data", demo);
  const readingStamp = (db: ReturnType<typeof openLibraryDb>, accountId: string): string =>
    createHash("sha256").update(databaseStamp(db) + ":" + accountId).digest("hex");
  const configRoot = path.resolve(process.env.BOOKLIB_CONFIG || paths.root);
  for (const dir of [configRoot, path.join(configRoot, ".accounts")]) {
    if (fs.existsSync(dir) && !fs.lstatSync(dir).isDirectory()) throw new Error("配置目录需要使用真实目录");
  }
  const accounts = await openAccounts(paths.root, configRoot, username, password);
  type Account = ReturnType<typeof accounts.owner>;
  async function openContext() {
    const db = openLibraryDb(paths.dbFile);
    try {
      recoverLibrarySync(db, paths);
      const demoSeeded = path.join(paths.root, ".booklib-demo-seeded");
      if (demo && !fs.existsSync(demoSeeded)) {
        seedDemo(db, paths);
        fs.writeFileSync(demoSeeded, "booklib demo initialized\n", { flag: "wx" });
      }
      await prepareReviewIndex(db, paths, existing, "server");
      readViews(db);
      return createCommandService(db, paths, configRoot);
    } catch (error) { db.close(); throw error; }
  }
  const service = await openContext();
  const activeLibrary = () => ({ name: accounts.owner().setup?.name || name, layout: accounts.owner().setup?.layout ?? "grid" });
  const ready = () => !!accounts.owner().setup;
  const sessions = new Map<string, {
    accountId: string; expiry: number;
    commands: ReturnType<typeof service.createSession>;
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
    if (!ready()) throw new RequestError(428, "请先在浏览器完成服务器首次设置");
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
  }
  function revokeDesktop(accountId: string, except?: string): void {
    for (const [key, session] of sessions) {
      if (session.accountId === accountId && key !== except) closeSession(key);
    }
  }
  const web = createWebAccounts(accounts, authenticate, async (accountId, removed) => {
    revokeDesktop(accountId);
    if (removed) await service.mutate((db) => {
      for (const table of ["nas_reading", "reading_entries", "reading_wishes", "author_wishes", "author_picks"]) {
        db.prepare(`DELETE FROM ${table} WHERE account_id = ?`).run(accountId);
      }
      clearAccountActivity(db, accountId);
    });
  }, {
    info() {
      if (ready()) return null;
      const owner = accounts.owner();
      const db = service.database();
      const books = db.prepare("SELECT COUNT(*) AS count FROM books WHERE deleted_at IS NULL").get() as { count: number };
      const readings = db.prepare("SELECT COUNT(*) AS count FROM nas_reading WHERE account_id = ?").get(owner.id) as { count: number };
      return { upgrade: !owner.bootstrap, username: owner.bootstrap ? "" : owner.username,
        nickname: owner.bootstrap ? "" : owner.nickname, library: name, books: books.count, readings: readings.count };
    },
    preview(req) {
      return authenticateRequest(req, "setup-preview", 8, async () => {
        if (ready()) throw new RequestError(409, "首次设置已完成");
        const body = await bodyJson(req) as { current?: unknown } | null;
        const owner = accounts.owner();
        if (typeof body?.current !== "string" || body.current.length > 512 || !(await accounts.authenticate(owner.username, body.current))) {
          throw new RequestError(403, owner.bootstrap ? "首次设置码错误" : "原管理员密码错误");
        }
        const covers = service.database().prepare("SELECT cover_file FROM books WHERE deleted_at IS NULL AND cover_file <> '' LIMIT 8")
          .pluck().all() as string[];
        for (const file of covers) {
          const asset = openAsset(paths.coverDir, Buffer.from(file).toString("base64url"));
          if (asset && asset.bytes.length <= 384 * 1024) return `data:${asset.type};base64,${asset.bytes.toString("base64")}`;
        }
        return null;
      });
    },
    async complete(req) {
      await authenticateRequest(req, "setup", 6, async () => {
        const value = await bodyJson(req) as { current?: unknown; username?: unknown; nickname?: unknown; password?: unknown;
          library?: unknown; layout?: unknown } | null;
        if (typeof value?.current !== "string" || value.current.length > 512 || typeof value.username !== "string" ||
            typeof value.nickname !== "string" || typeof value.password !== "string" || typeof value.library !== "string" ||
            (value.layout !== "grid" && value.layout !== "table") || !value.library.trim()) {
          throw new RequestError(400, "请填写完整的初始化设置");
        }
        const settings: LibrarySetup = { name: text(value.library.trim(), 100), layout: value.layout };
        await accounts.initialize(value.current, value.username, value.nickname, value.password, settings);
      });
    }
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
        presetExcludeCategories: preset?.excludeCategories,
        presetQuickFacets: preset?.quickFacets,
        presetQuickFacetJoins: preset?.quickFacetJoins,
        presetAdvanced: preset?.advanced,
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
    if (method === "GET" && route === NAS_API_PATH) {
      return json(res, 200, { version: NAS_API_VERSION, serverVersion });
    }
    if (method === "POST" && route === NAS_API_PATH + "/session") {
      const account = await authenticate(req);
      if (!accounts.isCurrent(account)) throw new RequestError(401, "账号已变化，请重新登录");
      if (sessions.size >= 128) throw new RequestError(429, "会话过多，请退出其他会话后重试");
      const token = randomBytes(32).toString("base64url");
      sessions.set(hash(token).toString("hex"), {
        accountId: account.id, expiry: Date.now() + SESSION_TTL,
        commands: service.createSession({ accountId: account.id, grants: accountGrants(account), admin: account.role === "admin" })
      });
      return json(res, 200, { token, library: { id: accounts.libraryId(account), ...activeLibrary(), readOnly: false },
        profile: accounts.profile(account), grants: accountGrants(account), admin: account.role === "admin",
        owner: account.id === accounts.owner().id, appearance: account.appearance, ...service.revisions(account.id) });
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
    if (route === NAS_API_PATH + "/account/profile" && (method === "GET" || method === "POST")) {
      if (method === "GET") return json(res, 200, accounts.profile(accounts.get(peer.accountId)!));
      const patch = await bodyJson(req, AVATAR_LIMIT + BODY_LIMIT) as NasProfilePatch;
      if (!sessions.has(session)) throw new RequestError(401, "请登录书库");
      return json(res, 200, accounts.updateProfile(peer.accountId, patch));
    }
    if (route === NAS_API_PATH + "/account/appearance" && method === "POST") {
      const value = await bodyJson(req);
      if (!sessions.has(session)) throw new RequestError(401, "请登录书库");
      accounts.saveAppearance(peer.accountId, value);
      return json(res, 200, { ok: true });
    }
    if (route === NAS_API_PATH + "/skins" && method === "GET") {
      return json(res, 200, { ...listInstalledSkins(configRoot), dir: "/config/skins" });
    }
    if ((route === NAS_API_PATH + "/skins" || route === NAS_API_PATH + "/skins/remove") && method === "POST") {
      if (accounts.get(peer.accountId)?.role !== "admin") throw new RequestError(403, "只有管理员可以管理 NAS 皮肤包");
      const value = await bodyJson(req, route.endsWith("/remove") ? BODY_LIMIT : 6 * 1024 * 1024) as
        { id?: string; files?: unknown; overwrite?: boolean } | null;
      if (!sessions.has(session)) throw new RequestError(401, "请登录书库");
      if (route.endsWith("/remove")) return json(res, 200, uninstallSkin(configRoot, typeof value?.id === "string" ? value.id : ""));
      return json(res, 200, installSkinUpload(configRoot, value?.files, value?.overwrite === true));
    }
    if (method === "POST" && route === NAS_API_PATH + "/commands") {
      const body = await bodyJson(req, COMMAND_LIMIT);
      if (!sessions.has(session)) throw new RequestError(401, "请登录书库");
      return json(res, 200, await peer.commands.call(body));
    }
    if (route === NAS_API_PATH + "/reading" && (method === "GET" || method === "POST")) {
      if (method === "GET") {
        const db = service.database();
        const stamp = readingStamp(db, peer.accountId);
        const generation = service.readingGeneration(peer.accountId);
        if (url.searchParams.get("ifStamp") === stamp) return json(res, 200, { unchanged: true, stamp, generation });
        const records = listReading(db, peer.accountId);
        const bookIds = db.prepare("SELECT id FROM books").pluck().all();
        return json(res, 200, { records, bookIds, revision: readingRevision(records), stamp, generation });
      }
      const value = await bodyJson(req, 12 * 1024 * 1024) as { expected?: unknown; expectedStamp?: unknown; records?: unknown } | null;
      const changes = parseReadingRecords(value?.records);
      const { records, stamp } = await service.mutate((db) => {
        const account = accounts.get(peer.accountId);
        if (!sessions.has(session) || !account) throw new RequestError(401, "请登录书库");
        if (!accountGrants(account).reading) throw new RequestError(403, "当前账号没有修改阅读记录的权限");
        if (value?.expectedStamp !== undefined && value.expectedStamp !== readingStamp(db, account.id)) {
          throw new RequestError(409, "NAS 阅读记录或书目已变化，请重新同步");
        }
        const previous = listReading(db, account.id);
        if (value?.expected !== readingRevision(previous)) throw new RequestError(409, "NAS 阅读记录已变化，请重新同步");
        const available = db.prepare("SELECT 1 FROM books WHERE id = ?");
        if (changes.some(({ bookId }) => !available.get(bookId))) throw new RequestError(409, "同步包含 NAS 上不存在的书目");
        const dir = path.join(paths.backupDir, "reading", account.id);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(path.join(dir, Date.now() + "-" + randomUUID() + ".json"), JSON.stringify(previous), { flag: "wx", mode: 0o600 });
        db.prepare("DELETE FROM nas_reading WHERE account_id = ?").run(account.id);
        for (const record of changes) putReading(db, account.id, record);
        return { records: listReading(db, account.id), stamp: readingStamp(db, account.id) };
      }, peer.accountId);
      return json(res, 200, { records, revision: readingRevision(records), stamp, generation: service.readingGeneration(peer.accountId) });
    }
    if (method === "GET" && route === NAS_API_PATH + "/events") {
      return json(res, 200, { events: peer.commands.events(), ...service.revisions(peer.accountId) });
    }
    if (method !== "GET") throw new RequestError(405, "请通过书库命令接口提交修改");
    const parts = route.slice(NAS_API_PATH.length + 1).split("/").map(decodeURIComponent);
    const [resource, id, kindId] = parts;
    if (parts.length === 2 && resource === "assets" && id) {
      const asset = openAsset(paths.coverDir, id, req.headers["if-none-match"]);
      if (!asset) missing();
      const headers = { etag: asset.etag, "cache-control": "private, no-cache" };
      if ("unchanged" in asset) {
        res.writeHead(304, headers).end();
      } else {
        res.writeHead(200, { ...headers, "content-type": asset.type, "content-length": asset.bytes.length }).end(asset.bytes);
      }
      return;
    }
    const db = peer.commands.readDb();
    const fields = listFields(db);
    if (parts.length === 1) {
      switch (resource) {
        case "library": return json(res, 200, { ...activeLibrary(), readOnly: false });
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
    void service.autoBackup().catch(() => console.error("自动备份失败"));
  };
  const backupTimer = setInterval(autoBackup, 24 * 60 * 60 * 1000);
  backupTimer.unref();
  server.listen(port, "0.0.0.0", () => {
    console.log("书库服务已就绪，容器端口 " + port);
    autoBackup();
  });
  async function shutdown(): Promise<void> {
    try { await service.shutdown(); service.database().close(); }
    catch { process.exitCode = 1; }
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
