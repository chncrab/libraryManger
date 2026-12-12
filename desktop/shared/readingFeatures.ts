export type ReadingState = "reading" | "completed" | "unmarked";

export interface ReadingAttempt {
  id: number;
  bookId: string;
  current: boolean;
  revision: number;
  state: ReadingState;
  start: string;
  end: string;
  rating: number | null;
  note: string;
}

export type ReadingAttemptInput = Pick<ReadingAttempt, "state" | "start" | "end" | "rating" | "note" | "revision">;

export interface AuthorBook {
  seriesId?: number | null;
  reading?: boolean;
  currentRead?: boolean;
  id: string;
  title: string;
  publication: string;
  owned: boolean;
  states?: string[];
  read: boolean;
  readDay?: string;
  wishDay?: string | null;
}

export interface AuthorWish {
  id: number;
  title: string;
  publication: string;
  bookId: string | null;
}

export interface AuthorWorks {
  books: AuthorBook[];
  wishes: AuthorWish[];
  pick?: { bookId: string; note: string };
}

export interface SeriesOrder {
  stored: string[];
  readBookIds: string[];
}

export type ReadingFeatureResult<T> = { ok: true; value: T } | { ok: false; msg: string };

export const hasCopy = (states: readonly string[], ebookState = ""): boolean =>
  states.includes("电子书") || states.includes("私印") || ebookState === "有" ||
  (!states.includes("无") && states.some((state) => state.trim()));

export function localReadingDay() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

export function isReadingDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function historyAxis(rows: readonly ReadingAttempt[], today: string) {
  const spans = rows.flatMap((row) => {
    const start = isReadingDay(row.start) ? row.start : "";
    const end = isReadingDay(row.end) ? row.end : "";
    if (!start && !end) return [];
    const from = start || end;
    const to = end || (row.state === "reading" && today > from && isReadingDay(today) ? today : from);
    return [{ row, from: from < to ? from : to, to: from < to ? to : from }];
  });
  if (!spans.length) return null;
  const first = spans.reduce((min, span) => span.from < min ? span.from : min, spans[0].from);
  const last = spans.reduce((max, span) => span.to > max ? span.to : max, spans[0].to);
  const startMs = Date.parse(first);
  const rangeMs = Date.parse(last) - startMs;
  const percent = (day: string) => rangeMs ? (Date.parse(day) - startMs) * 100 / rangeMs : 50;
  return { first, last, marks: spans.map(({ row, from, to }) => ({
    row, from, to, left: percent(from), width: percent(to) - percent(from)
  })) };
}
