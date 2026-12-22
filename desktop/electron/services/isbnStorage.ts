import { randomUUID } from "node:crypto";
import type { DB } from "../db";
import { normalizeIsbn } from "../../shared/isbnCore";
import {
  defaultPartLabels,
  isbnSourceUrl,
  normalizeDoubanSubject,
  type BookEdition,
  type EditionIsbn,
  type EditionIsbnItem,
  type IsbnEvidence,
  type IsbnMatch
} from "../../shared/isbn";
import { cleanupCoverFileIfUnused } from "./coverService";

export const ISBN_COLUMNS = {
  firstEditionIsbn: "first_edition_isbn",
  currentEditionIsbn: "current_edition_isbn"
} as const;

export class IsbnValidationError extends Error {}

function sanitizeEvidence(raw: unknown): IsbnEvidence | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const src = raw as Partial<IsbnEvidence>;
  const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 300) : "";
  return {
    title: text(src.title),
    publisher: text(src.publisher),
    date: text(src.date),
    language: text(src.language),
    edition: text(src.edition),
    format: text(src.format),
    translator: text(src.translator),
    ...(text(src.author) ? { author: text(src.author) } : {}),
    sources: Array.isArray(src.sources) ? [...new Set(src.sources.filter(
      url => typeof url === "string" && url.length <= 1500 && isbnSourceUrl(url)
    ))].slice(0, 6) : []
  };
}

export function validateEditionIsbn(value: unknown): EditionIsbn | null {
  if (value === null) return null;
  if (!value || typeof value !== "object" || !("isbn" in value) || typeof value.isbn !== "string" ||
      value.isbn.length > 100) throw new IsbnValidationError("ISBN 格式无效");
  const isbn = normalizeIsbn(value.isbn);
  if (!isbn) throw new IsbnValidationError("请输入校验位正确的 ISBN");
  const evidence = sanitizeEvidence((value as EditionIsbn).evidence);
  return evidence ? { isbn, evidence } : { isbn };
}

function cleanText(value: unknown, limit: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new IsbnValidationError("藏本版本字段格式无效");
  return value.trim().slice(0, limit);
}

export function validateBookEditions(value: unknown): BookEdition[] {
  if (!Array.isArray(value) || value.length > 50) throw new IsbnValidationError("藏本版本数据无效");
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new IsbnValidationError("藏本版本数据无效");
    const raw = item as Partial<BookEdition>;
    const id = raw.id === undefined ? undefined : cleanText(raw.id, 100) || undefined;
    const name = cleanText(raw.name, 120);
    const publishDate = cleanText(raw.publishDate, 40);
    const publisher = cleanText(raw.publisher, 200);
    const boxSet = cleanText(raw.boxSet, 200);
    const shelfLocation = cleanText(raw.shelfLocation, 120);
    const rawSubject = cleanText(raw.doubanSubject, 300);
    const doubanSubject = normalizeDoubanSubject(rawSubject);
    if (doubanSubject === null) {
      throw new IsbnValidationError("豆瓣 Subject 编号格式无效，请填写纯数字或豆瓣条目链接");
    }
    const evidence = sanitizeEvidence(raw.evidence);

    if (raw.isbns !== undefined && (!Array.isArray(raw.isbns) || raw.isbns.length > 20)) {
      throw new IsbnValidationError("藏本分册 ISBN 数量无效");
    }
    const rawIsbns = Array.isArray(raw.isbns) ? raw.isbns : [];
    const parsedIsbns: EditionIsbnItem[] = rawIsbns.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new IsbnValidationError("ISBN 格式无效");
      const label = cleanText((entry as Partial<EditionIsbnItem>).label, 60);
      const rawCode = (entry as Partial<EditionIsbnItem>).isbn;
      if (rawCode !== undefined && typeof rawCode !== "string") throw new IsbnValidationError("ISBN 格式无效");
      const trimmed = (rawCode || "").trim();
      if (trimmed.length > 100) throw new IsbnValidationError("ISBN 格式无效");
      if (!trimmed) return { label, isbn: "" };
      const normalized = normalizeIsbn(trimmed);
      if (!normalized) throw new IsbnValidationError("请输入校验位正确的 ISBN");
      return { label, isbn: normalized };
    });

    const requestedCount = raw.partCount;
    if (requestedCount !== undefined && (!Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 20)) {
      throw new IsbnValidationError("藏本分册数量须为 1～20 的整数");
    }
    const partCount = Math.max(parsedIsbns.length, requestedCount ?? 1);
    const labels = defaultPartLabels(partCount);
    const isbns: EditionIsbnItem[] = partCount === 1
      ? (parsedIsbns.length === 1 && parsedIsbns[0].isbn ? [{ label: "", isbn: parsedIsbns[0].isbn }] : parsedIsbns.length === 1 ? [{ label: "", isbn: "" }] : [])
      : Array.from({ length: partCount }, (_, index) => ({
        label: parsedIsbns[index]?.label || labels[index],
        isbn: parsedIsbns[index]?.isbn || ""
      }));

    return {
      ...(id ? { id } : {}),
      name,
      publishDate,
      publisher,
      partCount,
      isbns,
      boxSet,
      shelfLocation,
      doubanSubject,
      ...(evidence ? { evidence } : {})
    };
  });
}

function parseEditionIsbns(raw: string | null | undefined, partCount: number): EditionIsbnItem[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const items = arr
      .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
      .map((item) => ({
        label: typeof item.label === "string" ? item.label : "",
        isbn: typeof item.isbn === "string" ? item.isbn : ""
      }));
    if (partCount <= 1 && items.length === 1) return [{ label: "", isbn: items[0].isbn }];
    return items;
  } catch {
    return [];
  }
}

export function loadBookEditions(db: DB, bookIds: string[]): Record<string, BookEdition[]> {
  const out: Record<string, BookEdition[]> = {};
  if (!bookIds.length) return out;
  for (let i = 0; i < bookIds.length; i += 400) {
    const chunk = bookIds.slice(i, i + 400);
    const marks = chunk.map(() => "?").join(",");
    const rows = db.prepare(
      `SELECT id, book_id, name, publish_date, publisher, part_count, isbns_json, box_set, shelf_location,
              cover_file, douban_subject, source_json
       FROM book_editions WHERE book_id IN (${marks}) ORDER BY book_id, ord, created_at, id`
    ).all(...chunk) as {
      id: string;
      book_id: string;
      name: string;
      publish_date: string;
      publisher: string;
      part_count: number;
      isbns_json: string;
      box_set: string;
      shelf_location: string;
      cover_file: string;
      douban_subject: string;
      source_json: string;
    }[];
    for (const r of rows) {
      let evidence: IsbnEvidence | undefined;
      if (r.source_json) {
        try { evidence = JSON.parse(r.source_json) as IsbnEvidence; }
        catch { evidence = undefined; }
      }
      const edition: BookEdition = {
        id: r.id,
        name: r.name || "",
        publishDate: r.publish_date || "",
        publisher: r.publisher || "",
        partCount: Math.max(1, Number(r.part_count) || 1),
        isbns: parseEditionIsbns(r.isbns_json, r.part_count),
        boxSet: r.box_set || "",
        shelfLocation: r.shelf_location || "",
        doubanSubject: r.douban_subject || "",
        cover: r.cover_file || "",
        ...(evidence ? { evidence } : {})
      };
      (out[r.book_id] ??= []).push(edition);
    }
  }
  return out;
}

export function saveBookEditions(db: DB, bookId: string, editions: BookEdition[], coversDir = ""): void {
  const at = new Date().toISOString();
  const prevRows = db
    .prepare("SELECT id, cover_file FROM book_editions WHERE book_id = ?")
    .all(bookId) as { id: string; cover_file: string }[];
  const existingCovers = new Map(prevRows.map((row) => [String(row.id), String(row.cover_file || "")]));
  const bookRow = db
    .prepare("SELECT cover_file, default_edition_id FROM books WHERE id = ?")
    .get(bookId) as { cover_file?: string; default_edition_id?: string } | undefined;

  db.prepare("DELETE FROM book_editions WHERE book_id = ?").run(bookId);

  const inserted: { id: string; coverFile: string }[] = [];
  if (editions.length) {
    const ins = db.prepare(
      `INSERT INTO book_editions (
         id, book_id, ord, name, publish_date, publisher, part_count, isbns_json,
         box_set, shelf_location, cover_file, douban_subject, source_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const usedIds = new Set<string>();
    const bindExistingBookCover =
      editions.length === 1 &&
      existingCovers.size === 0 &&
      Boolean(String(bookRow?.cover_file || "").trim()) &&
      !String(bookRow?.default_edition_id || "").trim();

    editions.forEach((ed, ord) => {
      let id = ed.id && ed.id.trim() ? ed.id.trim() : randomUUID();
      if (usedIds.has(id)) id = randomUUID();
      usedIds.add(id);
      const coverFile = existingCovers.get(id) || (bindExistingBookCover ? String(bookRow?.cover_file || "") : "");
      ins.run(
        id,
        bookId,
        ord,
        ed.name,
        ed.publishDate,
        ed.publisher,
        ed.partCount,
        JSON.stringify(ed.isbns),
        ed.boxSet,
        ed.shelfLocation,
        coverFile,
        ed.doubanSubject || "",
        ed.evidence ? JSON.stringify(ed.evidence) : "",
        at,
        at
      );
      inserted.push({ id, coverFile });
    });

    if (bindExistingBookCover && inserted[0]) {
      db.prepare("UPDATE books SET default_edition_id = ?, updated_at = ? WHERE id = ?").run(inserted[0].id, at, bookId);
    }
  }

  const prevDefault = String(bookRow?.default_edition_id || "");
  if (prevDefault && !inserted.some((item) => item.id === prevDefault)) {
    const fallback = inserted.find((item) => Boolean(item.coverFile));
    if (fallback) {
      db.prepare("UPDATE books SET default_edition_id = ?, cover_file = ?, cover_revision = lower(hex(randomblob(12))), updated_at = ? WHERE id = ?")
        .run(fallback.id, fallback.coverFile, at, bookId);
    } else {
      db.prepare("UPDATE books SET default_edition_id = '', updated_at = ? WHERE id = ?").run(at, bookId);
    }
  }

  if (coversDir) {
    const keptFiles = new Set(inserted.map((item) => item.coverFile).filter(Boolean));
    for (const file of existingCovers.values()) {
      if (file && !keptFiles.has(file)) cleanupCoverFileIfUnused(db, file, coversDir);
    }
  }
}

export function storedEditionIsbn(isbn: string | null, source: string | null): EditionIsbn | null {
  if (!isbn) return null;
  if (!source) return { isbn };
  try { return { isbn, evidence: JSON.parse(source) as IsbnEvidence }; }
  catch { return { isbn }; }
}

export function isbnMatches(db: DB, numbers: string[], bookId: string): IsbnMatch[] {
  if (!Array.isArray(numbers) || numbers.length > 80 || typeof bookId !== "string") return [];
  const isbns = [...new Set(numbers.map(value => typeof value === "string" && value.length <= 100
    ? normalizeIsbn(value) : null).filter(Boolean))];
  if (!isbns.length) return [];
  const marks = isbns.map(() => "?").join(",");
  const rows = db.prepare(`SELECT id, title, volume, isbn, source, author FROM (
    SELECT b.id, b.title, b.series_index AS volume, b.current_edition_isbn AS isbn,
      b.current_edition_isbn_source AS source,
      COALESCE((SELECT group_concat(a.name,'、') FROM book_authors ba JOIN authors a ON a.id=ba.author_id WHERE ba.book_id=b.id),'') AS author
      FROM books b WHERE b.deleted_at IS NULL AND b.id<>?
      AND b.current_edition_isbn IN (${marks})
    UNION ALL
    SELECT b.id, b.title, b.series_index AS volume, json_extract(j.value, '$.isbn') AS isbn,
      COALESCE(NULLIF(e.source_json, ''), b.current_edition_isbn_source) AS source,
      COALESCE((SELECT group_concat(a.name,'、') FROM book_authors ba JOIN authors a ON a.id=ba.author_id WHERE ba.book_id=b.id),'') AS author
      FROM book_editions e
      JOIN books b ON b.id=e.book_id
      JOIN json_each(e.isbns_json) j
      WHERE b.deleted_at IS NULL AND b.id<>?
      AND json_extract(j.value, '$.isbn') IN (${marks})
  ) ORDER BY title, id`)
    .all(bookId, ...isbns, bookId, ...isbns) as (Omit<IsbnMatch, "currentEditionIsbn"> & { isbn: string; source: string | null })[];
  const seen = new Set<string>();
  const out: IsbnMatch[] = [];
  for (const { isbn, source, ...row } of rows) {
    const key = `${row.id}:${isbn}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...row,
      currentEditionIsbn: storedEditionIsbn(isbn, source) ?? { isbn }
    });
  }
  return out;
}

export function legacyIsbns(db: DB, id: string): string[] {
  const values = db.prepare(`SELECT v.val FROM book_field_values v JOIN fields f ON f.id=v.field_id
    WHERE v.book_id=? AND f.deleted_at IS NULL AND v.ord>=0 AND (lower(f.label) LIKE '%isbn%' OR lower(f.key) LIKE '%isbn%')`)
    .pluck().all(id) as string[];
  return [...new Set(values.map(normalizeIsbn).filter((value): value is string => !!value))];
}
