import { randomUUID } from "node:crypto";
import type { DB } from "../db";
import type { BookPatch, BookRow } from "../../shared/types";
import { getBook } from "./bookService";
import { deleteBook, restoreBook } from "./editService";
import { saveReadingWish } from "./readingFeatures";

type Entry = {
  id: number; is_current: number; is_read: number; is_reading: number;
  read_start: string; read_date: string; rating: number | null; note: string;
};
type State = { fields?: BookPatch; entries?: Entry[]; wish?: string | null; deleted?: boolean };
type Change = { id: string; title: string; before: State; after: State };
type RecordRow = { seq: number; action: string; payload: string; undone: number; time: number };
type Access = { reading: boolean; metadata: boolean; deleteBooks: boolean };
type Apply = (id: string, patch: BookPatch) => unknown;
const tracked = /^(books:(update|delete|restore|setRead|setRating|createDraft|create|copy|copyMany)|read:(applyEntries|startEntry|saveEntry|deleteReread|saveWish))$/;
const metadata = ["title","subtitle","originalTitle","originalSubtitle","mediaType","country","publishDate","firstEditionPublisher","firstEditionIsbn","currentEditionIsbn","editions",
  "ebookState","note","seriesName","seriesOriginal","seriesIndex","authors","authorOriginals","categories","states","custom"] as const;

function init(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS book_activity(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, batch TEXT NOT NULL,
    action TEXT NOT NULL, time INTEGER NOT NULL, payload TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS activity_owner ON book_activity(owner,seq)`);
}

function snapshot(db: DB, owner: string, id: string) {
  const book = getBook(db, id);
  if (!book) throw new Error("找不到该书目");
  const entries = db.prepare(`SELECT id,is_current,is_read,is_reading,read_start,read_date,rating,note
    FROM reading_entries WHERE account_id=? AND book_id=? ORDER BY id`).all(owner,id) as Entry[];
  const wish = db.prepare("SELECT day FROM reading_wishes WHERE account_id=? AND book_id=? AND archived=0")
    .pluck().get(owner,id) as string | undefined;
  const deleted = !!db.prepare("SELECT deleted_at FROM books WHERE id=?").pluck().get(id);
  return { book, entries, wish: wish ?? null, deleted };
}
type Snapshot = ReturnType<typeof snapshot>;
const equal = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function difference(old: Snapshot, next: Snapshot): Change | undefined {
  const before: State = {}, after: State = {};
  for (const key of metadata) {
    if (equal(old.book[key], next.book[key])) continue;
    Object.assign(before.fields ??= {}, { [key]: old.book[key] });
    Object.assign(after.fields ??= {}, { [key]: next.book[key] });
  }
  if (!equal(old.entries, next.entries)) {
    before.entries = old.entries;
    after.entries = next.entries;
  }
  if (old.wish !== next.wish) {
    before.wish = old.wish;
    after.wish = next.wish;
  }
  if (old.deleted !== next.deleted) {
    before.deleted = old.deleted;
    after.deleted = next.deleted;
  }
  if (!Object.keys(before).length) return;
  return { id: next.book.id, title: next.book.title, before, after };
}

function label(change: Change) {
  const state = change.after;
  if (state.deleted !== undefined) return state.deleted ? "移入回收站" : "恢复书目";
  if (state.fields) return "修改书目";
  if (!state.entries) return "修改想读";
  const current = state.entries.find(row => row.is_current);
  const previous = change.before.entries?.find(row => row.is_current);
  if (current?.is_read && !previous?.is_read) return "读毕";
  if (current?.is_reading && !previous?.is_reading) return "开始阅读";
  if (current?.rating !== previous?.rating) return "修改评分";
  return "修改阅读记录";
}

export function recordActivity(database: DB | (() => DB), owner: string, name: string, args: unknown[], run: () => unknown) {
  if (!tracked.test(name)) return run();
  const db = typeof database === "function" ? database() : database;
  return db.transaction(() => {
    const creating = /^books:(create|copy)/.test(name);
    const old = creating ? null : snapshot(db, owner, String(args[0]));
    if (old?.deleted && name !== "books:restore" && name !== "books:delete") {
      throw new Error("这本书已移入回收站，请恢复后再编辑");
    }
    const result = run() as { ok?: boolean; ids?: string[]; book?: BookRow; id?: string } | null | false;
    if (result === false || result?.ok === false || (creating && !result)) return result;
    const changes: Change[] = [];
    if (old) {
      const change = difference(old, snapshot(db, owner, old.book.id));
      if (change) changes.push(change);
    } else if (result) {
      const ids = Array.isArray(result) ? result.map(item => item.id)
        : result.ids ?? [result.book?.id ?? result.id];
      for (const id of ids) {
        if (!id) continue;
        const book = getBook(db,id);
        if (book) changes.push({ id, title: book.title, before: { deleted: true }, after: { deleted: false } });
      }
    }
    if (!changes.length) return result;
    init(db);
    const batchArg = [...args].reverse().find((arg) => typeof arg === "string" && /^batch-[0-9a-f-]{36}$/.test(arg));
    const batch = typeof batchArg === "string" ? batchArg : randomUUID();
    db.prepare("DELETE FROM book_activity WHERE owner=? AND undone=1").run(owner);
    const last = db.prepare("SELECT * FROM book_activity WHERE owner=? ORDER BY seq DESC LIMIT 1")
      .get(owner) as (RecordRow & {batch:string}) | undefined;
    const time = Date.now();
    if (last?.batch === batch) {
      const combined = [...JSON.parse(last.payload), ...changes];
      db.prepare("UPDATE book_activity SET payload=?,time=?,action=? WHERE seq=?")
        .run(JSON.stringify(combined), time, name === "books:delete" ? "批量删除" : "批量编辑", last.seq);
    } else {
      db.prepare("INSERT INTO book_activity(owner,batch,action,time,payload) VALUES(?,?,?,?,?)")
        .run(owner,batch,creating ? "新增书目" : label(changes[0]),time,JSON.stringify(changes));
      db.prepare("DELETE FROM book_activity WHERE owner=? AND seq IN (SELECT seq FROM book_activity WHERE owner=? ORDER BY seq DESC LIMIT -1 OFFSET 100)").run(owner,owner);
    }
    return result;
  })();
}

export function clearAccountActivity(db: DB, owner: string): void {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='book_activity'").get()) {
    db.prepare("DELETE FROM book_activity WHERE owner=?").run(owner);
  }
}

function restoreEntries(db: DB, owner: string, id: string, entries: Entry[]) {
  const current = entries.find(e => e.is_current);
  const values = current ? [current.is_read,current.is_reading,current.read_start,current.read_date,current.rating] : [0,0,"","",null];
  // Summary triggers may create an entry. Restore the exact original identities afterwards.
  const revision = Math.max(Date.now(),
    Number(db.prepare("SELECT MAX(revision) FROM reading_entries WHERE account_id=? AND book_id=?").pluck().get(owner,id)) + 1);
  if (owner === "local") {
    db.prepare("UPDATE books SET is_read=?,is_reading=?,read_start=?,read_date=?,rating=? WHERE id=?").run(...values,id);
  } else {
    db.prepare("DELETE FROM nas_reading WHERE account_id=? AND book_id=?").run(owner,id);
    if (current) db.prepare("INSERT INTO nas_reading(account_id,book_id,is_read,is_reading,read_start,read_date,rating) VALUES(?,?,?,?,?,?,?)")
      .run(owner,id,...values);
  }
  db.prepare("DELETE FROM reading_entries WHERE account_id=? AND book_id=?").run(owner,id);
  const put = db.prepare(`INSERT INTO reading_entries(id,account_id,book_id,is_current,is_read,is_reading,read_start,read_date,rating,note,revision)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  for (const e of entries) put.run(e.id,owner,id,e.is_current,e.is_read,e.is_reading,e.read_start,e.read_date,e.rating,e.note,revision);
}

export function activityCommands(D: () => DB, owner: string, apply: Apply, grants?: Access) {
  return {
    "books:activity": () => {
      const db = D();
      init(db);
      return (db.prepare("SELECT * FROM book_activity WHERE owner=? ORDER BY seq DESC").all(owner) as RecordRow[])
        .map(row => {
          const changes: Change[] = JSON.parse(row.payload);
          return { seq: row.seq, action: row.action, time: row.time, undone: !!row.undone,
            books: changes.map(({id,title}) => ({id,title})) };
        });
    },
    "books:replay": (redo: boolean, sequence?: number) => {
      const db = D();
      init(db);
      return db.transaction(() => {
        const row = db.prepare("SELECT * FROM book_activity WHERE owner=? AND undone=? ORDER BY seq " +
          (redo ? "ASC" : "DESC") + " LIMIT 1").get(owner, Number(!!redo)) as RecordRow | undefined;
        if (!row) throw new Error(redo ? "没有可重做的操作" : "没有可撤销的操作");
        if (sequence && sequence !== row.seq) throw new Error("操作历史已变化，请刷新后重试");
        const changes: Change[] = JSON.parse(row.payload);
        if (!redo) changes.reverse();
        for (const change of changes) {
          const { id, title } = change;
          const from = redo ? change.before : change.after;
          const to = redo ? change.after : change.before;
          if (grants && ((to.fields && !grants.metadata) || (to.deleted !== undefined && !grants.deleteBooks)
            || ((to.entries || to.wish !== undefined) && !grants.reading))) throw new Error("当前账号缺少恢复该操作所需的权限");
          if (grants && to.fields?.categories?.some(name => !db.prepare("SELECT 1 FROM categories WHERE name=?").get(name))) {
            throw new Error("此操作需要恢复已删除的分类，请由管理员处理");
          }
          const current = snapshot(db,owner,id);
          const conflicting = Object.keys(from.fields ?? {}).filter(key =>
            !equal(current.book[key as keyof BookRow], from.fields?.[key as keyof BookPatch]));
          if (from.entries && !equal(from.entries,current.entries)) conflicting.push("阅读记录");
          if (from.wish !== undefined && from.wish !== current.wish) conflicting.push("想读日期");
          if (current.deleted !== (from.deleted ?? false)) conflicting.push("删除状态");
          if (conflicting.length) throw new Error("《" + title + "》已发生变化，操作已中止：" + conflicting.join("、"));
        }
        for (const change of changes) {
          const { id } = change;
          const to = redo ? change.after : change.before;
          if (to.fields) {
            const patch = { ...to.fields };
            if (patch.custom) {
              const clear = Object.fromEntries(Object.keys(getBook(db,id)?.custom ?? {}).map(key => [key, []]));
              patch.custom = { ...clear, ...patch.custom };
            }
            apply(id,patch);
          }
          if (to.entries) restoreEntries(db,owner,id,to.entries);
          if (to.wish !== undefined) saveReadingWish(db,owner,id,to.wish);
          if (to.deleted === true) deleteBook(db,id);
          if (to.deleted === false) restoreBook(db,id);
        }
        db.prepare("UPDATE book_activity SET undone=? WHERE seq=?").run(Number(!redo),row.seq);
        return row.action;
      })();
    },
    "books:trash": () => D().prepare(`SELECT b.id,b.title,b.deleted_at AS time,b.cover_file<>'' AS cover,
      EXISTS(SELECT 1 FROM reviews WHERE book_id=b.id AND deleted_at IS NULL) AS review,
      EXISTS(SELECT 1 FROM books other WHERE other.title=b.title AND other.deleted_at IS NULL) AS duplicate
      FROM books b WHERE deleted_at IS NOT NULL ORDER BY b.deleted_at DESC`).all(),
    "books:purge": (id: string, time: string) => {
      const db = D();
      init(db);
      return db.transaction(() => {
        const row = db.prepare("SELECT rowid FROM books WHERE id=? AND deleted_at=?").get(id,time) as {rowid:number}|undefined;
        if (!row) throw new Error("回收站已变化，请刷新");
        db.prepare("DELETE FROM books_fts WHERE rowid=?").run(row.rowid);
        db.prepare("DELETE FROM books WHERE id=?").run(id);
        db.prepare("DELETE FROM book_activity WHERE EXISTS(SELECT 1 FROM json_each(payload) WHERE json_extract(value,'$.id')=?)").run(id);
        return true;
      })();
    }
  };
}
