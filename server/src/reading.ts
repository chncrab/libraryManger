import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import type { DB } from "../../desktop/electron/db";
import { mirrorReadingSummary } from "../../desktop/electron/db/readingEntriesSchema";
import { readingWishDay, saveReadingWish } from "../../desktop/electron/services/readingFeatures";
import { isReadingDay } from "../../desktop/shared/readingFeatures";
import type { BookPatch, BookRow } from "../../desktop/shared/types";
import type { NasReadingRecord as ReadingRecord } from "../../desktop/shared/nas";
import { CommandError } from "./requestError";

export const readingFields = new Set(["isRead", "isReading", "readStart", "readDate", "rating", "wishDay", "wishHistoryDay"]);
const personalColumns = new Map([
  ["is_read", "COALESCE(p.is_read, 0)"],
  ["is_reading", "COALESCE(p.is_reading, 0)"],
  ["read_start", "COALESCE(p.read_start, '')"],
  ["read_date", "COALESCE(p.read_date, '')"],
  ["rating", "p.rating"]
]);

const select = `book_id AS bookId, is_read AS isRead, is_reading AS isReading,
  read_start AS readStart, read_date AS readDate, rating`;

function normalize(row: ReadingRecord): ReadingRecord {
  return { ...row, isRead: Boolean(row.isRead), isReading: Boolean(row.isReading) };
}

export function initReading(db: DB): void {
  db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS nas_reading (
      account_id TEXT NOT NULL,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      is_read INTEGER NOT NULL,
      is_reading INTEGER NOT NULL,
      read_start TEXT NOT NULL,
      read_date TEXT NOT NULL,
      rating REAL,
      PRIMARY KEY (account_id, book_id)
    );
    CREATE INDEX IF NOT EXISTS nas_reading_book ON nas_reading(book_id);
    CREATE TABLE IF NOT EXISTS nas_reading_migrations (version INTEGER PRIMARY KEY);
    `);
    if (!db.prepare("SELECT 1 FROM nas_reading_migrations WHERE version = 1").get()) {
      db.exec(`INSERT OR IGNORE INTO nas_reading
      SELECT 'owner', id, is_read, is_reading, read_start, read_date, rating FROM books
      WHERE is_read <> 0 OR is_reading <> 0 OR read_start <> '' OR read_date <> '' OR rating > 0;
      UPDATE OR IGNORE reading_entries SET account_id = 'owner' WHERE account_id = 'local';
      UPDATE OR IGNORE author_wishes SET account_id = 'owner' WHERE account_id = 'local';
      UPDATE OR IGNORE author_picks SET account_id = 'owner' WHERE account_id = 'local';
      INSERT INTO nas_reading_migrations VALUES (1);`);
    }
    if (!db.prepare("SELECT 1 FROM nas_reading_migrations WHERE version = 2").get()) {
      db.exec(`INSERT OR IGNORE INTO reading_entries (account_id, book_id, is_current, is_read, is_reading, read_start, read_date, rating)
        SELECT account_id, book_id, 1, is_read, is_reading, read_start, read_date, rating FROM nas_reading;
        INSERT INTO nas_reading_migrations VALUES (2);`);
    }
    if (!db.prepare("SELECT 1 FROM nas_reading_migrations WHERE version = 3").get()) {
      db.exec(`UPDATE OR IGNORE author_favorites SET account_id='owner' WHERE account_id='local';
        UPDATE author_review_owners SET account_id='owner' WHERE account_id='local';
        INSERT INTO nas_reading_migrations VALUES (3);`);
    }
    if (!db.prepare("SELECT 1 FROM nas_reading_migrations WHERE version = 4").get()) {
      db.exec(`UPDATE reading_notes SET account_id='owner' WHERE account_id='local';
        INSERT INTO nas_reading_migrations VALUES (4);`);
    }
    db.exec(mirrorReadingSummary("nas_reading"));
  })();
}

/** Reuse the catalog queries with account-specific reading fields, including FTS row IDs. */
export function openReadingView(dbFile: string, accountId: string): DB {
  if (!/^(?:owner|[a-f0-9-]{36})$/.test(accountId)) throw new Error("账号编号无效");
  const view = new Database(dbFile, { readonly: true, fileMustExist: true });
  try {
    const columns = view.pragma("table_info(books)") as { name: string }[];
    const fields = columns.map(({ name }) => {
      const quoted = '"' + name.replaceAll('"', '""') + '"';
      return `${personalColumns.get(name) || "b." + quoted} AS ${quoted}`;
    });
    view.exec(`CREATE TEMP VIEW books AS SELECT b.rowid AS rowid, ${fields.join(", ")}
      FROM main.books b LEFT JOIN main.nas_reading p ON p.book_id = b.id AND p.account_id = '${accountId}';
      CREATE TEMP VIEW visible_reading_wishes AS
        SELECT book_id, day, archived FROM main.reading_wishes WHERE account_id = '${accountId}';
      CREATE TEMP VIEW visible_reading_entries AS
        SELECT book_id, is_read, is_reading, read_date FROM main.reading_entries WHERE account_id = '${accountId}'`);
    return view;
  } catch (error) {
    view.close();
    throw error;
  }
}

export function listReading(db: DB, accountId: string): ReadingRecord[] {
  const rows = db.prepare(`SELECT ${select} FROM nas_reading WHERE account_id = ? ORDER BY book_id`).all(accountId) as ReadingRecord[];
  return rows.map(normalize);
}

function readingForBook(db: DB, accountId: string, bookId: string): ReadingRecord {
  const row = db.prepare(`SELECT ${select} FROM nas_reading WHERE account_id = ? AND book_id = ?`)
    .get(accountId, bookId) as ReadingRecord | undefined;
  return row ? normalize(row) : { bookId, isRead: false, isReading: false, readStart: "", readDate: "", rating: null };
}

export function withBookReading(db: DB, accountId: string, book: BookRow): BookRow {
  const { bookId: _bookId, ...reading } = readingForBook(db, accountId, book.id);
  const rereading = reading.isReading && !!db.prepare(`SELECT 1 FROM reading_entries
    WHERE account_id=? AND book_id=? AND (is_read<>0 OR (is_reading=0 AND read_date<>'')) LIMIT 1`).get(accountId, book.id);
  return { ...book, ...reading, rereading, wishDay: readingWishDay(db, book.id, accountId) };
}

export const readingRevision = (records: ReadingRecord[]) => createHash("sha256").update(JSON.stringify(records)).digest("hex");

export function parseReadingRecords(raw: unknown): ReadingRecord[] {
  if (!Array.isArray(raw) || raw.length > 40_000) throw new CommandError(400, "阅读记录格式无效");
  const seen = new Set<string>();
  return raw.map((record) => {
    if (!record || typeof record.bookId !== "string" || !record.bookId || record.bookId.length > 256 || seen.has(record.bookId) ||
        typeof record.isRead !== "boolean" || typeof record.isReading !== "boolean" || (record.isRead && record.isReading) ||
        typeof record.readStart !== "string" || typeof record.readDate !== "string" || !Object.hasOwn(record, "rating")) {
      throw new CommandError(400, "阅读记录格式无效");
    }
    checkReading(record);
    seen.add(record.bookId);
    const { bookId, isRead, isReading, readStart, readDate, rating } = record;
    return { bookId, isRead, isReading, readStart, readDate, rating };
  });
}

export function checkReading(patch: BookPatch): void {
  if (patch.wishDay != null && (typeof patch.wishDay !== "string" || !isReadingDay(patch.wishDay))) {
    throw new CommandError(400, "想读时间无效");
  }
  if (patch.wishHistoryDay != null && (typeof patch.wishHistoryDay !== "string" || !isReadingDay(patch.wishHistoryDay))) {
    throw new CommandError(400, "想读历史时间无效");
  }
  for (const key of ["isRead", "isReading"] as const) {
    if (patch[key] !== undefined && typeof patch[key] !== "boolean") throw new CommandError(400, "阅读状态无效");
  }
  for (const key of ["readStart", "readDate"] as const) {
    const value = patch[key];
    if (value !== undefined && (typeof value !== "string" || value.length > 40 || /[\u0000-\u001f]/.test(value))) {
      throw new CommandError(400, "阅读日期无效");
    }
  }
  if (patch.rating != null && (typeof patch.rating !== "number" || !Number.isFinite(patch.rating))) {
    throw new CommandError(400, "评分无效");
  }
}

export function putReading(db: DB, accountId: string, record: ReadingRecord): void {
  const { bookId, isRead, isReading, readStart, readDate, rating } = record;
  if (!isRead && !isReading && !readStart && !readDate && rating === null) {
    db.prepare("DELETE FROM nas_reading WHERE account_id = ? AND book_id = ?").run(accountId, bookId);
    return;
  }
  db.prepare(`INSERT INTO nas_reading VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (account_id, book_id) DO UPDATE SET is_read = excluded.is_read, is_reading = excluded.is_reading,
    read_start = excluded.read_start, read_date = excluded.read_date, rating = excluded.rating`)
    .run(accountId, bookId, Number(isRead), Number(isReading), readStart, readDate, rating);
}

export function updateReading(db: DB, accountId: string, bookId: string, patch: BookPatch): boolean {
  checkReading(patch);
  if (!db.prepare("SELECT 1 FROM books WHERE id = ? AND deleted_at IS NULL").get(bookId)) return false;
  if (patch.isReading || patch.isRead || patch.readStart?.trim() || patch.readDate?.trim()) {
    saveReadingWish(db, accountId, bookId, null);
  } else if (patch.wishDay !== undefined) saveReadingWish(db, accountId, bookId, patch.wishDay);
  // 旧客户端可能携带已归档的想读日期。不要将其恢复为当前想读。
  if (Object.keys(patch).every(key => key === "wishDay" || key === "wishHistoryDay")) return true;
  const current = readingForBook(db, accountId, bookId);
  const isRead = patch.isRead === true || (patch.isReading !== true && (patch.isRead ?? current.isRead));
  const isReading = patch.isRead !== true && (patch.isReading ?? current.isReading);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  putReading(db, accountId, {
    bookId, isRead, isReading,
    readStart: patch.readStart?.trim() ?? (current.readStart || (patch.isReading === true && isReading ? today : "")),
    readDate: patch.readDate?.trim() ?? (current.readDate || (patch.isRead === true ? today : "")),
    rating: patch.rating === undefined ? current.rating : patch.rating !== null && patch.rating > 0 ? patch.rating : null
  });
  return true;
}
