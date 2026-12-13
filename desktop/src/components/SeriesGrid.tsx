import type { SeriesInfo } from "../../shared/types";
import { useShelfZoom } from "./useShelfZoom";
import { CatalogCover, shelfPresets, type CatalogAppearance } from "./CatalogAppearance";
import "./ShelfZoom.css";

/** 系列集合视图：一格是一个系列，像影音库的剧集合集 */
export default function SeriesGrid({ list, onOpen, appearance }: {
  list: SeriesInfo[]; onOpen: (s: SeriesInfo) => void; appearance: CatalogAppearance;
}) {
  const gridRef = useShelfZoom(150, "shelfZoom.series");
  const flags = appearance.preset === "custom" ? appearance.custom : shelfPresets[appearance.preset];
  if (!list.length) return <div className="empty" ref={gridRef}>没有系列</div>;
  return (
    <div className="sgrid shelf-zoom" ref={gridRef}>
      {list.map((s) => (
        <div key={s.id} className="scard" onClick={() => onOpen(s)} title={s.original && s.original !== s.label ? s.label + " · " + s.original : s.label}>
          <CatalogCover className="scov" variant={appearance.placeholder} book={{ id: "series:" + s.id, title: s.label,
            cover: s.cover, coverV: s.coverV, authors: s.author ? [s.author] : [], seriesId: s.id,
            seriesName: "", seriesIndex: null, mediaType: s.mediaType, originalTitle: s.original }} />
          {flags.title !== "none" && <div className="st">{s.label}</div>}
          {/* 原名与译名不同才多一行，同名系列与中文原创不占这一行 */}
          {flags.title === "two" && s.original && s.original !== s.label ? <div className="sorig">{s.original}</div> : null}
          {flags.state && <div className="ss">
            {s.n} 册 · 已读 {s.read}
            {flags.score && s.avg != null ? <b> ★ {s.avg.toFixed(1)}</b> : null}
          </div>}
        </div>
      ))}
    </div>
  );
}
