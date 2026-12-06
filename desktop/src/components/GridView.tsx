import { coverUrl } from "../api";
import type { BookRow } from "../../shared/types";
import { useShelfZoom } from "./useShelfZoom";
import "./ShelfZoom.css";

const GRADE_ICON: Record<string, string> = { god: "❤️", normal: "🤍", mine: "💣", bomb: "💣" };

export function gradeIcon(grade: string | null): string {
  if (!grade) return "";
  return GRADE_ICON[grade] || (grade === "bad" ? "💣" : "");
}

export function ratingText(v: number | null): string {
  return v && v > 0 ? v.toFixed(1) : "";
}

interface GridProps {
  rows: BookRow[];
  selected: string[];
  onSelect: (id: string, multi?: boolean) => void;
  onCtx: (e: React.MouseEvent, b: BookRow) => void;
}

export default function GridView({ rows, selected, onSelect, onCtx }: GridProps) {
  const gridRef = useShelfZoom(126, "shelfZoom.book");
  return (
    <div className="grid shelf-zoom" ref={gridRef}>
      {rows.map((b) => (
        <div
          key={b.id}
          className={"card" + (selected.includes(b.id) ? " on" : "")}
          onClick={(e) => onSelect(b.id, e.shiftKey || e.ctrlKey || e.metaKey)}
          onContextMenu={(e) => onCtx(e, b)}
          title={b.title}
        >
          <div className="shelf-cover">
            {b.cover ? (
              <img className="cov" src={coverUrl(b.cover, b.coverV)} alt="" loading="lazy" />
            ) : (
              <div className="cov empty">无封面</div>
            )}
            {b.isRead ? <span className="shelf-read" role="img" aria-label="已读" /> : null}
            {b.isReading ? <span className="shelf-reading" role="img" aria-label="正在阅读" /> : null}
          </div>
          <div className="t">
            {gradeIcon(b.reviewGrade) && <span className="grade">{gradeIcon(b.reviewGrade)}</span>}
            {b.title}
          </div>
          <div className="s">{b.authors[0] || b.seriesName}</div>
        </div>
      ))}
    </div>
  );
}
