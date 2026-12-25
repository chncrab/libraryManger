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

export type StagedReadingOp =
  | { kind: "start"; tempId: number; day: string }
  | { kind: "save"; targetId: number; patch: Omit<ReadingAttemptInput, "revision"> }
  | { kind: "delete"; targetId: number };

export type ReadingVersion = Pick<ReadingAttempt, "id" | "revision">;

export interface AuthorBook {
  seriesId?: number | null;
  seriesName?: string;
  seriesOriginalName?: string;
  seriesMediaType?: string;
  seriesIndex?: number | null;
  mediaType?: string;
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

export function formatScore(value: number | null | undefined, empty = "—"): string {
  return value == null || !Number.isFinite(value) ? empty : value.toFixed(1);
}

export function isReadingDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
