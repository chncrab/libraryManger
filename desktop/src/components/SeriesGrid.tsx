import { coverUrl } from "../api";
import type { SeriesInfo } from "../../shared/types";
import { useShelfZoom } from "./useShelfZoom";
import "./ShelfZoom.css";

/** 系列集合视图：一格是一个系列，像影音库的剧集合集 */
export default function SeriesGrid({ list, onOpen }: { list: SeriesInfo[]; onOpen: (s: SeriesInfo) => void }) {
  const gridRef = useShelfZoom(150, "shelfZoom.series");
  if (!list.length) return <div className="empty" ref={gridRef}>没有系列</div>;
  return (
    <div className="sgrid shelf-zoom" ref={gridRef}>
      {list.map((s) => (
        <div key={s.id} className="scard" onClick={() => onOpen(s)} title={s.original && s.original !== s.label ? s.label + " · " + s.original : s.label}>
          {s.cover ? <img className="scov" src={coverUrl(s.cover, s.coverV)} alt="" loading="lazy" /> : <div className="scov empty">无封面</div>}
          <div className="st">{s.label}</div>
          {/* 原名与译名不同才多一行，同名系列与中文原创不占这一行 */}
          {s.original && s.original !== s.label ? <div className="sorig">{s.original}</div> : null}
          <div className="ss">
            {s.n} 册 · 已读 {s.read}
            {s.avg != null ? <b> ★ {s.avg.toFixed(1)}</b> : <span className="dim"> ★ —</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
