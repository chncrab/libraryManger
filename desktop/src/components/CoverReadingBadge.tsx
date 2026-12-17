import type { BookRow } from "../../shared/types";

type ReadingBook = Pick<BookRow, "isRead" | "isReading" | "rereading" | "wishDay">;

export function coverReadingLabel(book: ReadingBook): string {
  if (book.isReading) return book.rereading ? "重读中" : "在读";
  if (book.isRead) return "已读";
  return book.wishDay != null ? "想读" : "未读";
}

export function CoverReadingBadge({ book }: { book: ReadingBook }) {
  const state = book.isReading ? "reading" : book.isRead ? "read" : book.wishDay != null ? "wish" : null;
  if (!state) return null;

  const label = coverReadingLabel(book);
  return <span className="catalog-state-icon" data-state={state} title={label} role="img" aria-label={label}>
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" focusable="false">
      {state === "read" &&
        <path d="M5.5 10.4 8.7 13.6 14.6 6.9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
      {state === "reading" && <>
        <circle cx="10" cy="10" r="6.7" stroke="currentColor" strokeWidth="1.9" />
        <circle cx="10" cy="10" r="3.1" fill="currentColor" />
      </>}
      {state === "wish" &&
        <path fill="currentColor" d="M10 2.6l2.24 4.54 5.01.73-3.62 3.53.85 4.98L10 14.03l-4.48 2.35.85-4.98-3.62-3.53 5.01-.73L10 2.6z" />}
    </svg>
  </span>;
}
