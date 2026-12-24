import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const { MIGRATIONS } = require("../dist-electron/electron/db/schema.js");
const { openLibraryDb } = require("../dist-electron/electron/db/index.js");
const { readingFeatureCommands, readingWishDay } = require("../dist-electron/electron/services/readingFeatures.js");
const { readTimeline, readStats } = require("../dist-electron/electron/services/readService.js");
const { drawNextRecommendation, recommendBooks, summariseYear } = require("../dist-electron/shared/readingInsights.js");
const { listBooks, facets, getBook } = require("../dist-electron/electron/services/bookService.js");
const { updateBook } = require("../dist-electron/electron/services/editService.js");
const { setCoverFromFile } = require("../dist-electron/electron/services/coverService.js");
const root = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const fixture = fs.mkdtempSync(path.join(root, ".smoke-v0315-reading-"));
const file = path.join(fixture, "library.db");
let db;

try {
  db = new Database(file);
  db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)");
  for (const migration of MIGRATIONS.filter((item) => item.version <= 14)) {
    db.exec(migration.sql);
    db.prepare("INSERT INTO schema_migrations VALUES (?, ?, '')").run(migration.version, migration.name);
  }
  db.exec(`INSERT INTO authors(id,name) VALUES (1,'合成作者');
    INSERT INTO series(id,name,media_type) VALUES (1,'合成系列','小说');
    INSERT INTO books(id,title,series_id,series_index,created_at,updated_at,read_start,read_date,is_read,rating,publish_date)
      VALUES ('one','第一卷',1,1,'2020-01-01','2020-01-01','2025-12-30','2026-01-02',1,8.5,'2020-01-01'),
             ('three','第三卷',1,3,'2021-01-01','2021-01-01','','',0,NULL,'2021-01-01'),
             ('standalone','单册',NULL,NULL,'2019-01-01','2019-01-01','','',0,NULL,'');
    INSERT INTO book_states VALUES ('one','实体书'),('three','实体书'),('standalone','电子书');
    INSERT INTO book_authors (book_id,author_id) VALUES ('one',1),('three',1),('standalone',1);`);
  for (const migration of MIGRATIONS.filter(item => item.version > 14 && item.version <= 21)) {
    db.exec(migration.sql);
    db.prepare("INSERT INTO schema_migrations VALUES (?, ?, '')").run(migration.version, migration.name);
  }
  db.exec(`INSERT INTO reading_wishes(account_id, book_id, day, archived) VALUES
    ('local','one','2025-12-15',1), ('reader2','one','2025-12-16',0)`);
  db.close();
  db = openLibraryDb(file);
  assert.deepEqual(db.prepare("SELECT account_id,day FROM reading_wishes WHERE book_id='one'").all(),
    [{ account_id: "reader2", day: "2025-12-16" }]);
  let commands = readingFeatureCommands(() => db);
  const order = commands["series:readingOrder"](1);
  assert.deepEqual(order.readBookIds, ["one"]);
  const coverDir = path.join(fixture, "covers");
  const coverFile = path.join(fixture, "sample.png");
  fs.writeFileSync(coverFile, Buffer.from("synthetic cover"));
  assert.ok(setCoverFromFile(db, "one", coverFile, coverDir).ok);
  const firstCover = getBook(db, "one");
  updateBook(db, "one", { subtitle: "合成副标题", rating: 8.5 });
  assert.equal(getBook(db, "one").coverV, firstCover.coverV);
  fs.writeFileSync(coverFile, Buffer.from("synthetic replacement bytes"));
  assert.ok(setCoverFromFile(db, "one", coverFile, coverDir).ok);
  assert.equal(getBook(db, "one").cover, firstCover.cover);
  assert.notEqual(getBook(db, "one").coverV, firstCover.coverV);
  const first = commands["read:history"]("one")[0];
  assert.equal(first.start, "2025-12-30");
  assert.equal(first.end, "2026-01-02");
  assert.equal(first.rating, 8.5);
  const ids = ["a", "b", "c", "d"];
  let round = { selectedId: ids[0], seen: [] };
  const firstRound = [round.selectedId];
  for (const sample of [0.9, 0.1, 0.6]) {
    round = drawNextRecommendation(ids, round.selectedId, round.seen, () => sample);
    firstRound.push(round.selectedId);
  }
  assert.deepEqual(firstRound, ["a", "d", "b", "c"]);
  const secondRound = drawNextRecommendation(ids, round.selectedId, round.seen, () => 0.9);
  assert.deepEqual(secondRound, { selectedId: "d", seen: ["d"] });
  assert.equal(drawNextRecommendation(["c", "d"], secondRound.selectedId, secondRound.seen).selectedId, "c");
  const before = recommendBooks(commands["read:recommendations"](), "series");
  assert.equal(before.blocked[0].slot, 2);
  assert.equal(before.choices.length, 0);
  assert.equal(recommendBooks(commands["read:recommendations"](), "oldest").choices[0].book.id, "standalone");
  assert.equal(recommendBooks(commands["read:recommendations"](), "standalone").choices[0].book.id, "standalone");
  assert.equal(recommendBooks(commands["read:recommendations"](), "standalone", { media: "漫画" }).choices.length, 0);
  assert.equal(commands["series:saveReadingOrder"](1, ["one", "three"], []).ok, true);
  assert.equal(recommendBooks(commands["read:recommendations"](), "series").choices[0].book.id, "three");
  assert.equal(commands["series:saveReadingOrder"](1, ["three", "one"], []).ok, false);

  const started = commands["read:startEntry"]("one", "2026-01-02");
  assert.equal(started.ok, true);
  const active = started.value[0];
  assert.notEqual(active.id, first.id);
  assert.equal(commands["read:startEntry"]("one", "2026-01-02").value.length, 2);
  const saved = commands["read:saveEntry"]("one", active.id, { ...active, state: "completed", end: "2026-01-02", rating: 9, note: "重读随记" });
  assert.equal(saved.ok, true);
  assert.equal(commands["read:saveEntry"]("one", active.id, active).ok, false);
  db.prepare("UPDATE books SET rating=9.5 WHERE id='one'").run();
  const updated = commands["read:history"]("one");
  assert.equal(updated[0].rating, 9.5);
  assert.equal(updated[0].note, "重读随记");
  assert.equal(updated[1].rating, 8.5);
  updateBook(db, "one", { wishDay: "2026-02-04" });
  updateBook(db, "one", { rating: null });
  assert.deepEqual(commands["read:history"]("one").map(row => row.rating), [null, 8.5]);
  updateBook(db, "one", { rating: 9.5 });
  const old = commands["read:history"]("one")[1];
  assert.ok(commands["read:saveEntry"]("one", old.id, { ...old, rating: 8.3 }).ok);
  assert.equal(getBook(db, "one").rating, 9.5);
  assert.equal(readingWishDay(db, "one"), "2026-02-04");
  updateBook(db, "one", { wishDay: null });
  assert.ok(commands["read:saveEntry"]("one", old.id, { ...old, revision: old.revision + 1 }).ok);
  const annual = commands["read:annual"]();
  const summary = summariseYear(annual.books, annual.readings, 2026);
  assert.deepEqual([summary.bookCount, summary.times, summary.rereads], [1, 2, 1]);
  assert.equal(readTimeline(db, "").length, 1);
  assert.equal(readTimeline(db, "", "local").length, 2);
  assert.equal(readStats(db, "", "local").total, 2);
  assert.equal(commands["read:saveWish"]("three", "2026-02-30").ok, false);
  assert.deepEqual(commands["read:saveWish"]("three", "2026-02-04"), { ok: true, value: "2026-02-04" });
  assert.equal(readingWishDay(db, "three"), "2026-02-04");
  assert.equal(readingWishDay(db, "three", "someone-else"), null);
  const patched = updateBook(db, "three", { originalSubtitle: "原作副标题", subtitle: "副标题", wishDay: "2026-02-05" });
  assert.deepEqual([patched.originalSubtitle, patched.subtitle, patched.wishDay], ["原作副标题", "副标题", "2026-02-05"]);
  assert.equal(listBooks(db, { sorts: [{ key: "wishDate", dir: -1 }], limit: 20 }).rows[0].id, "three");
  assert.ok(commands["read:saveWish"]("three", "2026-02-04").ok);
  assert.equal(commands["authors:works"]("合成作者").books.find((book) => book.id === "one").readDay, "2026-01-02");
  assert.equal(commands["authors:works"]("合成作者").books.find((book) => book.id === "three").wishDay, "2026-02-04");

  const wished = commands["authors:saveWish"]("合成作者", { title: "想读第四卷", publication: "2027" });
  assert.equal(wished.ok, true);
  assert.equal(commands["authors:changeWish"]("合成作者", wished.value.wishes[0].id, "three").ok, true);
  assert.equal(commands["authors:savePick"]("合成作者", "one", "从第一卷读起").ok, true);
  db.close();
  db = openLibraryDb(file);
  commands = readingFeatureCommands(() => db);
  assert.equal(commands["read:history"]("one").length, 2);
  assert.equal(commands["authors:works"]("合成作者").wishes[0].bookId, "three");
  assert.equal(commands["authors:works"]("合成作者").pick.note, "从第一卷读起");
  assert.equal(readingWishDay(db, "three"), "2026-02-04");
  assert.ok(commands["read:saveWish"]("three", null).ok);
  assert.equal(readingWishDay(db, "three"), null);
  const beforeDelete = commands["read:history"]("one");
  assert.equal(commands["read:deleteReread"]("one", first.id, beforeDelete[1].revision - 1).ok, false);
  const reread = beforeDelete[0];
  assert.equal(commands["read:deleteReread"]("one", reread.id, reread.revision - 1).ok, false);
  const extra = commands["read:startEntry"]("one", "2026-02-06").value[0];
  const archived = commands["read:history"]("one").find(({ id }) => id === reread.id);
  assert.ok(commands["read:deleteReread"]("one", archived.id, archived.revision).ok);
  const restored = commands["read:deleteReread"]("one", extra.id, extra.revision);
  assert.deepEqual(restored.value.map(({ id, current, rating }) => [id, current, rating]), [[first.id, true, 8.5]]);
  assert.deepEqual(db.prepare("SELECT read_date, rating FROM books WHERE id='one'").get(), { read_date: first.end, rating: 8.5 });
  const replacement = commands["read:startEntry"]("one", "2026-02-06").value[0];
  assert.ok(replacement.id > extra.id);
  assert.equal(commands["read:deleteReread"]("one", extra.id, extra.revision).ok, false);
  const idsOf = (rules, quickFacetJoins) => listBooks(db, { quickFacets: rules, quickFacetJoins, limit: 20 }).rows.map(book => book.id);
  assert.deepEqual(idsOf([{ kind: "read", value: "reread" }]), ["one"]);
  assert.deepEqual(idsOf([{ kind: "read", value: "read" }]), ["one"]);
  assert.equal(listBooks(db, { quickFacets: [{ kind: "read", value: "reading" }] }).rows[0].rereading, true);
  assert.equal(facets(db, "", { quickFacets: [{ kind: "read", value: "reading" }] }).quickCounts["read:reread"], 1);
  const parentId = db.prepare("SELECT id FROM categories WHERE name='题材'").get().id;
  const tag = { name: "合成标签", parentId, color: "#537249" };
  updateBook(db, "one", { categories: [tag.name], catalogTags: { create: [tag] } });
  updateBook(db, "three", { categories: [tag.name] });
  assert.equal(db.prepare("SELECT color FROM categories WHERE name=?").get(tag.name).color, tag.color);
  assert.deepEqual(new Set(idsOf([{ kind: "category", value: tag.name }])), new Set(["one", "three"]));
  const readCounts = facets(db, "", { quickFacets: [{ kind: "read", value: "read" }] }).quickCounts;
  assert.equal(readCounts["category:" + tag.name], 1);
  assert.equal(readCounts["series:1"], 1);
  const excludedTagCounts = facets(db, "", { quickFacets: [{ kind: "category", value: tag.name, excluded: true }] }).quickCounts;
  assert.equal(excludedTagCounts["category:" + tag.name], 2);
  assert.equal(excludedTagCounts["series:1"], 0);
  const excludedSeriesCounts = facets(db, "", { quickFacets: [{ kind: "series", value: "1", excluded: true }] }).quickCounts;
  assert.equal(excludedSeriesCounts["series:1"], 2);
  assert.equal(excludedSeriesCounts["category:" + tag.name], 0);
  updateBook(db, "one", { categories: [], catalogTags: { prune: [tag.name] } });
  assert.ok(db.prepare("SELECT 1 FROM categories WHERE name=?").get(tag.name));
  updateBook(db, "three", { categories: [], states: ["无", "电子书", "私印"], catalogTags: { prune: [tag.name] } });
  assert.equal(db.prepare("SELECT 1 FROM categories WHERE name=?").get(tag.name), undefined);
  assert.deepEqual(new Set(idsOf([{ kind: "state", value: "无" }, { kind: "state", value: "电子书" }, { kind: "state", value: "私印" }])), new Set(["one", "three", "standalone"]));
  assert.deepEqual(idsOf([{ kind: "state", value: "无" }, { kind: "state", value: "电子书" }, { kind: "state", value: "私印" }], { state: "and" }), ["three"]);
  const tagA = { name: "合成标签A", parentId, color: "#537249" };
  const tagB = { name: "合成标签B", parentId, color: "#495372" };
  const tagEx = { name: "合成排除", parentId, color: "#724949" };
  updateBook(db, "one", { categories: [tagA.name], catalogTags: { create: [tagA] } });
  updateBook(db, "three", { categories: [tagA.name, tagB.name], catalogTags: { create: [tagB] } });
  updateBook(db, "standalone", { categories: [tagB.name, tagEx.name], catalogTags: { create: [tagEx] } });
  assert.deepEqual(new Set(idsOf([{ kind: "category", value: tagA.name }, { kind: "category", value: tagB.name }])), new Set(["one", "three", "standalone"]));
  assert.deepEqual(idsOf([{ kind: "category", value: tagA.name }, { kind: "category", value: tagB.name }], { category: "and" }), ["three"]);
  assert.deepEqual(new Set(idsOf([
    { kind: "category", value: tagA.name },
    { kind: "category", value: tagB.name },
    { kind: "category", value: tagEx.name, excluded: true }
  ])), new Set(["one", "three"]));
  const orCatCounts = facets(db, "", { quickFacets: [{ kind: "category", value: tagA.name }] }).quickCounts;
  assert.equal(orCatCounts["category:" + tagB.name], 2);
  const andCatCounts = facets(db, "", { quickFacets: [{ kind: "category", value: tagA.name }], quickFacetJoins: { category: "and" } }).quickCounts;
  assert.equal(andCatCounts["category:" + tagB.name], 1);
  updateBook(db, "one", { categories: [], catalogTags: { prune: [tagA.name, tagB.name, tagEx.name] } });
  updateBook(db, "three", { categories: [], catalogTags: { prune: [tagA.name, tagB.name, tagEx.name] } });
  updateBook(db, "standalone", { categories: [], catalogTags: { prune: [tagA.name, tagB.name, tagEx.name] } });
  assert.ok(commands["read:saveWish"]("standalone", "2026-01-15").ok);
  assert.equal(readingWishDay(db, "standalone"), "2026-01-15");
  const draft = [
    {kind: "start", tempId: -1, day: "2026-02-10"},
    {kind: "save", targetId: -1, patch: {state: "completed", start: "2026-02-10", end: "2026-02-09", rating: 8, note: ""}}
  ];
  assert.equal(commands["read:applyEntries"]("standalone", [], draft).ok, false);
  assert.equal(readingWishDay(db, "standalone"), "2026-01-15");
  assert.deepEqual(commands["read:history"]("standalone"), []);
  draft[1].patch.end = "2026-02-11";
  const created = commands["read:applyEntries"]("standalone", [], draft);
  assert.equal(created.ok, true);
  assert.equal(created.value[0].rating, 8);
  assert.equal(readingWishDay(db, "standalone"), null);
  assert.equal(commands["read:applyEntries"]("standalone", [], draft).ok, false);
  assert.ok(commands["read:deleteReread"]("standalone", created.value[0].id, created.value[0].revision).ok);
  assert.ok(commands["read:saveWish"]("standalone", "2026-01-15").ok);
  const soleRow = commands["read:startEntry"]("standalone", "2026-02-10").value[0];
  assert.equal(readingWishDay(db, "standalone"), null);
  assert.equal(db.prepare("SELECT 1 FROM reading_wishes WHERE book_id='standalone'").get(), undefined);
  assert.equal(getBook(db, "standalone").wishDay, null);
  assert.equal(updateBook(db, "standalone", { wishHistoryDay: "2026-01-15" }).wishDay, null);
  const afterSoleDelete = commands["read:deleteReread"]("standalone", soleRow.id, soleRow.revision);
  assert.deepEqual(afterSoleDelete, { ok: true, value: [] });
  assert.deepEqual(db.prepare("SELECT is_read, is_reading, read_start, read_date, rating FROM books WHERE id='standalone'").get(),
    { is_read: 0, is_reading: 0, read_start: "", read_date: "", rating: null });
  assert.ok(commands["read:saveWish"]("standalone", null).ok);
  assert.equal(readingWishDay(db, "standalone"), null);

  updateBook(db, "standalone", { rating: 7.5 });
  const scored = commands["read:history"]("standalone");
  assert.equal(scored[0].state, "unmarked");
  const opened = commands["read:startEntry"]("standalone", "2026-02-12");
  assert.equal(opened.value.length, 1);
  assert.equal(opened.value[0].rating, 7.5);
  assert.equal(opened.value[0].id, scored[0].id);
  updateBook(db, "one", { country: "日本" });
  updateBook(db, "three", { country: "中国" });
  updateBook(db, "standalone", { country: "美国" });
  assert.deepEqual(facets(db).countries.map(c => c.name), ["中国", "日本", "美国"]);
  assert.deepEqual(listBooks(db, { quickFacets: [{ kind: "country", value: "日本" }], limit: 20 }).rows.map(b => b.id), ["one"]);
  assert.deepEqual(listBooks(db, { sorts: [{ key: "country", dir: 1 }], limit: 20 }).rows.map(b => b.id), ["three", "one", "standalone"]);
  assert.deepEqual(listBooks(db, { sorts: [{ key: "country", dir: -1 }], limit: 20 }).rows.map(b => b.id), ["standalone", "one", "three"]);
  assert.deepEqual(listBooks(db, { sorts: [{ key: "publishDate", dir: 1 }], limit: 20 }).rows.map(b => b.id), ["one", "three", "standalone"]);
  assert.deepEqual(listBooks(db, { sorts: [{ key: "publishDate", dir: -1 }], limit: 20 }).rows.map(b => b.id), ["three", "one", "standalone"]);
  assert.equal(listBooks(db, { sorts: [{ key: "read", dir: -1 }], limit: 20 }).rows[0].id, "one");
  assert.equal(listBooks(db, { sorts: [{ key: "readDate", dir: -1 }], limit: 20 }).rows[0].id, "one");
  updateBook(db, "one", { subtitle: "副B" });
  updateBook(db, "three", { subtitle: "副A" });
  updateBook(db, "standalone", { subtitle: "" });
  assert.deepEqual(listBooks(db, { sorts: [{ key: "subtitle", dir: 1 }], limit: 20 }).rows.map(b => b.id), ["three", "one", "standalone"]);
  for (const key of ["authors", "author", "categories", "states", "originalTitle", "originalSubtitle", "media", "series", "ebook"]) {
    assert.equal(listBooks(db, { sorts: [{ key, dir: 1 }], limit: 20 }).rows.length, 3, "sort key should execute: " + key);
  }
  console.log("本地阅读功能通过：旧数据迁移、历史与摘要兼容、缺卷、排序、重读年报和作者作品表");
} finally {
  if (db?.open) db.close();
  const resolved = fs.realpathSync(fixture);
  assert.equal(path.dirname(resolved), root);
  assert.match(path.basename(resolved), /^\.smoke-v0315-reading-/);
  fs.rmSync(resolved, { recursive: true, maxRetries: 4, retryDelay: 200 });
}
