import { randomUUID } from "node:crypto";
import type { DB } from "../db";
import type { BookPatch, BookRow } from "../../shared/types";
import { isSameSeriesVolume, type NewBookInput, type NewBookOptions, type NewBookResult, type DraftBookInput, type SeriesVolume } from "../../shared/bookCreation";
import { BOOK_AI_GROUPS } from "../../shared/bookAi";
import { seriesDisplay } from "../../shared/seriesText";
import { getBook } from "./bookService";
import { copyCoverFor, renameCoverFor } from "./coverService";
import { setCustom } from "./fieldService";
import { rebuildFts } from "../db/fts";
import { createCategory } from "./categoryService";
import { saveReadingWish } from "./readingFeatures";
import { ISBN_COLUMNS, saveBookEditions, validateBookEditions, validateEditionIsbn } from "./isbnStorage";
import { normalizeOwnershipStates } from "../../shared/ownershipStates";

/* 索引重写搬去了 db/fts，那边开库的迁移流程也要用。
   这里再导出一次，外部一直是从 editService 拿的 */
export { rebuildFts };

function now(): string {
  return new Date().toISOString();
}

/** 今天，按本地日历写 yyyy-mm-dd。补日期不能走 UTC，晚上八点后会写成明天 */
function localDay(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

/** 找一个系列，没有就按媒介建一个。系列名空串表示脱离系列 */
/**
 * 系列按名字认，没有才新建。
 * 系列有原名与译名两个名字，界面上给的是译名，所以两个都要比，
 * 只比 name 会在每次保存时把同一个系列新建一遍。
 */
function resolveSeries(db: DB, name: string, mediaType: string, originalName = ""): number | null {
  const n = name.trim();
  if (!n) return null;
  const hit = db
    .prepare("SELECT id FROM series WHERE media_type = ? AND (name = ? OR zh_name = ?) ORDER BY (name = ?) DESC")
    .get(mediaType, n, n, n) as any;
  if (hit) return hit.id;
  const original = originalName.trim();
  if (original && original !== n) {
    const originalHit = db.prepare("SELECT id FROM series WHERE media_type = ? AND name = ?").get(mediaType, original) as { id: number } | undefined;
    if (originalHit) return originalHit.id;
  }
  const info = db.prepare("INSERT INTO series (media_type, name, zh_name) VALUES (?, ?, ?)")
    .run(mediaType, original || n, original && original !== n ? n : "");
  return Number(info.lastInsertRowid);
}

function findOrCreateCategory(db: DB, name: string): number {
  const n = name.trim();
  const hit = db.prepare("SELECT id FROM categories WHERE name = ?").get(n) as any;
  if (hit) return hit.id;
  const maxOrd = (db.prepare("SELECT COALESCE(MAX(ord), 0) AS m FROM categories WHERE parent_id IS NULL").get() as any).m;
  const info = db.prepare("INSERT INTO categories (name, tier, ord, parent_id) VALUES (?, 0, ?, NULL)").run(n, maxOrd + 1);
  return Number(info.lastInsertRowid);
}

function findOrCreateAuthor(db: DB, name: string): number {
  const n = name.trim();
  const hit = db.prepare("SELECT id FROM authors WHERE name = ?").get(n) as any;
  if (hit) return hit.id;
  const info = db.prepare("INSERT INTO authors (name) VALUES (?)").run(n);
  return Number(info.lastInsertRowid);
}

/**
 * 全字段更新。只写传进来的字段，没传的保持原值。
 * 作者、分类、实体书是多对多，传进来就整组重写。
 */
export function updateBook(db: DB, id: string, p: BookPatch, coversDir = ""): BookRow | null {
  const cur = db.prepare("SELECT * FROM books WHERE id = ?").get(id) as any;
  if (!cur) return null;
  /* 封面文件跟着作者、书名、系列序号走，这几项动过就要重算文件名 */
  const renameCover =
    !!coversDir &&
    (p.title !== undefined || p.seriesIndex !== undefined || p.seriesName !== undefined || p.authors !== undefined);

  const sets: string[] = [];
  const vals: any[] = [];
  const put = (col: string, v: any) => {
    sets.push(col + " = ?");
    vals.push(v);
  };
  for (const key of Object.keys(ISBN_COLUMNS) as (keyof typeof ISBN_COLUMNS)[]) {
    if (p[key] === undefined) continue;
    const edition = validateEditionIsbn(p[key]);
    put(ISBN_COLUMNS[key], edition?.isbn ?? null);
    put(ISBN_COLUMNS[key] + "_source", edition?.evidence ? JSON.stringify(edition.evidence) : null);
  }
  const validatedEditions = p.editions !== undefined ? validateBookEditions(p.editions) : undefined;
  if (validatedEditions !== undefined && p.currentEditionIsbn === undefined) {
    const firstEditionCode = validatedEditions.flatMap((ed) => ed.isbns).find((item) => item.isbn)?.isbn ?? null;
    put("current_edition_isbn", firstEditionCode);
    if (!firstEditionCode || firstEditionCode !== cur.current_edition_isbn) {
      put("current_edition_isbn_source", null);
    }
  }
  if (p.firstEditionPublisher !== undefined) {
    put("first_edition_publisher", String(p.firstEditionPublisher).trim().slice(0, 200));
  }

  if (p.title !== undefined) put("title", String(p.title).trim() || cur.title);
  if (p.subtitle !== undefined) put("subtitle", String(p.subtitle).trim());
  if (p.originalTitle !== undefined) put("original_title", String(p.originalTitle).trim());
  if (p.originalSubtitle !== undefined) put("original_subtitle", String(p.originalSubtitle).trim());
  if (p.mediaType !== undefined && p.mediaType) put("media_type", p.mediaType);
  if (p.country !== undefined) put("country", String(p.country).trim());
  if (p.publishDate !== undefined) {
    const d = String(p.publishDate).trim();
    put("publish_date", d);
    const m = d.match(/^(\d{4})/);
    put("publish_year", m ? Number(m[1]) : null);
  }
  /* 已读与正在阅读互斥。两盏灯都亮时以已读为准；勾上时只补缺的日期，
     取消勾选只落开关，日期留着。明确传入的日期永远优先，传空串就是清空 */
  let readFlag: number | undefined;
  let readingFlag: number | undefined;
  if (p.isRead !== undefined) readFlag = p.isRead ? 1 : 0;
  if (p.isReading !== undefined) readingFlag = p.isReading ? 1 : 0;
  if (p.isRead === true) readingFlag = 0;
  else if (p.isReading === true) readFlag = 0;
  if (readFlag !== undefined) put("is_read", readFlag);
  if (readingFlag !== undefined) put("is_reading", readingFlag);
  if (p.isRead === true && p.readDate === undefined && !String(cur.read_date || "").trim()) {
    put("read_date", localDay());
  }
  if (p.isReading === true && p.isRead !== true && p.readStart === undefined && !String(cur.read_start || "").trim()) {
    put("read_start", localDay());
  }
  if (p.readDate !== undefined) put("read_date", String(p.readDate).trim());
  if (p.readStart !== undefined) put("read_start", String(p.readStart).trim());
  if (p.rating !== undefined) put("rating", p.rating == null || p.rating <= 0 ? null : p.rating);
  if (p.note !== undefined) put("note", String(p.note));
  if (p.seriesIndex !== undefined) put("series_index", p.seriesIndex == null ? null : p.seriesIndex);
  let nextSeriesId: number | null | undefined;
  if (p.seriesName !== undefined) {
    const media = p.mediaType || cur.media_type;
    nextSeriesId = resolveSeries(db, String(p.seriesName), media, p.seriesOriginal || "");
    put("series_id", nextSeriesId);
  } else if (!cur.series_id && p.seriesOriginal?.trim()) {
    nextSeriesId = resolveSeries(db, p.seriesOriginal, p.mediaType || cur.media_type);
    put("series_id", nextSeriesId);
  } else if (p.mediaType !== undefined && p.mediaType !== cur.media_type && cur.series_id) {
    /* 换媒介时系列也要跟着换到新媒介那一条，否则系列视图里小说漫画串了 */
    const s = db.prepare("SELECT name FROM series WHERE id = ?").get(cur.series_id) as any;
    nextSeriesId = s ? resolveSeries(db, s.name, p.mediaType) : null;
    put("series_id", nextSeriesId);
  }

  /* 换系列时清除旧覆盖，同时保留这次补丁明确提供的原名。 */
  const seriesChanged = nextSeriesId !== undefined && nextSeriesId !== cur.series_id;
  if (seriesChanged || p.seriesOriginal !== undefined) {
    const sid = nextSeriesId !== undefined ? nextSeriesId : cur.series_id;
    if (!sid) {
      put("series_original_override", null);
    } else {
      const shared = String((db.prepare("SELECT name FROM series WHERE id = ?").get(sid) as any)?.name || "");
      const submitted = String(p.seriesOriginal == null ? "" : p.seriesOriginal).trim();
      const current = String(cur.series_original_override || "").trim() || shared;
      if (submitted && submitted !== shared && (seriesChanged || submitted !== current)) {
        put("series_original_override", submitted);
      } else if (seriesChanged || submitted !== current) {
        put("series_original_override", null);
      }
    }
  }
  if (p.coverFile !== undefined) put("cover_file", String(p.coverFile));

  const run = db.transaction(() => {
    if (readingFlag === 1 || readFlag === 1 || p.readStart?.trim() || p.readDate?.trim()) {
      saveReadingWish(db, "local", id, null);
    } else if (p.wishDay !== undefined) saveReadingWish(db, "local", id, p.wishDay);
    if (validatedEditions !== undefined) {
      saveBookEditions(db, id, validatedEditions, coversDir);
      if (!sets.length) put("updated_at", now());
    }
    if (sets.length) {
      if (!sets.some((s) => s.startsWith("updated_at ="))) put("updated_at", now());
      db.prepare(`UPDATE books SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
    }
    if (p.authors) {
      const names = p.authors.map((s) => s.trim()).filter(Boolean);
      db.prepare("DELETE FROM book_authors WHERE book_id = ?").run(id);
      const ins = db.prepare("INSERT OR IGNORE INTO book_authors (book_id, author_id, role, ord) VALUES (?, ?, '著', ?)");
      names.forEach((n, i) => ins.run(id, findOrCreateAuthor(db, n), i));
    }
    const changedAuthorIds: number[] = [];
    if (p.authorOriginals !== undefined) {
      const bookAuthors = db
        .prepare(
          `SELECT ba.author_id AS authorId, a.original_name AS originalName
             FROM book_authors ba JOIN authors a ON a.id = ba.author_id
            WHERE ba.book_id = ?
            ORDER BY ba.ord, ba.author_id`
        )
        .all(id) as { authorId: number; originalName: string }[];
      const nextOriginals = p.authorOriginals.map((s) => String(s ?? "").trim());
      const updAuthor = db.prepare("UPDATE authors SET original_name = ? WHERE id = ?");
      if (nextOriginals.length === 0) {
        if (p.authors === undefined) {
          for (const row of bookAuthors) {
            if (String(row.originalName || "") !== "") {
              updAuthor.run("", row.authorId);
              changedAuthorIds.push(row.authorId);
            }
          }
        }
      } else {
        for (let i = 0; i < bookAuthors.length; i++) {
          const row = bookAuthors[i];
          const curOrig = String(row.originalName || "");
          if (i < nextOriginals.length) {
            const next = nextOriginals[i];
            if (p.authors !== undefined && !next) continue;
            if (next !== curOrig) {
              updAuthor.run(next, row.authorId);
              changedAuthorIds.push(row.authorId);
            }
          } else if (p.authors === undefined && curOrig !== "") {
            updAuthor.run("", row.authorId);
            changedAuthorIds.push(row.authorId);
          }
        }
      }
      if (changedAuthorIds.length && !sets.length) {
        db.prepare("UPDATE books SET updated_at = ? WHERE id = ?").run(now(), id);
      }
    }
    if (p.categories) {
      const previous = db.prepare(`SELECT c.name FROM book_categories bc
        JOIN categories c ON c.id=bc.category_id WHERE bc.book_id=?`).all(id) as { name: string }[];
      const names = [...new Set(p.categories.map((s) => s.trim()).filter(Boolean))];
      const additions = p.catalogTags?.create;
      if (additions !== undefined) {
        if (!Array.isArray(additions) || additions.length > 60) throw new Error("新标签数量无效");
        for (const item of additions) {
          const name = typeof item?.name === "string" ? item.name.trim() : "";
          if (!name || name.length > 80 || !names.includes(name) || !/^#[0-9a-f]{6}$/i.test(item.color) ||
              (item.parentId !== null && !Number.isSafeInteger(item.parentId))) throw new Error("新标签资料无效");
          const existing = db.prepare("SELECT parent_id FROM categories WHERE name=?").get(name) as { parent_id: number | null } | undefined;
          if (existing) {
            if (existing.parent_id !== item.parentId) throw new Error("同名标签位于其他分组");
          } else {
            const created = createCategory(db, name, item.parentId, item.color);
            if (!created.ok) throw new Error(created.msg || "新标签未能创建");
          }
        }
      }
      db.prepare("DELETE FROM book_categories WHERE book_id = ?").run(id);
      const ins = db.prepare("INSERT OR IGNORE INTO book_categories (book_id, category_id) VALUES (?, ?)");
      for (const n of names) ins.run(id, findOrCreateCategory(db, n));
      if (Array.isArray(p.catalogTags?.prune)) {
        const prune = new Set(p.catalogTags.prune);
        const remove = db.prepare(`DELETE FROM categories WHERE name=?
          AND (parent_id IS NOT NULL OR name NOT IN ('地区', '题材', '细分题材'))
          AND NOT EXISTS (SELECT 1 FROM categories child WHERE child.parent_id=categories.id)
          AND NOT EXISTS (SELECT 1 FROM book_categories bc WHERE bc.category_id=categories.id)`);
        for (const { name } of previous) if (prune.has(name) && !names.includes(name)) remove.run(name);
      }
    }
    /* 电子和私印可以与任一实体库存状态并存。 */
    let ebookCol: string | null = null;
    if (p.states !== undefined) {
      const names = normalizeOwnershipStates(p.states);
      db.prepare("DELETE FROM book_states WHERE book_id = ?").run(id);
      const ins = db.prepare("INSERT OR IGNORE INTO book_states (book_id, state) VALUES (?, ?)");
      for (const n of names) ins.run(id, n);
      /* 旧列跟着拥有状态走：有电子书就是有；移除原有的电子书时记为「无」，
         「无」和空白都不乱动，没点过电子书的书仍然保持空白 */
      if (names.includes("电子书")) ebookCol = "有";
      else if (cur.ebook_state.trim() === "有") ebookCol = "无";
    } else if (p.ebookState !== undefined) {
      const v = String(p.ebookState).trim();
      if (v === "有") {
        db.prepare("INSERT OR IGNORE INTO book_states (book_id, state) VALUES (?, '电子书')").run(id);
        ebookCol = "有";
      } else {
        /* 旧字段清空或设为「无」只撤掉电子书选项 */
        db.prepare("DELETE FROM book_states WHERE book_id = ? AND state = '电子书'").run(id);
      }
      ebookCol = v;
    }
    if (ebookCol !== null) {
      db.prepare("UPDATE books SET ebook_state = ?, updated_at = ? WHERE id = ?").run(ebookCol, now(), id);
    }
    /* 自定义字段走值表，传了哪个键就整组重写哪个 */
    if (p.custom) setCustom(db, id, p.custom);
    rebuildFts(db, id);
    if (changedAuthorIds.length) {
      const seenBooks = new Set<string>([id]);
      const findBooks = db.prepare("SELECT DISTINCT book_id FROM book_authors WHERE author_id = ? AND book_id <> ?");
      for (const authorId of changedAuthorIds) {
        const rows = findBooks.pluck().all(authorId, id) as string[];
        for (const otherBookId of rows) {
          if (seenBooks.has(otherBookId)) continue;
          seenBooks.add(otherBookId);
          rebuildFts(db, otherBookId);
        }
      }
    }
  });
  run();
  if (renameCover) renameCoverFor(db, id, coversDir);
  return getBook(db, id);
}

/** 只标已读或改评分时走这条，省掉全量重写。日期补缺的规矩与 updateBook 一致 */
export function setRead(db: DB, id: string, read: boolean): boolean {
  return db.transaction(() => {
    if (read) {
      saveReadingWish(db, "local", id, null);
      db.prepare(`UPDATE books SET is_read=1, is_reading=0,
        read_date=CASE WHEN TRIM(COALESCE(read_date,''))='' THEN ? ELSE read_date END,
        updated_at=? WHERE id=?`).run(localDay(), now(), id);
    } else {
      db.prepare("UPDATE books SET is_read=0, updated_at=? WHERE id=?").run(now(), id);
    }
    return true;
  })();
}

export function setRating(db: DB, id: string, rating: number | null): boolean {
  db.prepare("UPDATE books SET rating = ?, updated_at = ? WHERE id = ?").run(rating == null || rating <= 0 ? null : rating, now(), id);
  return true;
}

/** 删除是软删，deleted_at 一置列表就不再出现，误删还能恢复 */
export function deleteBook(db: DB, id: string): boolean {
  const info = db.prepare("UPDATE books SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL").run(now(), now(), id);
  return info.changes > 0;
}

export function restoreBook(db: DB, id: string): boolean {
  const info = db.prepare("UPDATE books SET deleted_at = NULL, updated_at = ? WHERE id = ?").run(now(), id);
  return info.changes > 0;
}

/** 副本标题顺延：已带（N）就加一，否则补（1）；(1) 这种半角括号也认 */
function nextCopyTitle(db: DB, base: string): string {
  const m = base.match(/^(.*?)\s*[（(](\d+)[)）]\s*$/);
  const stem = m ? m[1] : base;
  let n = m ? Number(m[2]) + 1 : 1;
  const taken = new Set(
    (db.prepare("SELECT title FROM books WHERE deleted_at IS NULL AND title LIKE ?").all(stem + "%") as any[]).map((r) => r.title)
  );
  while (taken.has(stem + "（" + n + "）")) n++;
  return stem + "（" + n + "）";
}

function nextBatchCopyTitle(title: string, exists: (candidate: string) => boolean): string {
  let number = 1;
  while (exists(`${title}副本${number}`)) number += 1;
  return `${title}副本${number}`;
}

/** 复制条目：整套关联一起复制。给了封面目录就连图片复制一份，改副本的封面不动原书 */
export function copyBook(db: DB, id: string, coversDir = "",
  nameCopy: (db: DB, title: string) => string = nextCopyTitle): BookRow | null {
  const src = db.prepare("SELECT * FROM books WHERE id = ? AND deleted_at IS NULL").get(id) as any;
  if (!src) return null;
  const nid = "local-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO books (id, title, subtitle, original_title, original_subtitle, media_type, series_id, series_index,
         series_original_override, country, is_mystery, publish_date, publish_year, first_edition_publisher, is_read, is_reading, read_start, read_date,
         rating, ebook_state, note, cover_file, default_edition_id, source, created_at, updated_at, first_edition_isbn, first_edition_isbn_source,
         current_edition_isbn, current_edition_isbn_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      nid, nameCopy(db, src.title), src.subtitle, src.original_title, src.original_subtitle, src.media_type,
      src.series_id, src.series_index, src.series_original_override, src.country, src.is_mystery, src.publish_date, src.publish_year,
      src.first_edition_publisher || "",
      src.is_read, src.is_reading, src.read_start, src.read_date, src.rating, src.ebook_state, src.note, src.cover_file, "",
      "local", now(), now(), src.first_edition_isbn, src.first_edition_isbn_source, src.current_edition_isbn, src.current_edition_isbn_source
    );
    const srcEditions = db.prepare(
      `SELECT id, ord, name, publish_date, publisher, part_count, isbns_json, box_set, shelf_location, cover_file, douban_subject, source_json
       FROM book_editions WHERE book_id = ? ORDER BY ord, created_at, id`
    ).all(id) as any[];
    if (srcEditions.length) {
      const insEd = db.prepare(
        `INSERT INTO book_editions (
           id, book_id, ord, name, publish_date, publisher, part_count, isbns_json, box_set, shelf_location, cover_file, douban_subject, source_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const copyAt = now();
      let copiedDefaultEditionId = "";
      for (const ed of srcEditions) {
        const newEdId = randomUUID();
        if (src.default_edition_id && String(ed.id) === String(src.default_edition_id)) {
          copiedDefaultEditionId = newEdId;
        }
        insEd.run(newEdId, nid, ed.ord, ed.name, ed.publish_date, ed.publisher, ed.part_count, ed.isbns_json, ed.box_set, ed.shelf_location, ed.cover_file || "", ed.douban_subject || "", ed.source_json, copyAt, copyAt);
      }
      if (copiedDefaultEditionId) {
        db.prepare("UPDATE books SET default_edition_id = ? WHERE id = ?").run(copiedDefaultEditionId, nid);
      }
    }
    db.prepare("INSERT OR IGNORE INTO book_authors (book_id, author_id, role, ord) SELECT ?, author_id, role, ord FROM book_authors WHERE book_id = ?").run(nid, id);
    db.prepare("INSERT OR IGNORE INTO book_categories (book_id, category_id) SELECT ?, category_id FROM book_categories WHERE book_id = ?").run(nid, id);
    db.prepare("INSERT OR IGNORE INTO book_states (book_id, state) SELECT ?, state FROM book_states WHERE book_id = ?").run(nid, id);
    db.prepare(
      "INSERT OR IGNORE INTO book_field_values (book_id, field_id, ord, val, num, day, ref) SELECT ?, field_id, ord, val, num, day, ref FROM book_field_values WHERE book_id = ?"
    ).run(nid, id);
    rebuildFts(db, nid);
  });
  run();
  if (coversDir) copyCoverFor(db, id, nid, coversDir);
  return getBook(db, nid);
}

/** 批量复制：一次事务里连着建，中途出错整批回滚，不留半套副本 */
export function copyBooks(db: DB, ids: string[], coversDir = ""): BookRow[] {
  const out: BookRow[] = [];
  const hasTitle = db.prepare("SELECT 1 FROM books WHERE title=? AND deleted_at IS NULL LIMIT 1");
  const run = db.transaction(() => {
    for (const id of new Set(ids)) {
      const b = copyBook(db, id, coversDir, (_, title) => nextBatchCopyTitle(title, candidate => !!hasTitle.get(candidate)));
      if (b) out.push(b);
    }
  });
  run();
  return out;
}

/** 新增对话框里可选的两个来源：全部系列与全部作者 */
export function newBookOptions(db: DB): NewBookOptions {
  const series = db
    .prepare("SELECT id, name, zh_name, media_type FROM series ORDER BY media_type, name")
    .all() as any[];
  const authors = db.prepare("SELECT id, name, original_name FROM authors ORDER BY name").all() as any[];
  return {
    series: series.map((s) => ({
      id: s.id,
      name: seriesDisplay(s.zh_name, s.name),
      mediaType: s.media_type
    })),
    authors: authors.map((a) => ({ id: a.id, name: a.name, originalName: String(a.original_name || "") }))
  };
}

const NEW_BOOK_MODES = new Set<string>(["series-one", "series-many", "author", "blank"]);

/**
 * 新建条目。系列模式按系列定媒介，作者模式只挂那一位作者，空白模式什么都不带。
 * 卷号不猜，留空让用户自己填；标题一律「未命名」，建完在表格里改。
 * 系列名下的作者照第一本在架成员抄，省得每册都重选一遍。
 * 整批在一个事务里建，任何一步失败全部回滚。
 */
export function createBooks(db: DB, input: NewBookInput): NewBookResult {
  const p = input || ({} as NewBookInput);
  if (p.mode === "series-complete") return completeSeries(db, p);
  if (!NEW_BOOK_MODES.has(String(p.mode))) return { ok: false, msg: "新增方式不对" };

  let count = 1;
  if (p.count !== undefined) {
    const n = Number(p.count);
    if (!Number.isInteger(n) || n < 1 || n > 100) return { ok: false, msg: "新增数量要在 1 到 100 之间" };
    count = n;
  }

  let seriesId: number | null = null;
  let mediaType = p.mediaType === "漫画" ? "漫画" : "小说";
  let authorRows: any[] = [];

  if (p.mode === "series-one" || p.mode === "series-many") {
    const sid = Number(p.seriesId);
    if (!Number.isInteger(sid) || sid <= 0) return { ok: false, msg: "请选择一个系列" };
    const s = db.prepare("SELECT id, media_type FROM series WHERE id = ?").get(sid) as any;
    if (!s) return { ok: false, msg: "这个系列不在库里" };
    seriesId = s.id;
    mediaType = s.media_type;
    /* 第一本在架成员，卷号空的排最后，照着它抄作者 */
    const first = db
      .prepare(
        "SELECT id FROM books WHERE series_id = ? AND deleted_at IS NULL ORDER BY series_index IS NULL, series_index, created_at, id LIMIT 1"
      )
      .get(sid) as any;
    if (first) {
      authorRows = db
        .prepare("SELECT author_id, role, ord FROM book_authors WHERE book_id = ? ORDER BY ord")
        .all(first.id) as any[];
    }
    /* 单本系列模式只建一本，多本才用 count */
    if (p.mode === "series-one") count = 1;
  } else if (p.mode === "author") {
    const aid = Number(p.authorId);
    if (!Number.isInteger(aid) || aid <= 0) return { ok: false, msg: "请选择一位作者" };
    if (!db.prepare("SELECT id FROM authors WHERE id = ?").get(aid)) return { ok: false, msg: "这位作者不在库里" };
    authorRows = [{ author_id: aid, role: "著", ord: 0 }];
    count = 1;
  } else {
    count = 1;
  }

  const ids: string[] = [];
  const insBook = db.prepare(
    `INSERT INTO books (id, title, media_type, series_id, created_at, updated_at)
     VALUES (?, '未命名', ?, ?, ?, ?)`
  );
  const insAuthor = db.prepare("INSERT OR IGNORE INTO book_authors (book_id, author_id, role, ord) VALUES (?, ?, ?, ?)");

  const run = db.transaction(() => {
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      const at = now();
      insBook.run(id, mediaType, seriesId, at, at);
      for (const a of authorRows) insAuthor.run(id, a.author_id, a.role || "著", a.ord);
      rebuildFts(db, id);
      ids.push(id);
    }
  });

  try {
    run();
    return { ok: true, ids };
  } catch (e) {
    return { ok: false, msg: "新增失败：" + (e instanceof Error ? e.message : String(e)) };
  }
}

function completeSeries(db: DB, { seriesId, volumes }: NewBookInput): NewBookResult {
  if (!Number.isSafeInteger(seriesId) || !seriesId || seriesId < 1 ||
      !Array.isArray(volumes) || !volumes.length || volumes.length > 100) {
    return { ok: false, msg: "请选择系列，并填写 1 到 100 卷书目" };
  }
  const clean = (value: unknown, limit = 240) => typeof value === "string" ? value.trim().slice(0, limit) : "";
  const run = db.transaction((): NewBookResult => {
    const series = db.prepare("SELECT media_type FROM series WHERE id = ?").get(seriesId) as { media_type: string } | undefined;
    if (!series) throw new Error("这个系列已不存在");
    const known = db.prepare(`SELECT title, original_title AS originalTitle, series_index AS seriesIndex
      FROM books WHERE series_id = ? AND deleted_at IS NULL`).all(seriesId) as SeriesVolume[];
    const inherited = db.prepare(`SELECT id, country FROM books WHERE series_id = ? AND deleted_at IS NULL
      ORDER BY series_index IS NULL, series_index, created_at, id LIMIT 1`).get(seriesId) as { id: string; country: string } | undefined;
    const authors = inherited ? db.prepare(`SELECT a.name FROM book_authors ba
      JOIN authors a ON a.id = ba.author_id
      WHERE ba.book_id = ? ORDER BY ba.ord`).pluck().all(inherited.id) as string[] : [];
    const ids: string[] = [];
    const addedIndices: number[] = [];
    let skipped = 0;
    for (const [index, volume] of volumes.entries()) {
      const title = clean(volume?.title);
      const seriesIndex = volume?.seriesIndex ?? null;
      if (!title || title === "未命名" || (seriesIndex !== null &&
          (typeof seriesIndex !== "number" || !Number.isFinite(seriesIndex) || seriesIndex < 0 || seriesIndex > 10000))) {
        throw new Error("请检查书名和卷号");
      }
      const draft: DraftBookInput = {
        title, seriesIndex, seriesId, mediaType: series.media_type,
        originalTitle: clean(volume.originalTitle), subtitle: clean(volume.subtitle),
        originalSubtitle: clean(volume.originalSubtitle), publishDate: clean(volume.publishDate, 10),
        ...(volume.firstEditionPublisher !== undefined ? { firstEditionPublisher: clean(volume.firstEditionPublisher, 200) } : {}),
        ...(volume.firstEditionIsbn !== undefined ? { firstEditionIsbn: volume.firstEditionIsbn } : {}),
        ...(volume.editions !== undefined ? { editions: volume.editions } : {}),
        country: clean(volume.country) || inherited?.country || "", authors: Array.isArray(volume.authors) && volume.authors.length
          ? volume.authors.slice(0, 8).map((value) => clean(value)).filter(Boolean) : authors,
        ...(Array.isArray(volume.authorOriginals) && volume.authorOriginals.length
          ? { authorOriginals: volume.authorOriginals.slice(0, 8).map((value) => clean(value)).filter(Boolean) }
          : {}),
        note: clean(volume.note, 20_000),
        categories: Array.isArray(volume.categories) ? volume.categories.map((value) => clean(value)).filter(Boolean) : undefined,
        states: Array.isArray(volume.states) ? normalizeOwnershipStates(volume.states) : undefined,
        custom: volume.custom && typeof volume.custom === "object" && !Array.isArray(volume.custom) ?
          Object.fromEntries(Object.entries(volume.custom).filter(([, values]) => Array.isArray(values))
            .map(([key, values]) => [key, values.slice(0, 300).filter((value) => typeof value === "string")])) : undefined,
        isRead: typeof volume.isRead === "boolean" ? volume.isRead : undefined,
        isReading: typeof volume.isReading === "boolean" ? volume.isReading : undefined,
        wishDay: volume.wishDay,
        readStart: typeof volume.readStart === "string" ? clean(volume.readStart, 40) : undefined,
        readDate: typeof volume.readDate === "string" ? clean(volume.readDate, 40) : undefined,
        rating: volume.rating == null || (Number.isFinite(volume.rating) && volume.rating > 0 && volume.rating <= 10) ? volume.rating : undefined
      };
      if (known.some((book) => isSameSeriesVolume(book, draft as SeriesVolume))) { skipped++; continue; }
      const result = createDraftBook(db, draft);
      if (!result.ok || !result.book) throw new Error(result.msg || "新增书目失败");
      ids.push(result.book.id);
      addedIndices.push(index);
      known.push({ ...draft, title });
    }
    return { ok: true, ids, skipped, ...(ids.length ? { addedIndices } : {}) };
  });
  try { return run.immediate(); }
  catch (error) { return { ok: false, msg: error instanceof Error ? error.message : "批量补全失败" }; }
}

/**
 * 新建一条草稿。先插一行「未命名」，再交给 updateBook 写字段、分类、状态与索引，
 * 两段同一个事务，失败连空行一起回滚。
 * 系列给了 id 就用精确的那条并校验媒介；没给才按 seriesName 认，允许手动建系列。
 */
export function createDraftBook(db: DB, input: DraftBookInput): { ok: boolean; book?: BookRow; msg?: string } {
  const p = input || ({} as DraftBookInput);
  const patch: BookPatch = { ...p };

  if (Array.isArray(patch.authorOriginals) && patch.authorOriginals.every((s) => !String(s || "").trim())) {
    delete patch.authorOriginals;
  }

  let seriesId: number | null = null;
  let mediaType = p.mediaType || "小说";
  if (p.seriesId !== undefined && p.seriesId !== null) {
    const sid = Number(p.seriesId);
    if (!Number.isInteger(sid) || sid <= 0) return { ok: false, msg: "系列不对" };
    const s = db.prepare("SELECT id, media_type FROM series WHERE id = ?").get(sid) as any;
    if (!s) return { ok: false, msg: "这个系列不在库里" };
    if (p.mediaType && p.mediaType !== s.media_type) return { ok: false, msg: "媒介与系列不一致" };
    seriesId = s.id;
    mediaType = String(s.media_type);
    /* 精确系列已经定了，别让 updateBook 再按名字解析 */
    delete patch.seriesName;
    patch.mediaType = mediaType;
  }

  const id = randomUUID();
  const at = now();
  const run = db.transaction(() => {
    if (p.newCategories !== undefined) {
      if (!Array.isArray(p.newCategories) || p.newCategories.length > 5) throw new Error("新分类数量无效");
      const categories = new Set(patch.categories ?? []);
      const added = new Map<string, number>();
      const lookup = db.prepare("SELECT id, parent_id FROM categories WHERE name = ?");
      for (const item of p.newCategories) {
        const group = BOOK_AI_GROUPS.find((value) => value === item?.group);
        const name = typeof item?.name === "string" ? item.name.trim() : "";
        if (!group || !name || name.length > 80) throw new Error("新分类名称或分组无效");
        const count = (added.get(group) ?? 0) + 1;
        if (count > (group === "地区" ? 1 : 2)) throw new Error("新分类超过分组数量限制");
        added.set(group, count);
        const parent = lookup.get(group) as { id: number; parent_id: number | null } | undefined;
        if (!parent || parent.parent_id !== null) throw new Error("找不到分类分组「" + group + "」");
        const existing = lookup.get(name) as { parent_id: number | null } | undefined;
        if (existing && existing.parent_id !== parent.id) throw new Error("同名分类位于其他分组");
        if (!existing) {
          const result = createCategory(db, name, parent.id);
          if (!result.ok) throw new Error(result.msg || "创建分类失败");
        }
        categories.add(name);
      }
      patch.categories = [...categories];
    }
    db.prepare(
      `INSERT INTO books (id, title, media_type, series_id, created_at, updated_at)
       VALUES (?, '未命名', ?, ?, ?, ?)`
    ).run(id, mediaType, seriesId, at, at);
    const book = updateBook(db, id, patch);
    if (!book) throw new Error("写入失败");
    return book;
  });

  try {
    return { ok: true, book: run() };
  } catch (e) {
    return { ok: false, msg: "新增失败：" + (e instanceof Error ? e.message : String(e)) };
  }
}
