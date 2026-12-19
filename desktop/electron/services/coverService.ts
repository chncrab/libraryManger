import fs from "node:fs";
import path from "node:path";
import type { DB } from "../db";

export interface CoverResult {
  ok: boolean;
  cover?: string;
  msg?: string;
}

/** 文件名里不能出现的字符换成下划线，空白压成一个 */
function sanitize(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim();
}

/** 只有 books 与 book_editions 都不再引用该文件时，才从磁盘删除 */
export function cleanupCoverFileIfUnused(db: DB, fileName: string, coversDir: string): void {
  const cur = fileName ? path.basename(String(fileName)) : "";
  if (!cur || !coversDir) return;
  const usedInBooks = Number((db.prepare("SELECT COUNT(*) AS n FROM books WHERE cover_file = ?").get(cur) as any)?.n || 0);
  const usedInEditions = Number((db.prepare("SELECT COUNT(*) AS n FROM book_editions WHERE cover_file = ?").get(cur) as any)?.n || 0);
  if (usedInBooks === 0 && usedInEditions === 0) {
    const p = path.join(coversDir, cur);
    if (fs.existsSync(p)) {
      try {
        fs.rmSync(p, { force: true });
      } catch {
        /* 占用中就算了 */
      }
    }
  }
}

/**
 * 封面的名字就是书本身：作者-作品名-系列序号，没有序号就省掉尾巴。
 * 一张图对应哪本书看得见，把文件夹拿出去也能对上号。
 */
export function coverBaseName(db: DB, bookId: string): string {
  const r = db
    .prepare(
      `SELECT b.title, b.series_index AS idx,
              (SELECT a.name FROM book_authors ba JOIN authors a ON a.id = ba.author_id
                WHERE ba.book_id = b.id ORDER BY ba.ord LIMIT 1) AS author
         FROM books b WHERE b.id = ?`
    )
    .get(bookId) as any;
  if (!r) return "";
  const author = String(r.author || "").trim();
  const title = String(r.title || "").trim();
  const idx = r.idx == null ? "" : String(r.idx);
  const parts = [author, title || "未命名", idx].filter((x) => x !== "");
  return sanitize(parts.join("-"));
}

/**
 * 不撞车的文件名。别的书或别的藏本占了这个名字、或者目录里已经躺着同名文件，就往后加 -2 -3。
 * 当前要替换的那一张不算占用，换图时允许直接覆盖。
 */
export function uniqueCoverName(
  db: DB,
  bookId: string,
  coversDir: string,
  ext: string,
  suffix = "",
  excludeEditionId = ""
): string {
  const stem = coverBaseName(db, bookId) || bookId;
  const cleanSuffix = sanitize(suffix);
  const base = cleanSuffix ? `${stem}-${cleanSuffix}` : stem;

  const selfBook = db.prepare("SELECT cover_file FROM books WHERE id = ?").get(bookId) as any;
  const selfEdition = excludeEditionId
    ? (db.prepare("SELECT cover_file FROM book_editions WHERE id = ? AND book_id = ?").get(excludeEditionId, bookId) as any)
    : null;
  const selfFile = excludeEditionId
    ? String(selfEdition?.cover_file || "")
    : String(selfBook?.cover_file || "");

  const owned = new Set<string>();
  for (const r of db.prepare("SELECT cover_file FROM books WHERE cover_file <> '' AND id <> ?").all(bookId) as any[]) {
    owned.add(String(r.cover_file));
  }
  if (excludeEditionId) {
    if (selfBook?.cover_file && String(selfBook.cover_file) !== selfFile) {
      owned.add(String(selfBook.cover_file));
    }
    for (const r of db
      .prepare("SELECT cover_file FROM book_editions WHERE cover_file <> '' AND id <> ?")
      .all(excludeEditionId) as any[]) {
      owned.add(String(r.cover_file));
    }
  } else {
    for (const r of db
      .prepare("SELECT cover_file FROM book_editions WHERE cover_file <> '' AND book_id <> ?")
      .all(bookId) as any[]) {
      owned.add(String(r.cover_file));
    }
    const multiOther = db
      .prepare("SELECT cover_file FROM book_editions WHERE cover_file <> '' AND book_id = ?")
      .all(bookId) as any[];
    if (multiOther.length > 1) {
      for (const r of multiOther) {
        if (String(r.cover_file) !== selfFile) owned.add(String(r.cover_file));
      }
    }
  }

  let name = base + ext;
  let i = 2;
  while (owned.has(name) || (coversDir && name !== selfFile && fs.existsSync(path.join(coversDir, name)))) {
    name = base + "-" + i + ext;
    i++;
  }
  return name;
}

/**
 * 书名、作者、系列序号变了以后，封面文件跟着改名。
 * 这是真改名，不重新生成图片。
 */
export function renameCoverFor(db: DB, bookId: string, coversDir: string): string {
  const b = db.prepare("SELECT cover_file FROM books WHERE id = ?").get(bookId) as any;
  if (!b || !b.cover_file) return "";
  const old = String(b.cover_file);
  const from = path.join(coversDir, path.basename(old));
  if (!fs.existsSync(from)) return old;

  const ext = (path.extname(old) || ".jpg").toLowerCase();
  const want = uniqueCoverName(db, bookId, coversDir, ext);
  if (want === old) return old;

  const to = path.join(coversDir, want);
  try {
    if (fs.existsSync(to)) fs.rmSync(to, { force: true });
    fs.renameSync(from, to);
  } catch {
    return old;
  }
  const t = new Date().toISOString();
  db.prepare("UPDATE books SET cover_file = ?, updated_at = ? WHERE id = ?").run(want, t, bookId);
  db.prepare("UPDATE book_editions SET cover_file = ?, updated_at = ? WHERE book_id = ? AND cover_file = ?").run(want, t, bookId, old);
  return want;
}

/**
 * 换封面：把选中的图片拷进库旁的 covers 目录，改 books.cover_file（或指定藏本的 cover_file）。
 * 旧图无其他引用时当场删掉，目录里不留无用副本。
 */
export function setCoverFromFile(
  db: DB,
  bookId: string,
  src: string,
  coversDir: string,
  editionId?: string
): CoverResult {
  const b = db.prepare("SELECT cover_file, default_edition_id FROM books WHERE id = ?").get(bookId) as any;
  if (!b) return { ok: false, msg: "书不存在" };
  if (!fs.existsSync(src)) return { ok: false, msg: "找不到这张图片" };

  const ext = (path.extname(src) || ".jpg").toLowerCase();
  if (![".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"].includes(ext)) {
    return { ok: false, msg: "只支持 jpg、png、webp、gif、bmp" };
  }
  fs.mkdirSync(coversDir, { recursive: true });

  const oldBookCover = b.cover_file ? path.basename(String(b.cover_file)) : "";
  const t = new Date().toISOString();

  if (editionId) {
    const ed = db
      .prepare("SELECT id, name, cover_file FROM book_editions WHERE id = ? AND book_id = ?")
      .get(editionId, bookId) as any;
    if (!ed) return { ok: false, msg: "找不到对应的藏本版本" };
    const oldEdCover = ed.cover_file ? path.basename(String(ed.cover_file)) : "";
    const editionsCount = Number((db.prepare("SELECT COUNT(*) AS n FROM book_editions WHERE book_id = ?").get(bookId) as any)?.n || 0);
    const suffix = String(ed.name || "").trim() || "藏本";
    const name = uniqueCoverName(db, bookId, coversDir, ext, suffix, editionId);
    const dest = path.join(coversDir, name);
    try {
      if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest);
    } catch {
      return { ok: false, msg: "图片写不进封面目录" };
    }
    db.prepare("UPDATE book_editions SET cover_file = ?, updated_at = ? WHERE id = ? AND book_id = ?").run(name, t, editionId, bookId);

    const promoteAsDefault = String(b.default_edition_id || "") === editionId || !oldBookCover || editionsCount <= 1;
    if (promoteAsDefault) {
      db.prepare("UPDATE books SET cover_file = ?, default_edition_id = ?, updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?")
        .run(name, editionId, t, bookId);
    } else {
      db.prepare("UPDATE books SET updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?").run(t, bookId);
    }

    if (oldEdCover && oldEdCover !== name) cleanupCoverFileIfUnused(db, oldEdCover, coversDir);
    if (promoteAsDefault && oldBookCover && oldBookCover !== name) cleanupCoverFileIfUnused(db, oldBookCover, coversDir);
    return { ok: true, cover: name };
  }

  const name = uniqueCoverName(db, bookId, coversDir, ext);
  const dest = path.join(coversDir, name);
  try {
    if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest);
  } catch {
    return { ok: false, msg: "图片写不进封面目录" };
  }

  const editions = db.prepare("SELECT id, cover_file FROM book_editions WHERE book_id = ? ORDER BY ord, created_at, id").all(bookId) as any[];
  if (editions.length === 1) {
    const sole = editions[0];
    const oldEdCover = sole.cover_file ? path.basename(String(sole.cover_file)) : "";
    db.prepare("UPDATE book_editions SET cover_file = ?, updated_at = ? WHERE id = ?").run(name, t, sole.id);
    db.prepare("UPDATE books SET cover_file = ?, default_edition_id = ?, updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?")
      .run(name, sole.id, t, bookId);
    if (oldEdCover && oldEdCover !== name) cleanupCoverFileIfUnused(db, oldEdCover, coversDir);
  } else {
    db.prepare("UPDATE books SET cover_file = ?, default_edition_id = '', updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?")
      .run(name, t, bookId);
  }

  if (oldBookCover && oldBookCover !== name) cleanupCoverFileIfUnused(db, oldBookCover, coversDir);
  return { ok: true, cover: name };
}

/** 将指定藏本的封面设为这本书的默认显示封面 */
export function setDefaultEditionCover(db: DB, bookId: string, editionId: string, coversDir = ""): CoverResult {
  const b = db.prepare("SELECT cover_file FROM books WHERE id = ?").get(bookId) as any;
  if (!b) return { ok: false, msg: "书不存在" };
  const ed = db
    .prepare("SELECT id, cover_file FROM book_editions WHERE id = ? AND book_id = ?")
    .get(editionId, bookId) as any;
  if (!ed) return { ok: false, msg: "找不到对应的藏本版本" };
  const nextCover = ed.cover_file ? path.basename(String(ed.cover_file)) : "";
  if (!nextCover) return { ok: false, msg: "该藏本还没有封面" };

  const oldBookCover = b.cover_file ? path.basename(String(b.cover_file)) : "";
  const t = new Date().toISOString();
  db.prepare("UPDATE books SET cover_file = ?, default_edition_id = ?, updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?")
    .run(nextCover, editionId, t, bookId);
  if (oldBookCover && oldBookCover !== nextCover) cleanupCoverFileIfUnused(db, oldBookCover, coversDir);
  return { ok: true, cover: nextCover };
}

/** 移除封面：指定 editionId 时移除该藏本封面，否则移除全书默认封面 */
export function resetCover(db: DB, bookId: string, coversDir: string, editionId?: string): CoverResult {
  const b = db.prepare("SELECT cover_file, default_edition_id FROM books WHERE id = ?").get(bookId) as any;
  if (!b) return { ok: false, msg: "书不存在" };
  const t = new Date().toISOString();

  if (editionId) {
    const ed = db
      .prepare("SELECT id, cover_file FROM book_editions WHERE id = ? AND book_id = ?")
      .get(editionId, bookId) as any;
    if (!ed) return { ok: false, msg: "找不到对应的藏本版本" };
    const oldEdCover = ed.cover_file ? path.basename(String(ed.cover_file)) : "";
    if (!oldEdCover) return { ok: false, msg: "该藏本没有封面" };

    db.prepare("UPDATE book_editions SET cover_file = '', updated_at = ? WHERE id = ? AND book_id = ?").run(t, editionId, bookId);
    let nextBookCover = b.cover_file ? path.basename(String(b.cover_file)) : "";
    if (String(b.default_edition_id || "") === editionId || nextBookCover === oldEdCover) {
      const fallback = db
        .prepare("SELECT id, cover_file FROM book_editions WHERE book_id = ? AND cover_file <> '' ORDER BY ord, created_at, id LIMIT 1")
        .get(bookId) as any;
      nextBookCover = fallback ? path.basename(String(fallback.cover_file)) : "";
      const nextDefaultId = fallback ? String(fallback.id) : "";
      db.prepare("UPDATE books SET cover_file = ?, default_edition_id = ?, updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?")
        .run(nextBookCover, nextDefaultId, t, bookId);
    } else {
      db.prepare("UPDATE books SET updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?").run(t, bookId);
    }
    cleanupCoverFileIfUnused(db, oldEdCover, coversDir);
    return { ok: true, cover: nextBookCover };
  }

  const cur = b.cover_file ? path.basename(String(b.cover_file)) : "";
  if (!cur) return { ok: false, msg: "这本书没有封面" };

  db.prepare("UPDATE books SET cover_file = '', default_edition_id = '', updated_at = ?, cover_revision = lower(hex(randomblob(12))) WHERE id = ?").run(t, bookId);
  const editions = db.prepare("SELECT id, cover_file FROM book_editions WHERE book_id = ?").all(bookId) as any[];
  if (editions.length === 1 && path.basename(String(editions[0].cover_file || "")) === cur) {
    db.prepare("UPDATE book_editions SET cover_file = '', updated_at = ? WHERE id = ?").run(t, editions[0].id);
  }
  cleanupCoverFileIfUnused(db, cur, coversDir);
  return { ok: true, cover: "" };
}

/** 复制条目时给副本一份独立图片，改副本的封面不会动到原书 */
export function copyCoverFor(db: DB, fromBookId: string, toBookId: string, coversDir: string): string {
  const src = db.prepare("SELECT cover_file, default_edition_id FROM books WHERE id = ?").get(fromBookId) as any;
  const old = src && src.cover_file ? path.basename(String(src.cover_file)) : "";
  const copiedByOldFile = new Map<string, string>();
  const dstEditions = db
    .prepare("SELECT id, name, cover_file FROM book_editions WHERE book_id = ? ORDER BY ord, created_at, id")
    .all(toBookId) as any[];

  for (const ed of dstEditions) {
    const srcEdFile = ed.cover_file ? path.basename(String(ed.cover_file)) : "";
    if (!srcEdFile) continue;
    const fromEd = path.join(coversDir, srcEdFile);
    if (!fs.existsSync(fromEd)) continue;
    const ext = (path.extname(srcEdFile) || ".jpg").toLowerCase();
    const newEdFile = uniqueCoverName(db, toBookId, coversDir, ext, String(ed.name || "藏本"), String(ed.id));
    try {
      fs.copyFileSync(fromEd, path.join(coversDir, newEdFile));
      db.prepare("UPDATE book_editions SET cover_file = ? WHERE id = ?").run(newEdFile, ed.id);
      copiedByOldFile.set(srcEdFile, newEdFile);
    } catch {
      /* 拷贝失败保留原引用 */
    }
  }

  if (!old) return "";
  const targetDefault = db.prepare("SELECT default_edition_id FROM books WHERE id = ?").get(toBookId) as any;
  const defaultEdId = String(targetDefault?.default_edition_id || "");
  if (defaultEdId) {
    const defEd = dstEditions.find((ed) => String(ed.id) === defaultEdId);
    const mapped = defEd ? copiedByOldFile.get(path.basename(String(defEd.cover_file || ""))) : undefined;
    if (mapped) {
      db.prepare("UPDATE books SET cover_file = ? WHERE id = ?").run(mapped, toBookId);
      return mapped;
    }
  }

  const from = path.join(coversDir, old);
  if (!fs.existsSync(from)) return old;
  const ext = (path.extname(old) || ".jpg").toLowerCase();
  const name = uniqueCoverName(db, toBookId, coversDir, ext);
  try {
    fs.copyFileSync(from, path.join(coversDir, name));
  } catch {
    return old;
  }
  db.prepare("UPDATE books SET cover_file = ? WHERE id = ?").run(name, toBookId);
  return name;
}
