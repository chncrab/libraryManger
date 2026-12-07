import path from "node:path";
import { createHash } from "node:crypto";
import type { DB } from "../../desktop/electron/db";
import { libraryCommands } from "../../desktop/electron/services/libraryCommands";
import type { LibraryPaths } from "../../desktop/electron/services/libraryService";
import { ReviewRuntime } from "../../desktop/electron/services/reviewRuntime";
import { getBook } from "../../desktop/electron/services/bookService";
import { getAutoBackupConfig } from "../../desktop/electron/services/libraryService";
import { autoBackupWithReviews } from "../../desktop/electron/services/reviewBackup";
import type { BookRow } from "../../desktop/shared/types";
import { NAS_READ_COMMANDS, type NasEvent } from "../../desktop/shared/nasCommands";
import { libraryFiles } from "./files";
import { coverCommands } from "./coverCommands";
import { CommandError } from "./requestError";

const OUTBOX_LIMIT = 512;
const HISTORY_TTL = 24 * 60 * 60 * 1000;
const OWN_EVENTS = new Set(["reviews:saveState"]);
const EVENTS = new Set(["library:reviews-changed", "reviews:saveState", "cats:changed", "backup:changed", "covers:batchProgress"]);
const DB_WRITES = /^(books:(setRead|create|createDraft)|cats:(saveDraft|create|color|rename|parent|remove|move)|fields:(create|update|type|remove|restore|move|addOption|renameOption|removeOption)|settings:set|views:save|backup:setConfig)$/;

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

export function createCommandService(initialDb: DB, paths: LibraryPaths) {
  let currentDb = initialDb;
  let epoch = 0;
  let revision = 0;
  const recoveryDir = path.join(paths.backupDir, "review-recovery");
  const peers = new Set<ReturnType<typeof createSession>>();
  const inFlight = new Map<string, { digest: string; promise: Promise<unknown> }>();
  let writeTail = Promise.resolve<unknown>(undefined);
  const D = () => currentDb;
  let lastPrune = Date.now();

  function initHistory(): void {
    D().exec(`CREATE TABLE IF NOT EXISTS nas_command_history (
      key TEXT PRIMARY KEY, digest TEXT NOT NULL, result TEXT NOT NULL, used_at INTEGER NOT NULL
    )`);
    D().prepare("DELETE FROM nas_command_history WHERE used_at < ?").run(Date.now() - HISTORY_TTL);
  }
  initHistory();

  function broadcast(channel: string, ...args: unknown[]): void {
    for (const peer of peers) peer.send(channel, ...args);
  }

  const files = libraryFiles(D, paths, broadcast, {
    flush() {
      for (const peer of peers) {
        if (!peer.flush().ok) throw new CommandError(409, "有书评尚未保存，请先处理再继续");
      }
    },
    replace(db) {
      currentDb = db;
      epoch++;
      initHistory();
    }
  });
  const covers = coverCommands(D, paths, broadcast);

  function createSession(allowDatabaseUpload = false) {
    const events: NasEvent[] = [];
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
    let commands = commandsForRuntime();

    function commandsForRuntime() {
      return {
        ...libraryCommands({
          D, paths: () => paths, reviewRuntime: runtime,
          flushReviews: async () => runtime.flushAll(),
          notify: (channel, ...args) => OWN_EVENTS.has(channel) ? send(channel, ...args) : broadcast(channel, ...args)
        }),
        ...files,
        ...covers
      };
    }

    const client = {
      send,
      flush: () => reviewSessionEpoch === epoch ? runtime.flushAll() : { ok: true },
      close() {
        try { client.flush(); } finally { peers.delete(client); }
      },
      events: () => events.splice(0),
      async call(raw: unknown): Promise<Reply> {
        if (reviewSessionEpoch !== epoch) {
          runtime = runtimeForSession();
          commands = commandsForRuntime();
          reviewSessionEpoch = epoch;
        }
        const input = parseInput(raw);
        if (input.name === "backup:restore" && typeof input.args[0] !== "string" && !allowDatabaseUpload) {
          throw new CommandError(403, "还原外部数据库仅供原有服务账户使用，请使用同步功能");
        }
        if (!Object.hasOwn(commands, input.name)) throw new CommandError(404, "书库操作不可用");
        const fn = commands[input.name as keyof typeof commands] as Command;
        const args = input.args;
        if (input.name === "views:save") args.splice(1);
        if (input.name === "books:list" && args[0] && typeof args[0] === "object" && "limit" in args[0]) {
          if (typeof args[0].limit !== "number" || args[0].limit < 1 || args[0].limit > 2000) {
            throw new CommandError(400, "分页大小无效");
          }
        }
        function run(): unknown {
          if (input.bookVersion && /^books:(update|delete|setRating|setRead)$/.test(input.name)) {
            const book = getBook(D(), String(args[0]));
            if (!book || bookVersion(book) !== input.bookVersion) {
              throw new CommandError(409, "这本书已被其他设备修改，请刷新后重试");
            }
          }
          return Reflect.apply(fn, undefined, args);
        }

        if (NAS_READ_COMMANDS.has(input.name)) return { value: await run(), events: client.events() };
        if (!input.key) throw new CommandError(400, "缺少书库操作编号");
        const key = input.key;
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
          if (!nameIsTransfer(input.name) && !input.name.startsWith("backup:")) revision++;
          return value;
        }
        const job = writeTail.catch(() => undefined).then(async () => {
          if (DB_WRITES.test(input.name)) return D().transaction(() => remember(run()))();
          const value = await run();
          // Staging remains in memory until flushed. A restart must allow it to be queued again.
          return input.name === "reviews:stage" && args[3] !== true ? value : remember(value);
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
    revision: () => revision,
    sync<T>(run: (db: DB) => T, replaces = false): Promise<T> {
      const job = writeTail.catch(() => undefined).then(() => {
        for (const peer of peers) {
          if (!peer.flush().ok) throw new CommandError(409, "有书评尚未保存，请先处理再同步");
        }
        const value = run(D());
        if (replaces) {
          epoch++;
          revision++;
          broadcast("library:reviews-changed");
          broadcast("cats:changed");
        }
        return value;
      });
      writeTail = job;
      return job;
    },
    async autoBackup() {
      const config = getAutoBackupConfig(paths.backupDir);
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

function nameIsTransfer(name: string): boolean {
  return name.startsWith("files:") || name === "reviews:flush" || name === "reviews:stage";
}
