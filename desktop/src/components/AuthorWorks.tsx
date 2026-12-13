import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import CtxMenu from "./CtxMenu";
import api from "../api";
import type { AuthorBook, AuthorWorks as Works } from "../../shared/readingFeatures";
import type { FieldOption } from "../../shared/types";
import { stateTagStyle } from "./stateColors";
import "./readingFeatures.css";

function readingStatus(book: AuthorBook): string {
  const currentRead = book.currentRead ?? book.read;
  if (currentRead && (!book.wishDay || book.wishDay <= (book.readDay || ""))) return book.readDay ? book.readDay + " · 已读" : "已读";
  if (book.wishDay != null) return book.wishDay ? book.wishDay + " · 想读" : "想读";
  if (currentRead) return "已读";
  return "未读";
}

export default function AuthorWorks({ names, currentBook, seriesId, seriesName, initialAuthor, ownershipOptions, refresh, onPick, onReady, onStatus, embedded, open: controlledOpen, onSummary }: {
  names: string[];
  currentBook: string;
  seriesId?: number | null;
  seriesName?: string;
  initialAuthor?: string;
  ownershipOptions?: FieldOption[];
  refresh?: number;
  onPick: (id: string, author: string) => void;
  onReady: () => void;
  onStatus?: (id: string, action: "unread" | "set-wish" | "start" | "finish", anchor?: DOMRect) => Promise<boolean>;
  embedded?: boolean;
  open?: boolean;
  onSummary?: (hint: string) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(!!initialAuthor);
  const open = embedded ? !!controlledOpen : innerOpen;
  const [chosen, setChosen] = useState(initialAuthor);
  const [data, setData] = useState<{ author: string; works: Works }>();
  const [error, setError] = useState<{ author: string; message: string }>();
  const [menu, setMenu] = useState<{ x: number; y: number; id: string; host: Element }>();
  const authors = [...new Set(names)];
  const author = chosen && authors.includes(chosen) ? chosen : authors[0];
  const works = data?.author === author ? data?.works : undefined;
  useEffect(() => {
    if (open && works && author) window.dispatchEvent(new CustomEvent("author-opened", { detail: author }));
  }, [open, !!works, author]);
  const message = error?.author === author ? error?.message : undefined;
  const ordered = [...(works?.books || [])].sort((a, b) => (a.publication || "9999").localeCompare(b.publication || "9999") ||
    a.title.localeCompare(b.title, "zh-CN"));
  const series = seriesId == null ? [] : ordered.filter(item => item.seriesId === seriesId);
  const others = series.length ? ordered.filter(item => item.seriesId !== seriesId) : ordered;
  useEffect(() => {
    if (!onSummary) return;
    onSummary(works?.books.length ? `${works.books.length} 本` : "");
  }, [works, onSummary]);
  function row(book: typeof ordered[number]) {
    return <div key={book.id} className={"reading-feature-row author-work-row" + (book.id === currentBook ? " current" : "")}>
      <div className="author-work-title">
        {book.id === currentBook ? <span aria-current="true">{book.title} <small className="author-current-label">当前</small></span> :
          <button type="button" className="reading-book-link" onClick={() => onPick(book.id, author)}>{book.title}</button>}
        {(book.states ?? (book.owned ? ["拥有"] : [])).map((tag) => <span className="author-owned" key={tag}
          style={stateTagStyle(tag, ownershipOptions?.find((option) => option.name === tag)?.color)}>{tag}</span>)}
      </div>
      {onStatus ? <button type="button" className="mini xs author-work-status" aria-haspopup="menu" aria-expanded={menu?.id === book.id}
        data-author-status={book.id} onClick={e => {
          if (menu?.id === book.id) { setMenu(undefined); return; }
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.right - 108, y: rect.bottom + 3, id: book.id,
            host: e.currentTarget.closest(".catalog-detail") || document.body });
        }}>{book.reading ? "在读" : readingStatus(book)} ▾</button> :
        <span className="dim author-work-status">{book.reading ? "在读" : readingStatus(book)}</span>}
    </div>;
  }

  useEffect(() => {
    if (!open || !author) return;
    let current = true;
    void api.authorWorks(author).then((result) => {
      if (current) {
        setData({ author, works: result });
        setError(undefined);
      }
    }).catch((failure) => {
      if (current) setError({ author, message: failure?.message || "读取作者作品表失败" });
    });
    return () => { current = false; };
  }, [open, author, refresh]);

  useLayoutEffect(() => {
    if (open && (works || message)) onReady();
  }, [open, works, message, onReady]);

  if (!author) return null;
  const body = <>
    {open ? <>
      {authors.length > 1 ? <div className="reading-feature-actions">
        {authors.map((name) => <button type="button" className="mini" aria-pressed={author === name} key={name}
          onClick={() => setChosen(name)}>{name}</button>)}
      </div> : null}
      {message ? <p role="status">{message}</p> : null}
      {series.length > 0 && <><div className="dim">{seriesName || "同系列作品"}</div>{series.map(row)}</>}
      {series.length > 0 && others.length > 0 && <div className="dim">其他作品</div>}
      {others.map(row)}
      {works?.books.length === 0 ? <p className="dim">书库暂无该作者的作品</p> : null}
      {!works && !message ? <p className="dim">正在读取作品…</p> : null}
    </> : null}
    {menu && onStatus ? createPortal(<CtxMenu {...menu}
      ignoreOutside={(target) => target instanceof Element && target.closest("[data-author-status]")?.getAttribute("data-author-status") === menu.id}
      items={[{ key: "unread", label: "未读" }, { key: "set-wish", label: "想读" }, { key: "start", label: "在读" }, { key: "finish", label: "已读" }]}
      onClose={() => setMenu(undefined)} onPick={key => { void onStatus(menu.id, key as "unread" | "set-wish" | "start" | "finish", new DOMRect(menu.x, menu.y, 108, 0)); }} />,
    menu.host) : null}
  </>;
  if (embedded) return body;
  return <section className="reading-feature author-works">
    <h4><button type="button" className="reading-disclosure" aria-expanded={open}
      onClick={() => setInnerOpen(!open)}>作者作品表<span className="reading-arrow" aria-hidden="true" /></button></h4>
    {body}
  </section>;
}
