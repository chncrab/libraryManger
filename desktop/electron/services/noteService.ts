import { randomUUID } from "node:crypto";
import type { DB } from "../db";
import { isReadingDay } from "../../shared/readingFeatures";
import {
  noteDisplayTitle,
  parseNoteMarkdown,
  type NoteLinkInput,
  type NoteQuery,
  type NoteReadingRef,
  type NoteSaveInput,
  type NoteSourceLink,
  type ReadingNoteRow,
  type ReviewBacklink
} from "../../shared/readingNotes";

const FINISHED_SQL = "(r.is_read<>0 OR (r.is_reading=0 AND r.read_date<>''))";

interface RawNoteRow {
  id: string;
  bookId: string | null;
  bookTitle: string | null;
  bookAuthors: string;
  seriesId: number | null;
  seriesName: string | null;
  readingEntryId: number | null;
  readingEnd: string | null;
  readingIsRepeat: number;
  editionKey: string;
  editionLabel: string;
  quote: string;
  thought: string;
  markdown: string;
  location: string;
  recordedAt: string;
  tags: string;
  createdAt: string;
  updatedAt: string;
}

const NOTE_SELECT = `
  SELECT n.id, n.book_id AS bookId, b.title AS bookTitle,
    COALESCE((SELECT json_group_array(name) FROM (
      SELECT a.name FROM book_authors ba JOIN authors a ON a.id=ba.author_id
      WHERE ba.book_id=n.book_id ORDER BY ba.ord, a.id
    )), '[]') AS bookAuthors,
    n.series_id AS seriesId,
    COALESCE(NULLIF(s.zh_name, ''), s.name, '') AS seriesName,
    n.reading_entry_id AS readingEntryId,
    COALESCE(re.read_date, re.read_start, '') AS readingEnd,
    CASE WHEN re.id IS NOT NULL AND EXISTS (
      SELECT 1 FROM reading_entries earlier
      WHERE earlier.account_id=re.account_id AND earlier.book_id=re.book_id
        AND (earlier.is_read<>0 OR (earlier.is_reading=0 AND earlier.read_date<>''))
        AND (earlier.read_date < re.read_date OR (earlier.read_date = re.read_date AND earlier.id < re.id))
    ) THEN 1 ELSE 0 END AS readingIsRepeat,
    n.edition_key AS editionKey, n.edition_label AS editionLabel,
    n.quote, n.thought, n.markdown, n.location,
    n.recorded_at AS recordedAt, n.tags,
    n.created_at AS createdAt, n.updated_at AS updatedAt
  FROM reading_notes n
  LEFT JOIN books b ON b.id=n.book_id AND b.deleted_at IS NULL
  LEFT JOIN series s ON s.id=COALESCE(n.series_id, b.series_id)
  LEFT JOIN reading_entries re ON re.id=n.reading_entry_id AND re.account_id=n.account_id
`;

function parseJsonArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function loadSourcesForNotes(db: DB, noteIds: string[]): Map<string, NoteSourceLink[]> {
  const result = new Map<string, NoteSourceLink[]>();
  if (!noteIds.length) return result;
  const placeholders = noteIds.map(() => "?").join(",");
  const rows = db.prepare(`
    SELECT l.note_id AS noteId, l.review_id AS reviewId,
      CASE WHEN r.book_id IS NOT NULL THEN 'book'
           WHEN r.series_id IS NOT NULL THEN 'series'
           ELSE 'draft' END AS reviewKind,
      COALESCE(b.title, NULLIF(s.zh_name, ''), s.name, r.name, '') AS reviewTitle,
      r.file_name AS reviewFileName,
      l.quote_snapshot AS quoteSnapshot,
      l.block_index AS blockIndex
    FROM note_review_links l
    JOIN reviews r ON r.id=l.review_id AND r.deleted_at IS NULL
    LEFT JOIN books b ON b.id=r.book_id AND b.deleted_at IS NULL
    LEFT JOIN series s ON s.id=r.series_id
    WHERE l.note_id IN (${placeholders})
    ORDER BY l.created_at ASC, l.review_id ASC
  `).all(...noteIds) as (NoteSourceLink & { noteId: string })[];
  for (const { noteId, ...link } of rows) {
    const group = result.get(noteId) ?? [];
    group.push(link);
    result.set(noteId, group);
  }
  return result;
}

function shapeNotes(db: DB, rawRows: RawNoteRow[]): ReadingNoteRow[] {
  const sourcesMap = loadSourcesForNotes(db, rawRows.map((row) => row.id));
  return rawRows.map((row) => ({
    id: row.id,
    bookId: row.bookTitle !== null ? row.bookId : null,
    bookTitle: row.bookTitle || "",
    bookAuthors: parseJsonArray(row.bookAuthors),
    seriesId: row.seriesId,
    seriesName: row.seriesName || "",
    readingEntryId: row.readingEntryId,
    readingEnd: row.readingEnd || "",
    readingIsRepeat: Boolean(row.readingIsRepeat),
    editionKey: row.editionKey || "electronic",
    editionLabel: row.editionLabel || "",
    quote: row.quote || "",
    thought: row.thought || "",
    markdown: row.markdown || "",
    location: row.location || "",
    recordedAt: row.recordedAt || "",
    tags: parseJsonArray(row.tags),
    sources: sourcesMap.get(row.id) ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  }));
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const tag = item.trim().slice(0, 64);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    clean.push(tag);
    if (clean.length >= 50) break;
  }
  return clean;
}

function validateLinks(db: DB, raw: unknown): NoteLinkInput[] {
  if (!Array.isArray(raw)) return [];
  const out: NoteLinkInput[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Partial<NoteLinkInput>;
    const reviewId = Number(entry.reviewId);
    if (!Number.isSafeInteger(reviewId) || reviewId < 1 || seen.has(reviewId)) continue;
    const exists = db.prepare("SELECT 1 FROM reviews WHERE id=? AND deleted_at IS NULL").get(reviewId);
    if (!exists) continue;
    seen.add(reviewId);
    out.push({
      reviewId,
      quoteSnapshot: typeof entry.quoteSnapshot === "string" ? entry.quoteSnapshot.slice(0, 20_000) : "",
      blockIndex: typeof entry.blockIndex === "number" && Number.isSafeInteger(entry.blockIndex) ? entry.blockIndex : -1
    });
    if (out.length >= 40) break;
  }
  return out;
}

export function getNote(db: DB, account: string, id: string): ReadingNoteRow | null {
  if (typeof id !== "string" || !id || id.length > 128) return null;
  const row = db.prepare(`${NOTE_SELECT} WHERE n.id=? AND n.account_id=?`).get(id, account) as RawNoteRow | undefined;
  return row ? shapeNotes(db, [row])[0] : null;
}

export function listNotes(db: DB, account: string, query: NoteQuery = {}): ReadingNoteRow[] {
  const rows = db.prepare(`${NOTE_SELECT} WHERE n.account_id=? ORDER BY n.recorded_at DESC, n.updated_at DESC`)
    .all(account) as RawNoteRow[];
  const shaped = shapeNotes(db, rows);
  const q = typeof query?.q === "string" ? query.q.trim().toLowerCase() : "";
  return shaped.filter((note) => {
    if (query.bookId && note.bookId !== query.bookId) return false;
    if (query.seriesId && note.seriesId !== query.seriesId) return false;
    if (query.author && !note.bookAuthors.includes(query.author)) return false;
    if (query.tag && !note.tags.includes(query.tag)) return false;
    if (query.from && note.recordedAt < query.from) return false;
    if (query.to && note.recordedAt > query.to) return false;
    if (q) {
      const hay = [
        note.bookTitle,
        note.seriesName,
        note.bookAuthors.join(" "),
        note.quote,
        note.thought,
        note.location,
        note.tags.join(" ")
      ].join("\n").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function saveNote(db: DB, account: string, input: NoteSaveInput): { ok: true; note: ReadingNoteRow } | { ok: false; msg: string } {
  if (!input || typeof input !== "object") return { ok: false, msg: "笔记内容无效" };
  if (typeof input.recordedAt !== "string" || !isReadingDay(input.recordedAt)) {
    return { ok: false, msg: "请选择有效的记录日期" };
  }
  const hasMarkdown = typeof input.markdown === "string" && input.markdown.trim().length > 0;
  const parsed = hasMarkdown ? parseNoteMarkdown(input.markdown!) : { quote: "", thought: "" };
  const quote = (typeof input.quote === "string" && input.quote.trim() ? input.quote : parsed.quote).trim();
  const thought = (typeof input.thought === "string" && input.thought.trim() ? input.thought : parsed.thought).trim();
  if (!quote && !thought) return { ok: false, msg: "原文和个人感想至少填写一项" };
  if (quote.length > 50_000 || thought.length > 50_000) return { ok: false, msg: "笔记正文过长" };
  const markdown = hasMarkdown ? input.markdown!.slice(0, 100_000) : "";

  const bookId = typeof input.bookId === "string" && input.bookId.trim() ? input.bookId.trim() : null;
  if (bookId && !db.prepare("SELECT 1 FROM books WHERE id=? AND deleted_at IS NULL").get(bookId)) {
    return { ok: false, msg: "关联的书目已不在书库中" };
  }
  const seriesId = input.seriesId != null && Number.isSafeInteger(Number(input.seriesId)) && Number(input.seriesId) > 0
    ? Number(input.seriesId) : null;
  if (seriesId && !db.prepare("SELECT 1 FROM series WHERE id=?").get(seriesId)) {
    return { ok: false, msg: "关联的系列不存在" };
  }
  let readingEntryId: number | null = null;
  if (input.readingEntryId != null && Number.isSafeInteger(Number(input.readingEntryId)) && Number(input.readingEntryId) > 0) {
    const candidate = Number(input.readingEntryId);
    const entry = db.prepare("SELECT book_id AS bookId FROM reading_entries WHERE id=? AND account_id=?").get(candidate, account) as { bookId: string } | undefined;
    if (!entry || (bookId && entry.bookId !== bookId)) return { ok: false, msg: "关联的阅读记录无效" };
    readingEntryId = candidate;
  }

  const tags = sanitizeTags(input.tags);
  const location = typeof input.location === "string" ? input.location.trim().slice(0, 200) : "";
  const editionKey = typeof input.editionKey === "string" && input.editionKey.trim() ? input.editionKey.trim().slice(0, 128) : "electronic";
  const editionLabel = typeof input.editionLabel === "string" ? input.editionLabel.trim().slice(0, 200) : (editionKey === "electronic" ? "电子版" : "");
  const now = new Date().toISOString();

  const savedId = db.transaction(() => {
    const requestedId = typeof input.id === "string" && input.id.trim() ? input.id.trim().slice(0, 128) : "";
    const existing = requestedId
      ? db.prepare("SELECT id, created_at AS createdAt FROM reading_notes WHERE id=? AND account_id=?").get(requestedId, account) as { id: string; createdAt: string } | undefined
      : undefined;
    if (requestedId && !existing) {
      const otherAccount = db.prepare("SELECT 1 FROM reading_notes WHERE id=?").get(requestedId);
      if (otherAccount) throw new Error("无权修改此笔记");
    }
    const id = existing ? existing.id : (requestedId || randomUUID());
    const createdAt = existing ? existing.createdAt : now;
    if (existing) {
      db.prepare(`
        UPDATE reading_notes
        SET book_id=?, series_id=?, reading_entry_id=?, edition_key=?, edition_label=?,
            quote=?, thought=?, markdown=?, location=?, recorded_at=?, tags=?, updated_at=?
        WHERE id=? AND account_id=?
      `).run(bookId, seriesId, readingEntryId, editionKey, editionLabel, quote, thought, markdown, location, input.recordedAt, JSON.stringify(tags), now, id, account);
    } else {
      db.prepare(`
        INSERT INTO reading_notes
          (id, account_id, book_id, series_id, reading_entry_id, edition_key, edition_label,
           quote, thought, markdown, location, recorded_at, tags, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, account, bookId, seriesId, readingEntryId, editionKey, editionLabel, quote, thought, markdown, location, input.recordedAt, JSON.stringify(tags), createdAt, now);
    }
    if (Array.isArray(input.sources)) {
      const links = validateLinks(db, input.sources);
      db.prepare("DELETE FROM note_review_links WHERE note_id=?").run(id);
      const insertLink = db.prepare(`
        INSERT OR REPLACE INTO note_review_links (note_id, review_id, quote_snapshot, block_index, created_at)
        VALUES (?, ?, ?, ?, ?)
      `);
      for (const link of links) {
        insertLink.run(id, link.reviewId, link.quoteSnapshot ?? "", link.blockIndex ?? -1, now);
      }
    }
    return id;
  })();

  const note = getNote(db, account, savedId);
  if (!note) return { ok: false, msg: "笔记保存失败" };
  return { ok: true, note };
}

export function noteCommands(D: () => DB, account = "local") {
  return {
    "notes:list": (query?: NoteQuery): ReadingNoteRow[] => listNotes(D(), account, query || {}),
    "notes:get": (id: string): ReadingNoteRow | null => getNote(D(), account, id),
    "notes:forBook": (bookId: string): ReadingNoteRow[] => {
      if (typeof bookId !== "string" || !bookId) return [];
      return listNotes(D(), account, { bookId });
    },
    "notes:byReview": (reviewId: number): ReviewBacklink[] => {
      if (!Number.isSafeInteger(reviewId) || reviewId < 1) return [];
      const rows = dbNotesByReview(D(), account, reviewId);
      return rows;
    },
    "notes:forReading": (entryId: number): { count: number; notes: NoteReadingRef[] } => {
      if (!Number.isSafeInteger(entryId) || entryId < 1) return { count: 0, notes: [] };
      const rows = D().prepare(`
        SELECT n.id, b.title AS bookTitle, COALESCE(NULLIF(s.zh_name,''), s.name, '') AS seriesName,
          n.location, n.recorded_at AS recordedAt
        FROM reading_notes n
        LEFT JOIN books b ON b.id=n.book_id
        LEFT JOIN series s ON s.id=COALESCE(n.series_id, b.series_id)
        WHERE n.account_id=? AND n.reading_entry_id=?
        ORDER BY n.recorded_at DESC, n.updated_at DESC
      `).all(account, entryId) as { id: string; bookTitle: string | null; seriesName: string; location: string; recordedAt: string }[];
      return {
        count: rows.length,
        notes: rows.map((row) => ({
          id: row.id,
          title: noteDisplayTitle({ bookTitle: row.bookTitle || "", seriesName: row.seriesName, location: row.location }),
          recordedAt: row.recordedAt
        }))
      };
    },
    "notes:save": (input: NoteSaveInput) => {
      try {
        return saveNote(D(), account, input);
      } catch (error) {
        return { ok: false as const, msg: error instanceof Error ? error.message : "笔记保存失败" };
      }
    },
    "notes:delete": (id: string): { ok: boolean; msg?: string } => {
      if (typeof id !== "string" || !id) return { ok: false, msg: "笔记编号无效" };
      const info = D().prepare("DELETE FROM reading_notes WHERE id=? AND account_id=?").run(id, account);
      return { ok: info.changes > 0, msg: info.changes > 0 ? undefined : "笔记不存在" };
    },
    "notes:setLinks": (noteId: string, links: NoteLinkInput[]): { ok: boolean; sources?: NoteSourceLink[]; msg?: string } => {
      const db = D();
      if (typeof noteId !== "string" || !noteId) return { ok: false, msg: "笔记编号无效" };
      const own = db.prepare("SELECT 1 FROM reading_notes WHERE id=? AND account_id=?").get(noteId, account);
      if (!own) return { ok: false, msg: "笔记不存在" };
      const clean = validateLinks(db, links);
      const now = new Date().toISOString();
      db.transaction(() => {
        db.prepare("DELETE FROM note_review_links WHERE note_id=?").run(noteId);
        const stmt = db.prepare(`
          INSERT OR REPLACE INTO note_review_links (note_id, review_id, quote_snapshot, block_index, created_at)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (const link of clean) {
          stmt.run(noteId, link.reviewId, link.quoteSnapshot ?? "", link.blockIndex ?? -1, now);
        }
      })();
      return { ok: true, sources: loadSourcesForNotes(db, [noteId]).get(noteId) ?? [] };
    },
    "notes:reassignReading": (fromEntryId: number, toEntryId: number | null): { ok: boolean; updated: number; msg?: string } => {
      const db = D();
      if (!Number.isSafeInteger(fromEntryId) || fromEntryId < 1) return { ok: false, updated: 0, msg: "原阅读记录无效" };
      if (toEntryId !== null) {
        if (!Number.isSafeInteger(toEntryId) || toEntryId < 1 || toEntryId === fromEntryId) {
          return { ok: false, updated: 0, msg: "目标阅读记录无效" };
        }
        const fromRow = db.prepare("SELECT book_id AS bookId FROM reading_entries WHERE id=? AND account_id=?").get(fromEntryId, account) as { bookId: string } | undefined;
        const toRow = db.prepare("SELECT book_id AS bookId FROM reading_entries WHERE id=? AND account_id=?").get(toEntryId, account) as { bookId: string } | undefined;
        if (!fromRow || !toRow || fromRow.bookId !== toRow.bookId) {
          return { ok: false, updated: 0, msg: "只能转关联到同一本书的其他阅读记录" };
        }
      }
      const info = db.prepare(`
        UPDATE reading_notes SET reading_entry_id=?, updated_at=?
        WHERE account_id=? AND reading_entry_id=?
      `).run(toEntryId, new Date().toISOString(), account, fromEntryId);
      return { ok: true, updated: info.changes };
    }
  };
}

function dbNotesByReview(db: DB, account: string, reviewId: number): ReviewBacklink[] {
  const rows = db.prepare(`
    SELECT n.id AS noteId, n.book_id AS bookId, b.title AS bookTitle,
      COALESCE(NULLIF(s.zh_name,''), s.name, '') AS seriesName,
      n.location, n.recorded_at AS recordedAt, l.quote_snapshot AS quoteSnapshot,
      CASE WHEN n.quote <> '' THEN 1 ELSE 0 END AS hasQuote
    FROM note_review_links l
    JOIN reading_notes n ON n.id=l.note_id
    LEFT JOIN books b ON b.id=n.book_id AND b.deleted_at IS NULL
    LEFT JOIN series s ON s.id=COALESCE(n.series_id, b.series_id)
    WHERE l.review_id=? AND n.account_id=?
    ORDER BY n.recorded_at DESC, n.updated_at DESC
  `).all(reviewId, account) as {
    noteId: string;
    bookId: string | null;
    bookTitle: string | null;
    seriesName: string;
    location: string;
    recordedAt: string;
    quoteSnapshot: string;
    hasQuote: number;
  }[];
  return rows.map((row) => ({
    noteId: row.noteId,
    bookId: row.bookTitle !== null ? row.bookId : null,
    title: noteDisplayTitle({ bookTitle: row.bookTitle || "", seriesName: row.seriesName, location: row.location }),
    location: row.location || "",
    recordedAt: row.recordedAt || "",
    quoteSnapshot: row.quoteSnapshot || "",
    hasQuote: Boolean(row.hasQuote)
  }));
}

export { FINISHED_SQL };
