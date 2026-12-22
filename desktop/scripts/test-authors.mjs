import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const { MIGRATIONS } = require("../dist-electron/electron/db/schema.js");
const { openLibraryDb } = require("../dist-electron/electron/db/index.js");
const { authorCommands, writeAuthorPortrait } = require("../dist-electron/electron/services/authorService.js");
const { authorRatingStats } = require("../dist-electron/shared/authorStatistics.js");
const root = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const fixture = fs.mkdtempSync(path.join(root, ".smoke-authors-"));
const file = path.join(fixture, "library.db");
const covers = path.join(fixture, "covers");
let db;

try {
  db = new Database(file);
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
  for (const migration of MIGRATIONS.filter((row) => row.version <= 26)) {
    db.exec(migration.sql);
    migration.after?.(db);
    db.prepare("INSERT INTO schema_migrations VALUES (?, ?, '')").run(migration.version, migration.name);
  }
  db.exec(`INSERT INTO authors(id,name,original_name,country) VALUES
      (1,'甲作者','原名甲','日本'), (2,'乙作者','原名乙','日本'), (3,'同名候选','原名甲','中国');
    INSERT INTO series(id,name,media_type) VALUES (1, '合集', '小说');
    INSERT INTO books(id,title,series_id,series_index,created_at,updated_at,is_read,read_date,rating)
    VALUES ('one','第一册',1,1,'2025-01-01','2025-01-01',1,'2025-02-01',8),
           ('two','第二册',1,2,'2025-01-01','2025-01-01',0,'',NULL);
    INSERT INTO book_authors(book_id,author_id,role,ord) VALUES
      ('one',1,'著',2),('one',1,'绘',1),('one',2,'著',4),('two',2,'著',0);
    INSERT INTO reviews(id,book_id,md,created_at,updated_at) VALUES (1,'one','旧书评','2025-01-01','2025-01-01');
    INSERT INTO reviews(id,book_id,md,created_at,updated_at) VALUES (2,'two','乙的评语','2025-01-01','2025-01-01');
    INSERT INTO reading_entries(account_id,book_id,is_current,is_read,is_reading,read_start,read_date,rating,note)
    VALUES ('reader2','one',1,0,1,'2025-01-03','',NULL,'私人随记');
    INSERT INTO author_wishes(account_id,author,title) VALUES
      ('local','甲作者','旧愿望'),('local','乙作者','旧愿望'),('reader2','甲作者','另一项');
    INSERT INTO author_picks VALUES ('local','甲作者','one','保留目标'),('local','乙作者','one','目标值');`);
  db.close();

  db = openLibraryDb(file);
  assert.equal(db.prepare("SELECT name FROM schema_migrations WHERE version = 27").get()?.name, "author_profiles");
  db.prepare("INSERT INTO author_review_owners VALUES (?,?)").run(2, "reader2");
  const local = authorCommands(() => db, "local", () => covers, () => "");
  const peer = authorCommands(() => db, "reader2", () => covers, () => "");
  assert.deepEqual(local["authors:list"]("one").map((row) => row.id), [1, 2]);
  assert.equal(local["authors:profile"](1).books.length, 1);
  assert.equal(local["authors:profile"](1).books[0].coauthors[0].id, 2);
  assert.equal(local["authors:profile"](1).books[0].rating, 8);
  assert.equal(peer["authors:profile"](1).books[0].rating, null);
  db.prepare("UPDATE books SET rating=6 WHERE id='two'").run();
  db.prepare("INSERT INTO book_authors(book_id,author_id) VALUES ('two',1)").run();
  assert.equal(local["authors:list"]("one")[0].averageRating, 7);
  assert.equal(peer["authors:list"]("one")[0].averageRating, null);
  db.prepare(`INSERT INTO reading_entries(account_id, book_id, is_current, is_read, is_reading, read_start, read_date)
    VALUES ('local','one',0,1,0,'2025-03-01','2025-03-05')`).run();
  assert.equal(local["authors:list"]("one")[0].lastReadDate, "2025-03-05");
  assert.equal(peer["authors:list"]("one")[0].lastReadDate, "2025-01-03");
  assert.equal(peer["authors:profile"](1).timeline[0].note, "私人随记");
  assert.equal(local["authors:profile"](1).timeline.some((row) => row.note === "私人随记"), false);
  assert.deepEqual(local["authors:profile"](2).reviews.map((review) => review.id), [1]);
  assert.deepEqual(peer["authors:profile"](2).reviews.map((review) => review.id), [2]);
  assert.equal(local["authors:setFavorite"](1, true), true);
  assert.equal(peer["authors:profile"](1).favorite, false);
  assert.equal(local["authors:profile"](1).favorite, true);
  assert.equal(local["authors:setFavorite"](1, false), false);
  assert.equal(local["authors:list"]("one")[0].favorite, false);
  local["authors:setFavorite"](1, true);
  assert.equal(local["authors:updateProfile"](1, { aliases: ["别名", "别名", "甲作者"], bio: "合成简介" }), true);
  assert.deepEqual(peer["authors:profile"](1).aliases, ["别名"]);
  assert.throws(() => local["authors:updateProfile"](1, { name: "乙作者" }), /核对身份/);
  assert.equal(local["authors:profile"](3).id, 3);
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=", "base64");
  const image = "data:image/png;base64," + bytes.toString("base64");
  const asset = local["authors:setAvatar"](1, image);
  assert.match(asset, /^author-1-[a-f0-9]{24}\.png$/);
  assert.equal(local["authors:profile"](1).avatar, asset);
  assert.equal(writeAuthorPortrait(db, covers, 1, bytes), asset);
  assert.deepEqual(fs.readFileSync(path.join(covers, asset)), bytes);
  assert.deepEqual(fs.readdirSync(covers), [asset]);
  assert.throws(() => local["authors:setAvatar"](1, "data:image/svg+xml;base64,PHN2Zz4="), /格式/);
  local["authors:clearAvatar"](1);
  assert.equal(peer["authors:profile"](1).avatar, "");

  const preview = local["authors:previewMerge"](1, 2);
  assert.equal(preview.wishConflicts, 1);
  assert.equal(preview.pickConflicts, 1);
  assert.throws(() => local["authors:merge"](1, 2, { ...preview, books: 42 }), /重新预览/);
  assert.equal(local["authors:merge"](1, 2, preview), 2);
  assert.equal(local["authors:profile"](1), null);
  assert.equal(local["authors:profile"](2).favorite, true);
  assert.equal(peer["authors:profile"](2).favorite, false);
  assert.equal(db.prepare("SELECT ord FROM book_authors WHERE author_id=2 AND book_id='one' AND role='著'").get().ord, 2);
  assert.equal(db.prepare("SELECT note FROM author_picks WHERE account_id='local' AND author='乙作者'").get().note, "目标值");
  assert.equal(db.prepare("SELECT author FROM author_wishes WHERE account_id='reader2'").get().author, "乙作者");
  assert.equal(db.prepare("SELECT count(*) AS n FROM books_fts WHERE books_fts MATCH '乙作者'").get().n, 2);
  assert.equal(db.pragma("integrity_check", { simple: true }), "ok");
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  const stats = authorRatingStats([5, 7, null, Number.NaN]);
  assert.equal(stats.mean, 6);
  assert.equal(stats.deviation, 1);
  assert.equal(stats.tier, "middle");
  assert.equal(stats.distribution[4], 1);
  assert.equal(stats.distribution[6], 1);
  assert.equal(authorRatingStats([null]).mean, null);
  console.log("作者页：迁移、合著、账号隔离、规范化头像、显式合并与索引回归通过");
} finally {
  if (db?.open) db.close();
  assert.equal(path.dirname(path.resolve(fixture)), root);
  assert.match(path.basename(fixture), /^\.smoke-authors-/);
  fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
}
