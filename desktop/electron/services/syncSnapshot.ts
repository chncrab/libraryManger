import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DB } from "../db";
import { rebuildAllFts } from "../db/fts";
import { VIEW_CONFIG_KEY } from "../../shared/types";
import type { LibraryPaths } from "./libraryService";

// Only library data crosses the wire. SQLite databases, server state and device settings stay on their device.
const tables = ["series", "authors", "categories", "tags", "fields", "books", "book_authors", "book_categories",
  "book_states", "book_tags", "reviews", "orphan_reviews", "import_batches", "field_options", "book_field_values"];
const directories = ["covers", "reviews"] as const;
const magic = Buffer.from("BOOKLIB-SYNC-1\n");
const maxData = 64 * 1024 * 1024;
const maxAsset = 64 * 1024 * 1024;
const maxEntries = 50_000;
export const SYNC_CHUNK = 1024 * 1024;
export const MAX_SYNC_BYTES = 1024 * 1024 * 1024;
export type SyncRevision = { hash: string; time: number; size: number };
type Value = string | number | null;
type Data = { tables: Value[][][]; views: string | null };

export class SyncError extends Error {}

function invalid(): never { throw new SyncError("同步包格式无效或超出大小限制"); }

function identifier(value: string): string { return '"' + value.replaceAll('"', '""') + '"'; }

function columns(db: DB, table: string) {
  return db.pragma("table_info(" + identifier(table) + ")") as { name: string; pk: number }[];
}

function dataOf(db: DB): Data {
  const views = db.prepare("SELECT value FROM settings WHERE key = ?").pluck().get(VIEW_CONFIG_KEY) as string | undefined;
  return {
    views: views ?? null,
    tables: tables.map((table) => {
      const cols = columns(db, table);
      const fields = cols.map((col) => col.name === "path" && table === "orphan_reviews" ? "''" : identifier(col.name));
      const order = cols.filter((col) => col.pk).sort((a, b) => a.pk - b.pk).map((col) => identifier(col.name));
      return db.prepare(`SELECT ${fields.join(",")} FROM ${identifier(table)} ORDER BY ${order.join(",")}`).raw().all() as Value[][];
    })
  };
}

function assetPath(name: string): boolean {
  const [dir, ...parts] = name.split("/");
  return (dir === "covers" || dir === "reviews") && parts.length > 0 && parts.length <= 16 &&
    parts.every((part) => part && part !== "." && part !== ".." && !/[\\:*?"<>|\u0000-\u001f]/.test(part) &&
      !/[ .]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part) && Buffer.byteLength(part) <= 255);
}

function fileEntries(root: string, relative: string): string[] {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const name = relative + "/" + entry.name;
    if (entry.isSymbolicLink()) throw new SyncError("同步目录中有符号链接，请先移除链接");
    if (entry.isDirectory()) return fileEntries(path.join(root, entry.name), name);
    return entry.isFile() ? [name] : [];
  });
}

function copyBytes(source: number, size: number, write: (bytes: Buffer) => void, position: number | null = null) {
  const buffer = Buffer.allocUnsafe(Math.min(size, SYNC_CHUNK));
  for (let offset = 0; offset < size;) {
    const length = fs.readSync(source, buffer, 0, Math.min(buffer.length, size - offset), position === null ? null : position + offset);
    if (!length) throw new SyncError("同步期间文件发生变化，请重试");
    write(buffer.subarray(0, length));
    offset += length;
  }
}

function writeBytes(fd: number, bytes: Buffer) {
  for (let offset = 0; offset < bytes.length;) {
    offset += fs.writeSync(fd, bytes, offset, bytes.length - offset, null);
  }
}

function capture(db: DB, paths: LibraryPaths, destination?: string): { hash: string; size: number } {
  const fd = destination ? fs.openSync(destination, "wx", 0o600) : undefined;
  const hash = createHash("sha256");
  let size = 0;
  const write = (bytes: Buffer) => {
    size += bytes.length;
    if (size > MAX_SYNC_BYTES) invalid();
    hash.update(bytes);
    if (fd !== undefined) writeBytes(fd, bytes);
  };
  try {
    const data = Buffer.from(JSON.stringify(dataOf(db)), "utf8");
    if (data.length > maxData) invalid();
    write(magic);
    write(Buffer.from(JSON.stringify(["data.json", data.length, null]) + "\n"));
    write(data);
    const names = directories.flatMap((dir) => fileEntries(path.join(paths.root, dir), dir)).sort();
    if (names.length >= maxEntries || new Set(names.map((name) => name.toLowerCase())).size !== names.length) invalid();
    for (const name of names) {
      if (!assetPath(name)) throw new SyncError("同步文件夹里有 Windows 不支持的文件名");
      const source = fs.openSync(path.join(paths.root, name), "r");
      try {
        const info = fs.fstatSync(source);
        if (!info.isFile() || info.size > maxAsset) invalid();
        const time = name.startsWith("reviews/") ? info.mtime.getTime() : null;
        write(Buffer.from(JSON.stringify([name, info.size, time]) + "\n"));
        copyBytes(source, info.size, write);
        const after = fs.fstatSync(source);
        if (after.mtimeMs !== info.mtimeMs || after.size !== info.size) throw new SyncError("同步期间文件发生变化，请重试");
      } finally { fs.closeSync(source); }
    }
    return { hash: hash.digest("hex"), size };
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

export function writeSyncJson(file: string, value: unknown): void {
  const stage = file + "." + randomUUID();
  try {
    fs.writeFileSync(stage, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    fs.renameSync(stage, file);
  } finally { fs.rmSync(stage, { force: true }); }
}

export function revisionValid(value: unknown): value is SyncRevision {
  if (!value || typeof value !== "object") return false;
  const revision = value as SyncRevision;
  return typeof revision.hash === "string" && /^[0-9a-f]{64}$/.test(revision.hash) &&
    Number.isSafeInteger(revision.size) && revision.size > 0 && revision.size <= MAX_SYNC_BYTES &&
    Number.isSafeInteger(revision.time) && revision.time > 0;
}

export function captureSync(db: DB, paths: LibraryPaths, destination?: string): SyncRevision {
  const snapshot = capture(db, paths, destination);
  const file = path.join(paths.backupDir, ".sync-revision.json");
  let previous: SyncRevision | undefined;
  try {
    const stored: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (revisionValid(stored)) previous = stored;
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (previous?.hash === snapshot.hash) return previous;
  const revision = { ...snapshot, time: Math.max(Date.now(), (previous?.time ?? 0) + 1) };
  writeSyncJson(file, revision);
  return revision;
}

export function readSyncChunk(file: string, offset: number, size: number): Buffer {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size || offset % SYNC_CHUNK !== 0) invalid();
  const length = Math.min(SYNC_CHUNK, size - offset);
  const buffer = Buffer.allocUnsafe(length);
  const fd = fs.openSync(file, "r");
  try {
    let read = 0;
    while (read < length) {
      const count = fs.readSync(fd, buffer, read, length - read, offset + read);
      if (!count) invalid();
      read += count;
    }
    return buffer;
  } finally { fs.closeSync(fd); }
}

export function syncChunk(value: unknown, expected: number): Buffer {
  if (typeof value !== "string" || value.length !== Math.ceil(expected / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) invalid();
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== expected) invalid();
  return bytes;
}

export function inspectSyncSnapshot(file: string): SyncRevision {
  const input = fs.openSync(file, "r");
  try {
    const stat = fs.fstatSync(input);
    if (!stat.isFile() || stat.size < magic.length || stat.size > MAX_SYNC_BYTES) invalid();
    const hash = createHash("sha256");
    copyBytes(input, stat.size, (bytes) => { hash.update(bytes); });
    return { hash: hash.digest("hex"), size: stat.size, time: stat.mtime.getTime() };
  } finally { fs.closeSync(input); }
}

function unpack(file: string, directory: string, revision: SyncRevision): Data {
  const actual = createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    if (fs.fstatSync(fd).size !== revision.size) invalid();
    copyBytes(fd, revision.size, (bytes) => { actual.update(bytes); }, 0);
    if (actual.digest("hex") !== revision.hash) throw new SyncError("同步包校验失败，请重试");
    const prefix = Buffer.alloc(magic.length);
    if (fs.readSync(fd, prefix, 0, prefix.length, 0) !== prefix.length || !prefix.equals(magic)) invalid();
    const seen = new Set<string>();
    let data: Data | undefined;
    let position = magic.length;
    const header = Buffer.alloc(8192);
    while (position < revision.size) {
      const length = fs.readSync(fd, header, 0, header.length, position);
      const end = header.subarray(0, length).indexOf(10);
      if (end < 0 || seen.size >= maxEntries) invalid();
      const entry: unknown = JSON.parse(header.toString("utf8", 0, end));
      if (!Array.isArray(entry) || entry.length !== 3) invalid();
      const [name, size, time] = entry;
      position += end + 1;
      if (typeof name !== "string" || !Number.isSafeInteger(size) || size < 0 || position + size > revision.size ||
          (name.startsWith("reviews/") ? !Number.isSafeInteger(time) || time < 0 || time > 32_503_680_000_000 : time !== null) ||
          seen.has(name.toLowerCase())) invalid();
      seen.add(name.toLowerCase());
      if (name === "data.json" && position === magic.length + end + 1 && size <= maxData) {
        const bytes = Buffer.allocUnsafe(size);
        let offset = 0;
        copyBytes(fd, size, (part) => { offset += part.copy(bytes, offset); }, position);
        data = JSON.parse(bytes.toString("utf8")) as Data;
      } else {
        if (!data || !assetPath(name) || size > maxAsset) invalid();
        const [dir, ...parts] = name.split("/");
        const target = path.join(directory, "new-" + dir, ...parts);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        const output = fs.openSync(target, "wx", 0o600);
        try { copyBytes(fd, size, (part) => writeBytes(output, part), position); }
        finally { fs.closeSync(output); }
        // Reviews without a front-matter date use the file's modification time as their reading date.
        if (time !== null) fs.utimesSync(target, (time + 0.25) / 1000, (time + 0.25) / 1000);
      }
      position += size;
    }
    if (!data) invalid();
    return data;
  } catch (error) {
    if (error instanceof SyntaxError) invalid();
    throw error;
  } finally { fs.closeSync(fd); }
}

function safeName(value: Value): boolean {
  return value === "" || typeof value === "string" && !value.includes("/") && assetPath("covers/" + value);
}

function restoreData(db: DB, paths: LibraryPaths, data: Data) {
  if (!Array.isArray(data.tables) || data.tables.length !== tables.length ||
      (data.views !== null && typeof data.views !== "string")) invalid();
  db.pragma("defer_foreign_keys = ON");
  db.exec("DELETE FROM cover_queue");
  const favorites = db.prepare(`SELECT f.account_id AS account, f.author_id AS id, f.created_at AS date, a.name
    FROM author_favorites f JOIN authors a ON a.id=f.author_id`).all() as
    { account: string; id: number; date: string; name: string }[];
  const reviewOwners = db.prepare(`SELECT o.review_id AS id, o.account_id AS account, r.file_name AS file
    FROM author_review_owners o JOIN reviews r ON r.id=o.review_id`).all() as
    { id: number; account: string; file: string }[];
  for (const table of [...tables].reverse()) db.exec("DELETE FROM " + identifier(table));
  tables.forEach((table, index) => {
    const names = columns(db, table).map((col) => col.name);
    const rows = data.tables[index];
    if (!Array.isArray(rows)) invalid();
    const insert = db.prepare(`INSERT INTO ${identifier(table)} (${names.map(identifier).join(",")}) VALUES (${names.map(() => "?").join(",")})`);
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== names.length || row.some((value) =>
        value !== null && typeof value !== "string" && (typeof value !== "number" || !Number.isFinite(value)))) invalid();
      for (const col of ["cover_file", "file_name", "avatar_file"]) {
        const colIndex = names.indexOf(col);
        if (colIndex >= 0 && table !== "import_batches" && !safeName(row[colIndex])) invalid();
      }
      if (table === "orphan_reviews") {
        const name = String(row[names.indexOf("file_name")]);
        row[names.indexOf("path")] = name ? path.join(paths.reviewDir, name) : "";
      }
      if (table === "fields") {
        const col = row[names.indexOf("col")];
        if (col !== "" && !columns(db, "books").some((entry) => entry.name === col)) invalid();
      }
      insert.run(...row);
    }
  });
  const keepFavorite = db.prepare(`INSERT OR IGNORE INTO author_favorites
    SELECT ?, id, ? FROM authors WHERE id=? AND name=?`);
  for (const entry of favorites) keepFavorite.run(entry.account, entry.date, entry.id, entry.name);
  const keepOwner = db.prepare(`INSERT OR IGNORE INTO author_review_owners
    SELECT id, ? FROM reviews WHERE id=? AND file_name=?`);
  for (const entry of reviewOwners) keepOwner.run(entry.account, entry.id, entry.file);
  db.prepare("DELETE FROM settings WHERE key = ?").run(VIEW_CONFIG_KEY);
  if (data.views !== null) db.prepare("INSERT INTO settings(key, value) VALUES (?, ?)").run(VIEW_CONFIG_KEY, data.views);
  rebuildAllFts(db);
}

const pendingPath = (paths: LibraryPaths) => path.join(paths.root, ".booklib-sync-pending");

function recoverStagedSync(db: DB, paths: LibraryPaths): void {
  const stage = pendingPath(paths);
  if (!fs.existsSync(stage)) return;
  if (!fs.lstatSync(stage).isDirectory()) throw new SyncError("书库同步恢复目录不可用");
  const journal = path.join(stage, "transaction");
  if (fs.existsSync(journal)) {
    const token = fs.readFileSync(journal, "utf8");
    const value = db.prepare("SELECT value FROM settings WHERE key = 'sync_transaction'").pluck().get();
    if (value !== token) {
      for (const dir of directories) {
        const prior = path.join(stage, "old-" + dir);
        if (!fs.existsSync(prior)) continue;
        const current = path.join(paths.root, dir);
        fs.rmSync(current, { recursive: true, force: true });
        fs.renameSync(prior, current);
      }
    }
  }
  fs.rmSync(stage, { recursive: true, force: true });
}

export function recoverLibrarySync(db: DB, paths: LibraryPaths): void {
  if (fs.existsSync(pendingPath(paths))) db.transaction(() => recoverStagedSync(db, paths)).immediate();
}

export function applySyncSnapshot(db: DB, paths: LibraryPaths, file: string, revision: SyncRevision, expected: string): void {
  const stage = pendingPath(paths);
  try {
    db.transaction(() => {
      recoverStagedSync(db, paths);
      fs.mkdirSync(stage, { mode: 0o700 });
      for (const dir of directories) fs.mkdirSync(path.join(stage, "new-" + dir));
      const data = unpack(file, stage, revision);
      const backup = path.join(paths.backupDir, "sync-" + new Date().toISOString().replace(/[:.]/g, "-") + "-" + randomUUID() + ".booklib-sync");
      let saved = false;
      try {
        if (capture(db, paths, backup).hash !== expected) throw new SyncError("目标书库在同步期间已经变化，请重新同步");
        saved = true;
      } finally { if (!saved) fs.rmSync(backup, { force: true }); }
      const token = randomUUID();
      fs.writeFileSync(path.join(stage, "transaction"), token, { flag: "wx", flush: true });
      restoreData(db, paths, data);
      for (const dir of directories) {
        fs.renameSync(path.join(paths.root, dir), path.join(stage, "old-" + dir));
        fs.renameSync(path.join(stage, "new-" + dir), path.join(paths.root, dir));
      }
      // Validate the round trip before committing the database and file replacement.
      if (capture(db, paths).hash !== revision.hash) invalid();
      db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('sync_transaction', ?)").run(token);
    }).immediate();
  } finally { recoverLibrarySync(db, paths); }
}
