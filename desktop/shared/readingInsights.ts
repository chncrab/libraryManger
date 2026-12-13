export interface InsightBook {
  id: string;
  title: string;
  authors: string[];
  seriesId: number | null;
  seriesName: string;
  seriesIndex: number | null;
  readingOrder?: number;
  acquiredAt: string;
  mediaType: string;
  categories: string[];
  ownership?: string[];
  owned: boolean;
  completed: boolean;
  active: boolean;
  wishDay?: string | null;
  cover: string;
  coverV: string;
}

export interface InsightReading {
  id: number;
  bookId: string;
  start: string;
  end: string;
  completed: boolean;
  rating: number | null;
  note: string;
}

export interface RecommendationOptions {
  media?: string;
  category?: string;
  exclude?: string[];
}

export function drawNextRecommendation(ids: readonly string[], currentId: string, seen: readonly string[], random = Math.random) {
  if (!ids.length) return { selectedId: "", seen: [] };
  if (ids.length === 1) return { selectedId: ids[0], seen: [ids[0]] };
  const available = new Set(ids);
  const round = new Set([...seen, currentId].filter((id) => available.has(id)));
  const unseen = ids.filter((id) => !round.has(id));
  const pool = unseen.length ? unseen : ids.filter((id) => id !== currentId);
  const selectedId = pool[Math.floor(random() * pool.length)];
  return { selectedId, seen: unseen.length ? [...round, selectedId] : [selectedId] };
}

export interface BookChoice {
  book: InsightBook;
  reason: string;
}

export interface BlockedSeries {
  series: string;
  slot: number;
}

export interface RecommendationResult {
  choices: BookChoice[];
  blocked: BlockedSeries[];
}

export interface YearSummary {
  bookCount: number;
  times: number;
  rereads: number;
  favourites: { book: InsightBook; rating: number }[];
  series: string[];
}

const MAX_LIST = 24;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayValue(value: string): number | null {
  if (typeof value !== "string") return null;
  const match = ISO_DAY.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return time;
}

function yearOf(time: number): number {
  return new Date(time).getUTCFullYear();
}

function toSlot(book: InsightBook): number | null {
  const index = book.seriesIndex;
  return typeof index === "number" && Number.isInteger(index) && index >= 1
    ? index
    : null;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareBooks(a: InsightBook, b: InsightBook): number {
  const timeA = dayValue(a.acquiredAt);
  const timeB = dayValue(b.acquiredAt);
  if (timeA !== timeB) {
    if (timeA === null) return 1;
    if (timeB === null) return -1;
    return timeA - timeB;
  }
  return compareText(a.title, b.title) || compareText(a.id, b.id);
}

function isEligible(
  book: InsightBook,
  options: RecommendationOptions,
  exclude: Set<string>,
): boolean {
  if (!book.owned || book.completed || exclude.has(book.id)) return false;
  if (options.media !== undefined && book.mediaType !== options.media) return false;
  if (
    options.category !== undefined &&
    !book.categories.includes(options.category)
  ) {
    return false;
  }
  return true;
}

function groupName(group: InsightBook[]): string {
  const named = [...group]
    .sort((a, b) => compareText(a.id, b.id))
    .find((book) => book.seriesName.trim() !== "");
  return named ? named.seriesName : "";
}

function recommendSeries(
  books: InsightBook[],
  options: RecommendationOptions,
  exclude: Set<string>,
): RecommendationResult {
  const groups = new Map<number, InsightBook[]>();
  for (const book of books) {
    if (book.seriesId === null) continue;
    const group = groups.get(book.seriesId) ?? [];
    group.push(book);
    groups.set(book.seriesId, group);
  }

  const choices: BookChoice[] = [];
  const blocked: BlockedSeries[] = [];

  for (const group of groups.values()) {
    const ordered = group.filter((book) => book.readingOrder !== undefined)
      .sort((a, b) => a.readingOrder! - b.readingOrder!);
    if (ordered.length) {
      const sequence = [...ordered, ...group.filter((book) => book.readingOrder === undefined)
        .sort((a, b) => (a.seriesIndex ?? Infinity) - (b.seriesIndex ?? Infinity) || compareBooks(a, b))];
      if (!sequence.some((book) => book.completed)) continue;
      const next = sequence.find((book) => !book.completed);
      if (next && isEligible(next, options, exclude)) {
        choices.push({ book: next, reason: "按系列阅读顺序推荐" });
      } else if (next && !next.owned && toSlot(next) !== null) {
        blocked.push({ series: groupName(group), slot: toSlot(next)! });
      }
      continue;
    }
    const volumes = group.filter((book) => toSlot(book) !== null);
    if (!volumes.some((book) => book.owned && book.completed)) continue;

    const bySlot = new Map<number, InsightBook>();
    for (const book of volumes) {
      const slot = toSlot(book)!;
      const current = bySlot.get(slot);
      if (!current || Number(book.completed) > Number(current.completed) ||
          (book.completed === current.completed && Number(book.owned) > Number(current.owned))) {
        bySlot.set(slot, book);
      }
    }

    const lastSlot = Math.max(...bySlot.keys());
    let next: InsightBook | null = null;
    let nextSlot = 0;

    for (let slot = 1; slot <= lastSlot; slot += 1) {
      const book = bySlot.get(slot);
      if (!book || (!book.owned && !book.completed)) {
        blocked.push({ series: groupName(group) || "未知系列", slot });
        break;
      }
      if (!book.completed) {
        next = book;
        nextSlot = slot;
        break;
      }
    }

    if (!next || !isEligible(next, options, exclude)) continue;

    const name = next.seriesName || groupName(group);
    choices.push({
      book: next,
      reason: name
        ? `系列《${name}》第 ${nextSlot} 卷`
        : `系列第 ${nextSlot} 卷`,
    });
  }

  choices.sort(
    (a, b) =>
      compareText(a.book.seriesName, b.book.seriesName) ||
      (toSlot(a.book) ?? 0) - (toSlot(b.book) ?? 0) ||
      compareText(a.book.id, b.book.id),
  );
  blocked.sort(
    (a, b) => compareText(a.series, b.series) || a.slot - b.slot,
  );

  return {
    choices,
    blocked: blocked.slice(0, MAX_LIST),
  };
}

function recommendFlat(
  books: InsightBook[],
  options: RecommendationOptions,
  exclude: Set<string>,
  standalone: boolean,
): BookChoice[] {
  const ranked = books
    .filter(
      (book) =>
        isEligible(book, options, exclude) &&
        (!standalone || book.seriesId === null),
    )
    .sort(compareBooks);
  return (standalone ? ranked : ranked.slice(0, MAX_LIST)).map((book) => ({
      book,
      reason: standalone
        ? "独立作品"
        : dayValue(book.acquiredAt) !== null
          ? "最早入藏"
          : "入藏日期未知",
    }));
}

export function recommendBooks(
  books: InsightBook[],
  mode: "series" | "oldest" | "standalone",
  options: RecommendationOptions = {},
): RecommendationResult {
  const exclude = new Set(options.exclude ?? []);
  if (mode === "series") return recommendSeries(books, options, exclude);
  return {
    choices: recommendFlat(books, options, exclude, mode === "standalone"),
    blocked: [],
  };
}

function finishedSeries(
  books: InsightBook[],
  readings: InsightReading[],
  year: number,
): string[] {
  const lastEnd = new Map<string, number>();
  for (const reading of readings) {
    if (!reading.completed) continue;
    const end = dayValue(reading.end);
    if (end === null) continue;
    const previous = lastEnd.get(reading.bookId);
    if (previous === undefined || end < previous) {
      lastEnd.set(reading.bookId, end);
    }
  }

  const groups = new Map<number, InsightBook[]>();
  for (const book of books) {
    if (book.seriesId === null) continue;
    const group = groups.get(book.seriesId) ?? [];
    group.push(book);
    groups.set(book.seriesId, group);
  }

  const names: string[] = [];
  for (const group of groups.values()) {
    const slots = new Set<number>();
    let lastFinished = -Infinity;
    let valid = true;

    for (const book of group) {
      const slot = toSlot(book);
      const end = lastEnd.get(book.id);
      if (
        slot === null ||
        slots.has(slot) ||
        !book.completed ||
        end === undefined
      ) {
        valid = false;
        break;
      }
      slots.add(slot);
      if (end > lastFinished) lastFinished = end;
    }

    if (!valid) continue;
    const lastSlot = Math.max(...slots);
    // 编号必须从 1 连续到最末卷，存在缺口就不算整套完成。
    if (slots.size !== lastSlot || yearOf(lastFinished) !== year) continue;

    const name = groupName(group);
    if (name) names.push(name);
  }

  return [...new Set(names)].sort(compareText);
}

export function summariseYear(
  books: InsightBook[],
  readings: InsightReading[],
  year: number,
): YearSummary {
  const byId = new Map(books.map((book) => [book.id, book]));
  const earliest = new Map<string, { end: number; id: number }>();
  const entries: { reading: InsightReading; end: number }[] = [];

  for (const reading of readings) {
    const end = dayValue(reading.end);
    if (!reading.completed || end === null || !byId.has(reading.bookId)) {
      continue;
    }
    const previous = earliest.get(reading.bookId);
    if (!previous || end < previous.end || (end === previous.end && reading.id < previous.id)) {
      earliest.set(reading.bookId, { end, id: reading.id });
    }
    if (yearOf(end) === year) entries.push({ reading, end });
  }

  const bookCount = new Set(
    entries.map((entry) => entry.reading.bookId),
  ).size;
  const rereads = entries.filter((entry) => {
    const first = earliest.get(entry.reading.bookId);
    return !!first && entry.reading.id !== first.id;
  }).length;

  const best = new Map<string, { rating: number; end: number }>();
  for (const { reading, end } of entries) {
    const rating = reading.rating;
    if (typeof rating !== "number" || !Number.isFinite(rating)) continue;
    const previous = best.get(reading.bookId);
    if (
      !previous ||
      rating > previous.rating ||
      (rating === previous.rating && end > previous.end)
    ) {
      best.set(reading.bookId, { rating, end });
    }
  }

  const favourites = [...best.entries()]
    .map(([id, value]) => ({
      book: byId.get(id)!,
      rating: value.rating,
    }))
    .sort(
      (a, b) =>
        b.rating - a.rating || compareBooks(a.book, b.book),
    );

  return {
    bookCount,
    times: entries.length,
    rereads,
    favourites: favourites.slice(0, MAX_LIST),
    series: finishedSeries(books, readings, year),
  };
}
