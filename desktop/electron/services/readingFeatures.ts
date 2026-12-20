import type { DB } from "../db";
import type { AuthorBook, AuthorWish, AuthorWorks, ReadingAttempt, ReadingAttemptInput, ReadingState, ReadingVersion, StagedReadingOp, SeriesOrder } from "../../shared/readingFeatures";
import { hasCopy, isReadingDay, localReadingDay } from "../../shared/readingFeatures";
import type { InsightBook, InsightReading } from "../../shared/readingInsights";

type EntryRow = Omit<ReadingAttempt, "current" | "state"> & { current: number; isRead: number; isReading: number };
const entries = `id, book_id AS bookId, is_current AS current, revision, is_read AS isRead,
  is_reading AS isReading, read_start AS start, read_date AS end, rating, note`;
const stateOf = (row: EntryRow): ReadingState => row.isRead ? "completed" : row.isReading ? "reading" : "unmarked";
const LOCAL_READING = "local";

export function readingWishDay(db: DB, book: string, account = LOCAL_READING): string | null {
  const day = db.prepare("SELECT day FROM reading_wishes WHERE account_id=? AND book_id=? AND archived=0")
    .pluck().get(account, book) as string | undefined;
  return day ?? null;
}

function present({ isRead, isReading, current, ...row }: EntryRow): ReadingAttempt {
  return { ...row, current: !!current, state: isRead ? "completed" : isReading ? "reading" : "unmarked" };
}

function visibleBook(db: DB, id: unknown): id is string {
  return typeof id === "string" && id.length > 0 && id.length <= 256 &&
    !!db.prepare("SELECT 1 FROM books WHERE id = ? AND deleted_at IS NULL").get(id);
}

export function saveReadingWish(db: DB, account: string, book: string, day: string | null) {
  if (!visibleBook(db, book)) throw new Error("这本书已不在书库中");
  if (day === null) {
    db.prepare("DELETE FROM reading_wishes WHERE account_id=? AND book_id=?").run(account, book);
  } else {
    if (typeof day !== "string" || !isReadingDay(day)) throw new Error("请输入有效的想读日期");
    db.prepare(`INSERT INTO reading_wishes (account_id, book_id, day) VALUES (?,?,?)
      ON CONFLICT(account_id, book_id) DO UPDATE SET day=excluded.day, archived=0`).run(account, book, day);
  }
  return day;
}

function writeSummary(db: DB, account: string, book: string, fields: Pick<ReadingAttemptInput, "state" | "start" | "end" | "rating">): void {
  const values = [Number(fields.state === "completed"), Number(fields.state === "reading"), fields.start, fields.end, fields.rating];
  if (account === LOCAL_READING) {
    db.prepare("UPDATE books SET is_read=?, is_reading=?, read_start=?, read_date=?, rating=? WHERE id=?").run(...values, book);
  } else {
    db.prepare(`INSERT INTO nas_reading (account_id, book_id, is_read, is_reading, read_start, read_date, rating)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(account_id, book_id) DO UPDATE SET
      is_read=excluded.is_read, is_reading=excluded.is_reading, read_start=excluded.read_start,
      read_date=excluded.read_date, rating=excluded.rating`).run(account, book, ...values);
  }
}

function history(db: DB, account: string, book: string): ReadingAttempt[] {
  if (!visibleBook(db, book)) return [];
  const rows = db.prepare(`SELECT ${entries} FROM reading_entries WHERE account_id=? AND book_id=? ORDER BY is_current DESC, id DESC`)
    .all(account, book) as EntryRow[];
  return rows.filter((row) => !row.current || row.isRead || row.isReading || row.start || row.end || row.rating !== null || row.note).map(present);
}

function startReading(db: DB, account: string, book: string, day?: string): ReadingAttempt[] {
  return db.transaction(() => {
    if (!visibleBook(db, book)) throw new Error("这本书已不在书库中");
    const current = (history(db, account, book)).find((row) => row.current);
    if (current?.state === "reading") return history(db, account, book);
    const start = day ?? localReadingDay();
    if (!isReadingDay(start)) throw new Error("开始日期无效");
    const scoreOnly = current?.state === "unmarked" && !current.start && !current.end && !current.note;
    if (current && !scoreOnly) db.prepare("UPDATE reading_entries SET is_current=0, revision=revision+1 WHERE id=?").run(current.id);
    saveReadingWish(db, account, book, null);
    writeSummary(db, account, book, { state: "reading", start, end: "", rating: scoreOnly ? current.rating : null });
    return history(db, account, book);
  })();
}

function saveReading(db: DB, account: string, book: string, id: number, patch: ReadingAttemptInput): ReadingAttempt[] {
  return db.transaction(() => {
    if (!visibleBook(db, book) || !Number.isSafeInteger(id)) throw new Error("阅读记录不存在");
    const row = db.prepare(`SELECT ${entries} FROM reading_entries WHERE account_id=? AND book_id=? AND id=?`)
      .get(account, book, id) as EntryRow | undefined;
    if (!row) throw new Error("阅读记录不存在");
    if (patch?.revision !== row.revision) throw new Error("该次阅读已被修改，请重新打开后核对");
    if (!["reading", "completed", "unmarked"].includes(patch.state) || typeof patch.note !== "string" || patch.note.length > 2000 ||
        (patch.rating !== null && (!Number.isFinite(patch.rating) || patch.rating <= 0 || patch.rating > 10))) {
      throw new Error("请检查阅读状态、评分或随记");
    }
    for (const key of ["start", "end"] as const) {
      if (typeof patch[key] !== "string" || (patch[key] && patch[key] !== row[key] && !isReadingDay(patch[key]))) {
        throw new Error("请输入有效的阅读日期");
      }
    }
    if (patch.start && patch.end && isReadingDay(patch.start) && isReadingDay(patch.end) && patch.start > patch.end) {
      throw new Error("读完日期不能早于开始日期");
    }
    if (patch.state === "reading" && patch.end && (row.end !== patch.end || stateOf(row) !== "reading")) {
      throw new Error("在读的记录请清空读完日期");
    }
    if (row.current) {
      if (patch.state !== stateOf(row) && patch.state !== "unmarked") saveReadingWish(db, account, book, null);
      writeSummary(db, account, book, patch);
      db.prepare("UPDATE reading_entries SET note=?, revision=revision+1 WHERE id=? AND note IS NOT ?").run(patch.note, id, patch.note);
    } else {
      db.prepare(`UPDATE reading_entries SET is_read=?, is_reading=?, read_start=?, read_date=?, rating=?, note=?, revision=revision+1 WHERE id=?`)
        .run(Number(patch.state === "completed"), Number(patch.state === "reading"), patch.start, patch.end, patch.rating, patch.note, id);
    }
    return history(db, account, book);
  })();
}

// 一个侧栏可以连续开读、改分、读毕和删记录。全组校验原版本后在同一事务内执行。
function applyEntries(db: DB, account: string, book: string, versions: ReadingVersion[], ops: StagedReadingOp[]) {
  return db.transaction(() => {
    if (!Array.isArray(versions) || !Array.isArray(ops) || !ops.length || ops.length > 500) {
      throw new Error("请检查阅读记录数量");
    }
    let rows = history(db, account, book);
    if (rows.length !== versions.length || rows.some((row, index) =>
      versions[index]?.id !== row.id || versions[index].revision !== row.revision)) {
      throw new Error("该书阅读记录已在其他设备更改，请核对后再保存");
    }
    const created = new Map<number, number>();
    for (const op of ops) {
      if (op.kind === "start") {
        if (!Number.isSafeInteger(op.tempId) || created.has(op.tempId) || rows.some(row => row.id === op.tempId)) {
          throw new Error("本次阅读标识无效");
        }
        rows = startReading(db, account, book, op.day);
        const current = rows.find(row => row.current);
        if (!current) throw new Error("未能开始阅读");
        created.set(op.tempId, current.id);
      } else {
        const id = created.get(op.targetId) ?? op.targetId;
        const target = rows.find(row => row.id === id);
        if (!target) throw new Error("阅读记录已被修改");
        if (op.kind === "save") rows = saveReading(db, account, book, id, { ...op.patch, revision: target.revision });
        else if (op.kind === "delete") rows = deleteReread(db, account, book, id, target.revision);
        else throw new Error("未知阅读操作");
      }
    }
    return rows;
  })();
}

function clearSummary(db: DB, account: string, book: string): void {
  if (account === LOCAL_READING) {
    db.prepare("UPDATE books SET is_read=0, is_reading=0, read_start='', read_date='', rating=NULL WHERE id=?").run(book);
  } else {
    db.prepare("DELETE FROM nas_reading WHERE account_id=? AND book_id=?").run(account, book);
  }
}

function deleteReread(db: DB, account: string, book: string, id: number, revision: number): ReadingAttempt[] {
  return db.transaction(() => {
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(revision)) throw new Error("阅读记录不存在");
    const rows = history(db, account, book);
    const record = rows.find((row) => row.id === id);
    if (!record) throw new Error("阅读记录不存在");
    if (record.revision !== revision) throw new Error("该次阅读已被修改，请重新打开后核对");

    db.prepare("DELETE FROM reading_entries WHERE id=?").run(id);
    const remaining = rows.filter((row) => row.id !== id);
    if (!remaining.length) {
      clearSummary(db, account, book);
    } else if (record.current) {
      const previous = remaining.reduce((latest, row) => row.id > latest.id ? row : latest);
      db.prepare("UPDATE reading_entries SET is_current=1, revision=revision+1 WHERE id=?").run(previous.id);
      writeSummary(db, account, book, previous);
    }
    return history(db, account, book);
  })();
}

const finished = "(r.is_read<>0 OR (r.is_reading=0 AND r.read_date<>''))";
const completed = `EXISTS (SELECT 1 FROM reading_entries r WHERE r.account_id=? AND r.book_id=b.id AND ${finished})`;
const copies = `COALESCE((SELECT json_group_array(state) FROM book_states WHERE book_id=b.id), '[]') AS states, b.ebook_state AS ebookState`;

function recommendationBooks(db: DB, account: string): InsightBook[] {
  const rows = db.prepare(`SELECT b.id, b.title, b.media_type AS mediaType, b.series_id AS seriesId, b.series_index AS seriesIndex,
    substr(b.created_at,1,10) AS acquiredAt, b.cover_file AS cover, b.cover_revision AS coverV,
    EXISTS (SELECT 1 FROM reading_entries r WHERE r.account_id=? AND r.book_id=b.id AND r.is_current=1 AND r.is_reading<>0) AS active,
    w.day AS wishDay,
    COALESCE(NULLIF(s.zh_name,''), s.name, '') AS seriesName, o.books AS orderedBooks, ${completed} AS completed, ${copies},
    (SELECT json_group_array(name) FROM (SELECT a.name FROM book_authors ba JOIN authors a ON a.id=ba.author_id WHERE ba.book_id=b.id ORDER BY ba.ord)) AS authors,
    (SELECT json_group_array(c.name) FROM book_categories bc JOIN categories c ON c.id=bc.category_id WHERE bc.book_id=b.id) AS categories
    FROM books b LEFT JOIN series s ON s.id=b.series_id LEFT JOIN series_reading_order o ON o.series_id=b.series_id
    LEFT JOIN reading_wishes w ON w.account_id=? AND w.book_id=b.id AND w.archived=0
    WHERE b.deleted_at IS NULL`).all(account, account, account) as (Omit<InsightBook, "owned" | "authors" | "categories" | "active" | "completed"> &
      { orderedBooks: string | null; states: string; ebookState: string; authors: string; categories: string; active: number; completed: number })[];
  const order = new Map<number, string[]>();
  return rows.map(({ orderedBooks, states, ebookState, authors, categories, active, completed, ...row }) => {
    let readingOrder: number | undefined;
    if (row.seriesId !== null && orderedBooks) {
      const ordered = order.get(row.seriesId) ?? JSON.parse(orderedBooks) as string[];
      order.set(row.seriesId, ordered);
      const slot = ordered.indexOf(row.id);
      if (slot >= 0) readingOrder = slot;
    }
    const ownership = JSON.parse(states) as string[];
    return { ...row, readingOrder, authors: JSON.parse(authors), categories: JSON.parse(categories), ownership,
      owned: hasCopy(ownership, ebookState), active: !!active, completed: !!completed };
  });
}

function annualData(db: DB, account: string) {
  const books = recommendationBooks(db, account);
  const rows = db.prepare(`SELECT r.id, r.book_id AS bookId, r.read_start AS start, r.read_date AS end, r.rating,
    ${finished} AS completed FROM reading_entries r
    JOIN books b ON b.id=r.book_id WHERE r.account_id=? AND b.deleted_at IS NULL AND r.read_date<>''`).all(account) as
    (Omit<InsightReading, "completed" | "note"> & { completed: number })[];
  return { books, readings: rows.filter((row) => row.completed && isReadingDay(row.end))
    .map((row) => ({ ...row, completed: true, note: "" })) };
}

function authorWorks(db: DB, account: string, author: string): AuthorWorks {
  if (typeof author !== "string" || !author.trim() || author.length > 256) return { books: [], wishes: [] };
  const books = authorBooks(db, account, author);
  const visibleIds = new Set(books.map((item) => item.id));
  const wishes = db.prepare(`SELECT id, title, publication, book_id AS bookId FROM author_wishes
    WHERE account_id=? AND author=? ORDER BY publication='', publication, title`).all(account, author) as AuthorWish[];
  const pick = db.prepare("SELECT book_id AS bookId, note FROM author_picks WHERE account_id=? AND author=?").get(account, author) as AuthorWorks["pick"];
  return {
    books,
    wishes: wishes.map((wish) => wish.bookId && !visibleIds.has(wish.bookId) ? { ...wish, bookId: null } : wish),
    pick: pick && visibleIds.has(pick.bookId) ? pick : undefined
  };
}

export function authorBooks(db: DB, account: string, author: string | number) {
  const rows = db.prepare(`SELECT b.id, b.title, b.media_type AS mediaType,
    b.series_id AS seriesId, COALESCE(NULLIF(s.zh_name, ''), s.name, '') AS seriesName,
    COALESCE(s.name, '') AS seriesOriginalName,
    COALESCE(s.media_type, '') AS seriesMediaType, b.series_index AS seriesIndex,
    COALESCE(NULLIF(b.publish_date,''), CAST(b.publish_year AS TEXT), '') AS publication,
    EXISTS (SELECT 1 FROM reading_entries e WHERE e.account_id=? AND e.book_id=b.id AND e.is_current=1 AND e.is_reading=1) AS reading,
    EXISTS (SELECT 1 FROM reading_entries r WHERE r.account_id=? AND r.book_id=b.id AND r.is_current=1 AND ${finished}) AS currentRead,
    ${copies}, ${completed} AS read, w.day AS wishDay,
    COALESCE((SELECT max(r.read_date) FROM reading_entries r
      WHERE r.account_id=? AND r.book_id=b.id AND ${finished}), '') AS readDay
    FROM books b
    LEFT JOIN series s ON s.id=b.series_id
    LEFT JOIN reading_wishes w ON w.account_id=? AND w.book_id=b.id AND w.archived=0
    WHERE b.deleted_at IS NULL AND
    EXISTS (SELECT 1 FROM book_authors ba JOIN authors a ON a.id=ba.author_id
      WHERE ba.book_id=b.id AND ${typeof author === "number" ? "a.id" : "a.name"}=?)
    ORDER BY publication='', publication, b.title`).all(account, account, account, account, account, author) as
    (Omit<AuthorBook, "owned" | "read" | "reading" | "currentRead" | "states"> & {
      states: string; ebookState: string; read: number; reading: number; currentRead: number
    })[];
  return rows.map(({ states, ebookState, read, reading, currentRead, ...row }) => {
    const tags = JSON.parse(states) as string[];
    return { ...row, states: tags, read: !!read, reading: !!reading, currentRead: !!currentRead, owned: hasCopy(tags, ebookState) };
  });
}

function saveWish(db: DB, account: string, author: string, wish: { title: string; publication: string }) {
  if (typeof author !== "string" || !author.trim() || author.length > 256 || typeof wish?.title !== "string" ||
      !wish.title.trim() || wish.title.length > 256 || typeof wish.publication !== "string" ||
      (wish.publication && !/^\d{4}$/.test(wish.publication) && !isReadingDay(wish.publication))) throw new Error("请检查想读书名和出版日期");
  db.prepare(`INSERT INTO author_wishes (account_id, author, title, publication) VALUES (?,?,?,?)
    ON CONFLICT(account_id, author, title) DO UPDATE SET publication=excluded.publication`).run(account, author, wish.title.trim(), wish.publication);
}

function changeWish(db: DB, account: string, author: string, id: number, book: string | null) {
  if (!Number.isSafeInteger(id)) throw new Error("想读条目无效");
  if (book === null) {
    db.prepare("DELETE FROM author_wishes WHERE account_id=? AND author=? AND id=?").run(account, author, id);
  } else {
    if (!authorWorks(db, account, author).books.some((item) => item.id === book)) throw new Error("请选择该作者在库中的作品");
    db.prepare("UPDATE author_wishes SET book_id=? WHERE account_id=? AND author=? AND id=?").run(book, account, author, id);
  }
}

function savePick(db: DB, account: string, author: string, book: string, note: string) {
  if (typeof note !== "string" || note.length > 280 ||
      !authorWorks(db, account, author).books.some((item) => item.id === book)) throw new Error("请选择该作者在库中的作品并填写推荐");
  if (!note.trim()) db.prepare("DELETE FROM author_picks WHERE account_id=? AND author=?").run(account, author);
  else db.prepare(`INSERT INTO author_picks VALUES (?,?,?,?) ON CONFLICT(account_id,author) DO UPDATE SET
     book_id=excluded.book_id, note=excluded.note`).run(account, author, book, note.trim());
}

function seriesOrder(db: DB, account: string, seriesId: number): SeriesOrder {
  const saved = db.prepare("SELECT books FROM series_reading_order WHERE series_id=?").pluck().get(seriesId) as string | undefined;
  const readBookIds = db.prepare(`SELECT b.id FROM books b WHERE b.series_id=? AND b.deleted_at IS NULL AND ${completed}`)
    .pluck().all(seriesId, account) as string[];
  return { stored: saved ? JSON.parse(saved) : [], readBookIds };
}

function setSeriesOrder(db: DB, account: string, id: number, stored: string[], expected: string[]) {
  if (!Number.isSafeInteger(id) || !Array.isArray(stored) || stored.length > 2000 || !Array.isArray(expected)) {
    throw new Error("阅读顺序无效");
  }
  db.transaction(() => {
    const previous = seriesOrder(db, account, id);
    if (JSON.stringify(previous.stored) !== JSON.stringify(expected)) throw new Error("阅读顺序已在其他设备修改，请刷新");
    const members = new Set(db.prepare("SELECT id FROM books WHERE series_id=? AND deleted_at IS NULL").pluck().all(id));
    if (stored.length && (stored.length !== members.size || !stored.every((book) => members.delete(book)))) {
      throw new Error("系列书目已发生变化，请刷新后调整");
    }
    if (!stored.length) db.prepare("DELETE FROM series_reading_order WHERE series_id=?").run(id);
    else db.prepare(`INSERT INTO series_reading_order VALUES (?,?) ON CONFLICT(series_id) DO UPDATE SET books=excluded.books`)
      .run(id, JSON.stringify(stored));
  })();
  return seriesOrder(db, account, id);
}

export function readingFeatureCommands(D: () => DB, account = LOCAL_READING) {
  function action<T>(run: () => T) {
    try { return { ok: true as const, value: run() }; }
    catch (error) { return { ok: false as const, msg: error instanceof Error ? error.message : "操作失败" }; }
  }
  return {
    "read:history": (book: string) => history(D(), account, book),
    "read:applyEntries": (book: string, versions: ReadingVersion[], ops: StagedReadingOp[]) =>
      action(() => applyEntries(D(), account, book, versions, ops)),
    "read:startEntry": (book: string, day?: string) => action(() => startReading(D(), account, book, day)),
    "read:saveEntry": (book: string, id: number, patch: ReadingAttemptInput) => action(() => saveReading(D(), account, book, id, patch)),
    "read:deleteReread": (book: string, id: number, revision: number) => action(() => deleteReread(D(), account, book, id, revision)),
    "read:saveWish": (book: string, day: string | null, keepArchived?: boolean) =>
      action(() => keepArchived ? readingWishDay(D(), book, account) : saveReadingWish(D(), account, book, day)),
    "read:recommendations": () => recommendationBooks(D(), account),
    "read:annual": () => annualData(D(), account),
    "authors:works": (author: string) => authorWorks(D(), account, author),
    "authors:saveWish": (author: string, wish: { title: string; publication: string }) =>
      action(() => { const db = D(); saveWish(db, account, author, wish); return authorWorks(db, account, author); }),
    "authors:changeWish": (author: string, id: number, book: string | null) =>
      action(() => { const db = D(); changeWish(db, account, author, id, book); return authorWorks(db, account, author); }),
    "authors:savePick": (author: string, book: string, note: string) =>
      action(() => { const db = D(); savePick(db, account, author, book, note); return authorWorks(db, account, author); }),
    "series:readingOrder": (id: number) => seriesOrder(D(), account, id),
    "series:saveReadingOrder": (id: number, stored: string[], expected: string[]) =>
      action(() => setSeriesOrder(D(), account, id, stored, expected))
  };
}
