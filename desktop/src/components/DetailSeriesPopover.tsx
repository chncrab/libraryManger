import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import api from "../api";
import type { BookRow } from "../../shared/types";

type PopoverBookState = "read" | "reading" | "wish" | "unread";

function bookStateOf(book: BookRow): PopoverBookState {
  if (book.isReading) return "reading";
  if (book.isRead) return "read";
  if (book.wishDay != null) return "wish";
  return "unread";
}

function statusLabelOf(book: BookRow, state: PopoverBookState): string {
  if (state === "read") return book.readDate ? `已读 ${book.readDate}` : "已读";
  if (state === "reading") return "在读";
  if (state === "wish") return book.wishDay ? `想读 ${book.wishDay}` : "想读";
  return "未读";
}

function sortSeriesBooks(list: BookRow[]): BookRow[] {
  return [...list].sort((a, b) =>
    (a.seriesIndex ?? Infinity) - (b.seriesIndex ?? Infinity) ||
    String(a.publishDate || a.publishYear || "9999").localeCompare(String(b.publishDate || b.publishYear || "9999")) ||
    a.title.localeCompare(b.title, "zh-CN")
  );
}

// DetailPanel's <Body key={book.id}> remounts when jumping to another volume,
// so keep a short-lived module relay to preserve open state and scrollTop.
let preservedHover: {
  seriesId: number;
  scrollTop: number;
  books: BookRow[];
  ts: number;
} | null = null;

const booksCache = new Map<string, BookRow[]>();

export default function DetailSeriesPopover({
  seriesId,
  seriesName,
  mediaType,
  seriesIndex,
  currentBookId,
  refresh,
  portalTarget,
  onPickBook
}: {
  seriesId: number;
  seriesName: string;
  mediaType: string;
  seriesIndex: number | null;
  currentBookId: string;
  refresh?: number;
  portalTarget: HTMLElement | null;
  onPickBook?: (id: string) => void;
}) {
  const relay = preservedHover &&
    preservedHover.seriesId === seriesId &&
    Date.now() - preservedHover.ts < 2500
    ? preservedHover
    : null;

  const [open, setOpen] = useState(!!relay);
  const [books, setBooks] = useState<BookRow[] | null>(relay ? relay.books : null);
  const [error, setError] = useState("");
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const restoredForSeries = useRef<number | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);

  const cacheKey = `${seriesId}:${refresh ?? 0}`;

  useEffect(() => {
    return () => {
      window.clearTimeout(openTimer.current);
      window.clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const cached = booksCache.get(cacheKey);
    if (cached) {
      setBooks(cached);
      setError("");
      return;
    }
    let alive = true;
    setError("");
    void api.seriesBooks(seriesId).then((rows) => {
      const sorted = sortSeriesBooks(rows || []);
      booksCache.set(cacheKey, sorted);
      if (alive) setBooks(sorted);
    }).catch(() => {
      if (alive) setError("读取系列书目失败");
    });
    return () => { alive = false; };
  }, [open, seriesId, cacheKey]);

  useLayoutEffect(() => {
    if (!open || !books?.length) return;
    const scroller = scrollerRef.current;
    if (!scroller) return;

    if (relay && restoredForSeries.current !== seriesId) {
      scroller.scrollTop = relay.scrollTop;
      restoredForSeries.current = seriesId;
      preservedHover = null;
      return;
    }

    if (restoredForSeries.current !== seriesId) {
      const curEl = scroller.querySelector(".is-cur");
      if (curEl instanceof HTMLElement) {
        const sr = scroller.getBoundingClientRect();
        const er = curEl.getBoundingClientRect();
        const elTop = er.top - sr.top + scroller.scrollTop;
        const elBottom = elTop + er.height;
        const viewH = scroller.clientHeight;
        if (elBottom > scroller.scrollTop + viewH || elTop < scroller.scrollTop) {
          scroller.scrollTop = Math.max(0, elTop - (viewH - er.height) / 2);
        }
      }
      restoredForSeries.current = seriesId;
    }
  }, [open, books, seriesId, relay]);

  const scheduleOpen = () => {
    window.clearTimeout(closeTimer.current);
    if (open) return;
    window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => setOpen(true), 120);
  };

  const scheduleClose = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      preservedHover = null;
      restoredForSeries.current = null;
      setOpen(false);
    }, 170);
  };

  const handlePick = (targetId: string) => {
    if (targetId === currentBookId || !onPickBook) return;
    const scrollTop = scrollerRef.current?.scrollTop ?? 0;
    if (books) {
      preservedHover = { seriesId, scrollTop, books, ts: Date.now() };
    }
    onPickBook(targetId);
  };

  const isManga = mediaType === "漫画";
  const readCount = books ? books.filter((item) => item.isRead).length : 0;
  const progText = books
    ? (readCount > 0 ? `${readCount}/${books.length} 已读` : `${books.length} 卷`)
    : "";

  const popoverNode = open ? (
    <div
      className={"detail-series-popover" + (isManga ? " is-manga" : " is-novel")}
      role="dialog"
      aria-label={`${seriesName} 系列书目`}
      onPointerEnter={() => window.clearTimeout(closeTimer.current)}
      onPointerLeave={scheduleClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          preservedHover = null;
          setOpen(false);
        }
      }}
    >
      <div className="dsp-head">
        <span className="dsp-title" title={seriesName}>{seriesName}</span>
        <span className={`dsp-media ${isManga ? "is-manga" : "is-novel"}`}>{isManga ? "漫画" : "小说"}</span>
        {progText ? <span className="dsp-prog">{progText}</span> : null}
      </div>
      {error ? (
        <div className="dsp-empty">{error}</div>
      ) : !books ? (
        <div className="dsp-empty">正在读取系列…</div>
      ) : isManga ? (
        <>
          <div className="dsp-grid-wrap" ref={scrollerRef}>
            <div className="dsp-grid">
              {books.map((item, idx) => {
                const st = bookStateOf(item);
                const isCur = item.id === currentBookId;
                const volNum = item.seriesIndex != null ? String(item.seriesIndex) : String(idx + 1);
                const label = /^\d+$/.test(volNum) ? volNum.padStart(2, "0") : volNum;
                const tip = `${item.seriesIndex != null ? `第 ${item.seriesIndex} 卷` : item.title} · ${statusLabelOf(item, st)}`;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`dsp-mcell is-${st}` + (isCur ? " is-cur" : "")}
                    title={tip}
                    aria-current={isCur ? "true" : undefined}
                    onClick={() => handlePick(item.id)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="dsp-legend">
            <span><i className="dsp-dot is-read" />已读</span>
            <span><i className="dsp-dot is-reading" />在读</span>
            <span><i className="dsp-dot is-wish" />想读</span>
            <span><i className="dsp-dot is-unread" />未读</span>
          </div>
        </>
      ) : (
        <div className="dsp-list" ref={scrollerRef}>
          {books.map((item) => {
            const st = bookStateOf(item);
            const isCur = item.id === currentBookId;
            const volText = item.seriesIndex != null ? String(item.seriesIndex).padStart(2, "0") : "·";
            return (
              <button
                key={item.id}
                type="button"
                className={"dsp-row" + (isCur ? " is-cur" : "")}
                title={`${item.title} · ${statusLabelOf(item, st)}`}
                aria-current={isCur ? "true" : undefined}
                onClick={() => handlePick(item.id)}
              >
                <span className="dsp-vol">{volText}</span>
                <span className="dsp-name">{item.title}</span>
                {isCur ? <span className="dsp-cur-tag">当前</span> : null}
                <span className={`dsp-dot is-${st}`} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  ) : null;

  return (
    <>
      <button
        type="button"
        className={"catalog-summary-series is-trigger" + (open ? " is-open" : "")}
        aria-expanded={open}
        title={`悬停查看《${seriesName}》全部书目`}
        onPointerEnter={scheduleOpen}
        onPointerLeave={scheduleClose}
        onFocus={scheduleOpen}
        onBlur={(e) => {
          if (e.relatedTarget instanceof Node && portalTarget?.contains(e.relatedTarget)) return;
          scheduleClose();
        }}
        onClick={() => {
          window.clearTimeout(openTimer.current);
          window.clearTimeout(closeTimer.current);
          setOpen((v) => !v);
        }}
      >
        <span className="catalog-series-name">{seriesName}</span>
        {seriesIndex != null ? <span className="catalog-series-vol">卷{seriesIndex}</span> : null}
      </button>
      {popoverNode && portalTarget ? createPortal(popoverNode, portalTarget) : null}
    </>
  );
}
