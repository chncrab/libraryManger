import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { AuthorDetails, AuthorIdentity, AuthorMergePreview, AuthorPatch, AuthorProfile } from "../../shared/authors";
import type { ReadingAttempt } from "../../shared/readingFeatures";
import type { DB } from "../db";
import { rebuildFts } from "../db/fts";
import { authorBooks } from "./readingFeatures";
import { readReviewFile } from "./reviewFiles";
import { listReviews } from "./reviewService";

const identity = "a.id, a.name, a.original_name AS originalName, a.country";
const details = `${identity}, a.aliases, a.bio, a.avatar_file AS avatar, a.avatar_revision AS avatarRevision`;
const byAuthor = "SELECT book_id FROM book_authors WHERE author_id=?";
const maxAvatar = 480 * 1024;
const maxAvatarFile = 12 * 1024 * 1024;
type AuthorRow = Omit<AuthorDetails, "favorite" | "aliases"> & { favorite: 0 | 1; aliases: string };

function shape(row: AuthorRow): AuthorDetails {
  let aliases: string[] = [];
  try {
    const value: unknown = JSON.parse(row.aliases);
    if (Array.isArray(value)) aliases = value.filter((item): item is string => typeof item === "string");
  } catch { /* Legacy or manually edited metadata remains readable. */ }
  return { ...row, aliases, favorite: Boolean(row.favorite) };
}

function asId(value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error("作者编号无效");
}

function lookupAuthor(db: DB, id: number, account = "local"): AuthorDetails | null {
  asId(id);
  const author = db.prepare(`SELECT ${details},
    EXISTS(SELECT 1 FROM author_favorites f WHERE f.author_id=a.id AND f.account_id=?) AS favorite,
    (SELECT COUNT(DISTINCT b.id) FROM books b JOIN book_authors ba ON ba.book_id=b.id
      WHERE ba.author_id=a.id AND b.deleted_at IS NULL) AS bookCount
    FROM authors a WHERE a.id=?`).get(account, id) as AuthorRow | undefined;
  return author ? shape(author) : null;
}

export function listAuthors(db: DB, account: string, bookId?: string): AuthorDetails[] {
  if (bookId !== undefined && (typeof bookId !== "string" || bookId.length > 256)) throw new Error("书目编号无效");
  const base = `SELECT ${details},
    EXISTS(SELECT 1 FROM author_favorites f WHERE f.author_id=a.id AND f.account_id=?) AS favorite,
    COUNT(DISTINCT b.id) AS bookCount,
    (SELECT AVG(r.rating) FROM reading_entries r JOIN books rated ON rated.id=r.book_id AND rated.deleted_at IS NULL
      WHERE r.account_id=? AND r.is_current=1 AND r.rating>0 AND r.rating<=10
        AND r.book_id IN (SELECT book_id FROM book_authors WHERE author_id=a.id)) AS averageRating,
    (SELECT MAX(NULLIF(MAX(r.read_start, r.read_date), '')) FROM reading_entries r
      JOIN books dated ON dated.id=r.book_id AND dated.deleted_at IS NULL
      WHERE r.account_id=? AND r.book_id IN (SELECT book_id FROM book_authors WHERE author_id=a.id)) AS lastReadDate
    FROM authors a JOIN book_authors ba ON ba.author_id=a.id
      JOIN books b ON b.id=ba.book_id AND b.deleted_at IS NULL`;
  const rows = db.prepare(bookId === undefined
    ? base + " GROUP BY a.id ORDER BY favorite DESC, a.name COLLATE NOCASE, a.id"
    : base + " WHERE EXISTS (SELECT 1 FROM book_authors link WHERE link.author_id=a.id AND link.book_id=?)" +
      " GROUP BY a.id ORDER BY (SELECT min(ord) FROM book_authors link WHERE link.author_id=a.id AND link.book_id=?), a.id")
    .all(account, account, account, ...(bookId === undefined ? [] : [bookId, bookId])) as AuthorRow[];
  return rows.map(shape);
}

export function getAuthorProfile(db: DB, account: string, id: number, reviewDir = ""): AuthorProfile | null {
  const author = lookupAuthor(db, id, account);
  if (!author) return null;
  const catalog = db.prepare(`SELECT b.id, b.cover_file AS cover, b.cover_revision AS coverVersion,
    CASE WHEN r.rating > 0 THEN r.rating ELSE NULL END AS rating
    FROM books b LEFT JOIN reading_entries r ON r.book_id=b.id AND r.account_id=? AND r.is_current=1
    WHERE b.deleted_at IS NULL AND b.id IN (${byAuthor})`).all(account, id) as
    { id: string; cover: string; coverVersion: string; rating: number | null }[];
  const extras = new Map(catalog.map((book) => [book.id, book]));
  const coauthors = new Map<string, AuthorIdentity[]>();
  const seen = new Set<string>();
  for (const { bookId, ...row } of db.prepare(`SELECT link.book_id AS bookId, ${identity}
    FROM book_authors link JOIN authors a ON a.id=link.author_id
    WHERE link.author_id<>? AND link.book_id IN (${byAuthor}) ORDER BY link.ord, a.id`).all(id, id) as
    (AuthorIdentity & { bookId: string })[]) {
    const key = bookId + "\0" + row.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const group = coauthors.get(bookId) || [];
    group.push(row);
    coauthors.set(bookId, group);
  }
  const books = authorBooks(db, account, id).map((book) => ({
    cover: "", coverVersion: "", rating: null, ...extras.get(book.id), ...book,
    coauthors: coauthors.get(book.id) || []
  }));
  const timeline = (db.prepare(`SELECT r.id, r.book_id AS bookId, b.title, r.is_current AS current,
    r.revision, CASE WHEN r.is_reading <> 0 THEN 'reading'
      WHEN r.is_read <> 0 OR r.read_date <> '' THEN 'completed' ELSE 'unmarked' END AS state,
    r.read_start AS start, r.read_date AS end, r.rating, r.note
    FROM reading_entries r JOIN books b ON b.id=r.book_id AND b.deleted_at IS NULL
    WHERE r.account_id=? AND b.id IN (${byAuthor})
      AND (r.is_reading<>0 OR r.is_read<>0 OR r.read_start<>'' OR r.read_date<>'' OR r.note<>'')
    ORDER BY COALESCE(NULLIF(r.read_date,''), r.read_start) DESC, r.id DESC`).all(account, id) as
    (Omit<ReadingAttempt, "current"> & { title: string; current: number })[])
    .map((row) => ({ ...row, current: Boolean(row.current) }));
  const assigned = new Map((db.prepare("SELECT review_id AS id, account_id AS account FROM author_review_owners").all() as
    { id: number; account: string }[]).map((row) => [row.id, row.account]));
  const bookIds = new Set(books.map((book) => book.id));
  const seriesIds = new Set(books.map((book) => book.seriesId).filter(Boolean));
  const reviews = listReviews(db).filter((review) =>
    (review.kind === "book" && review.bookId && bookIds.has(review.bookId) ||
     review.kind === "series" && review.seriesId && seriesIds.has(review.seriesId)) &&
    (assigned.get(review.id) ?? (account === "local" ? "local" : "owner")) === account
  ).map(({ id, kind, title, bookId, seriesId, grade, rating, happenedAt, fileName, md }) => {
    let body = md || "";
    if (!body && reviewDir && fileName) {
      try { body = readReviewFile(reviewDir, fileName)?.md || ""; } catch { /* Stale index; the title is still usable. */ }
    }
    return { id, kind, title, bookId, seriesId, grade, rating, happenedAt, excerpt: body.replace(/\s+/g, " ").trim().slice(0, 150) };
  });
  return { ...author, books, timeline, reviews };
}

export function setAuthorFavorite(db: DB, account: string, id: number, favorite: boolean): boolean {
  if (!lookupAuthor(db, id) || typeof favorite !== "boolean") throw new Error("作者收藏数据无效");
  if (favorite) db.prepare("INSERT OR IGNORE INTO author_favorites VALUES (?,?,?)").run(account, id, new Date().toISOString());
  else db.prepare("DELETE FROM author_favorites WHERE account_id=? AND author_id=?").run(account, id);
  return favorite;
}

function text(value: unknown, size: number): string {
  if (typeof value !== "string" || value.length > size || value.includes("\0")) throw new Error("作者资料格式无效");
  return value.trim();
}

export function authorAliases(value: unknown, name: string, originalName: string): string[] {
  if (!Array.isArray(value) || value.length > 100) throw new Error("作者别名格式无效");
  const seen = new Set([name.normalize("NFKC"), originalName.normalize("NFKC")]);
  return value.map((item) => text(item, 180)).filter((item) => {
    const key = item.normalize("NFKC");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renamePersonalAuthorRows(db: DB, before: string, after: string) {
  if (before === after) return;
  for (const table of ["author_wishes", "author_picks"]) {
    db.prepare(`UPDATE OR IGNORE ${table} SET author=? WHERE author=?`).run(after, before);
    db.prepare(`DELETE FROM ${table} WHERE author=?`).run(before);
  }
}

export function updateAuthorProfile(db: DB, id: number, patch: AuthorPatch): void {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("作者资料格式无效");
  db.transaction(() => {
    const old = lookupAuthor(db, id);
    if (!old) throw new Error("作者不存在");
    const name = patch.name === undefined ? old.name : text(patch.name, 256);
    const originalName = patch.originalName === undefined ? old.originalName : text(patch.originalName, 256);
    const country = patch.country === undefined ? old.country : text(patch.country, 80);
    const bio = patch.bio === undefined ? old.bio : text(patch.bio, 8000);
    const aliases = authorAliases(patch.aliases ?? old.aliases, name, originalName);
    if (!name) throw new Error("请填写作者姓名");
    if (name !== old.name && db.prepare("SELECT 1 FROM authors WHERE name=? AND id<>?").get(name, id)) {
      throw new Error("这个姓名已对应另一位作者，请核对身份再决定是否合并");
    }
    if (name === old.name && originalName === old.originalName && country === old.country &&
        bio === old.bio && JSON.stringify(aliases) === JSON.stringify(old.aliases)) return;
    db.prepare(`UPDATE authors SET name=?, original_name=?, country=?, aliases=?, bio=?, updated_at=? WHERE id=?`)
      .run(name, originalName, country, JSON.stringify(aliases), bio, new Date().toISOString(), id);
    renamePersonalAuthorRows(db, old.name, name);
    if (name !== old.name || originalName !== old.originalName) {
      for (const row of db.prepare(`SELECT DISTINCT book_id AS id FROM book_authors WHERE author_id=?`).all(id) as { id: string }[]) {
        rebuildFts(db, row.id);
      }
    }
  }).immediate();
}

export function writeAuthorPortrait(db: DB, coverDir: string, id: number, bytes: Buffer): string {
  const author = lookupAuthor(db, id);
  if (!author) throw new Error("作者不存在");
  const jpeg = bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  const webp = bytes.length >= 16 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!coverDir || bytes.length > maxAvatarFile || (!jpeg && !png && !webp)) throw new Error("请选择有效的 JPG、PNG 或 WebP 图片");
  const revision = createHash("sha256").update(bytes).digest("hex");
  const file = `author-${id}-${revision.slice(0, 24)}.${jpeg ? "jpg" : png ? "png" : "webp"}`;
  const target = path.join(coverDir, file);
  fs.mkdirSync(coverDir, { recursive: true });
  const temporary = path.join(coverDir, `.portrait-${randomUUID()}.tmp`);
  let created = false;
  try {
    try {
      fs.writeFileSync(temporary, bytes, { flag: "wx" });
      fs.linkSync(temporary, target);
      created = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" ||
          !fs.lstatSync(target).isFile() || !fs.readFileSync(target).equals(bytes)) throw error;
    }
    if (author.avatar !== file || author.avatarRevision !== revision) {
      db.prepare("UPDATE authors SET avatar_file=?, avatar_revision=?, updated_at=? WHERE id=?")
        .run(file, revision, new Date().toISOString(), id);
    }
    return file;
  } catch (error) {
    if (created) fs.unlinkSync(target);
    throw error;
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

function clearAuthorPortrait(db: DB, id: number) {
  asId(id);
  db.prepare("UPDATE authors SET avatar_file='', avatar_revision='', updated_at=? WHERE id=? AND avatar_file<>''")
    .run(new Date().toISOString(), id);
}

function previewMerge(db: DB, sourceId: number, targetId: number): AuthorMergePreview {
  const source = lookupAuthor(db, sourceId);
  const target = lookupAuthor(db, targetId);
  if (!source || !target || sourceId === targetId) throw new Error("请选择两位不同的作者");
  const total = (sql: string, ...args: (number | string)[]) => (db.prepare(sql).get(...args) as { total: number }).total;
  const { favorite: _sourceFavorite, ...sharedSource } = source;
  const { favorite: _targetFavorite, ...sharedTarget } = target;
  return {
    source: sharedSource, target: sharedTarget,
    aliases: authorAliases([...target.aliases, source.name, source.originalName, ...source.aliases], target.name, target.originalName),
    books: total("SELECT COUNT(DISTINCT book_id) AS total FROM book_authors WHERE author_id=?", sourceId),
    series: total(`SELECT COUNT(DISTINCT series_id) AS total FROM books WHERE id IN (${byAuthor})`, sourceId),
    wishConflicts: total(`SELECT COUNT(*) AS total FROM author_wishes s JOIN author_wishes t
      ON s.account_id=t.account_id AND s.title=t.title COLLATE NOCASE WHERE s.author=? AND t.author=?`, source.name, target.name),
    pickConflicts: total(`SELECT COUNT(*) AS total FROM author_picks s JOIN author_picks t
      ON s.account_id=t.account_id WHERE s.author=? AND t.author=?`, source.name, target.name),
    favoriteConflicts: total(`SELECT COUNT(*) AS total FROM author_favorites s JOIN author_favorites t
      ON s.account_id=t.account_id WHERE s.author_id=? AND t.author_id=?`, sourceId, targetId)
  };
}

function mergeAuthors(db: DB, sourceId: number, targetId: number, expected: AuthorMergePreview) {
  return db.transaction(() => {
    const plan = previewMerge(db, sourceId, targetId);
    if (JSON.stringify(plan) !== JSON.stringify(expected)) throw new Error("作者资料已变化，请重新预览");
    const affected = db.prepare(`SELECT DISTINCT book_id AS id FROM book_authors WHERE author_id=?`).all(sourceId) as { id: string }[];
    db.prepare(`INSERT INTO book_authors (book_id, author_id, role, ord)
      SELECT book_id, ?, role, ord FROM book_authors WHERE author_id=?
      ON CONFLICT (book_id, author_id, role) DO UPDATE SET ord=min(book_authors.ord, excluded.ord)`).run(targetId, sourceId);
    db.prepare("DELETE FROM book_authors WHERE author_id=?").run(sourceId);
    db.prepare(`INSERT OR IGNORE INTO author_favorites SELECT account_id, ?, created_at
      FROM author_favorites WHERE author_id=?`).run(targetId, sourceId);
    db.prepare("DELETE FROM author_favorites WHERE author_id=?").run(sourceId);
    renamePersonalAuthorRows(db, plan.source.name, plan.target.name);
    const source = lookupAuthor(db, sourceId)!;
    const target = lookupAuthor(db, targetId)!;
    db.prepare(`UPDATE authors SET aliases=?, original_name=?, country=?, bio=?, updated_at=? WHERE id=?`)
      .run(JSON.stringify(plan.aliases), target.originalName || source.originalName, target.country || source.country,
        target.bio || source.bio, new Date().toISOString(), targetId);
    db.prepare("DELETE FROM authors WHERE id=?").run(sourceId);
    for (const book of affected) rebuildFts(db, book.id);
    return targetId;
  }).immediate();
}

export function authorCommands(D: () => DB, account: string, coverDir: () => string, reviewDir: () => string) {
  return {
    "authors:list": (bookId?: string) => listAuthors(D(), account, bookId),
    "authors:profile": (id: number) => getAuthorProfile(D(), account, id, reviewDir()),
    "authors:setFavorite": (id: number, favorite: boolean) => setAuthorFavorite(D(), account, id, favorite),
    "authors:updateProfile": (id: number, patch: AuthorPatch) => { updateAuthorProfile(D(), id, patch); return true; },
    "authors:setAvatar": (id: number, input: string) => {
      if (typeof input !== "string" || input.length > Math.ceil(maxAvatar / 3) * 4 + 32) throw new Error("请选择小于 480 KB 的头像");
      const data = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input);
      if (!data) throw new Error("头像格式无效");
      const bytes = Buffer.from(data[1], "base64");
      if (bytes.length > maxAvatar || bytes.toString("base64") !== data[1]) throw new Error("头像格式或大小无效");
      return writeAuthorPortrait(D(), coverDir(), id, bytes);
    },
    "authors:clearAvatar": (id: number) => { clearAuthorPortrait(D(), id); return true; },
    "authors:previewMerge": (source: number, target: number) => previewMerge(D(), source, target),
    "authors:merge": (source: number, target: number, expected: AuthorMergePreview) => mergeAuthors(D(), source, target, expected)
  };
}
