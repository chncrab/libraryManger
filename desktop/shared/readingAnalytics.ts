import { isReadingDay, localReadingDay } from "./readingFeatures";

export interface AnalyticsBook {
  id: string;
  title: string;
  authors: string[];
  mediaType: string;
  country: string;
  publishYear: number | null;
  categories: string[];
  acquiredAt: string;
  wishDay: string | null;
  cover: string;
  coverV: string;
  active: boolean;
  activeStart: string;
  activeRevision?: number;
}

export interface AnalyticsReading {
  id: number;
  bookId: string;
  start: string;
  end: string;
  completed: boolean;
  rating: number | null;
  note: string;
}

export type AnalyticsPeriod = "year" | "month" | "custom";
export type AnalyticsGroupKey = "category" | "country" | "decade";

export interface AnalyticsFilter {
  period?: AnalyticsPeriod;
  year?: string;
  month?: string;
  from?: string;
  to?: string;
  medium?: string;
  category?: string;
  author?: string;
  group?: AnalyticsGroupKey;
  authorMin?: number;
  today?: string;
}

export interface AnalyticsTrendBucket {
  key: string;
  label: string;
  firstCount: number;
  repeatCount: number;
  total: number;
}

export interface AnalyticsGroupItem {
  label: string;
  count: number;
  key: string;
}

export interface AnalyticsAuthorItem {
  author: string;
  readWorks: number;
  ratedCount: number;
  avgScore: number | null;
  key: string;
}

export interface AnalyticsScoreBand {
  band: string;
  count: number;
  key: string;
}

export interface AnalyticsCategoryTaste {
  category: string;
  count: number;
  avgScore: number;
  key: string;
}

export interface AnalyticsSummary {
  period: AnalyticsPeriod;
  rangeStart: string;
  rangeEnd: string;
  worksCount: number;
  readsCount: number;
  rereadCount: number;
  scoredWorksCount: number;
  unratedWorksCount: number;
  avgWorkScore: number | null;
  trend: AnalyticsTrendBucket[];
  groupKey: AnalyticsGroupKey;
  groups: AnalyticsGroupItem[];
  multiTagRepeat: boolean;
  authors: AnalyticsAuthorItem[];
  authorMin: number;
  scoreBands: AnalyticsScoreBand[];
  categoryTaste: AnalyticsCategoryTaste[];
  acquiredCount: number;
  overlapCount: number;
  avgWaitDays: number | null;
  waitingCount: number;
  readBeforeAcquiredCount: number;
  missingDateCount: number;
  wishWaitingCount: number;
  avgWishWaitDays: number | null;
}

export interface AnalyticsOptions {
  years: string[];
  mediaTypes: string[];
  categories: string[];
  authors: string[];
}

export interface AnalyticsResponse {
  summary: AnalyticsSummary;
  options: AnalyticsOptions;
}

export interface AnalyticsDetailItem {
  bookId: string;
  title: string;
  authors: string[];
  cover: string;
  coverV: string;
  mediaType: string;
  subtitle: string;
  readingId?: number;
  start?: string;
  end?: string;
  rating?: number | null;
  repeat?: boolean;
  days?: number;
}

export interface AnalyticsDetailPage {
  key: string;
  title: string;
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  items: AnalyticsDetailItem[];
}

export const SCORE_BANDS = ["9–10", "8–8.9", "7–7.9", "低于 7"] as const;

export function scoreBandOf(score: number | null | undefined): string {
  if (typeof score !== "number" || !Number.isFinite(score) || score <= 0) return "未评分";
  if (score >= 9) return "9–10";
  if (score >= 8) return "8–8.9";
  if (score >= 7) return "7–7.9";
  return "低于 7";
}

function validRating(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 10;
}

function dayMs(day: string): number {
  return Date.parse(day + "T00:00:00Z");
}

function daysBetween(start: string, end: string): number {
  return Math.round((dayMs(end) - dayMs(start)) / 86400000);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function avgOf(values: number[]): number | null {
  if (!values.length) return null;
  return round1(values.reduce((sum, v) => sum + v, 0) / values.length);
}

function compareDescReading(a: AnalyticsReading, b: AnalyticsReading): number {
  if (a.end !== b.end) return a.end < b.end ? 1 : -1;
  return b.id - a.id;
}

function compareAscReading(a: AnalyticsReading, b: AnalyticsReading): number {
  if (a.end !== b.end) return a.end < b.end ? -1 : 1;
  return a.id - b.id;
}

function matchesBook(book: AnalyticsBook, filter: AnalyticsFilter): boolean {
  if (filter.medium && book.mediaType !== filter.medium) return false;
  if (filter.category && !book.categories.includes(filter.category)) return false;
  if (filter.author && !book.authors.includes(filter.author)) return false;
  return true;
}

export function resolveAnalyticsBounds(filter: AnalyticsFilter = {}): { period: AnalyticsPeriod; start: string; end: string; today: string } {
  const today = filter.today && isReadingDay(filter.today) ? filter.today : localReadingDay();
  const period: AnalyticsPeriod = filter.period === "month" || filter.period === "custom" ? filter.period : "year";
  if (period === "year") {
    const year = /^\d{4}$/.test(filter.year || "") ? filter.year! : today.slice(0, 4);
    return { period, start: `${year}-01-01`, end: `${year}-12-31`, today };
  }
  if (period === "month") {
    const month = /^\d{4}-\d{2}$/.test(filter.month || "") ? filter.month! : today.slice(0, 7);
    return { period, start: `${month}-01`, end: `${month}-31`, today };
  }
  const start = filter.from && isReadingDay(filter.from) ? filter.from : "0001-01-01";
  const end = filter.to && isReadingDay(filter.to) ? filter.to : today;
  return { period, start, end, today };
}

function inRange(day: string, start: string, end: string): boolean {
  return isReadingDay(day) && day >= start && day <= end;
}

function groupValues(book: AnalyticsBook, dim: AnalyticsGroupKey): string[] {
  if (dim === "country") return [book.country.trim() || "未知"];
  if (dim === "decade") {
    const y = book.publishYear;
    return [typeof y === "number" && Number.isFinite(y) && y > 0 ? `${Math.floor(y / 10) * 10} 年代` : "未知"];
  }
  return book.categories.length ? [...new Set(book.categories)] : ["未知"];
}

interface PreparedData {
  bounds: { period: AnalyticsPeriod; start: string; end: string; today: string };
  byId: Map<string, AnalyticsBook>;
  filteredBooks: AnalyticsBook[];
  /** Earliest valid completed reading id per book across ALL time (matches summariseYear). */
  earliestCompletedId: Map<string, number>;
  /** All filtered valid completed readings in range, sorted end DESC, id DESC. */
  rangeReads: (AnalyticsReading & { repeat: boolean })[];
  /** One representative reading per book in range (latest completion). */
  workReads: (AnalyticsReading & { repeat: boolean })[];
  /** One representative latest VALID rating per book in range. */
  scoredWorkMap: Map<string, { book: AnalyticsBook; reading: AnalyticsReading & { repeat: boolean }; rating: number }>;
  /** Acquired filtered books in range. */
  acquiredBooks: AnalyticsBook[];
  /** Overlap books acquired AND read in range. */
  overlapBooks: AnalyticsBook[];
  /** Waiting records across filtered books (all time). */
  waitingRows: { book: AnalyticsBook; days: number; firstDay: string }[];
  missingDateCount: number;
  wishWaitRows: { book: AnalyticsBook; days: number }[];
}

function prepareAnalytics(books: AnalyticsBook[], readings: AnalyticsReading[], filter: AnalyticsFilter): PreparedData {
  const bounds = resolveAnalyticsBounds(filter);
  const byId = new Map(books.map((book) => [book.id, book]));
  const filteredBooks = books.filter((book) => matchesBook(book, filter));
  const filteredSet = new Set(filteredBooks.map((book) => book.id));

  // Earliest completed reading across ALL history (exact match with summariseYear).
  const earliestCompleted = new Map<string, AnalyticsReading>();
  const earliestStart = new Map<string, string>();
  for (const r of readings) {
    if (!byId.has(r.bookId)) continue;
    const candidateStart = isReadingDay(r.start) ? r.start : isReadingDay(r.end) ? r.end : "";
    if (candidateStart) {
      const prev = earliestStart.get(r.bookId);
      if (!prev || candidateStart < prev) earliestStart.set(r.bookId, candidateStart);
    }
    if (!r.completed || !isReadingDay(r.end)) continue;
    const prev = earliestCompleted.get(r.bookId);
    if (!prev || compareAscReading(r, prev) < 0) earliestCompleted.set(r.bookId, r);
  }
  const earliestCompletedId = new Map<string, number>();
  for (const [bookId, row] of earliestCompleted) earliestCompletedId.set(bookId, row.id);

  const rangeReads = readings
    .filter((r) => filteredSet.has(r.bookId) && r.completed && inRange(r.end, bounds.start, bounds.end))
    .sort(compareDescReading)
    .map((r) => ({ ...r, repeat: earliestCompletedId.get(r.bookId) !== r.id }));

  const workReadMap = new Map<string, AnalyticsReading & { repeat: boolean }>();
  const scoredWorkMap = new Map<string, { book: AnalyticsBook; reading: AnalyticsReading & { repeat: boolean }; rating: number }>();
  for (const r of rangeReads) {
    if (!workReadMap.has(r.bookId)) workReadMap.set(r.bookId, r);
    if (!scoredWorkMap.has(r.bookId) && validRating(r.rating)) {
      scoredWorkMap.set(r.bookId, { book: byId.get(r.bookId)!, reading: r, rating: r.rating });
    }
  }
  const workReads = [...workReadMap.values()];

  const acquiredBooks = filteredBooks
    .filter((book) => inRange(book.acquiredAt, bounds.start, bounds.end))
    .sort((a, b) => (a.acquiredAt < b.acquiredAt ? 1 : a.acquiredAt > b.acquiredAt ? -1 : a.title.localeCompare(b.title, "zh")));
  const overlapBooks = acquiredBooks.filter((book) => workReadMap.has(book.id));

  const waitingRows: { book: AnalyticsBook; days: number; firstDay: string }[] = [];
  let missingDateCount = 0;
  const wishWaitRows: { book: AnalyticsBook; days: number }[] = [];
  for (const book of filteredBooks) {
    if (book.wishDay && isReadingDay(book.wishDay)) {
      wishWaitRows.push({ book, days: Math.max(0, daysBetween(book.wishDay, bounds.today)) });
    }
    const firstDay = earliestStart.get(book.id) || (isReadingDay(book.activeStart) ? book.activeStart : "");
    if (!isReadingDay(book.acquiredAt) || !firstDay) {
      missingDateCount++;
      continue;
    }
    waitingRows.push({ book, days: daysBetween(book.acquiredAt, firstDay), firstDay });
  }
  wishWaitRows.sort((a, b) => b.days - a.days || a.book.title.localeCompare(b.book.title, "zh"));

  return {
    bounds,
    byId,
    filteredBooks,
    earliestCompletedId,
    rangeReads,
    workReads,
    scoredWorkMap,
    acquiredBooks,
    overlapBooks,
    waitingRows,
    missingDateCount,
    wishWaitRows
  };
}

function buildTrend(bounds: PreparedData["bounds"], rangeReads: PreparedData["rangeReads"]): AnalyticsTrendBucket[] {
  if (!rangeReads.length) return [];
  const buckets: { key: string; label: string; match: (end: string) => boolean }[] = [];
  if (bounds.period === "year") {
    const year = bounds.start.slice(0, 4);
    for (let m = 1; m <= 12; m++) {
      const prefix = `${year}-${String(m).padStart(2, "0")}`;
      buckets.push({ key: prefix, label: `${m} 月`, match: (end) => end.startsWith(prefix) });
    }
  } else if (bounds.period === "month") {
    for (let i = 0; i < 4; i++) {
      const a = 1 + i * 8;
      const b = i === 3 ? 31 : a + 7;
      buckets.push({
        key: `week:${a}:${b}`,
        label: `${a}–${b} 日`,
        match: (end) => {
          const d = Number(end.slice(8, 10));
          return d >= a && d <= b;
        }
      });
    }
  } else {
    const months = [...new Set(rangeReads.map((r) => r.end.slice(0, 7)))].sort();
    for (const prefix of months) {
      buckets.push({ key: prefix, label: prefix, match: (end) => end.startsWith(prefix) });
    }
  }
  return buckets.map((bucket) => {
    let firstCount = 0;
    let repeatCount = 0;
    for (const r of rangeReads) {
      if (!bucket.match(r.end)) continue;
      if (r.repeat) repeatCount++;
      else firstCount++;
    }
    return { key: bucket.key, label: bucket.label, firstCount, repeatCount, total: firstCount + repeatCount };
  });
}

export function buildAnalyticsOptions(books: AnalyticsBook[], readings: AnalyticsReading[]): AnalyticsOptions {
  const yearSet = new Set<string>([localReadingDay().slice(0, 4)]);
  for (const r of readings) {
    if (r.completed && isReadingDay(r.end)) yearSet.add(r.end.slice(0, 4));
  }
  for (const b of books) {
    if (isReadingDay(b.acquiredAt)) yearSet.add(b.acquiredAt.slice(0, 4));
  }
  const mediaSet = new Set<string>();
  const catSet = new Set<string>();
  const authorSet = new Set<string>();
  for (const b of books) {
    if (b.mediaType) mediaSet.add(b.mediaType);
    for (const c of b.categories) if (c) catSet.add(c);
    for (const a of b.authors) if (a) authorSet.add(a);
  }
  return {
    years: [...yearSet].sort((a, b) => b.localeCompare(a)),
    mediaTypes: [...mediaSet].sort((a, b) => a.localeCompare(b, "zh")),
    categories: [...catSet].sort((a, b) => a.localeCompare(b, "zh")),
    authors: [...authorSet].sort((a, b) => a.localeCompare(b, "zh"))
  };
}

export function computeReadingAnalytics(
  books: AnalyticsBook[],
  readings: AnalyticsReading[],
  filter: AnalyticsFilter = {}
): AnalyticsSummary {
  const data = prepareAnalytics(books, readings, filter);
  const groupKey: AnalyticsGroupKey = filter.group === "country" || filter.group === "decade" ? filter.group : "category";
  const authorMin = typeof filter.authorMin === "number" && Number.isFinite(filter.authorMin) && filter.authorMin >= 1
    ? Math.floor(filter.authorMin) : 1;

  const scoredValues = [...data.scoredWorkMap.values()].map((item) => item.rating);

  // Distributions (deduplicated by work; multi-category books count in each category).
  const groupCounts = new Map<string, number>();
  for (const r of data.workReads) {
    const book = data.byId.get(r.bookId)!;
    for (const label of groupValues(book, groupKey)) {
      groupCounts.set(label, (groupCounts.get(label) ?? 0) + 1);
    }
  }
  const groups: AnalyticsGroupItem[] = [...groupCounts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] === "未知" ? 1 : b[0] === "未知" ? -1 : a[0].localeCompare(b[0], "zh")))
    .map(([label, count]) => ({ label, count, key: `group:${groupKey}:${label}` }));

  // Author leaderboard (co-authors each credited).
  const authorMap = new Map<string, { readWorks: number; ratings: number[] }>();
  for (const r of data.workReads) {
    const book = data.byId.get(r.bookId)!;
    const names = [...new Set(book.authors.filter(Boolean))];
    const rated = data.scoredWorkMap.get(r.bookId)?.rating;
    for (const name of names) {
      const entry = authorMap.get(name) ?? { readWorks: 0, ratings: [] };
      entry.readWorks++;
      if (rated !== undefined) entry.ratings.push(rated);
      authorMap.set(name, entry);
    }
  }
  const authors: AnalyticsAuthorItem[] = [...authorMap.entries()]
    .map(([author, entry]) => ({
      author,
      readWorks: entry.readWorks,
      ratedCount: entry.ratings.length,
      avgScore: avgOf(entry.ratings),
      key: `author:${author}`
    }))
    .filter((item) => item.ratedCount >= authorMin)
    .sort((a, b) => (b.avgScore ?? -1) - (a.avgScore ?? -1) || b.readWorks - a.readWorks || a.author.localeCompare(b.author, "zh"));

  // Score bands & category taste.
  const bandCounts = new Map<string, number>();
  const catScores = new Map<string, number[]>();
  for (const item of data.scoredWorkMap.values()) {
    const band = scoreBandOf(item.rating);
    bandCounts.set(band, (bandCounts.get(band) ?? 0) + 1);
    for (const cat of new Set(item.book.categories.filter(Boolean))) {
      const list = catScores.get(cat) ?? [];
      list.push(item.rating);
      catScores.set(cat, list);
    }
  }
  const scoreBands: AnalyticsScoreBand[] = SCORE_BANDS
    .map((band) => ({ band, count: bandCounts.get(band) ?? 0, key: `score:${band}` }))
    .filter((item) => item.count > 0);
  const categoryTaste: AnalyticsCategoryTaste[] = [...catScores.entries()]
    .map(([category, scores]) => ({ category, count: scores.length, avgScore: avgOf(scores)!, key: `taste:${category}` }))
    .sort((a, b) => b.avgScore - a.avgScore || b.count - a.count || a.category.localeCompare(b.category, "zh"));

  const waitNormal = data.waitingRows.filter((row) => row.days >= 0);
  const readBefore = data.waitingRows.filter((row) => row.days < 0);
  const avgWaitDays = waitNormal.length
    ? Math.round(waitNormal.reduce((sum, row) => sum + row.days, 0) / waitNormal.length)
    : null;
  const avgWishWaitDays = data.wishWaitRows.length
    ? Math.round(data.wishWaitRows.reduce((sum, row) => sum + row.days, 0) / data.wishWaitRows.length)
    : null;

  return {
    period: data.bounds.period,
    rangeStart: data.bounds.start,
    rangeEnd: data.bounds.end,
    worksCount: data.workReads.length,
    readsCount: data.rangeReads.length,
    rereadCount: data.rangeReads.filter((r) => r.repeat).length,
    scoredWorksCount: data.scoredWorkMap.size,
    unratedWorksCount: data.workReads.length - data.scoredWorkMap.size,
    avgWorkScore: avgOf(scoredValues),
    trend: buildTrend(data.bounds, data.rangeReads),
    groupKey,
    groups,
    multiTagRepeat: groupKey === "category",
    authors,
    authorMin,
    scoreBands,
    categoryTaste,
    acquiredCount: data.acquiredBooks.length,
    overlapCount: data.overlapBooks.length,
    avgWaitDays,
    waitingCount: waitNormal.length,
    readBeforeAcquiredCount: readBefore.length,
    missingDateCount: data.missingDateCount,
    wishWaitingCount: data.wishWaitRows.length,
    avgWishWaitDays
  };
}

function itemFromReading(
  book: AnalyticsBook,
  r: AnalyticsReading & { repeat: boolean },
  ratingOverride?: number | null
): AnalyticsDetailItem {
  const rating = ratingOverride !== undefined ? ratingOverride : (validRating(r.rating) ? r.rating : null);
  const ratingLabel = rating !== null ? ` · ★ ${rating.toFixed(1)}` : "";
  return {
    bookId: book.id,
    title: book.title,
    authors: book.authors,
    cover: book.cover,
    coverV: book.coverV,
    mediaType: book.mediaType,
    readingId: r.id,
    start: r.start,
    end: r.end,
    rating,
    repeat: r.repeat,
    subtitle: `${r.end} · ${r.repeat ? "重读" : "读毕"}${ratingLabel}`
  };
}

export function queryAnalyticsDetails(
  books: AnalyticsBook[],
  readings: AnalyticsReading[],
  filter: AnalyticsFilter,
  detailKey: string,
  offset = 0,
  limit = 50
): AnalyticsDetailPage {
  const safeOffset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
  const safeLimit = Number.isSafeInteger(limit) && limit >= 1 ? Math.min(limit, 200) : 50;
  const data = prepareAnalytics(books, readings, filter);
  let title = "阅读明细";
  let items: AnalyticsDetailItem[] = [];

  if (detailKey === "works") {
    title = "读完作品";
    items = data.workReads.map((r) => itemFromReading(data.byId.get(r.bookId)!, r, data.scoredWorkMap.get(r.bookId)?.rating ?? null));
  } else if (detailKey === "reads") {
    title = "读完次数";
    items = data.rangeReads.map((r) => itemFromReading(data.byId.get(r.bookId)!, r));
  } else if (detailKey === "repeat") {
    title = "重读记录";
    items = data.rangeReads.filter((r) => r.repeat).map((r) => itemFromReading(data.byId.get(r.bookId)!, r));
  } else if (detailKey === "scored") {
    title = "有评分作品";
    items = [...data.scoredWorkMap.values()]
      .sort((a, b) => compareDescReading(a.reading, b.reading))
      .map(({ book, reading, rating }) => itemFromReading(book, reading, rating));
  } else if (detailKey === "intake" || detailKey === "overlap") {
    title = detailKey === "intake" ? "新入藏书目" : "入藏且读完";
    const list = detailKey === "intake" ? data.acquiredBooks : data.overlapBooks;
    items = list.map((book) => ({
      bookId: book.id,
      title: book.title,
      authors: book.authors,
      cover: book.cover,
      coverV: book.coverV,
      mediaType: book.mediaType,
      subtitle: `${book.acquiredAt} 入藏 · ${book.mediaType}`
    }));
  } else if (detailKey === "waiting" || detailKey === "before") {
    const isBefore = detailKey === "before";
    title = isBefore ? "入藏前已读" : "入藏到首次阅读";
    items = data.waitingRows
      .filter((row) => (isBefore ? row.days < 0 : row.days >= 0))
      .sort((a, b) => (isBefore ? a.days - b.days : b.days - a.days) || a.book.title.localeCompare(b.book.title, "zh"))
      .map(({ book, days, firstDay }) => ({
        bookId: book.id,
        title: book.title,
        authors: book.authors,
        cover: book.cover,
        coverV: book.coverV,
        mediaType: book.mediaType,
        days,
        subtitle: isBefore ? `首次开读 ${firstDay}（早于入藏 ${book.acquiredAt}）` : `等待 ${days} 天 · ${book.acquiredAt} 入藏`
      }));
  } else if (detailKey === "wish-wait") {
    title = "待阅等待时间";
    items = data.wishWaitRows.map(({ book, days }) => ({
      bookId: book.id,
      title: book.title,
      authors: book.authors,
      cover: book.cover,
      coverV: book.coverV,
      mediaType: book.mediaType,
      days,
      subtitle: `想读于 ${book.wishDay} · 已等 ${days} 天`
    }));
  } else if (detailKey.startsWith("time:")) {
    const tail = detailKey.slice(5);
    const week = /^week:(\d+):(\d+)$/.exec(tail);
    if (week) {
      const a = Number(week[1]);
      const b = Number(week[2]);
      title = `${a}–${b} 日 · 阅读明细`;
      items = data.rangeReads
        .filter((r) => {
          const d = Number(r.end.slice(8, 10));
          return d >= a && d <= b;
        })
        .map((r) => itemFromReading(data.byId.get(r.bookId)!, r));
    } else {
      title = `${tail} · 阅读明细`;
      items = data.rangeReads.filter((r) => r.end.startsWith(tail)).map((r) => itemFromReading(data.byId.get(r.bookId)!, r));
    }
  } else if (detailKey.startsWith("group:")) {
    const rest = detailKey.slice(6);
    const sep = rest.indexOf(":");
    const dim = (sep >= 0 ? rest.slice(0, sep) : filter.group || "category") as AnalyticsGroupKey;
    const label = sep >= 0 ? rest.slice(sep + 1) : rest;
    title = `${label} · 作品明细`;
    items = data.workReads
      .filter((r) => groupValues(data.byId.get(r.bookId)!, dim).includes(label))
      .map((r) => itemFromReading(data.byId.get(r.bookId)!, r, data.scoredWorkMap.get(r.bookId)?.rating ?? null));
  } else if (detailKey.startsWith("author:")) {
    const author = detailKey.slice(7);
    title = `${author} · 作品明细`;
    items = data.workReads
      .filter((r) => data.byId.get(r.bookId)!.authors.includes(author))
      .map((r) => itemFromReading(data.byId.get(r.bookId)!, r, data.scoredWorkMap.get(r.bookId)?.rating ?? null));
  } else if (detailKey.startsWith("taste:")) {
    const cat = detailKey.slice(6);
    title = `${cat} · 评分作品`;
    items = [...data.scoredWorkMap.values()]
      .filter((item) => item.book.categories.includes(cat))
      .sort((a, b) => b.rating - a.rating || compareDescReading(a.reading, b.reading))
      .map(({ book, reading, rating }) => itemFromReading(book, reading, rating));
  } else if (detailKey.startsWith("score:")) {
    const band = detailKey.slice(6);
    title = `评分 ${band} · 作品明细`;
    items = [...data.scoredWorkMap.values()]
      .filter((item) => scoreBandOf(item.rating) === band)
      .sort((a, b) => b.rating - a.rating || compareDescReading(a.reading, b.reading))
      .map(({ book, reading, rating }) => itemFromReading(book, reading, rating));
  }

  const total = items.length;
  const pageItems = items.slice(safeOffset, safeOffset + safeLimit);
  return {
    key: detailKey,
    title,
    total,
    offset: safeOffset,
    limit: safeLimit,
    hasMore: safeOffset + pageItems.length < total,
    items: pageItems
  };
}
