import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { openLibraryDb } = require("../dist-electron/electron/db/index.js");
const { readingAnalyticsCommands } = require("../dist-electron/electron/services/readingAnalyticsService.js");
const { noteCommands } = require("../dist-electron/electron/services/noteService.js");
const { readingFeatureCommands } = require("../dist-electron/electron/services/readingFeatures.js");
const { createFileReview, updateFileReview, deleteFileReview } = require("../dist-electron/electron/services/reviewFileEdits.js");
const { summariseYear } = require("../dist-electron/shared/readingInsights.js");
const { normalizeHomeModules, DEFAULT_HOME_MODULES } = require("../dist-electron/shared/readingHome.js");
const { exportNotesMarkdown, editionOptionsForBook } = require("../dist-electron/shared/readingNotes.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-v0320-"));
const reviewDir = path.join(root, "reviews");
const recoveryDir = path.join(root, "recovery");
fs.mkdirSync(reviewDir, { recursive: true });
fs.mkdirSync(recoveryDir, { recursive: true });

let db;
try {
  db = openLibraryDb(path.join(root, "library.db"));
  const now = "2026-12-21T08:00:00.000Z";

  // Seed authors, series, categories
  const insertAuthor = db.prepare("INSERT INTO authors (name, name_norm, country) VALUES (?, ?, ?)");
  const a1 = Number(insertAuthor.run("作者甲", "作者甲", "日本").lastInsertRowid);
  const a2 = Number(insertAuthor.run("作者乙", "作者乙", "中国").lastInsertRowid);
  const s1 = Number(db.prepare("INSERT INTO series (media_type, name, zh_name) VALUES ('小说', 'Winter', '冬日系列')").run().lastInsertRowid);
  const c1 = Number(db.prepare("INSERT INTO categories (name, tier, ord) VALUES ('推理', 1, 1)").run().lastInsertRowid);
  const c2 = Number(db.prepare("INSERT INTO categories (name, tier, ord) VALUES ('科幻', 1, 2)").run().lastInsertRowid);

  const insertBook = db.prepare(`
    INSERT INTO books (id, title, media_type, country, publish_year, series_id, series_index, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  // b1: co-authored, multi-category, reread across years
  insertBook.run("b1", "冬夜列车", "小说", "日本", 2021, s1, 1, "2025-01-10T00:00:00.000Z", now);
  db.prepare("INSERT INTO book_authors (book_id, author_id, role, ord) VALUES ('b1', ?, '著', 0), ('b1', ?, '著', 1)").run(a1, a2);
  db.prepare("INSERT INTO book_categories (book_id, category_id) VALUES ('b1', ?), ('b1', ?)").run(c1, c2);

  // b2: unrated completed, pre-acquisition read
  insertBook.run("b2", "无评分之书", "小说", "中国", 1998, null, null, "2026-06-01T00:00:00.000Z", now);
  db.prepare("INSERT INTO book_authors (book_id, author_id, role, ord) VALUES ('b2', ?, '著', 0)").run(a2);
  db.prepare("INSERT INTO book_categories (book_id, category_id) VALUES ('b2', ?)").run(c1);

  // b3: missing reading date, wished without date
  insertBook.run("b3", "待阅之书", "漫画", "日本", null, null, null, "2026-12-10T00:00:00.000Z", now);
  db.prepare("INSERT INTO book_authors (book_id, author_id, role, ord) VALUES ('b3', ?, '著', 0)").run(a1);

  // b4: currently reading for owner
  insertBook.run("b4", "手边新书", "小说", "日本", 2024, null, null, "2026-12-15T00:00:00.000Z", now);
  db.prepare("INSERT INTO book_authors (book_id, author_id, role, ord) VALUES ('b4', ?, '著', 0)").run(a1);

  // b5: leap-day completion test
  insertBook.run("b5", "闰日之书", "小说", "日本", 2020, null, null, "2020-02-01T00:00:00.000Z", now);
  db.prepare("INSERT INTO book_authors (book_id, author_id, role, ord) VALUES ('b5', ?, '著', 0)").run(a1);

  // Add editions to b1
  db.prepare(`
    INSERT INTO book_editions (id, book_id, ord, name, publish_date, publisher, part_count, isbns_json, created_at, updated_at)
    VALUES ('ed-1', 'b1', 0, '初版精装', '2021-01-01', '新星出版社', 1, '[]', ?, ?)
  `).run(now, now);

  const insertEntry = db.prepare(`
    INSERT INTO reading_entries (account_id, book_id, is_current, is_read, is_reading, read_start, read_date, rating, note, revision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  // Owner readings
  // b1: first completed 2025-12-21 (8.0), reread 2026-03-10 (9.0), reread 2026-12-05 (9.4)
  insertEntry.run("owner", "b1", 0, 1, 0, "2025-12-10", "2025-12-21", 8.0, "初读随记");
  const r1_mid = Number(insertEntry.run("owner", "b1", 0, 1, 0, "2026-03-01", "2026-03-10", 9.0, "春重读").lastInsertRowid);
  const r1_cur = Number(insertEntry.run("owner", "b1", 1, 1, 0, "2026-12-01", "2026-12-05", 9.4, "冬重读").lastInsertRowid);
  // b2: completed BEFORE acquired (acquired 2026-06-01, started 2026-02-01), unrated
  insertEntry.run("owner", "b2", 1, 1, 0, "2026-02-01", "2026-02-10", null, "");
  // b4: currently reading
  insertEntry.run("owner", "b4", 1, 0, 1, "2026-12-18", "", null, "");
  // b5: leap day 2024-02-29
  insertEntry.run("owner", "b5", 1, 1, 0, "2024-02-20", "2024-02-29", 8.2, "闰日读毕");
  // owner wishes
  db.prepare("INSERT INTO reading_wishes (account_id, book_id, day, archived) VALUES ('owner', 'b3', '', 0)").run();

  // Second account readings (completely isolated)
  insertEntry.run("guest", "b2", 1, 1, 0, "2026-07-01", "2026-07-05", 6.5, "乙账号读毕");

  // 1) Analytics consistency with summariseYear
  const ownerAnalytics = readingAnalyticsCommands(() => db, "owner");
  const guestAnalytics = readingAnalyticsCommands(() => db, "guest");
  const ownerFeatures = readingFeatureCommands(() => db, "owner");

  const stats2026 = ownerAnalytics["read:analytics"]({ period: "year", year: "2026", today: "2026-12-21" });
  const annualInput = ownerFeatures["read:annual"]();
  const annual2026 = summariseYear(annualInput.books, annualInput.readings, 2026);

  assert.equal(stats2026.summary.worksCount, annual2026.bookCount, "作品数必须与年度回顾一致");
  assert.equal(stats2026.summary.readsCount, annual2026.times, "读完次数必须与年度回顾一致");
  assert.equal(stats2026.summary.rereadCount, annual2026.rereads, "重读次数必须与年度回顾一致");
  assert.equal(stats2026.summary.worksCount, 2); // b1, b2
  assert.equal(stats2026.summary.readsCount, 3); // b1 x2, b2 x1
  assert.equal(stats2026.summary.rereadCount, 2); // both b1 in 2026 are rereads (first was 2025)
  assert.equal(stats2026.summary.scoredWorksCount, 1); // only b1 rated
  assert.equal(stats2026.summary.unratedWorksCount, 1); // b2 unrated excluded from avg
  assert.equal(stats2026.summary.avgWorkScore, 9.4); // latest rating of b1 in 2026

  // Multi-category counts both categories
  const catGroups = Object.fromEntries(stats2026.summary.groups.map((g) => [g.label, g.count]));
  assert.equal(catGroups["推理"], 2);
  assert.equal(catGroups["科幻"], 1);
  assert.equal(stats2026.summary.multiTagRepeat, true);

  // Co-authors both credited
  const authorNames = stats2026.summary.authors.map((a) => a.author);
  assert.ok(authorNames.includes("作者甲") && authorNames.includes("作者乙"));

  // Pre-acquisition read separated, missing date excluded
  assert.equal(stats2026.summary.readBeforeAcquiredCount, 1); // b2
  assert.ok(stats2026.summary.avgWaitDays === null || stats2026.summary.avgWaitDays >= 0, "不得出现负等待天数");
  assert.equal(stats2026.summary.missingDateCount, 1); // b3

  // Paginated details match total
  const readsDetailP1 = ownerAnalytics["read:analyticsDetails"]({ period: "year", year: "2026" }, "reads", 0, 2);
  const readsDetailP2 = ownerAnalytics["read:analyticsDetails"]({ period: "year", year: "2026" }, "reads", 2, 2);
  assert.equal(readsDetailP1.total, 3);
  assert.equal(readsDetailP1.items.length, 2);
  assert.equal(readsDetailP1.hasMore, true);
  assert.equal(readsDetailP2.items.length, 1);
  assert.equal(readsDetailP2.hasMore, false);
  // By-attempt detail retains that attempt's rating, ordered end DESC (12-05: 9.4, 03-10: 9.0, 02-10: null)
  assert.deepEqual(readsDetailP1.items.map((x) => x.rating), [9.4, 9.0]);
  assert.equal(readsDetailP2.items[0].rating, null);

  // Account isolation in analytics
  const guestStats = guestAnalytics["read:analytics"]({ period: "year", year: "2026", today: "2026-12-21" });
  assert.equal(guestStats.summary.worksCount, 1);
  assert.equal(guestStats.summary.avgWorkScore, 6.5);

  // 2) Personal Home
  const ownerHome = ownerAnalytics["read:home"]("2026-12-21");
  assert.equal(ownerHome.emptyLibrary, false);
  assert.equal(ownerHome.inProgress[0].id, "b4");
  assert.equal(ownerHome.monthSummary.worksCount, 1); // b1 finished 2026-12-05
  assert.equal(ownerHome.monthSummary.readsCount, 1);
  assert.equal(ownerHome.onThisDay.length, 1);
  assert.equal(ownerHome.onThisDay[0].id, "b1");
  assert.equal(ownerHome.onThisDay[0].year, 2025);
  assert.equal(ownerHome.recentWishes[0].id, "b3");

  // Leap day onThisDay
  const leapHome = ownerAnalytics["read:home"]("2028-02-29");
  assert.equal(leapHome.onThisDay.length, 1);
  assert.equal(leapHome.onThisDay[0].id, "b5");
  assert.equal(leapHome.onThisDay[0].year, 2024);

  // Empty account home isolation
  const emptyHome = readingAnalyticsCommands(() => db, "brand-new")["read:home"]("2026-12-21");
  assert.equal(emptyHome.inProgress.length, 0);
  assert.equal(emptyHome.onThisDay.length, 0);
  assert.equal(emptyHome.recentWishes.length, 0);
  assert.equal(emptyHome.monthSummary.readsCount, 0);

  // Home module config normalization
  const normalizedMods = normalizeHomeModules([{ id: "month", limit: 99, visible: false }, { id: "unknown" }]);
  assert.equal(normalizedMods.length, DEFAULT_HOME_MODULES.length);
  assert.equal(normalizedMods[0].id, "month");
  assert.equal(normalizedMods[0].visible, false);

  // 3) Notes & bidirectional review links
  const ownerNotes = noteCommands(() => db, "owner");
  const guestNotes = noteCommands(() => db, "guest");

  // Create book review file
  const rvCreate = createFileReview(db, reviewDir, {
    bookId: "b1",
    grade: "god",
    md: "## 随记\n\n> 雪一直下到铁轨消失。\n\n结尾收束得非常克制。"
  });
  assert.equal(rvCreate.ok, true);
  const rvId = rvCreate.id;

  // Create series review file
  const srCreate = createFileReview(db, reviewDir, {
    seriesId: s1,
    grade: "good",
    md: "整个冬日系列的气质很统一。"
  });
  assert.equal(srCreate.ok, true);

  // Edition label options match BookEditionsSection
  assert.deepEqual(editionOptionsForBook([{ id: "ed-1", name: "初版精装" }]), [
    { key: "electronic", label: "电子版" },
    { key: "ed-1", label: "初版精装" }
  ]);

  // Save note linked to book review & reading attempt
  const savedNote = ownerNotes["notes:save"]({
    bookId: "b1",
    readingEntryId: r1_mid,
    editionKey: "ed-1",
    editionLabel: "初版精装",
    quote: "雪一直下到铁轨消失。",
    thought: "仅甲账号可见的私人感想。",
    location: "第 214 页",
    recordedAt: "2026-03-10",
    tags: ["重读", "金句"],
    sources: [{ reviewId: rvId, quoteSnapshot: "雪一直下到铁轨消失。", blockIndex: 1 }]
  });
  assert.equal(savedNote.ok, true);
  const noteId = savedNote.note.id;

  // Backlink visible to owner, invisible to guest
  assert.equal(ownerNotes["notes:byReview"](rvId).length, 1);
  assert.equal(guestNotes["notes:byReview"](rvId).length, 0);
  assert.equal(guestNotes["notes:list"]().length, 0);
  assert.equal(guestNotes["notes:forBook"]("b1").length, 0);

  // Private note MUST NOT leak into review .md file on disk
  const mdFiles = fs.readdirSync(reviewDir).filter((f) => f.endsWith(".md"));
  for (const file of mdFiles) {
    const raw = fs.readFileSync(path.join(reviewDir, file), "utf8");
    assert.ok(!raw.includes("仅甲账号可见的私人感想"), "私人笔记不得写入共享书评 md 文件");
  }

  // Edit review body -> note retains original quoteSnapshot
  const updRv = updateFileReview(db, reviewDir, recoveryDir, "book", rvId, { md: "完全改写后的书评正文。" });
  assert.equal(updRv.ok, true);
  const afterEdit = ownerNotes["notes:get"](noteId);
  assert.equal(afterEdit.sources[0].quoteSnapshot, "雪一直下到铁轨消失。");

  // Link to series review too
  const setRes = ownerNotes["notes:setLinks"](noteId, [
    { reviewId: rvId, quoteSnapshot: "雪一直下到铁轨消失。", blockIndex: 1 },
    { reviewId: srCreate.id, quoteSnapshot: "整个冬日系列的气质很统一。", blockIndex: 0 }
  ]);
  assert.equal(setRes.ok, true);
  assert.equal(setRes.sources.length, 2);

  // Export markdown with/without personal thoughts
  const mdWith = exportNotesMarkdown([afterEdit], true);
  const mdWithout = exportNotesMarkdown([afterEdit], false);
  assert.ok(mdWith.includes("仅甲账号可见的私人感想"));
  assert.ok(!mdWithout.includes("仅甲账号可见的私人感想"));
  assert.ok(mdWithout.includes("雪一直下到铁轨消失。"));

  // Reassign reading link before deleting reread -> note body preserved
  const refs = ownerNotes["notes:forReading"](r1_mid);
  assert.equal(refs.count, 1);
  const reassigned = ownerNotes["notes:reassignReading"](r1_mid, r1_cur);
  assert.equal(reassigned.ok, true);
  assert.equal(reassigned.updated, 1);
  assert.equal(ownerNotes["notes:get"](noteId).readingEntryId, r1_cur);

  // Unlink reading entry -> note body preserved
  assert.equal(ownerNotes["notes:reassignReading"](r1_cur, null).updated, 1);
  assert.equal(ownerNotes["notes:get"](noteId).readingEntryId, null);
  assert.equal(ownerNotes["notes:get"](noteId).quote, "雪一直下到铁轨消失。");

  // Rename review file -> link survives and exposes updated reviewFileName
  const beforeRename = ownerNotes["notes:get"](noteId);
  const oldFileName = beforeRename.sources.find((s) => s.reviewId === rvId).reviewFileName;
  const newFileName = "改名后的冬夜列车书评.md";
  const renameRes = updateFileReview(db, reviewDir, recoveryDir, "book", rvId, { fileName: newFileName });
  assert.equal(renameRes.ok, true);
  const activeRvId = renameRes.id;
  const afterRename = ownerNotes["notes:get"](noteId);
  const renamedLink = afterRename.sources.find((s) => s.reviewId === activeRvId);
  assert.ok(renamedLink, "书评改名后关联应继续有效");
  assert.equal(renamedLink.reviewFileName, newFileName);
  assert.notEqual(renamedLink.reviewFileName, oldFileName);
  assert.equal(renamedLink.quoteSnapshot, "雪一直下到铁轨消失。");

  // Delete review -> link removed, note body preserved
  const delRv = deleteFileReview(db, reviewDir, "book", activeRvId);
  assert.equal(delRv.ok, true);
  const afterDelRv = ownerNotes["notes:get"](noteId);
  assert.equal(afterDelRv.quote, "雪一直下到铁轨消失。");
  assert.equal(afterDelRv.sources.length, 1); // series link still intact

  // Delete note -> series review untouched
  assert.equal(ownerNotes["notes:delete"](noteId).ok, true);
  assert.equal(ownerNotes["notes:byReview"](srCreate.id).length, 0);
  const seriesStillThere = db.prepare("SELECT deleted_at FROM reviews WHERE id=?").get(srCreate.id);
  assert.equal(seriesStillThere.deleted_at, null);

  console.log("v0.3.20 回归测试全部通过：统计口径、分页明细、个人首页、闰日、账号隔离、笔记双向链接、改名存活、防泄露与重读解绑");
} finally {
  db?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
