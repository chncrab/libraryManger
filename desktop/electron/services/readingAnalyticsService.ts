import type { DB } from "../db";
import { isReadingDay, localReadingDay } from "../../shared/readingFeatures";
import {
  buildAnalyticsOptions,
  computeReadingAnalytics,
  queryAnalyticsDetails,
  type AnalyticsBook,
  type AnalyticsDetailPage,
  type AnalyticsFilter,
  type AnalyticsReading,
  type AnalyticsResponse
} from "../../shared/readingAnalytics";
import type { HomeAnniversaryItem, HomeBookItem, ReadingHomeData } from "../../shared/readingHome";

const FINISHED_SQL = "(r.is_read<>0 OR (r.is_reading=0 AND r.read_date<>''))";

function loadAnalyticsData(db: DB, account: string): { books: AnalyticsBook[]; readings: AnalyticsReading[] } {
  const bookRows = db.prepare(`
    SELECT b.id, b.title, b.media_type AS mediaType, b.country, b.publish_year AS publishYear,
      substr(b.created_at, 1, 10) AS acquiredAt, b.cover_file AS cover, b.cover_revision AS coverV,
      w.day AS wishDay,
      COALESCE((SELECT r.read_start FROM reading_entries r
        WHERE r.account_id=? AND r.book_id=b.id AND r.is_current=1 AND r.is_reading<>0 LIMIT 1), '') AS activeStart,
      EXISTS(SELECT 1 FROM reading_entries r
        WHERE r.account_id=? AND r.book_id=b.id AND r.is_current=1 AND r.is_reading<>0) AS active,
      (SELECT json_group_array(name) FROM (
        SELECT a.name FROM book_authors ba JOIN authors a ON a.id=ba.author_id WHERE ba.book_id=b.id ORDER BY ba.ord, a.id
      )) AS authors,
      (SELECT json_group_array(c.name) FROM book_categories bc JOIN categories c ON c.id=bc.category_id WHERE bc.book_id=b.id) AS categories
    FROM books b
    LEFT JOIN reading_wishes w ON w.account_id=? AND w.book_id=b.id AND w.archived=0
    WHERE b.deleted_at IS NULL
  `).all(account, account, account) as {
    id: string;
    title: string;
    mediaType: string;
    country: string;
    publishYear: number | null;
    acquiredAt: string;
    cover: string;
    coverV: string;
    wishDay: string | null;
    activeStart: string;
    active: number;
    authors: string;
    categories: string;
  }[];

  const books: AnalyticsBook[] = bookRows.map((row) => ({
    id: row.id,
    title: row.title,
    mediaType: row.mediaType || "",
    country: row.country || "",
    publishYear: row.publishYear == null ? null : Number(row.publishYear),
    acquiredAt: row.acquiredAt || "",
    wishDay: row.wishDay ?? null,
    cover: row.cover || "",
    coverV: row.coverV || "",
    active: Boolean(row.active),
    activeStart: row.activeStart || "",
    authors: JSON.parse(row.authors) as string[],
    categories: JSON.parse(row.categories) as string[]
  }));

  const readingRows = db.prepare(`
    SELECT r.id, r.book_id AS bookId, r.read_start AS start, r.read_date AS end,
      r.rating, r.note, ${FINISHED_SQL} AS completed
    FROM reading_entries r
    JOIN books b ON b.id=r.book_id
    WHERE r.account_id=? AND b.deleted_at IS NULL
      AND (r.read_start<>'' OR r.read_date<>'' OR r.is_read<>0)
  `).all(account) as {
    id: number;
    bookId: string;
    start: string;
    end: string;
    rating: number | null;
    note: string;
    completed: number;
  }[];

  const readings: AnalyticsReading[] = readingRows.map((row) => ({
    id: Number(row.id),
    bookId: row.bookId,
    start: row.start || "",
    end: row.end || "",
    completed: Boolean(row.completed),
    rating: row.rating != null && Number(row.rating) > 0 ? Number(row.rating) : null,
    note: row.note || ""
  }));

  return { books, readings };
}

function parseAuthors(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function readHomeData(db: DB, account: string, rawToday?: string): ReadingHomeData {
  const today = typeof rawToday === "string" && isReadingDay(rawToday) ? rawToday : localReadingDay();
  const totalBooks = Number(db.prepare("SELECT COUNT(*) FROM books WHERE deleted_at IS NULL").pluck().get() || 0);

  const authorSql = `(SELECT json_group_array(name) FROM (
    SELECT a.name FROM book_authors ba JOIN authors a ON a.id=ba.author_id WHERE ba.book_id=b.id ORDER BY ba.ord, a.id
  )) AS authors`;

  const inProgressRows = db.prepare(`
    SELECT b.id, b.title, b.media_type AS mediaType, b.cover_file AS cover, b.cover_revision AS coverV,
      r.read_start AS day, r.id AS readingId, ${authorSql}
    FROM reading_entries r
    JOIN books b ON b.id=r.book_id
    WHERE r.account_id=? AND r.is_current=1 AND r.is_reading<>0 AND b.deleted_at IS NULL
    ORDER BY COALESCE(NULLIF(r.read_start, ''), '0000-00-00') DESC, r.revision DESC, r.id DESC
    LIMIT 12
  `).all(account) as (Omit<HomeBookItem, "authors"> & { authors: string })[];

  const wishRows = db.prepare(`
    SELECT b.id, b.title, b.media_type AS mediaType, b.cover_file AS cover, b.cover_revision AS coverV,
      w.day AS day, ${authorSql}
    FROM reading_wishes w
    JOIN books b ON b.id=w.book_id
    WHERE w.account_id=? AND w.archived=0 AND b.deleted_at IS NULL
    ORDER BY CASE WHEN w.day <> '' THEN 0 ELSE 1 END, w.day DESC, b.updated_at DESC
    LIMIT 12
  `).all(account) as (Omit<HomeBookItem, "authors"> & { authors: string })[];

  const addedRows = db.prepare(`
    SELECT b.id, b.title, b.media_type AS mediaType, b.cover_file AS cover, b.cover_revision AS coverV,
      substr(b.created_at, 1, 10) AS day, ${authorSql}
    FROM books b
    WHERE b.deleted_at IS NULL
    ORDER BY b.created_at DESC, b.id DESC
    LIMIT 12
  `).all() as (Omit<HomeBookItem, "authors"> & { authors: string })[];

  const mmdd = today.slice(5, 10);
  const anniversaryRows = db.prepare(`
    SELECT b.id, b.title, b.media_type AS mediaType, b.cover_file AS cover, b.cover_revision AS coverV,
      r.read_date AS day, r.id AS readingId, r.rating, r.note, ${authorSql}
    FROM reading_entries r
    JOIN books b ON b.id=r.book_id
    WHERE r.account_id=? AND b.deleted_at IS NULL AND ${FINISHED_SQL}
      AND length(r.read_date) = 10 AND substr(r.read_date, 6, 5) = ? AND r.read_date < ?
    ORDER BY r.read_date DESC, r.id DESC
    LIMIT 12
  `).all(account, mmdd, today) as (Omit<HomeAnniversaryItem, "authors" | "year"> & { authors: string })[];

  const { books, readings } = loadAnalyticsData(db, account);
  const month = today.slice(0, 7);
  const summary = computeReadingAnalytics(books, readings, { period: "month", month, today });
  const activeCount = Number(db.prepare(`
    SELECT COUNT(*) FROM reading_entries r JOIN books b ON b.id=r.book_id
    WHERE r.account_id=? AND r.is_current=1 AND r.is_reading<>0 AND b.deleted_at IS NULL
  `).pluck().get(account) || 0);

  return {
    today,
    emptyLibrary: totalBooks === 0,
    inProgress: inProgressRows.map((row) => ({ ...row, day: row.day || "", authors: parseAuthors(row.authors) })),
    monthSummary: {
      month,
      worksCount: summary.worksCount,
      readsCount: summary.readsCount,
      activeCount,
      avgWorkScore: summary.avgWorkScore
    },
    recentWishes: wishRows.map((row) => ({ ...row, day: row.day || "", authors: parseAuthors(row.authors) })),
    recentAdded: addedRows.map((row) => ({ ...row, day: row.day || "", authors: parseAuthors(row.authors) })),
    onThisDay: anniversaryRows.map((row) => ({
      ...row,
      year: Number(row.day.slice(0, 4)),
      rating: row.rating != null && Number(row.rating) > 0 ? Number(row.rating) : null,
      note: row.note || "",
      authors: parseAuthors(row.authors)
    }))
  };
}

export function readingAnalyticsCommands(D: () => DB, account = "local") {
  return {
    "read:home": (today?: string): ReadingHomeData => readHomeData(D(), account, today),
    "read:analytics": (filter?: AnalyticsFilter): AnalyticsResponse => {
      const { books, readings } = loadAnalyticsData(D(), account);
      const safeFilter = filter && typeof filter === "object" ? filter : {};
      return {
        summary: computeReadingAnalytics(books, readings, safeFilter),
        options: buildAnalyticsOptions(books, readings)
      };
    },
    "read:analyticsDetails": (
      filter: AnalyticsFilter | undefined,
      detailKey: string,
      offset = 0,
      limit = 50
    ): AnalyticsDetailPage => {
      if (typeof detailKey !== "string" || !detailKey || detailKey.length > 256) {
        throw new Error("明细查询参数无效");
      }
      const { books, readings } = loadAnalyticsData(D(), account);
      const safeFilter = filter && typeof filter === "object" ? filter : {};
      return queryAnalyticsDetails(books, readings, safeFilter, detailKey, offset, limit);
    }
  };
}
