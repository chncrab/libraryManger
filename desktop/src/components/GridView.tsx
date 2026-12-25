import type { BookRow } from "../../shared/types";
import { formatScore } from "../../shared/readingFeatures";
import { useShelfZoom } from "./useShelfZoom";
import { CatalogCover, shelfPresets, type CatalogAppearance } from "./CatalogAppearance";
import { CoverReadingBadge, coverReadingLabel } from "./CoverReadingBadge";
import "./ShelfZoom.css";

const GRADE_ICON: Record<string, string> = { god: "❤️", normal: "🤍", mine: "💣", bomb: "💣" };

export function gradeIcon(grade: string | null): string {
  if (!grade) return "";
  return GRADE_ICON[grade] || (grade === "bad" ? "💣" : "");
}

export function ratingText(v: number | null): string {
  return v != null && v > 0 ? formatScore(v, "") : "";
}

interface GridProps {
  rows: BookRow[];
  selected: string[];
  onSelect: (id: string, multi?: boolean) => void;
  onCtx: (e: React.MouseEvent, b: BookRow) => void;
  appearance: CatalogAppearance;
  onReading?: (book: BookRow, action: "wish" | "start" | "finish", anchor?: DOMRect) => void;
}

export default function GridView({ rows, selected, onSelect, onCtx, appearance, onReading }: GridProps) {
  const gridRef = useShelfZoom(126, "shelfZoom.book");
  const flags = appearance.preset === "custom" ? appearance.custom : shelfPresets[appearance.preset];
  return (
    <div className="grid shelf-zoom catalog-shelf" ref={gridRef}>
      {rows.map((b) => {
        const reading = coverReadingLabel(b);
        const ownership = b.states.filter((s) => ["实体", "电子书", "私印"].includes(s)).join(" · ");
        return (
        <div
          key={b.id}
          className={"card" + (selected.includes(b.id) ? " on" : "")}
          onClick={(e) => onSelect(b.id, e.shiftKey || e.ctrlKey || e.metaKey)}
          onContextMenu={(e) => onCtx(e, b)}
          title={b.title}
          tabIndex={0} aria-label={b.title}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
              e.preventDefault();
              onSelect(b.id, e.ctrlKey || e.metaKey);
            }
          }}
        >
          <div className="shelf-cover" title={[b.title, b.authors.join("、"), reading, ratingText(b.rating), ownership].filter(Boolean).join(" · ")}>
            <CatalogCover book={b} variant={appearance.placeholder} className="cov" />
            {flags.state ? <CoverReadingBadge book={b} /> : null}
            {flags.score && ratingText(b.rating) ? <span className="catalog-badge catalog-score-badge">★ {ratingText(b.rating)}</span> : null}
            {flags.volume && b.seriesIndex != null || flags.ownership && ownership ? <span className="catalog-badge catalog-copy-badge">
              {[flags.volume && b.seriesIndex != null ? "卷 " + b.seriesIndex : "", flags.ownership ? ownership : ""].filter(Boolean).join(" · ")}
            </span> : null}
            {flags.quick && onReading ? <div className="catalog-card-actions" onClick={(e) => e.stopPropagation()}>
              <button className="mini xs" type="button" aria-pressed={b.wishDay != null} title="想读"
                onClick={() => onReading(b, "wish")}>想读</button>
              <button className="mini xs" type="button" onClick={event => onReading(b, b.isReading ? "finish" : "start", event.currentTarget.getBoundingClientRect())}>
                {b.isReading ? "读毕" : b.isRead ? "重读" : "开读"}
              </button>
            </div> : null}
          </div>
          {flags.title !== "none" ? <div className={"t" + (flags.title === "two" ? " catalog-title-two" : "")}>
            {gradeIcon(b.reviewGrade) && <span className="grade">{gradeIcon(b.reviewGrade)}</span>}
            {b.title}
          </div> : null}
          {flags.author ? <div className="s">{b.authors[0] || b.seriesName}</div> : null}
        </div>
        );
      })}
    </div>
  );
}
