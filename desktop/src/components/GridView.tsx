import type { BookRow } from "../../shared/types";
import { useShelfZoom } from "./useShelfZoom";
import { CatalogCover, shelfPresets, type CatalogAppearance } from "./CatalogAppearance";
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
  appearance: CatalogAppearance;
  onReading?: (book: BookRow, action: "wish" | "start" | "finish") => void;
}

export default function GridView({ rows, selected, onSelect, onCtx, appearance, onReading }: GridProps) {
  const gridRef = useShelfZoom(126, "shelfZoom.book");
  const flags = appearance.preset === "custom" ? appearance.custom : shelfPresets[appearance.preset];
  return (
    <div className="grid shelf-zoom catalog-shelf" ref={gridRef}>
      {rows.map((b) => {
        const reading = b.isReading ? b.rereading ? "重读中" : "在读" : b.isRead ? "已读" : b.wishDay != null ? "想读" : "未读";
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
            {flags.state ? <span className="catalog-badge catalog-read-badge" data-reading={reading}>{reading}</span> : null}
            {flags.score && ratingText(b.rating) ? <span className="catalog-badge catalog-score-badge">★ {ratingText(b.rating)}</span> : null}
            {flags.volume && b.seriesIndex != null || flags.ownership && ownership ? <span className="catalog-badge catalog-copy-badge">
              {[flags.volume && b.seriesIndex != null ? "卷 " + b.seriesIndex : "", flags.ownership ? ownership : ""].filter(Boolean).join(" · ")}
            </span> : null}
            {flags.quick ? <div className="catalog-card-actions" onClick={(e) => e.stopPropagation()}>
              {onReading ? <>
                <button className="mini xs" type="button" aria-pressed={b.wishDay != null} title="想读"
                  onClick={() => onReading(b, "wish")}>想读</button>
                <button className="mini xs" type="button" onClick={() => onReading(b, b.isReading ? "finish" : "start")}>
                  {b.isReading ? "读完" : b.isRead ? "重读" : "开读"}
                </button>
              </> : null}
              <button className="mini xs" type="button" onClick={() => onSelect(b.id)}>详情</button>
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
