import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { DB } from "../../desktop/electron/db";
import { libraryCommands } from "../../desktop/electron/services/libraryCommands";
import { recordActivity } from "../../desktop/electron/services/activity";
import type { LibraryPaths } from "../../desktop/electron/services/libraryService";
import { ReviewRuntime } from "../../desktop/electron/services/reviewRuntime";
import { getBook } from "../../desktop/electron/services/bookService";
import { IsbnValidationError } from "../../desktop/electron/services/isbnStorage";
import { autoBackupWithReviews } from "../../desktop/electron/services/reviewBackup";
import type { BookPatch, BookRow } from "../../desktop/shared/types";
import type { NasGrants } from "../../desktop/shared/nas";
import { NAS_READ_COMMANDS, type NasEvent } from "../../desktop/shared/nasCommands";
import type { NewBookInput, NewBookResult, SeriesVolume } from "../../desktop/shared/bookCreation";
import { libraryFiles, serverBackupConfig } from "./files";
import { coverCommands } from "./coverCommands";
import { CommandError } from "./requestError";
import { checkReading, initReading, openReadingView, readingFields, updateReading, withBookReading } from "./reading";

const OUTBOX_LIMIT = 512;
const HISTORY_TTL = 24 * 60 * 60 * 1000;
const OWN_EVENTS = new Set(["reviews:saveState"]);
const EVENTS = new Set(["library:reviews-changed", "reviews:saveState", "cats:changed", "backup:changed", "covers:batchProgress"]);
const DB_WRITES = /^(books:(setRead|setRating|create|createDraft|update)|cats:(saveDraft|create|color|rename|parent|remove|move)|fields:(create|update|type|remove|restore|move|addOption|renameOption|removeOption)|settings:set|views:save|backup:setConfig|read:(applyEntries|startEntry|saveEntry|saveWish|deleteReread)|notes:(save|delete|setLinks|reassignReading)|authors:(saveWish|changeWish|savePick)|series:saveReadingOrder)$/;
const PERSONAL_READS = /^(books:(list|get|facets|fieldSuggestions)|series:(list|books|avg|review)|reviews:(list|read|search)|read:\w+|notes:(list|get|byReview|forBook|forReading)|authors:(works|list|profile))$/;
const PERSONAL_WRITES = /^(read:(applyEntries|startEntry|saveEntry|saveWish|deleteReread)|notes:(save|delete|setLinks|reassignReading)|authors:(saveWish|changeWish|savePick|setFavorite))$/;
const ADD_BOOKS = /^books:(create|createDraft|copy|copyMany)$/;
const COVER_BACKFILL_ARG: Record<string, number> = { "covers:apply": 2, "covers:queueAccept": 1, "covers:batchStart": 0 };
const REMOVE_BOOKS = /^books:(delete|restore)$/;

type Access = { accountId: string; admin: boolean; grants: NasGrants };

function checkedPatch(value: unknown): BookPatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CommandError(400, "书籍修改无效");
  return value as BookPatch;
}

function permitted(access: Access, input: CommandInput): boolean {
  if (access.admin) return true;
  const { name, args } = input;
  if (name === "books:trash" || name === "books:purge" || name === "books:restore") return false;
  if (name === "books:replay") return true;
  if (name === "authors:setFavorite") return true;
  if (/^authors:(updateProfile|setAvatar|clearAvatar|previewMerge|merge)$/.test(name)) return access.grants.metadata;
  if (name.startsWith("backup:") || name.startsWith("files:") || name.startsWith("settings:") && name !== "settings:get" ||
      name === "views:save" || name === "reviews:fillFront" || name === "reviews:stripFront") return false;
  if (NAS_READ_COMMANDS.has(name)) return true;
  if (PERSONAL_WRITES.test(name)) return access.grants.reading;
  if (/^(cats|fields):/.test(name)) return false;
  const backfill = COVER_BACKFILL_ARG[name];
  if (backfill !== undefined && args[backfill]) return false;
  if (ADD_BOOKS.test(name)) return access.grants.addBooks;
  if (REMOVE_BOOKS.test(name)) return access.grants.deleteBooks;
  if (name === "books:setRead" || name === "books:setRating") return access.grants.reading;
  if (name === "books:update") {
    const keys = Object.keys(checkedPatch(args[1]));
    return keys.every((key) => readingFields.has(key) ? access.grants.reading : access.grants.metadata);
  }
  return /^(cats|fields|reviews|covers|series):/.test(name) && access.grants.metadata;
}

type Command = (...args: never[]) => unknown;
type CommandInput = { name: string; args: unknown[]; key?: string; bookVersion?: string };
type Reply = { value: unknown; events: NasEvent[] };

export function bookVersion(book: BookRow): string {
  return createHash("sha256").update(JSON.stringify(book)).digest("base64url");
}

function validJson(value: unknown, depth = 0): boolean {
  if (depth > 16) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 10_000 && value.every((item) => validJson(item, depth + 1));
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).every(([key, item]) =>
    !["__proto__", "prototype", "constructor"].includes(key) && key.length <= 256 && validJson(item, depth + 1)
  );
}

function parseInput(raw: unknown): CommandInput {
  if (!raw || typeof raw !== "object") throw new CommandError(400, "书库请求无效");
  const { name, args, key, bookVersion: version } = raw as Partial<CommandInput>;
  if (typeof name !== "string" || !/^[a-z]+:[a-zA-Z]+$/.test(name) || !Array.isArray(args) ||
      args.length > 4 || !validJson(args) || (key !== undefined && !/^[a-f0-9-]{36}$/.test(key)) ||
      (version !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(version))) {
    throw new CommandError(400, "书库请求无效");
  }
  return { name, args, key, bookVersion: version };
}

export function createCommandService(initialDb: DB, paths: LibraryPaths, configRoot: string) {
  let currentDb = initialDb;
  let epoch = 0;
  const instance = randomUUID();
  let catalogGeneration = 0;
  const readingGenerations = new Map<string, number>();
  let restoring = false;
  const recoveryDir = path.join(paths.backupDir, "review-recovery");
  const peers = new Set<ReturnType<typeof createSession>>();
  const inFlight = new Map<string, { digest: string; promise: Promise<unknown> }>();
  let writeTail = Promise.resolve<unknown>(undefined);
  const D = () => {
    if (restoring) throw new CommandError(503, "正在恢复共享书库，请稍后刷新");
    return currentDb;
  };
  let lastPrune = Date.now();
  const readingGeneration = (id: string) => readingGenerations.get(id) || 0;
  const markReading = (id: string) => readingGenerations.set(id, readingGeneration(id) + 1);
  const revisions = (id: string) => ({ instance, catalogGeneration, generation: readingGeneration(id) });

  function initHistory(): void {
    initReading(D());
    D().exec(`CREATE TABLE IF NOT EXISTS nas_command_history (
      key TEXT PRIMARY KEY, digest TEXT NOT NULL, result TEXT NOT NULL, used_at INTEGER NOT NULL
    )`);
    D().prepare("DELETE FROM nas_command_history WHERE used_at < ?").run(Date.now() - HISTORY_TTL);
  }
  initHistory();

  function broadcast(channel: string, ...args: unknown[]): void {
    if (channel === "library:reviews-changed" || channel === "cats:changed") catalogGeneration++;
    if (channel === "covers:batchProgress" && (args[0] as { running?: boolean })?.running === false) catalogGeneration++;
    for (const peer of peers) peer.send(channel, ...args);
  }

  const files = libraryFiles(D, paths, configRoot, broadcast, {
    flush() {
      for (const peer of peers) {
        if (!peer.flush().ok) throw new CommandError(409, "有书评尚未保存，请先处理再继续");
      }
    },
    beforeReplace() {
      restoring = true;
      for (const peer of peers) peer.closeView();
    },
    replace(db) {
      currentDb = db;
      restoring = false;
      epoch++;
      initHistory();
      for (const id of readingGenerations.keys()) markReading(id);
    }
  });
  const covers = coverCommands(D, paths, broadcast);

  function createSession(access: Access) {
    if (!readingGenerations.has(access.accountId)) readingGenerations.set(access.accountId, 0);
    const events: NasEvent[] = [];
    let active = true;
    let view: DB | undefined;
    const readDb = () => {
      D();
      return view ??= openReadingView(paths.dbFile, access.accountId);
    };
    let reviewSessionEpoch = epoch;
    let runtime: ReviewRuntime;
    const send = (channel: string, ...args: unknown[]) => {
      if (!EVENTS.has(channel)) return;
      if (events.length >= OUTBOX_LIMIT) events.shift();
      events.push({ type: channel, args } as NasEvent);
    };
    const runtimeForSession = () => new ReviewRuntime(
      () => ({ db: D(), dir: paths.reviewDir, recoveryDir }),
      (kind, id, result) => {
        send("reviews:saveState", kind, id, result);
        if (result.ok) broadcast("library:reviews-changed");
      }
    );
    runtime = runtimeForSession();
    let commands = commandsForRuntime(D);
    let personal = commandsForRuntime(readDb);

    function commandsForRuntime(database: () => DB) {
      return {
        ...libraryCommands({
          D: database, paths: () => paths, reviewRuntime: runtime, readingAccount: access.accountId,
          activityGrants: access.admin ? undefined : access.grants,
          flushReviews: async () => runtime.flushAll(),
          notify: (channel, ...args) => OWN_EVENTS.has(channel) ? send(channel, ...args) : broadcast(channel, ...args)
        }),
        ...files,
        ...covers
      };
    }

    const client = {
      send,
      readDb,
      closeView() { view?.close(); view = undefined; },
      flush: () => reviewSessionEpoch === epoch ? runtime.flushAll() : { ok: true },
      close() {
        active = false;
        try { client.flush(); } finally { client.closeView(); peers.delete(client); }
      },
      events: () => events.splice(0),
      async call(raw: unknown): Promise<Reply> {
        if (reviewSessionEpoch !== epoch) {
          runtime = runtimeForSession();
          commands = commandsForRuntime(D);
          personal = commandsForRuntime(readDb);
          reviewSessionEpoch = epoch;
        }
        const input = parseInput(raw);
        if (!Object.hasOwn(commands, input.name)) throw new CommandError(404, "书库操作不可用");
        if (!permitted(access, input)) throw new CommandError(403, "当前账号没有此操作的权限");
        const source = NAS_READ_COMMANDS.has(input.name) && PERSONAL_READS.test(input.name) ? personal : commands;
        const fn = source[input.name as keyof typeof source] as Command;
        const args = input.args;
        if (input.name === "views:save") args.splice(1);
        if (input.name === "books:list" && args[0] && typeof args[0] === "object" && "limit" in args[0]) {
          if (typeof args[0].limit !== "number" || args[0].limit < 1 || args[0].limit > 2000) {
            throw new CommandError(400, "分页大小无效");
          }
        }
        function run(): unknown {
          if (!active) throw new CommandError(401, "请重新登录");
          if (input.bookVersion && /^books:(update|delete|setRating|setRead)$/.test(input.name)) {
            const book = getBook(readDb(), String(args[0]));
            if (!book || bookVersion(book) !== input.bookVersion) {
              throw new CommandError(409, "这本书已被其他设备修改，请刷新后重试");
            }
          }
          const id = String(args[0]);
          if (!access.admin && (input.name === "books:createDraft" || input.name === "books:update")) {
            const patch = checkedPatch(input.name === "books:createDraft" ? args[0] : args[1]);
            const categories = patch.categories;
            const exists = D().prepare("SELECT 1 FROM categories WHERE name = ?");
            if ("newCategories" in patch || patch.catalogTags?.create !== undefined || (Array.isArray(categories) && categories.some((name) =>
              typeof name === "string" && name.trim() && !exists.get(name.trim())))) {
              throw new CommandError(403, "只有管理员可以新建共享分类");
            }
          }
          if (input.name === "books:setRead") return updateReading(D(), access.accountId, id, { isRead: args[1] as boolean });
          if (input.name === "books:setRating") return updateReading(D(), access.accountId, id, { rating: args[1] as number | null });
          if (input.name === "books:create") {
            const request = args[0] as NewBookInput | null;
            if (request?.mode === "series-complete" && Array.isArray(request.volumes) && request.volumes.length <= 100) {
              const personal: BookPatch[] = [];
              const exists = D().prepare("SELECT 1 FROM categories WHERE name=?");
              const volumes = request.volumes.map((volume) => {
                const entries = Object.entries(checkedPatch(volume));
                const reading = Object.fromEntries(entries.filter(([field]) => readingFields.has(field)));
                if (Object.keys(reading).length && !access.grants.reading) throw new CommandError(403, "当前账号无权修改阅读记录");
                checkReading(reading);
                personal.push(reading);
                if (!access.admin && Array.isArray(volume.categories) &&
                    volume.categories.some((name) => typeof name === "string" && name.trim() && !exists.get(name.trim()))) {
                  throw new CommandError(403, "只有管理员可以新建共享分类");
                }
                return Object.fromEntries(entries.filter(([field]) => !readingFields.has(field))) as SeriesVolume;
              });
              const result = Reflect.apply(fn, undefined, [{ ...request, volumes }]) as NewBookResult;
              for (const [index, book] of (result.ids ?? []).entries()) {
                const reading = personal[result.addedIndices?.[index] ?? -1];
                if (reading && Object.keys(reading).length) updateReading(D(), access.accountId, book, reading);
              }
              delete result.addedIndices;
              return result;
            }
          }
          if (input.name === "books:createDraft") {
            const entries = Object.entries(checkedPatch(args[0]));
            const reading = Object.fromEntries(entries.filter(([key]) => readingFields.has(key)));
            checkReading(reading);
            const draft = Object.fromEntries(entries.filter(([key]) => !readingFields.has(key)));
            const result = Reflect.apply(fn, undefined, [draft]) as { ok: boolean; book?: BookRow };
            if (access.grants.reading && result.ok && result.book && Object.keys(reading).length) {
              updateReading(D(), access.accountId, result.book.id, reading);
              result.book = withBookReading(D(), access.accountId, result.book);
            }
            return result;
          }
          if (input.name === "books:update") {
            const entries = Object.entries(checkedPatch(args[1]));
            const reading = Object.fromEntries(entries.filter(([key]) => readingFields.has(key)));
            const metadata = Object.fromEntries(entries.filter(([key]) => !readingFields.has(key)));
            checkReading(reading);
            if (Object.keys(metadata).length) Reflect.apply(fn, undefined, [id, metadata]);
            if (Object.keys(reading).length) updateReading(D(), access.accountId, id, reading);
            const book = getBook(D(), id);
            return book && withBookReading(D(), access.accountId, book);
          }
          return Reflect.apply(fn, undefined, args);
        }

        if (NAS_READ_COMMANDS.has(input.name)) return { value: await run(), events: client.events() };
        if (!input.key) throw new CommandError(400, "缺少书库操作编号");
        const key = access.accountId + ":" + input.key;
        const digest = createHash("sha256").update(JSON.stringify([input.name, args, input.bookVersion])).digest("hex");
        const old = D().prepare("SELECT digest, result FROM nas_command_history WHERE key = ?").get(key) as
          { digest: string; result: string } | undefined;
        if (old) {
          if (old.digest !== digest) throw new CommandError(409, "操作编号已用于其他请求");
          return { value: JSON.parse(old.result), events: client.events() };
        }
        const pending = inFlight.get(key);
        if (pending) {
          if (pending.digest !== digest) throw new CommandError(409, "操作编号已用于其他请求");
          return { value: await pending.promise, events: client.events() };
        }
        function remember(value: unknown): unknown {
          const now = Date.now();
          if (now - lastPrune >= 60 * 60 * 1000) {
            D().prepare("DELETE FROM nas_command_history WHERE used_at < ?").run(now - HISTORY_TTL);
            lastPrune = now;
          }
          D().prepare("INSERT INTO nas_command_history VALUES (?, ?, ?, ?)").run(
            key, digest, JSON.stringify(value ?? null), now
          );
          const patch = input.name === "books:update" ? args[1] : input.name === "books:createDraft" ? args[0] : undefined;
          if (input.name === "books:replay" || input.name === "books:setRead" || input.name === "books:setRating" || PERSONAL_WRITES.test(input.name) ||
              (patch && Object.keys(patch).some((field) => readingFields.has(field)))) markReading(access.accountId);
          if (/^(books|cats|fields|covers|series|settings|views):/.test(input.name) &&
              !/^(books:(setRead|setRating)|covers:batchStart)$/.test(input.name) &&
              (input.name !== "books:update" || Object.keys(checkedPatch(patch)).some((field) => !readingFields.has(field)))) {
            catalogGeneration++;
          }
          if (input.name === "backup:restore") catalogGeneration++;
          return value;
        }
        const job = writeTail.catch(() => undefined).then(async () => {
          if (DB_WRITES.test(input.name) || /^books:(delete|restore|copy|copyMany|replay|purge)$/.test(input.name)) {
            return D().transaction(() => remember(recordActivity(D(), access.accountId, input.name, args, run)))();
          }
          const value = await run();
          // Staging remains in memory until flushed. A restart must allow it to be queued again.
          return input.name === "reviews:stage" && args[3] !== true ? value : remember(value);
        }).catch((error: unknown) => {
          if (error instanceof IsbnValidationError) throw new CommandError(400, error.message);
          throw error;
        });
        writeTail = job;
        inFlight.set(key, { digest, promise: job });
        try {
          return { value: await job, events: client.events() };
        } finally {
          inFlight.delete(key);
        }
      }
    };
    peers.add(client);
    return client;
  }
  return {
    database: D,
    createSession,
    readingGeneration,
    revisions,
    mutate<T>(run: (db: DB) => T, readingAccount?: string): Promise<T> {
      const job = writeTail.catch(() => undefined).then(() => {
        const value = D().transaction(() => run(D()))();
        if (readingAccount) markReading(readingAccount);
        return value;
      });
      writeTail = job;
      return job;
    },
    async autoBackup() {
      const config = serverBackupConfig(configRoot, paths.backupDir);
      if (!config.enabled) return;
      const job = writeTail.catch(() => undefined).then(async () => {
        for (const peer of peers) if (!peer.flush().ok) return;
        const saved = await autoBackupWithReviews(D(), paths.reviewDir, paths.backupDir, config.keep);
        if (saved) broadcast("backup:changed");
      });
      writeTail = job;
      await job;
    },
    async shutdown() {
      await writeTail.catch(() => undefined);
      for (const peer of peers) peer.close();
    }
  };
}
