import { createHash } from "node:crypto";
import type { DB } from "../db";
import { isReadingDay } from "../../shared/readingFeatures";
import type { RvResult } from "../../shared/types";
import { createFileReview, moveFileReview, readIndexedReview, updateFileReview } from "./reviewFileEdits";
import { reconcileReviewFiles } from "./reviewFiles";

function appendReread(body: string, day: string): string {
  const nl = body.includes("\r\n") ? "\r\n" : "\n";
  // 空白书评开头的分隔线需要与 YAML 首部区分。
  const blankLine = nl + nl;
  let normalized = body;
  if (!body) normalized = nl;
  else if (!body.endsWith(blankLine)) normalized += body.endsWith(nl) ? nl : blankLine;
  return `${normalized}---${blankLine}${day} 重读${blankLine}`;
}

function hash(body: string) {
  return createHash("sha256").update(body).digest("hex");
}

export function prepareFinishedReview(
  db: DB, dir: string, recovery: string, account: string,
  bookId: string, entryId: number, day: string, reread: boolean, selected?: { fileName: string; version: string }
): RvResult {
  if (!Number.isSafeInteger(entryId) || !isReadingDay(day) || typeof reread !== "boolean") {
    return { ok: false, msg: "读毕信息无效" };
  }
  const entry = db.prepare(`SELECT rating FROM reading_entries
    WHERE id=? AND account_id=? AND book_id=? AND is_read=1 AND read_date=?
      AND EXISTS (SELECT 1 FROM books WHERE id=reading_entries.book_id AND deleted_at IS NULL)`)
    .get(entryId, account, bookId, day) as { rating: number | null } | undefined;
  if (!entry) return { ok: false, msg: "该次阅读已变更，请重新打开阅读历史" };

  // 先纳入用户直接在磁盘上创建、重命名或修改的书评。
  const names: string[] = [];
  reconcileReviewFiles(db, dir, true, { bookId, names });
  const existing = db.prepare("SELECT id, file_name AS fileName FROM reviews WHERE book_id=? AND deleted_at IS NULL")
    .get(bookId) as { id: number; fileName: string } | undefined;
  let id = existing?.id;
  if (names.length) {
    const lookup = db.prepare("SELECT id, file_name AS fileName, file_hash AS version FROM orphan_reviews WHERE file_name=? AND deleted_at IS NULL");
    const candidates = names.map(name => lookup.get(name) as { id: number; fileName: string; version: string });
    const chosen = candidates.find(row => row.fileName === selected?.fileName && row.version === selected.version);
    if (!chosen) return { ok: false, candidates, msg: "多篇书评匹配这本书，请选择要绑定的文件" };
    const linked = moveFileReview(db, dir, recovery, "orphan", chosen.id, { bookId }, chosen.version);
    if (!linked.ok || linked.kind !== "book") return { ok: false, msg: linked.msg || "未能绑定选中的书评" };
    id = linked.id;
  } else if (selected && existing?.fileName !== selected.fileName.replace(/^未匹配-/, "")) {
    return { ok: false, msg: "书评归属已变更，请检查后重试" };
  }
  if (!id) {
    const result = createFileReview(db, dir, { bookId, happenedAt: day, md: "" }, entry);
    if (!result.ok) return result;
    if (!result.id || result.kind !== "book") return { ok: false, msg: "新书评未能绑定到本书" };
    id = result.id;
    db.prepare("INSERT OR IGNORE INTO author_review_owners VALUES (?,?)").run(id, account);
  }
  const file = readIndexedReview(db, dir, "book", id);
  if (!file || file.bookId !== bookId) return { ok: false, msg: "书评文件或绑定已变更" };
  const opened = { ok: true, kind: "book", id, fileName: file.fileName, version: file.version };
  if (!reread) return opened;

  // 阅读记录 ID 全库唯一。同日的不同重读分别追加，断线重试同一条时只打开文件。
  db.exec(`CREATE TABLE IF NOT EXISTS review_rereads (
    review_id INTEGER NOT NULL, entry_id INTEGER NOT NULL,
    before_hash TEXT NOT NULL, after_hash TEXT NOT NULL, committed INTEGER NOT NULL,
    PRIMARY KEY(review_id, entry_id))`);
  const receipt = db.prepare("SELECT * FROM review_rereads WHERE review_id=? AND entry_id=?")
    .get(id, entryId) as { before_hash: string; after_hash: string; committed: number } | undefined;
  if (receipt?.committed) return opened;
  const commit = db.prepare("UPDATE review_rereads SET committed=1 WHERE review_id=? AND entry_id=?");
  const before = hash(file.md);
  if (receipt?.after_hash === before) {
    commit.run(id, entryId);
    return opened;
  }
  if (receipt && receipt.before_hash !== before) {
    return { ok: false, msg: "重读段落写入期间书评已被修改，请先检查书评正文" };
  }
  const md = appendReread(file.md, day);
  db.prepare("INSERT OR REPLACE INTO review_rereads VALUES (?,?,?,?,0)").run(id, entryId, before, hash(md));
  const result = updateFileReview(db, dir, recovery, "book", id, {
    md, expectedFileName: file.fileName, expectedVersion: file.version
  });
  if (result.ok) commit.run(id, entryId);
  return result;
}
