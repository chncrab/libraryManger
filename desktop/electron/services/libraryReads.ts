import type { DB } from "../db";
import type { ReviewFileContent, ReviewRow } from "../../shared/types";
import { readIndexedReview } from "./reviewFileEdits";
import { readReviewFile } from "./reviewFiles";
import { listReviews } from "./reviewService";

export function attachedReview(
  db: DB, dir: string, target: { bookId: string } | { seriesId: number }
): ReviewFileContent | null {
  const kind = "bookId" in target ? "book" : "series";
  const sql = kind === "book"
    ? "SELECT id FROM reviews WHERE book_id = ? AND deleted_at IS NULL"
    : "SELECT id FROM reviews WHERE series_id = ? AND deleted_at IS NULL";
  const id = "bookId" in target ? target.bookId : target.seriesId;
  const review = db.prepare(sql).get(id) as { id: number } | undefined;
  return review ? readIndexedReview(db, dir, kind, review.id) : null;
}

export function searchReviewText(
  db: DB, dir: string, query: string, rows?: ReviewRow[]
): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const found: string[] = [];
  for (const row of rows ?? listReviews(db)) {
    if (!row.fileName) continue;
    try {
      const file = readReviewFile(dir, row.fileName);
      if ((file.md || file.raw).toLowerCase().includes(needle)) {
        found.push(row.kind + ":" + row.id);
      }
    } catch {
      // The index can briefly outlive a file moved by an external editor.
    }
  }
  return found;
}
