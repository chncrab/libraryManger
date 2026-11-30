import { useEffect, useRef, useState } from "react";
import api, { coverUrl } from "../api";
import "./ReviewAssociationDialog.css";

export type ReviewAssociationTarget = { kind: "book"; id: string } | { kind: "series"; id: number };
type Result = { target: ReviewAssociationTarget; title: string; description: string; cover: string };
type Search = { rows: Result[]; pending: boolean; error: string };

interface Props {
  title: string;
  initialKind: ReviewAssociationTarget["kind"];
  onConfirm: (target: ReviewAssociationTarget) => Promise<{ ok: boolean; msg?: string }>;
  onClose: () => void;
}

const searching: Search = { rows: [], pending: true, error: "" };

export default function ReviewAssociationDialog({ title, initialKind, onConfirm, onClose }: Props) {
  const [kind, setKind] = useState(initialKind);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<Search>(searching);
  const [selected, setSelected] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const q = query.trim();
        let rows: Result[];
        if (kind === "book") {
          // Match each keyword separately so short words can fall back to LIKE.
          const result = await api.listBooks({ presetQ: q, limit: 40, sorts: [{ key: "title", dir: 1 }] });
          rows = result.rows.map((b) => ({
            target: { kind, id: b.id },
            title: b.title,
            description: [b.authors.join("、"), b.seriesName, b.reviewGrade && "已有书评"].filter(Boolean).join(" · "),
            cover: b.cover ? coverUrl(b.cover, b.coverV) : ""
          }));
        } else {
          const result = await api.seriesList({ q });
          rows = result.map((s) => ({
            target: { kind, id: s.id },
            title: s.label,
            description: [s.original !== s.label && s.original, s.mediaType, s.n + " 册"].filter(Boolean).join(" · "),
            cover: s.cover ? coverUrl(s.cover, s.coverV) : ""
          }));
        }
        if (active) setSearch({ rows, pending: false, error: "" });
      } catch (err) {
        if (active) setSearch({ rows: [], pending: false, error: err instanceof Error ? err.message : "搜索失败" });
      }
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [kind, query]);

  const resetSearch = () => {
    setSearch(searching);
    setSelected(null);
    setError("");
  };
  const chooseKind = (next: ReviewAssociationTarget["kind"]) => {
    if (kind !== next) {
      setKind(next);
      resetSearch();
    }
    searchInput.current?.focus();
  };
  const close = () => {
    if (!submitting.current) onClose();
  };
  const confirm = async () => {
    if (!selected || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await onConfirm(selected.target);
      if (result.ok) onClose();
      else setError(result.msg || "关联失败");
    } catch (err) {
      setError(err instanceof Error ? err.message : "关联失败");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mask on" onClick={close} />
      <form className="bpick rv-association" role="dialog" aria-modal="true" aria-label="关联书评"
        onSubmit={(e) => { e.preventDefault(); void confirm(); }}
        onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
        <div className="cad-h">
          <h3>关联书评</h3>
          <span className="rv-association-title dim" title={title}>{title}</span>
          <span className="spacer" />
          <button type="button" className="xbtn" onClick={close} aria-label="关闭" disabled={busy}>×</button>
        </div>
        <div className="bp-q rv-association-search">
          <div className="seg" aria-label="关联目标类型">
            <button type="button" aria-pressed={kind === "book"} className={kind === "book" ? "on" : ""}
              disabled={busy} onClick={() => chooseKind("book")}>单册书籍</button>
            <button type="button" aria-pressed={kind === "series"} className={kind === "series" ? "on" : ""}
              disabled={busy} onClick={() => chooseKind("series")}>系列</button>
          </div>
          <input ref={searchInput} autoFocus value={query} onChange={(e) => { setQuery(e.target.value); resetSearch(); }} disabled={busy}
            aria-label="搜索关联目标" placeholder={kind === "book" ? "书名、作者、原名" : "系列译名、原名"} />
        </div>
        <div className="bp-list" aria-busy={search.pending}>
          {search.rows.map((r) => (
            <button key={r.target.id} type="button" className={"bp-i" + (selected === r ? " on" : "")}
              aria-pressed={selected === r} disabled={busy} onClick={() => { setSelected(r); setError(""); }}>
              {r.cover ? <img src={r.cover} alt="" /> : <span className="bp-cov" />}
              <span className="bp-t">
                <span>{r.title}</span>
                <span className="dim">{r.description}</span>
              </span>
            </button>
          ))}
          {search.pending ? <div className="empty" role="status">搜索中…</div> : null}
          {search.error ? <div className="empty" role="alert">{search.error}</div> : null}
          {!search.pending && !search.error && !search.rows.length ? <div className="empty">没有匹配的结果</div> : null}
        </div>
        <div className="cad-foot">
          {error ? <span className="rv-association-error" role="alert">{error}</span> : null}
          <span className="spacer" />
          <button type="button" className="mini" onClick={close} disabled={busy}>取消</button>
          <button type="submit" className="mini" disabled={!selected || busy}>{busy ? "关联中…" : "确认关联"}</button>
        </div>
      </form>
    </>
  );
}
