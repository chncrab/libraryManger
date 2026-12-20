import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import CtxMenu from "./CtxMenu";
import api from "../api";
import type { AuthorBook, AuthorWorks as Works } from "../../shared/readingFeatures";
import type { FieldOption } from "../../shared/types";
import AuthorOwnershipSlots from "./AuthorOwnershipSlots";
import { authorWorkDisplayLabel, groupAuthorWorks, type AuthorWorkGroup } from "./authorWorksGroups";
import "./readingFeatures.css";

type ReadingStateKind = "reading" | "read" | "wish" | "unread";

function readingStateKind(book: AuthorBook): ReadingStateKind {
  if (book.reading) return "reading";
  const currentRead = book.currentRead ?? book.read;
  if (currentRead && (!book.wishDay || book.wishDay <= (book.readDay || ""))) return "read";
  if (book.wishDay != null) return "wish";
  if (currentRead) return "read";
  return "unread";
}

function compactStatusText(book: AuthorBook, kind: ReadingStateKind): string {
  if (kind === "reading") return "在读";
  if (kind === "read") return book.readDay || "已读";
  if (kind === "wish") return "想读";
  return "未读";
}

function statusTooltip(book: AuthorBook, kind: ReadingStateKind): string {
  if (kind === "reading") return "在读";
  if (kind === "read") return book.readDay ? `${book.readDay} · 已读` : "已读";
  if (kind === "wish") return book.wishDay ? `${book.wishDay} · 想读` : "想读";
  return "未读";
}

function groupProgressText(group: AuthorWorkGroup): string {
  const readCount = group.books.filter((book) => readingStateKind(book) === "read").length;
  if (readCount === 0) return `${group.books.length} ${group.isSeries ? "卷" : "本"}`;
  return `${readCount}/${group.books.length} 已读`;
}

const authorWorksCache = new Map<string, Works>();
function writeAuthorWorksCache(key: string, value: Works) {
  if (authorWorksCache.has(key)) authorWorksCache.delete(key);
  else if (authorWorksCache.size >= 64) authorWorksCache.delete(authorWorksCache.keys().next().value!);
  authorWorksCache.set(key, value);
}

export default function AuthorWorks({ names, currentBook, scope = "", seriesId, seriesName, initialAuthor, refresh, onPick, onReady, onStatus, embedded, open: controlledOpen, onSummary, onOpenAuthor }: {
  names: string[];
  currentBook: string;
  scope?: string;
  seriesId?: number | null;
  seriesName?: string;
  initialAuthor?: string;
  ownershipOptions?: FieldOption[];
  refresh?: number;
  onPick: (id: string, author: string) => void;
  onOpenAuthor?: (author: string) => void;
  onReady: () => void;
  onStatus?: (id: string, action: "unread" | "set-wish" | "start" | "finish", anchor?: DOMRect) => Promise<boolean>;
  embedded?: boolean;
  open?: boolean;
  onSummary?: (hint: string) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(!!initialAuthor);
  const open = embedded ? !!controlledOpen : innerOpen;
  const [chosen, setChosen] = useState(initialAuthor);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const authors = [...new Set(names)];
  const author = chosen && authors.includes(chosen) ? chosen : authors[0];
  const cacheKey = `${scope}:${author || ""}`;
  const [data, setData] = useState<{ author: string; works: Works } | undefined>(() => {
    const cached = author ? authorWorksCache.get(cacheKey) : undefined;
    return cached ? { author, works: cached } : undefined;
  });
  const [error, setError] = useState<{ author: string; message: string }>();
  const [menu, setMenu] = useState<{ x: number; y: number; id: string; host: Element }>();
  const works = data?.author === author ? data?.works : author ? authorWorksCache.get(cacheKey) : undefined;
  useEffect(() => {
    if (open && works && author) window.dispatchEvent(new CustomEvent("author-opened", { detail: author }));
  }, [open, !!works, author]);
  const message = error?.author === author ? error?.message : undefined;
  const groups = groupAuthorWorks(works?.books || [], { id: seriesId, name: seriesName });
  useEffect(() => {
    if (!onSummary) return;
    onSummary(works?.books.length ? `${works.books.length} 本` : "");
  }, [works, onSummary]);

  function row(book: AuthorBook, group: AuthorWorkGroup) {
    const kind = readingStateKind(book);
    const statusText = compactStatusText(book, kind);
    const fullStatus = statusTooltip(book, kind);
    const label = authorWorkDisplayLabel(book, group);
    const isNovelSeries = group.isSeries && group.media === "小说";
    const isMangaSeries = group.isSeries && group.media === "漫画";
    const lead = isNovelSeries
      ? (book.seriesIndex != null
        ? <span className="author-work-vol">{String(book.seriesIndex).padStart(2, "0")}</span>
        : <span className="author-work-sep" aria-hidden="true">·</span>)
      : (!isMangaSeries ? <span className="author-work-sep" aria-hidden="true">·</span> : null);

    return (
      <div key={book.id} className={"author-work-row" + (book.id === currentBook ? " current" : "")}>
        <div className="author-work-left">
          {lead}
          {book.id === currentBook ? (
            <>
              <span className="author-work-name" aria-current="true" title={book.title}>{label}</span>
              <span className="author-current-label">当前</span>
            </>
          ) : (
            <button
              type="button"
              className="reading-book-link author-work-name"
              title={book.title}
              onClick={() => onPick(book.id, author)}
            >
              {label}
            </button>
          )}
        </div>
        <AuthorOwnershipSlots states={book.states} owned={book.owned} />
        {onStatus ? (
          <button
            type="button"
            className="author-work-status"
            data-reading-state={kind}
            aria-haspopup="menu"
            aria-expanded={menu?.id === book.id}
            data-author-status={book.id}
            title={fullStatus}
            onClick={(e) => {
              if (menu?.id === book.id) { setMenu(undefined); return; }
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({
                x: rect.right - 108,
                y: rect.bottom + 3,
                id: book.id,
                host: e.currentTarget.closest(".catalog-detail") || document.body
              });
            }}
          >
            <span className="author-status-main">
              <span className={`author-work-dot is-${kind}`} aria-hidden="true" />
              <span className="author-status-text">{statusText}</span>
            </span>
            <span className="author-status-caret" aria-hidden="true">▾</span>
          </button>
        ) : (
          <span className="author-work-status is-readonly" data-reading-state={kind} title={fullStatus}>
            <span className="author-status-main">
              <span className={`author-work-dot is-${kind}`} aria-hidden="true" />
              <span className="author-status-text">{statusText}</span>
            </span>
          </span>
        )}
      </div>
    );
  }

  useEffect(() => {
    if (!open || !author) return;
    const cached = authorWorksCache.get(cacheKey);
    if (cached) {
      setData((prev) => (prev?.author === author && prev.works === cached ? prev : { author, works: cached }));
      setError(undefined);
    }
    let current = true;
    void api.authorWorks(author).then((result) => {
      if (!current) return;
      writeAuthorWorksCache(cacheKey, result);
      setData((prev) => (prev?.author === author && JSON.stringify(prev.works) === JSON.stringify(result) ? prev : { author, works: result }));
      setError(undefined);
    }).catch((failure) => {
      if (current) setError({ author, message: failure?.message || "读取作者作品表失败" });
    });
    return () => { current = false; };
  }, [open, author, cacheKey, refresh]);

  useLayoutEffect(() => {
    if (open && (works || message)) onReady();
  }, [open, works, message, onReady]);

  if (!author) return null;
  const body = <>
    {open ? <>
      {authors.length > 1 || onOpenAuthor ? <div className="reading-feature-actions author-switch-row">
        {authors.length > 1 && authors.map((name) => <button type="button" className="mini" aria-pressed={author === name} key={name}
          onClick={() => setChosen(name)}>{name}</button>)}
        {onOpenAuthor && <button type="button" className="mini author-page-shortcut" onClick={() => onOpenAuthor(author)}>作者页 →</button>}
      </div> : null}
      {message ? <p role="status">{message}</p> : null}
      <div className="author-card-stack">
        {groups.map((group) => {
          const foldKey = `${author}:${group.key}`;
          const closed = !!collapsed[foldKey];
          return (
            <section key={group.key} className="author-work-card">
              <button
                type="button"
                className={"author-card-head" + (closed ? " closed" : "")}
                aria-expanded={!closed}
                onClick={() => setCollapsed((prev) => ({ ...prev, [foldKey]: !prev[foldKey] }))}
              >
                <span className={"author-card-chev" + (closed ? " closed" : "")} aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </span>
                <span className="author-group-name" title={group.origTitle ? `原名：${group.origTitle}` : undefined}>{group.title}</span>
                <span className={`author-group-badge ${group.media === "漫画" ? "is-manga" : "is-novel"}`}>{group.media}</span>
                <span className="author-card-prog">{groupProgressText(group)}</span>
              </button>
              {closed ? null : (
                <div className="author-card-list">
                  {group.books.map((book) => row(book, group))}
                </div>
              )}
            </section>
          );
        })}
      </div>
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
