import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";
import { openLibraryDb, type DB } from "../../desktop/electron/db";
import { setCoverFromFile } from "../../desktop/electron/services/coverService";
import { getAutoBackupConfig, setAutoBackupConfig, writeConfig, type LibraryPaths } from "../../desktop/electron/services/libraryService";
import { migratedPreference } from "../../desktop/shared/migratedPreference";
import { backupReviewLibrary, listReviewBackups, restoreReviewLibrary } from "../../desktop/electron/services/reviewBackup";
import { exportFileReviews, importFileReviews } from "../../desktop/electron/services/reviewFileTools";
import { prepareReviewIndex } from "../../desktop/electron/services/reviewStartup";
import { reconcileReviewFiles } from "../../desktop/electron/services/reviewFiles";
import { imageMime } from "./assets";
import { CommandError } from "./requestError";
import { databaseStamp } from "./databaseStamp";

const CHUNK_SIZE = 1024 * 1024;
const TRANSFER_TTL = 10 * 60 * 1000;
type Upload = { name: string; data: string };
type MirrorEdit = { name: string; expected: string | null; data: string | null };
type RestoreUpload = Upload & { marker?: Upload; reviews?: Upload[] };
type Entry = { name: string; size: number };
type Transfer = { dir: string; entries: Entry[]; timer: NodeJS.Timeout };

function fileName(name: unknown): string {
  if (typeof name !== "string" || !name || name === "." || name === ".." || Buffer.byteLength(name) > 255 ||
      /[\\/:*?"<>|\u0000-\u001f]/.test(name) || /[ .]$/.test(name)) {
    throw new CommandError(400, "文件名无效");
  }
  return name;
}

function uploaded(input: Upload, limit: number): Buffer {
  if (!input || typeof input.data !== "string" || input.data.length > Math.ceil(limit / 3) * 4 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(input.data)) throw new CommandError(400, "文件内容无效或过大");
  fileName(input.name);
  const bytes = Buffer.from(input.data, "base64");
  if (bytes.length > limit) throw new CommandError(413, "文件过大");
  return bytes;
}

function temporary(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "booklib-nas-"));
}

function readEntries(dir: string, relative = ""): Entry[] {
  const files: Entry[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) continue;
    const src = path.join(dir, e.name);
    const name = relative + fileName(e.name);
    if (e.isDirectory()) files.push(...readEntries(src, name + "/"));
    else if (e.isFile()) files.push({ name, size: fs.statSync(src).size });
  }
  return files;
}

async function cloneFiles(from: string, to: string): Promise<void> {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of readEntries(from)) {
    const target = path.join(to, entry.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const source = path.join(from, entry.name);
    const before = await fs.promises.lstat(source);
    if (!before.isFile() || before.size !== entry.size) throw new CommandError(409, "导出时文件已变化，请重试");
    const file = await fs.promises.open(source, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const opened = await file.stat();
      if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size) {
        throw new CommandError(409, "导出时文件已变化，请重试");
      }
      await pipeline(file.createReadStream({ autoClose: false }), fs.createWriteStream(target, { flags: "wx" }));
      const after = await file.stat();
      if (after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs || after.size !== opened.size) {
        throw new CommandError(409, "导出时文件已变化，请重试");
      }
    } finally { await file.close(); }
  }
}

export function serverBackupConfig(configRoot: string, legacyRoot: string) {
  const settings = path.join(configRoot, "settings");
  return migratedPreference(
    fs.existsSync(path.join(settings, "config.json")) ? getAutoBackupConfig(settings) : undefined,
    () => fs.existsSync(path.join(legacyRoot, "config.json")) ? getAutoBackupConfig(legacyRoot) : undefined,
    (policy) => writeConfig(settings, { root: "", recent: [], autoBackup: policy.enabled, backupKeep: policy.keep })
  ) ?? getAutoBackupConfig(settings);
}

export function libraryFiles(D: () => DB, paths: LibraryPaths, configRoot: string, notify: (event: string) => void, lifecycle: {
  beforeReplace(): void;
  flush: () => void;
  replace: (db: DB) => void;
}) {
  const transfers = new Map<string, Transfer>();
  const backups = () => listReviewBackups(paths.backupDir).map((entry) => ({
    ...entry, file: path.relative(paths.backupDir, entry.file).split(path.sep).join("/")
  }));

  function backupPath(ref: unknown): string {
    if (typeof ref !== "string" || !backups().some((item) => item.file === ref)) {
      throw new CommandError(404, "找不到这份备份");
    }
    return path.join(paths.backupDir, ref);
  }

  function closeTransfer(id: string): void {
    const item = transfers.get(id);
    if (!item) return;
    transfers.delete(id);
    clearTimeout(item.timer);
    fs.rmSync(item.dir, { recursive: true, force: true });
  }

  async function exportFiles(scope: "reviews" | "library" | "backup" | "installation", backupRef?: string) {
    if (transfers.size >= 6) throw new CommandError(429, "有太多导出正在进行");
    const dir = temporary();
    try {
      let result = null;
      if (scope === "reviews") {
        result = exportFileReviews(D(), paths.reviewDir, dir);
      } else if (scope === "library" || scope === "installation") {
        lifecycle.flush();
        const db = D();
        const stamp = databaseStamp(db);
        const full = scope === "installation";
        const data = full ? path.join(dir, "library") : dir;
        fs.mkdirSync(data, { recursive: true });
        await db.backup(path.join(data, "library.db"));
        fs.copyFileSync(paths.markFile, path.join(data, ".booklib.json"));
        await cloneFiles(paths.reviewDir, path.join(data, "reviews"));
        await cloneFiles(paths.coverDir, path.join(data, "covers"));
        if (full) {
          // The transfer manifest lists files. Preserve required directories even when empty.
          for (const name of ["reviews", "covers"]) {
            const folder = path.join(data, name);
            if (!fs.readdirSync(folder).length) fs.writeFileSync(path.join(folder, ".keep"), "");
          }
          for (const name of [".booklib-demo", ".booklib-demo-seeded", ".booklib-config-separated"]) {
            const marker = path.join(paths.root, name);
            if (fs.existsSync(marker)) fs.copyFileSync(marker, path.join(data, name));
          }
          const config = path.join(dir, "config");
          fs.mkdirSync(path.join(config, ".accounts"), { recursive: true, mode: 0o700 });
          fs.copyFileSync(path.join(configRoot, ".accounts", "accounts.json"), path.join(config, ".accounts", "accounts.json"));
          const skins = path.join(configRoot, "skins");
          if (fs.existsSync(skins)) await cloneFiles(skins, path.join(config, "skins"));
          const settings = path.join(configRoot, "settings");
          if (fs.existsSync(settings)) await cloneFiles(settings, path.join(config, "settings"));
        }
        if (databaseStamp(D()) !== stamp) throw new CommandError(409, "导出期间书库已变化，请重试");
      } else if (scope === "backup") {
        const src = backupPath(backupRef);
        if (path.dirname(src) === paths.backupDir) fs.copyFileSync(src, path.join(dir, "library.db"));
        else await cloneFiles(path.dirname(src), dir);
      } else {
        throw new CommandError(400, "导出范围无效");
      }
      const id = randomUUID();
      const entries = readEntries(dir);
      const timer = setTimeout(() => closeTransfer(id), TRANSFER_TTL);
      timer.unref();
      transfers.set(id, { dir, entries, timer });
      return { id, entries, result };
    } catch (error) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw error;
    }
  }

  return {
    "covers:upload": (bookId: string, file: Upload, editionId?: string) => {
      const bytes = uploaded(file, 12 * 1024 * 1024);
      const type = imageMime(bytes);
      if (!type) throw new CommandError(400, "请选择支持的图片文件");
      const dir = temporary();
      try {
        const source = path.join(dir, "cover." + type.split("/")[1]);
        fs.writeFileSync(source, bytes);
        return setCoverFromFile(D(), bookId, source, paths.coverDir, typeof editionId === "string" && editionId ? editionId : undefined);
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
    "fields:uploadImage": (field: string, bookId: string, file: Upload) => {
      if (!D().prepare("SELECT 1 FROM fields WHERE key = ? AND type = 'image' AND deleted_at IS NULL").get(field)) {
        throw new CommandError(400, "找不到图片字段");
      }
      const bytes = uploaded(file, 12 * 1024 * 1024);
      const type = imageMime(bytes);
      if (!type) throw new CommandError(400, "请选择支持的图片文件");
      const base = ("字段-" + field + "-" + String(bookId || "x").slice(0, 8)).replace(/[\\/:*?"<>|]/g, "_");
      const name = fileName(base + "." + type.split("/")[1]);
      const stage = path.join(paths.coverDir, "." + randomUUID());
      try {
        fs.writeFileSync(stage, bytes, { flag: "wx" });
        fs.renameSync(stage, path.join(paths.coverDir, name));
        for (const existing of fs.readdirSync(paths.coverDir)) {
          if (existing.startsWith(base + ".") && existing !== name) fs.rmSync(path.join(paths.coverDir, existing), { force: true });
        }
        return { ok: true, name };
      } finally { fs.rmSync(stage, { force: true }); }
    },
    "reviews:importUpload": (files: Upload[]) => {
      if (!Array.isArray(files) || files.length > 80) throw new CommandError(400, "请分批导入书评");
      const dir = temporary();
      try {
        const names = files.map((file, index) => {
          const sub = path.join(dir, String(index));
          fs.mkdirSync(sub);
          const target = path.join(sub, fileName(file.name));
          fs.writeFileSync(target, uploaded(file, 2 * 1024 * 1024), { flag: "wx" });
          return target;
        });
        const result = importFileReviews(D(), paths.reviewDir, names);
        notify("library:reviews-changed");
        return result;
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    },
    "reviews:mirrorSync": (changes: MirrorEdit[]) => {
      if (!Array.isArray(changes) || changes.length > 40) throw new CommandError(400, "请分批同步书评");
      lifecycle.flush();
      const seen = new Set<string>();
      const changeset = changes.map((change) => {
        const name = fileName(change.name);
        if (!/\.md$/i.test(name) || seen.has(name) ||
            (change.expected !== null && !/^[a-f0-9]{64}$/.test(change.expected))) {
          throw new CommandError(400, "待同步的书评信息无效");
        }
        seen.add(name);
        const target = path.join(paths.reviewDir, name);
        let prior: Buffer | null = null;
        try {
          const stat = fs.lstatSync(target);
          if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new CommandError(409, "NAS 上的书评无法写回");
          prior = fs.readFileSync(target);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        const version = prior === null ? null : createHash("sha256").update(prior).digest("hex");
        if (version !== change.expected) throw new CommandError(409, "NAS 上的「" + name + "」已变化，本地修改已保留");
        const data = change.data === null ? null : uploaded({ name, data: change.data }, 2 * 1024 * 1024);
        return { target, prior, data, name };
      });
      const stage = fs.mkdtempSync(path.join(paths.reviewDir, ".nas-mirror-"));
      const applied: typeof changeset = [];
      try {
        for (const entry of changeset) {
          if (entry.data !== null) fs.writeFileSync(path.join(stage, entry.name), entry.data, { flag: "wx" });
        }
        for (const entry of changeset) {
          if (entry.data === null) fs.rmSync(entry.target, { force: true });
          else fs.renameSync(path.join(stage, entry.name), entry.target);
          applied.push(entry);
        }
        reconcileReviewFiles(D(), paths.reviewDir, false);
        notify("library:reviews-changed");
        return true;
      } catch (error) {
        for (const entry of applied.reverse()) {
          if (entry.prior === null) fs.rmSync(entry.target, { force: true });
          else {
            fs.writeFileSync(path.join(stage, entry.name), entry.prior);
            fs.renameSync(path.join(stage, entry.name), entry.target);
          }
        }
        throw error;
      } finally { fs.rmSync(stage, { recursive: true, force: true }); }
    },
    "backup:list": backups,
    "backup:getConfig": () => serverBackupConfig(configRoot, paths.backupDir),
    "backup:setConfig": (patch: { enabled?: boolean; keep?: number }) => {
      serverBackupConfig(configRoot, paths.backupDir);
      return setAutoBackupConfig(path.join(configRoot, "settings"), patch || {});
    },
    "backup:now": async () => {
      lifecycle.flush();
      const file = await backupReviewLibrary(D(), paths.reviewDir, paths.backupDir);
      notify("backup:changed");
      return { ok: true, file: path.relative(paths.backupDir, file).split(path.sep).join("/") };
    },
    "backup:restore": async (reference: string | RestoreUpload) => {
      lifecycle.flush();
      const temp = typeof reference === "string" ? "" : temporary();
      try {
        const source = temp ? path.join(temp, "library.db") : backupPath(reference);
        if (temp && typeof reference !== "string") {
          fs.writeFileSync(source, uploaded(reference, 60 * 1024 * 1024), { flag: "wx" });
          if (reference.marker && Array.isArray(reference.reviews)) {
            const marker = uploaded(reference.marker, 256);
            const options = JSON.parse(marker.toString("utf8"));
            if (options?.version !== 1 || options.complete !== true) throw new CommandError(400, "书评备份标记无效");
            const reviews = path.join(temp, "reviews");
            fs.mkdirSync(reviews);
            for (const file of reference.reviews) {
              const name = fileName(file.name);
              if (!/\.md$/i.test(name)) throw new CommandError(400, "书评备份文件无效");
              fs.writeFileSync(path.join(reviews, name), uploaded(file, 2 * 1024 * 1024), { flag: "wx" });
            }
            fs.writeFileSync(path.join(temp, ".complete"), marker, { flag: "wx" });
          }
        }
        const check = new Database(source, { readonly: true, fileMustExist: true });
        try {
          if (check.pragma("quick_check", { simple: true }) !== "ok") throw new CommandError(400, "数据库备份已损坏");
          check.prepare("SELECT id FROM books LIMIT 1").get();
        } finally { check.close(); }
        const fallback = await backupReviewLibrary(D(), paths.reviewDir, paths.backupDir, "migration");
        lifecycle.flush();
        const previous = D();
        lifecycle.beforeReplace();
        previous.close();
        let restored: DB | undefined;
        try {
          restoreReviewLibrary(source, paths.dbFile, paths.reviewDir);
          restored = openLibraryDb(paths.dbFile);
          await prepareReviewIndex(restored, paths, true, "server");
          lifecycle.replace(restored);
        } catch (error) {
          restored?.close();
          restoreReviewLibrary(fallback, paths.dbFile, paths.reviewDir);
          lifecycle.replace(openLibraryDb(paths.dbFile));
          throw error;
        }
        notify("library:reviews-changed");
        notify("backup:changed");
        return { ok: true, msg: "书库已恢复" };
      } finally { if (temp) fs.rmSync(temp, { recursive: true, force: true }); }
    },
    "files:export": exportFiles,
    "files:chunk": (id: string, index: number, offset: number) => {
      const transfer = transfers.get(id);
      const entry = Number.isSafeInteger(index) && transfer?.entries[index];
      if (!transfer || !entry || !Number.isSafeInteger(offset) || offset < 0 || offset > entry.size) {
        throw new CommandError(404, "导出已过期");
      }
      const bytes = Buffer.alloc(Math.min(CHUNK_SIZE, entry.size - offset));
      const fd = fs.openSync(path.join(transfer.dir, entry.name), "r");
      try {
        const got = fs.readSync(fd, bytes, 0, bytes.length, offset);
        return bytes.subarray(0, got).toString("base64");
      } finally { fs.closeSync(fd); }
    },
    "files:close": (id: string) => { closeTransfer(id); return true; }
  };
}
