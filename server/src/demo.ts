import fs from "node:fs";
import path from "node:path";
import type { DB } from "../../desktop/electron/db";
import type { LibraryPaths } from "../../desktop/electron/services/libraryService";

const COVER = "演示封面.png";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

export function seedDemo(db: DB, paths: LibraryPaths): void {
  const count = db.prepare("SELECT COUNT(*) AS count FROM books").get() as { count: number };
  if (count.count) return;
  fs.writeFileSync(path.join(paths.coverDir, COVER), PNG);
  fs.writeFileSync(path.join(paths.reviewDir, "冬夜列车书评.MD"),
    "---\n书籍: 冬夜列车\n作者: 林舟\n---\n\n# 冬夜列车\n\n跨年读完的合成书评。\n", "utf8");
  const insertBook = db.prepare(
    `INSERT INTO books (id, title, media_type, series_id, series_index, read_start, read_date,
      is_read, rating, cover_file, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const now = new Date().toISOString();
  db.transaction(() => {
    const series = db.prepare("INSERT INTO series (name, media_type) VALUES ('北线纪行', '小说')").run().lastInsertRowid;
    const author = db.prepare("INSERT INTO authors (name) VALUES ('林舟')").run().lastInsertRowid;
    const category = db.prepare("INSERT INTO categories (name) VALUES ('演示旅行')").run().lastInsertRowid;
    const field = db.prepare("INSERT INTO fields (key, label, type) VALUES ('demo-image', '附图', 'image')").run().lastInsertRowid;
    insertBook.run("demo-winter", "冬夜列车", "小说", series, 1, "2025-12-30", "2026-01-02", 1, 8.5, COVER, now, now);
    insertBook.run("demo-spring", "春日终站", "小说", series, 2, "", "", 0, null, "", now, now);
    insertBook.run("demo-comic", "窗边漫游", "漫画", null, null, "", "", 0, null, "", now, now);
    db.prepare("INSERT INTO book_authors (book_id, author_id) VALUES ('demo-winter', ?), ('demo-spring', ?)").run(author, author);
    db.prepare("INSERT INTO book_categories (book_id, category_id) VALUES ('demo-winter', ?)").run(category);
    db.prepare("INSERT INTO book_field_values (book_id, field_id, val) VALUES ('demo-winter', ?, ?)").run(field, COVER);
  })();
}
