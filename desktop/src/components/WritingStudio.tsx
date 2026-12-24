import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import api from "../api";
import { loadJson, saveJson } from "../store";
import { localReadingDay } from "../../shared/readingFeatures";
import type { ReviewRow } from "../../shared/types";
import {
  exportNotesMarkdown,
  noteDisplayTitle,
  type LinkedQuoteRef,
  type ReadingNoteRow,
  type ReviewBacklink
} from "../../shared/readingNotes";
import { RATING_TIER_LABEL, reviewGradeOf } from "./ratingTiers";
import ReviewLib from "./ReviewLib";
import NoteDetailPane, { type NoteBookChoice } from "./NoteDetailPane";
import Confirm from "./Confirm";
import "./writingStudio.css";

type DocFilter = "all" | "notes" | "reviews";
type SelectedItem = { kind: "note"; id: string } | { kind: "review"; key: string } | null;

export interface WritingLaunchRequest {
  nonce: number;
  noteId?: string;
  newNoteForBook?: string;
  filterBookId?: string;
  reviewKey?: string;
  editReview?: boolean;
}

interface Props {
  reviews: ReviewRow[];
  q: string;
  onQueryChange?: (value: string) => void;
  launchRequest?: WritingLaunchRequest | null;
  onLaunchConsumed?: () => void;
  onBack?: () => void;
  backLabel?: string;
  onGoto: (bookId: string) => void;
  onOpenBook: (bookId: string) => void;
  onChanged: () => void;
  onSay: (msg: string) => void;
  saveBeforeFinish?: React.MutableRefObject<(() => Promise<boolean>) | undefined>;
  restorePosition?: { current: { id: string; position?: number } | undefined };
  dirInfo?: { dir: string; exist: boolean; files: number } | null;
  onRefreshDir?: () => void;
  readOnly?: boolean;
  canWriteNotes?: boolean;
  canManageLibrary?: boolean;
  nas?: boolean;
  ver: number;
}

const reviewKeyOf = (r: ReviewRow) => `${r.kind}:${r.id}`;

export default function WritingStudio({
  reviews,
  q,
  launchRequest,
  onLaunchConsumed,
  onBack,
  backLabel = "← 返回",
  onGoto,
  onOpenBook,
  onChanged,
  onSay,
  saveBeforeFinish,
  restorePosition,
  dirInfo,
  onRefreshDir,
  readOnly = false,
  canWriteNotes = true,
  canManageLibrary = true,
  nas = false,
  ver
}: Props) {
  const [notes, setNotes] = useState<ReadingNoteRow[]>([]);
  const [books, setBooks] = useState<NoteBookChoice[]>([]);
  const [filterType, setFilterType] = useState<DocFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterBook, setFilterBook] = useState("");
  const [filterAuthor, setFilterAuthor] = useState("");
  const [filterTag, setFilterTag] = useState("");
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [localQ, setLocalQ] = useState("");

  const [selected, setSelected] = useState<SelectedItem>(null);
  const [draftNote, setDraftNote] = useState<{ note: ReadingNoteRow; startEditing: boolean } | null>(null);
  const [linkedQuoteRef, setLinkedQuoteRef] = useState<LinkedQuoteRef | null>(null);
  const [backlinks, setBacklinks] = useState<ReviewBacklink[]>([]);
  const [notesTick, setNotesTick] = useState(0);
  const [pickedExport, setPickedExport] = useState<Set<string>>(() => new Set());
  const [exportOpen, setExportOpen] = useState(false);
  const [exportWithThoughts, setExportWithThoughts] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<ReadingNoteRow | null>(null);
  const [reviewMenuReq, setReviewMenuReq] = useState<{ x: number; y: number; nonce: number } | null>(null);
  const [reviewRefreshNonce, setReviewRefreshNonce] = useState(0);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [editReviewKey, setEditReviewKey] = useState<string | null>(null);
  const [reviewHits, setReviewHits] = useState<Set<string> | null>(null);

  const [asideW, setAsideW] = useState(() => {
    const v = loadJson<unknown>("reviewAsideW", 290);
    return typeof v === "number" && Number.isFinite(v) ? Math.max(210, Math.min(560, Math.round(v))) : 290;
  });
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; w: number } | null>(null);
  const newMenuRef = useRef<HTMLDivElement>(null);

  const searchText = (localQ || q).trim();

  useEffect(() => {
    saveJson("reviewAsideW", asideW);
  }, [asideW]);

  useEffect(() => {
    if (!newMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !newMenuRef.current?.contains(e.target)) setNewMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [newMenuOpen]);

  const loadNotes = useCallback(async () => {
    try {
      const list = await api.notesList();
      setNotes(list);
    } catch (err) {
      onSay(err instanceof Error ? err.message : "读取笔记失败");
    }
  }, [onSay]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes, ver, notesTick]);

  useEffect(() => {
    let alive = true;
    void api.listBooks({ limit: 2000, offset: 0 }).then((res) => {
      if (!alive) return;
      setBooks(res.rows.map((b) => ({ id: b.id, title: b.title, authors: b.authors })));
    }).catch(() => {});
    return () => { alive = false; };
  }, [ver]);

  useEffect(() => {
    if (!searchText) {
      setReviewHits(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      void api.searchReviewText(searchText).then((keys) => {
        if (alive) setReviewHits(new Set(keys));
      }).catch(() => {
        if (alive) setReviewHits(new Set());
      });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [searchText]);

  const beginNewNote = useCallback((seed?: {
    bookId?: string | null;
    seriesId?: number | null;
    quote?: string;
    sources?: ReadingNoteRow["sources"];
  }) => {
    const book = seed?.bookId ? books.find((b) => b.id === seed.bookId) : undefined;
    const fresh: ReadingNoteRow = {
      id: `draft-${Date.now()}`,
      bookId: seed?.bookId ?? (filterBook || null),
      bookTitle: book?.title || "",
      bookAuthors: book?.authors || [],
      seriesId: seed?.seriesId ?? null,
      seriesName: "",
      readingEntryId: null,
      readingEnd: "",
      readingIsRepeat: false,
      editionKey: "electronic",
      editionLabel: "电子版",
      quote: seed?.quote || "",
      thought: "",
      markdown: "",
      location: "",
      recordedAt: localReadingDay(),
      tags: [],
      sources: seed?.sources ?? [],
      createdAt: "",
      updatedAt: ""
    };
    setDraftNote({ note: fresh, startEditing: true });
    setSelected({ kind: "note", id: fresh.id });
    setLinkedQuoteRef(null);
    if (filterType === "reviews") setFilterType("all");
  }, [books, filterBook, filterType]);

  const beginNewReview = async () => {
    setNewMenuOpen(false);
    const res = await api.createReview({ name: "新书评", grade: "normal", md: "" });
    if (!res.ok || !res.id) {
      onSay(res.msg || "新建书评失败");
      return;
    }
    const key = `draft:${res.id}`;
    setDraftNote(null);
    setLinkedQuoteRef(null);
    setEditReviewKey(key);
    setSelected({ kind: "review", key });
    if (filterType === "notes") setFilterType("all");
    onChanged();
  };

  useEffect(() => {
    if (!launchRequest) return;
    if (launchRequest.filterBookId) {
      setFilterBook(launchRequest.filterBookId);
      setFiltersOpen(true);
      setFilterType("notes");
    }
    if (launchRequest.noteId) {
      setDraftNote(null);
      setLinkedQuoteRef(null);
      setSelected({ kind: "note", id: launchRequest.noteId });
      if (filterType === "reviews") setFilterType("all");
    } else if (launchRequest.newNoteForBook) {
      beginNewNote({ bookId: launchRequest.newNoteForBook });
    } else if (launchRequest.reviewKey) {
      setDraftNote(null);
      setLinkedQuoteRef(null);
      setEditReviewKey(launchRequest.editReview ? launchRequest.reviewKey : null);
      setSelected({ kind: "review", key: launchRequest.reviewKey });
      if (filterType === "notes") setFilterType("all");
    }
    onLaunchConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchRequest?.nonce]);

  const selectedReview = useMemo(() => {
    if (selected?.kind !== "review") return null;
    return reviews.find((r) => reviewKeyOf(r) === selected.key) ?? null;
  }, [selected, reviews]);

  useEffect(() => {
    if (!selectedReview || selectedReview.kind === "orphan") {
      setBacklinks([]);
      return;
    }
    let alive = true;
    void api.notesByReview(selectedReview.id).then((list) => {
      if (alive) setBacklinks(list);
    }).catch(() => {
      if (alive) setBacklinks([]);
    });
    return () => { alive = false; };
  }, [selectedReview, notesTick, ver]);

  const allTags = useMemo(() => [...new Set(notes.flatMap((n) => n.tags))].sort((a, b) => a.localeCompare(b, "zh")), [notes]);
  const allAuthors = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) for (const a of n.bookAuthors) if (a) set.add(a);
    for (const r of reviews) if (r.author) set.add(r.author);
    return [...set].sort((a, b) => a.localeCompare(b, "zh"));
  }, [notes, reviews]);

  const filteredNotes = useMemo(() => {
    const needle = searchText.toLowerCase();
    return notes.filter((n) => {
      if (filterBook && n.bookId !== filterBook) return false;
      if (filterAuthor && !n.bookAuthors.includes(filterAuthor)) return false;
      if (filterTag && !n.tags.includes(filterTag)) return false;
      if (filterFrom && n.recordedAt < filterFrom) return false;
      if (filterTo && n.recordedAt > filterTo) return false;
      if (needle) {
        const hay = [n.bookTitle, n.seriesName, n.bookAuthors.join(" "), n.quote, n.thought, n.location, n.tags.join(" ")].join("\n").toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [notes, filterBook, filterAuthor, filterTag, filterFrom, filterTo, searchText]);

  const filteredReviews = useMemo(() => {
    const needle = searchText.toLowerCase();
    return reviews.filter((r) => {
      if (filterBook && r.bookId !== filterBook) return false;
      if (filterAuthor && r.author !== filterAuthor) return false;
      if (filterFrom && (r.happenedAt || "").slice(0, 10) < filterFrom) return false;
      if (filterTo && (r.happenedAt || "").slice(0, 10) > filterTo) return false;
      if (needle) {
        const key = reviewKeyOf(r);
        if (!(r.fileName || "").toLowerCase().includes(needle) &&
            !(r.title || "").toLowerCase().includes(needle) &&
            !reviewHits?.has(key)) return false;
      }
      return true;
    });
  }, [reviews, filterBook, filterAuthor, filterFrom, filterTo, searchText, reviewHits]);

  type Row = { kind: "note"; date: string; note: ReadingNoteRow } | { kind: "review"; date: string; review: ReviewRow };
  const unifiedRows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    if (filterType !== "reviews") {
      if (draftNote) out.push({ kind: "note", date: "9999-99-99", note: draftNote.note });
      for (const n of filteredNotes) out.push({ kind: "note", date: n.recordedAt || "", note: n });
    }
    if (filterType !== "notes") {
      for (const r of filteredReviews) out.push({ kind: "review", date: (r.happenedAt || "").slice(0, 10), review: r });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  }, [filterType, draftNote, filteredNotes, filteredReviews]);

  useEffect(() => {
    if (selected) {
      if (selected.kind === "note") {
        if (draftNote?.note.id === selected.id || notes.some((n) => n.id === selected.id)) return;
      } else if (reviews.some((r) => reviewKeyOf(r) === selected.key)) {
        return;
      }
    }
    const first = unifiedRows[0];
    if (!first) setSelected(null);
    else if (first.kind === "note") setSelected({ kind: "note", id: first.note.id });
    else setSelected({ kind: "review", key: reviewKeyOf(first.review) });
  }, [selected, unifiedRows, draftNote, notes, reviews]);

  const activeNote = useMemo(() => {
    if (selected?.kind !== "note") return null;
    if (draftNote?.note.id === selected.id) return { note: draftNote.note, isNew: true, startEditing: draftNote.startEditing };
    const found = notes.find((n) => n.id === selected.id);
    return found ? { note: found, isNew: false, startEditing: false } : null;
  }, [selected, draftNote, notes]);

  const resetFilters = () => {
    setFilterBook("");
    setFilterAuthor("");
    setFilterTag("");
    setFilterFrom("");
    setFilterTo("");
    setLocalQ("");
  };

  const handleSaveExcerpt = (payload: { reviewId: number; bookId: string | null; seriesId: number | null; quote: string; blockIndex: number }) => {
    const rev = reviews.find((r) => r.id === payload.reviewId);
    beginNewNote({
      bookId: payload.bookId,
      seriesId: payload.seriesId,
      quote: payload.quote,
      sources: [{
        reviewId: payload.reviewId,
        reviewKind: rev?.kind === "series" ? "series" : rev?.kind === "draft" ? "draft" : "book",
        reviewTitle: rev?.title || "",
        reviewFileName: rev?.fileName || "",
        quoteSnapshot: payload.quote,
        blockIndex: payload.blockIndex
      }]
    });
  };

  const handleDownloadExport = () => {
    const pool = pickedExport.size
      ? notes.filter((n) => pickedExport.has(n.id))
      : filteredNotes;
    if (!pool.length) {
      onSay("当前没有可导出的笔记");
      return;
    }
    const md = exportNotesMarkdown(pool, exportWithThoughts);
    const url = URL.createObjectURL(new Blob([md], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "摘录与笔记.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setExportOpen(false);
    onSay(`已导出 ${pool.length} 条笔记`);
  };

  const confirmDeleteNote = async () => {
    if (!deleteTarget) return;
    const res = await api.notesDelete(deleteTarget.id);
    if (!res.ok) {
      onSay(res.msg || "删除笔记失败");
      return;
    }
    setPickedExport((prev) => {
      const next = new Set(prev);
      next.delete(deleteTarget.id);
      return next;
    });
    setDeleteTarget(null);
    setSelected(null);
    setNotesTick((t) => t + 1);
    onSay("已删除笔记");
  };

  const showingReview = selected?.kind === "review";

  return (
    <div className={"ws-root" + (dragging ? " is-dragging" : "")}>
      <aside className="rvs ws-aside" style={{ width: asideW }}>
        <div className="rvs-h ws-top-actions">
          {onBack ? <button type="button" className="mini" onClick={onBack}>{backLabel}</button> : null}
          {canWriteNotes || !readOnly ? (
            <div className="ws-new-wrap" ref={newMenuRef}>
              <button type="button" className="mini primary" onClick={() => setNewMenuOpen((v) => !v)}>
                新增 ▾
              </button>
              {newMenuOpen ? (
                <div className="ws-new-menu" role="menu">
                  {canWriteNotes ? (
                    <button type="button" className="mini" role="menuitem" onClick={() => { setNewMenuOpen(false); beginNewNote(); }}>
                      记笔记
                    </button>
                  ) : null}
                  {!readOnly ? (
                    <button type="button" className="mini" role="menuitem" onClick={() => void beginNewReview()}>
                      写书评
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
          <button type="button" className="mini" onClick={() => setExportOpen(true)}>导出</button>
          <button type="button" className={"mini" + (filtersOpen ? " on" : "")} onClick={() => setFiltersOpen((v) => !v)}>
            筛选
          </button>
          <button
            type="button"
            className="mini"
            title="书评管理与同步"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setReviewMenuReq({ x: Math.max(8, r.left - 110), y: r.bottom + 6, nonce: Date.now() });
            }}
          >
            ⋯
          </button>
        </div>

        <div className="ws-search">
          <input
            className="mini"
            type="search"
            aria-label="搜索笔记与书评"
            placeholder="搜书名、作者或正文"
            value={localQ}
            onChange={(e) => setLocalQ(e.target.value)}
          />
        </div>

        <div className="ws-tabs" role="tablist" aria-label="文档类型">
          {([["all", "全部"], ["notes", "笔记"], ["reviews", "书评"]] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filterType === key}
              className={"mini" + (filterType === key ? " on" : "")}
              onClick={() => setFilterType(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {filtersOpen ? (
          <div className="ws-filters">
            <select className="mini" aria-label="按作品筛选" value={filterBook} onChange={(e) => setFilterBook(e.target.value)}>
              <option value="">全部作品</option>
              {books.map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
            </select>
            <select className="mini" aria-label="按作者筛选" value={filterAuthor} onChange={(e) => setFilterAuthor(e.target.value)}>
              <option value="">全部作者</option>
              {allAuthors.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            <select className="mini" aria-label="按标签筛选" value={filterTag} onChange={(e) => setFilterTag(e.target.value)}>
              <option value="">全部标签</option>
              {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input className="mini" type="date" aria-label="起始日期" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} />
            <input className="mini" type="date" aria-label="结束日期" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} />
            <button type="button" className="mini" onClick={resetFilters}>重置</button>
          </div>
        ) : null}

        <div className="rvs-list">
          {unifiedRows.map((row) => {
            if (row.kind === "note") {
              const n = row.note;
              const isDraft = draftNote?.note.id === n.id;
              const isOn = selected?.kind === "note" && selected.id === n.id;
              const label = noteDisplayTitle(n);
              return (
                <div
                  key={`note:${n.id}`}
                  className={"rvi ws-note-item" + (isOn ? " on" : "")}
                  onClick={() => {
                    if (!isDraft) setDraftNote(null);
                    setLinkedQuoteRef(null);
                    setSelected({ kind: "note", id: n.id });
                  }}
                >
                  <span className={`rvi-g ${n.quote ? "is-good" : "is-normal"}`}>{n.quote ? "摘录" : "笔记"}</span>
                  <div className="rvi-b">
                    <div className="rvi-t">
                      <span className="rvi-name">{label}</span>
                      {isDraft ? <span className="rvi-badge">草稿</span> : null}
                    </div>
                    <div className="rvi-m">
                      {n.bookAuthors[0] || "笔记"} · {n.recordedAt}
                    </div>
                  </div>
                  {!isDraft ? (
                    <input
                      type="checkbox"
                      className="ws-pick"
                      aria-label={`勾选导出 ${label}`}
                      checked={pickedExport.has(n.id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setPickedExport((prev) => {
                          const next = new Set(prev);
                          if (checked) next.add(n.id);
                          else next.delete(n.id);
                          return next;
                        });
                      }}
                    />
                  ) : null}
                </div>
              );
            }
            const r = row.review;
            const rk = reviewKeyOf(r);
            const isOn = selected?.kind === "review" && selected.key === rk;
            const grade = reviewGradeOf(r);
            return (
              <div
                key={`rv:${rk}`}
                className={"rvi" + (isOn ? " on" : "")}
                onClick={() => {
                  setDraftNote(null);
                  setLinkedQuoteRef(null);
                  setEditReviewKey(null);
                  setSelected({ kind: "review", key: rk });
                }}
              >
                <span className={`rvi-g is-${grade}`}>{RATING_TIER_LABEL[grade]}</span>
                <div className="rvi-b">
                  <div className="rvi-t">
                    <span className="rvi-name">{r.fileName || r.title || "(未命名)"}</span>
                    {r.kind === "series" ? <span className="rvi-badge">系列</span> : r.kind === "draft" ? <span className="rvi-badge">草稿</span> : r.kind === "orphan" ? <span className="rvi-badge">未匹配</span> : null}
                  </div>
                  <div className="rvi-m">
                    书评 · {r.length ?? 0} 字 · {(r.happenedAt || "").slice(0, 10)}
                  </div>
                </div>
              </div>
            );
          })}
          {!unifiedRows.length ? <div className="empty">没有符合条件的笔记或书评</div> : null}
        </div>
      </aside>

      <div
        className={"rvlib-resizer" + (dragging ? " on" : "")}
        role="separator"
        aria-label="列表宽度"
        aria-orientation="vertical"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { x: e.clientX, w: asideW };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          setAsideW(Math.max(210, Math.min(560, d.w + e.clientX - d.x)));
        }}
        onLostPointerCapture={() => {
          dragRef.current = null;
          setDragging(false);
        }}
      />

      <div className="ws-main">
        <div className="ws-pane" hidden={showingReview}>
          {activeNote ? (
            <NoteDetailPane
              note={activeNote.note}
              isNew={activeNote.isNew}
              startEditing={activeNote.startEditing}
              books={books}
              reviews={reviews}
              allTags={allTags}
              canWrite={canWriteNotes}
              onSave={(saved) => {
                setDraftNote(null);
                setSelected({ kind: "note", id: saved.id });
                setNotesTick((t) => t + 1);
              }}
              onCancelNew={() => {
                setDraftNote(null);
                setSelected(null);
              }}
              onDelete={(target) => setDeleteTarget(target)}
              onOpenBook={onOpenBook}
              onJumpReview={(ref, reviewId) => {
                const target = reviews.find((r) => r.id === reviewId && r.kind !== "orphan");
                if (!target) {
                  onSay("来源书评已移除，笔记中仍保留原摘录");
                  return;
                }
                setDraftNote(null);
                setLinkedQuoteRef(ref);
                setSelected({ kind: "review", key: reviewKeyOf(target) });
              }}
              onFilterTag={(tag) => {
                setFilterTag(tag);
                setFiltersOpen(true);
                setFilterType("notes");
              }}
              onLinksUpdated={() => setNotesTick((t) => t + 1)}
              onSay={onSay}
            />
          ) : (
            <div className="empty">从左侧选择一条笔记或书评，或点「新增」开始记录</div>
          )}
        </div>
        <div className="ws-pane" hidden={!showingReview}>
          <ReviewLib
            embedded
            externalSelKey={showingReview ? selected.key : null}
            linkedQuoteRef={linkedQuoteRef}
            backlinks={backlinks}
            onOpenNote={(noteId) => {
              setDraftNote(null);
              setLinkedQuoteRef(null);
              setSelected({ kind: "note", id: noteId });
            }}
            onSaveExcerpt={canWriteNotes ? handleSaveExcerpt : undefined}
            reviewMenuRequest={reviewMenuReq}
            reviewRefreshNonce={reviewRefreshNonce}
            restorePosition={restorePosition}
            saveBeforeFinish={saveBeforeFinish}
            editOnOpen={!!editReviewKey && selected?.kind === "review" && selected.key === editReviewKey}
            focusKey={editReviewKey}
            onFocusDone={() => setEditReviewKey(null)}
            readOnly={readOnly}
            canManageLibrary={canManageLibrary}
            nas={nas}
            reviews={reviews}
            q={searchText}
            onOpenBook={onOpenBook}
            onGoto={onGoto}
            onChanged={() => { onChanged(); setReviewRefreshNonce((n) => n); }}
            onSay={onSay}
            dirInfo={dirInfo}
            onRefreshDir={onRefreshDir}
          />
        </div>
      </div>

      {deleteTarget ? (
        <Confirm
          text={`删除笔记「${noteDisplayTitle(deleteTarget)}」？来源书评正文不会被修改。`}
          onOk={() => void confirmDeleteNote()}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}

      {exportOpen ? (
        <>
          <div className="mask on" onClick={() => setExportOpen(false)} />
          <div className="cfm" role="dialog" aria-modal="true" aria-label="导出笔记">
            <div className="cfm-t">
              导出 {pickedExport.size ? pickedExport.size : filteredNotes.length} 条笔记
            </div>
            <label className="ws-export-opt">
              <input
                type="checkbox"
                checked={exportWithThoughts}
                onChange={(e) => setExportWithThoughts(e.target.checked)}
              />
              包含个人感想
            </label>
            <div className="cfm-b">
              <button type="button" className="mini" onClick={() => setExportOpen(false)}>取消</button>
              <button type="button" className="mini primary" onClick={handleDownloadExport}>下载 Markdown</button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
