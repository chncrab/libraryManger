import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MutableRefObject } from "react";
import api, { coverUrl } from "../api";
import type { BookPatch, BookRow, CatNode, FieldDef } from "../../shared/types";
import type { AuthorDetails } from "../../shared/authors";
import DetailRatingRing from "./DetailRatingRing";
import DetailSeriesPopover from "./DetailSeriesPopover";
import { FieldCell, FieldEditor, patchOf, valuesOf, valuesText } from "./FieldRenderer";
import CoverPickerDialog from "./CoverPickerDialog";
import CoverSearch from "./CoverSearch";
import CoverViewer from "./CoverViewer";
import { doubanSubjectUrl } from "../../shared/isbn";
import Confirm from "./Confirm";
import CategoryTagDialog from "./CategoryTagDialog";
import CtxMenu from "./CtxMenu";
import { normalizeFieldOrder } from "./useFieldOrder";
import { CatalogCover, useCoverTint, type CatalogAppearance } from "./CatalogAppearance";
import { CoverReadingBadge } from "./CoverReadingBadge";
import BookIsbnFields from "./BookIsbnFields";
import BookEditionsSection, { countEmptyEditionFields } from "./BookEditionsSection";
import { DetailCategories, InventoryRail } from "./DetailCatalogControls";
import { loadJson, saveJson } from "../store";
import type { RequestFinish } from "./FinishDialog";
import ReadingHistory from "./ReadingHistory";
import type { ReadingNoteRow } from "../../shared/readingNotes";
import AuthorWorks from "./AuthorWorks";
import AuthorFollowButton from "./AuthorFollowButton";
import AiWorkbenchModal from "./AiWorkbenchModal";
import { setNasDraftDirty } from "../nas/drafts";
import { localReadingDay, type ReadingAttempt, type ReadingAttemptInput, type StagedReadingOp } from "../../shared/readingFeatures";
import "./fieldOrder.css";

export interface DetailReturnView {
  author: string;
  scrollTop: number;
  historyOpen: boolean;
}

interface Props {
  id: string | null;
  flushRef: MutableRefObject<((closing?: boolean) => boolean | Promise<boolean>) | undefined>;
  appearance: CatalogAppearance;
  scope: string;
  modern: boolean;
  canPin?: boolean;
  bookPosition?: { index: number; total: number; onMove: (dir: -1 | 1) => void };
  atomicReading: boolean;
  requestFinish: RequestFinish;
  onReading?: (id: string, action: "wish" | "start" | "finish" | "unread" | "set-wish", anchor?: DOMRect) => Promise<boolean>;
  /** 字段定义，详情里的每一行都由它生成 */
  fields: FieldDef[];
  cats: CatNode[];
  onClose: () => void;
  onSaved: () => void;
  canMaintain?: boolean;
  canManageLibrary?: boolean;
  canEditField?: (field: FieldDef) => boolean;
  offline?: boolean;
  readingFeatures?: boolean;
  canRecordReading?: boolean;
  onPickAuthorBook?: (id: string, from: DetailReturnView) => void;
  onOpenAuthor?: (bookId: string, author: string) => void;
  onOpenNote?: (noteId: string) => void;
  onNewNote?: (bookId: string) => void;
  onOpenBookNotes?: (bookId: string) => void;
  onBack?: (view: DetailReturnView) => void;
  onForward?: (view: DetailReturnView) => void;
  returnView?: DetailReturnView;
  refresh?: number;
  saveNasBook?: (book: BookRow, patch: BookPatch) => Promise<BookRow | null>;
}

interface Loaded {
  book: BookRow;
  review: { md: string; grade: string; happenedAt: string } | null;
  wishDay?: string | null;
}

const detailBookCache = new Map<string, Loaded>();
function writeDetailCache(key: string, value: Loaded) {
  if (detailBookCache.has(key)) detailBookCache.delete(key);
  else if (detailBookCache.size >= 64) detailBookCache.delete(detailBookCache.keys().next().value!);
  detailBookCache.set(key, value);
}

/* 详情是右侧抽屉，点外侧遮罩或按 Esc 收起，和 demo 一致；字段全部可直接改，改完自动落库 */
export default function DetailPanel({ id, fields, cats, flushRef, onClose, onSaved, canMaintain = true, canManageLibrary = true,
  canEditField, offline, refresh, saveNasBook, readingFeatures, canRecordReading, onPickAuthorBook, onOpenAuthor, onOpenNote, onNewNote, onOpenBookNotes, onBack, onForward, returnView,
  appearance, scope, modern, canPin, bookPosition, onReading, requestFinish, atomicReading }: Props) {
  const drawerRef = useRef<HTMLElement>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  /* 大图开着的时候，Esc 先收大图，别把整个抽屉一起收掉 */
  const [coverOpen, setCoverOpen] = useState(false);
  const [revTick, setRevTick] = useState(0);
  const [layouts, setLayouts] = useState(() => loadJson<Record<string, DetailLayout>>("detailLayouts", {}));
  const layout = layouts[scope] || {};
  const [screen, setScreen] = useState(() => window.innerWidth);
  const [dragWidth, setDragWidth] = useState<number>();
  const pendingTags = useRef(new Map<string, { book: BookRow; names: Set<string> }>());
  const pendingTagMarker = useRef({});
  const [, setTagTick] = useState(0);
  const width = Math.min(Math.max(300, screen * .92), Math.max(320, dragWidth ?? layout.width ?? 460));
  const pinned = !!(canPin && layout.pinned && screen - width > 355);
  function saveLayout(next: DetailLayout) {
    const updated = { ...layouts, [scope]: next };
    setLayouts(updated);
    saveJson("detailLayouts", updated);
  }
  function markTags(book: BookRow, names: Set<string>) {
    if (names.size) pendingTags.current.set(book.id, { book, names });
    else pendingTags.current.delete(book.id);
    if (saveNasBook) setNasDraftDirty(pendingTagMarker.current, pendingTags.current.size > 0);
    setTagTick(n => n + 1);
  }
  useEffect(() => {
    const onResize = () => setScreen(window.innerWidth);
    window.addEventListener("resize", onResize);
    const marker = pendingTagMarker.current;
    return () => { window.removeEventListener("resize", onResize); setNasDraftDirty(marker, false); };
  }, []);
  useEffect(() => {
    document.documentElement.style.setProperty("--catalog-detail-width", width + "px");
    return () => { document.documentElement.style.removeProperty("--catalog-detail-width"); };
  }, [width]);

  useEffect(() => {
    setCoverOpen(false);
  }, [id]);

  useEffect(() => api.onReviewsChanged(() => setRevTick((t) => t + 1)), []);

  useEffect(() => {
    if (!id) return;
    const cacheKey = scope + "\n" + id;
    const cached = detailBookCache.get(cacheKey);
    if (cached) {
      setData((prev) => (prev === cached ? prev : cached));
    }
    let alive = true;
    setLoadError("");
    api.getBook(id).then((d) => {
      if (!alive) return;
      if (d) {
        writeDetailCache(cacheKey, d);
        setData((prev) => (prev && JSON.stringify(prev) === JSON.stringify(d) ? prev : d));
        window.dispatchEvent(new CustomEvent("book-opened", { detail: d.book }));
      } else {
        detailBookCache.delete(cacheKey);
        setData(null);
        setLoadError("这本书已不在书库中");
      }
    }).catch((error) => {
      if (!alive) return;
      setData((previous) => (previous?.book.id === id ? previous : cached ?? null));
      setLoadError(error?.message?.includes("缓存") ? "此书目详情尚无可用缓存，联网后可查看" : "暂时无法读取书目详情");
    });
    return () => {
      alive = false;
    };
  }, [id, scope, revTick, refresh]);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      /* 正在输入框里按 Esc 是取消输入，不该把抽屉关掉 */
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("dialog[open]"))) return;
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing ||
          t?.closest("[contenteditable=true],.ctx,.mp-pop,[role=menu]") ||
          document.querySelector(".ctx, .catalog-reset-menu, .detail-series-popover, dialog[open], .aiwb-mask")) return;
      if (e.key === "Escape" && !coverOpen) onClose();
      if (!coverOpen && bookPosition && (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
          (e.target === document.body || t?.closest(".catalog-detail"))) {
        e.preventDefault();
        bookPosition.onMove(e.key === "ArrowLeft" ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, onClose, coverOpen, bookPosition]);

  useEffect(() => {
    if (!pinned || !id) return;
    const outside = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(".app .body") ||
          target.closest(".drawer,button,input,textarea,select,.card,td,[role=dialog]")) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement.closest(".catalog-detail")) {
        document.activeElement.blur();
      }
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [pinned, id]);

  const open = !!id;
  const cachedData = id ? detailBookCache.get(scope + "\n" + id) ?? null : null;
  const matchingData = open ? (data?.book.id === id ? data : cachedData ?? (!loadError ? data : null)) : null;

  useLayoutEffect(() => {
    const root = drawerRef.current;
    if (!root) return;
    if (!open || appearance.tint === "off") {
      delete root.dataset.coverTint;
      root.style.removeProperty("--cover-tone");
    }
  }, [open, appearance.tint]);

  return (
    <>
      <div className={"mask drawer-mask" + (open && !pinned ? " on" : "")} onClick={onClose} />
      <aside ref={drawerRef} className={"drawer catalog-detail" + (open ? " on" : "") + (pinned ? " pinned" : "")} aria-hidden={!open}>
        {open && <div className="catalog-detail-resize" role="separator" aria-label="调整详情宽度" aria-orientation="vertical"
          tabIndex={0} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDragWidth(window.innerWidth - e.clientX); }}
          onPointerUp={() => { saveLayout({ ...layout, width }); setDragWidth(undefined); }}
          onPointerCancel={() => setDragWidth(undefined)}
          onKeyDown={e => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            saveLayout({ ...layout, width: Math.max(320, Math.min(screen * .92, width + (e.key === "ArrowLeft" ? 16 : -16))) });
          }} />}
        {matchingData ? (
          <Body
            key={matchingData.book.id}
            data={matchingData}
            flushRef={flushRef}
            fields={fields}
            cats={cats}
            coverOpen={coverOpen}
            setCoverOpen={setCoverOpen}
            onClose={onClose}
            onSaved={onSaved}
            canMaintain={canMaintain}
            canManageLibrary={canManageLibrary}
            canEditField={canEditField}
            offline={offline}
            readingFeatures={readingFeatures}
            canRecordReading={canRecordReading}
            onPickAuthorBook={onPickAuthorBook}
            onOpenAuthor={onOpenAuthor}
            onOpenNote={onOpenNote}
            onNewNote={onNewNote}
            onOpenBookNotes={onOpenBookNotes}
            onBack={onBack}
            onForward={onForward}
            appearance={appearance}
            scope={scope}
            modern={modern}
            layout={layout}
            saveLayout={saveLayout}
            pinned={pinned}
            onPin={canPin ? () => saveLayout({ ...layout, pinned: !layout.pinned }) : undefined}
            bookPosition={bookPosition}
            onReading={onReading} requestFinish={requestFinish} atomicReading={atomicReading}
            pendingTags={pendingTags.current}
            onMarkTags={markTags}
            returnView={returnView}
            refresh={refresh}
            saveNasBook={saveNasBook}
            onPatched={(nb) => setData((d) => {
              if (!d || d.book.id !== nb.id) return d;
              const next = { ...d, book: nb };
              writeDetailCache(scope + "\n" + nb.id, next);
              return next;
            })}
          />
        ) : id ? <div className="dwrap">
          <div className="dh">
            <h2>书目详情</h2>
            {onBack ? <button type="button" className="xbtn" onClick={() => onBack({ author: "", historyOpen: false, scrollTop: 0 })} aria-label="返回">←</button> : null}
            <button type="button" className="xbtn" onClick={onClose} aria-label="关闭">×</button>
          </div>
          <div className="db" role="status">{loadError || "正在读取书目…"}</div>
        </div> : null}
      </aside>
    </>
  );
}

export interface DetailLayout {
  width?: number;
  pinned?: boolean;
  order?: string[];
  groups?: Record<string, string>;
  sections?: Record<string, boolean>;
  sectionOrder?: string[];
  tagOrder?: string[];
}

export const editableFieldGroups = ["publication", "basic", "history"];
export const defaultSectionOrder = ["basic", "publication", "inventory", "tags", "history", "readingAxis", "authorWorks", "notes", "review"];

/** 中国作者且中/原名完全一致时默认折叠进空字段；港台繁中异形或外国作者正常展开 */
export function isFoldedAuthorOriginal(country: string, authors: string[], originals: string[]): boolean {
  if (!country.trim().startsWith("中国")) return false;
  if (!authors.length || authors.length !== originals.length) return false;
  return authors.every((name, idx) => name.trim() === (originals[idx] || "").trim());
}

function fitTitleFont(width: number, min: number, max: number, measure: (fontSize: number) => number): number {
  if (!Number.isFinite(width) || width <= 0 || measure(max) <= width) return max;
  if (measure(min) > width) return min;
  let low = min;
  let high = max;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(middle) <= width) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function DetailTitle({ title }: { title: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [size, setSize] = useState(26);
  useLayoutEffect(() => {
    const element = heading.current;
    const context = document.createElement("canvas").getContext("2d");
    if (!element || !context) return;
    let active = true;
    const fit = () => {
      if (!active || element.clientWidth <= 0) return;
      const { fontWeight, fontFamily } = getComputedStyle(element);
      const next = fitTitleFont(element.clientWidth, 16, 26, (pixels) => {
        context.font = `${fontWeight} ${pixels}px ${fontFamily}`;
        return context.measureText(title).width;
      });
      setSize((prev) => (prev === next ? prev : next));
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(element);
    void document.fonts.ready.then(fit);
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      active = false;
      resize.disconnect();
      document.fonts.removeEventListener("loadingdone", fit);
    };
  }, [title]);
  return <h3 ref={heading} style={{ fontSize: size }}>{title}</h3>;
}

function Body({
  data,
  flushRef,
  fields,
  cats,
  coverOpen,
  setCoverOpen,
  onClose,
  onSaved,
  onPatched,
  canMaintain,
  canManageLibrary,
  canEditField,
  offline,
  readingFeatures,
  canRecordReading,
  onPickAuthorBook,
  onOpenAuthor,
  onOpenNote,
  onNewNote,
  onOpenBookNotes,
  onBack,
  onForward, appearance, scope, modern, layout, saveLayout, pinned, onPin, bookPosition, onReading, requestFinish, atomicReading, pendingTags, onMarkTags,
  returnView,
  refresh,
  saveNasBook
}: {
  data: Loaded;
  flushRef: Props["flushRef"];
  fields: FieldDef[];
  cats: CatNode[];
  coverOpen: boolean;
  setCoverOpen: (v: boolean) => void;
  onClose: () => void;
  onSaved: () => void;
  onPatched: (b: BookRow) => void;
  canMaintain: boolean;
  canManageLibrary: boolean;
  canEditField?: (field: FieldDef) => boolean;
  offline?: boolean;
  readingFeatures?: boolean;
  canRecordReading?: boolean;
  onPickAuthorBook?: Props["onPickAuthorBook"];
  onOpenAuthor?: Props["onOpenAuthor"];
  onOpenNote?: Props["onOpenNote"];
  onNewNote?: Props["onNewNote"];
  onOpenBookNotes?: Props["onOpenBookNotes"];
  onBack?: Props["onBack"];
  onForward?: Props["onForward"];
  appearance: CatalogAppearance;
  scope: string;
  modern: boolean;
  layout: DetailLayout;
  saveLayout: (layout: DetailLayout) => void;
  pinned: boolean;
  onPin?: () => void;
  bookPosition?: Props["bookPosition"];
  onReading?: Props["onReading"];
  atomicReading: boolean;
  requestFinish: RequestFinish;
  pendingTags: Map<string, { book: BookRow; names: Set<string> }>;
  onMarkTags: (book: BookRow, names: Set<string>) => void;
  returnView?: DetailReturnView;
  refresh?: number;
  saveNasBook?: Props["saveNasBook"];
}) {
  const buffered = useRef<{ original: BookRow; patch: BookPatch }>();
  const saving = useRef<Promise<boolean>>();
  const [pending, setPending] = useState<BookPatch>();
  const [busy, setBusy] = useState(false);
  const stagedOps = useRef<StagedReadingOp[]>([]);
  const nextTempId = useRef(1_000_000_001);
  const readingMarker = useRef({});
  const [, setOpsTick] = useState(0);
  const [serverHistory, setServerHistory] = useState<ReadingAttempt[]>();
  const [uiReading, setUiReading] = useState<Partial<Pick<BookRow, "isRead" | "isReading" | "rereading" | "readStart" | "readDate" | "rating">>>();
  const [clearWish, setClearWish] = useState(false);
  const [bookAuthors, setBookAuthors] = useState<AuthorDetails[]>([]);
  const bookId = data.book.id;
  const hasAuthors = data.book.authors.length > 0;
  const showAuthorLinks = !!onOpenAuthor;
  useEffect(() => {
    if (!showAuthorLinks || !hasAuthors) return;
    let current = true;
    void api.listAuthors(bookId).then((authors) => {
      if (current) setBookAuthors(authors);
    }).catch(() => { /* Older NAS versions may omit author profiles. */ });
    return () => { current = false; };
  }, [bookId, hasAuthors, showAuthorLinks, refresh]);
  const b: BookRow = {
    ...data.book,
    ...pending,
    ...uiReading,
    wishDay: clearWish ? null : pending?.wishDay !== undefined ? pending.wishDay : data.book.wishDay,
    seriesOriginal: pending && Object.hasOwn(pending, "seriesOriginal") ? pending.seriesOriginal || "" : data.book.seriesOriginal,
    custom: { ...data.book.custom, ...pending?.custom }
  };
  const coverTone = useCoverTint(b, appearance.tint, scope);
  const settingsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = settingsRef.current?.closest<HTMLElement>(".drawer");
    if (!root) return;
    const theme = document.documentElement;
    const syncColors = () => {
      const style = getComputedStyle(theme);
      const variables = { "--detail-base": "--surface-raised", "--detail-bg2": "--bg2", "--detail-bg3": "--bg3",
        "--detail-line": "--line", "--detail-line2": "--line2" };
      for (const [key, original] of Object.entries(variables)) root.style.setProperty(key, style.getPropertyValue(original));
    };
    syncColors();
    const observer = new MutationObserver(syncColors);
    observer.observe(theme, { attributes: true, attributeFilter: ["data-theme", "style"] });
    root.dataset.coverTint = coverTone.tone ? appearance.tint : "off";
    if (coverTone.tone) root.style.setProperty("--cover-tone", coverTone.tone);
    else root.style.removeProperty("--cover-tone");
    return () => { observer.disconnect(); };
  }, [coverTone.tone, appearance.tint]);
  const [editingKey, setEditingKey] = useState<string>();
  const [showEmpty, setShowEmpty] = useState<string[]>([]);
  const [editingEditionIndex, setEditingEditionIndex] = useState<number | null>(null);
  const [addingTags, setAddingTags] = useState(false);
  const [suppressedGhost, setSuppressedGhost] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [resetMenuOpen, setResetMenuOpen] = useState(false);
  const resetAnchorRef = useRef<HTMLSpanElement>(null);
  const dtopRef = useRef<HTMLDivElement>(null);
  const [focusedEdit, setFocusedEdit] = useState<string>();
  const [editingTag, setEditingTag] = useState<CatNode | null>(null);
  const [msg, setMsg] = useState("");
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [coverSearchTarget, setCoverSearchTarget] = useState<{ editionId?: string; editionName?: string; defaultQuery: string } | null>(null);
  const [askCover, setAskCover] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [coverMenu, setCoverMenu] = useState<{ x: number; y: number } | null>(null);
  const dragKind = useRef<"section" | "field" | "tag" | null>(null);
  const dragField = useRef<string | null>(null);
  const [overField, setOverField] = useState<string | null>(null);
  const dragSection = useRef<string | null>(null);
  const [overSection, setOverSection] = useState<string | null>(null);
  useEffect(() => {
    if (!resetMenuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (resetAnchorRef.current && event.target instanceof Node && resetAnchorRef.current.contains(event.target)) return;
      setResetMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setResetMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [resetMenuOpen]);
  const msgTimer = useRef<number>(0);
  const scrollBody = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(returnView?.historyOpen ?? layout.sections?.readingAxis ?? true);
  const [historyHint, setHistoryHint] = useState("");
  const [authorOpen, setAuthorOpen] = useState(!!returnView?.author || (layout.sections?.authorWorks ?? false));
  const [bookNotes, setBookNotes] = useState<ReadingNoteRow[]>([]);
  useEffect(() => {
    let alive = true;
    void api.notesForBook(b.id).then((list) => { if (alive) setBookNotes(list); }).catch(() => {});
    return () => { alive = false; };
  }, [b.id, refresh]);
  const [authorHint, setAuthorHint] = useState("");

  const flash = (t: string) => {
    setMsg(t);
    window.clearTimeout(msgTimer.current);
    msgTimer.current = window.setTimeout(() => setMsg(""), 1800);
  };

  const applyReadingOps = (base: ReadingAttempt[], ops: StagedReadingOp[]): ReadingAttempt[] => {
    let rows = base.map((row) => ({ ...row }));
    for (const op of ops) {
      if (op.kind === "start") {
        if (rows.some((row) => row.current && row.state === "reading")) continue;
        const scoreOnly = rows.find(row => row.current && row.state === "unmarked" && !row.start && !row.end && !row.note);
        rows = rows.filter(row => row !== scoreOnly).map(row => row.current ? { ...row, current: false } : row);
        rows.unshift({ id: op.tempId, bookId: data.book.id, current: true, revision: 0, state: "reading", start: op.day,
          end: "", rating: scoreOnly?.rating ?? null, note: "" });
      } else if (op.kind === "save") {
        rows = rows.map((row) => (row.id === op.targetId ? { ...row, ...op.patch } : row));
      } else if (op.kind === "delete") {
        const removed = rows.find((row) => row.id === op.targetId);
        rows = rows.filter((row) => row.id !== op.targetId);
        if (removed?.current && rows.length) {
          const latest = rows.reduce((best, row) => (row.id > best.id ? row : best));
          rows = rows.map((row) => (row.id === latest.id ? { ...row, current: true } : row));
        }
      }
    }
    return rows.filter((row) => !row.current || row.state !== "unmarked" || row.start || row.end || row.rating !== null || row.note);
  };

  const applyReadingPreview = (base: ReadingAttempt[], bookSnapshot: BookRow): ReadingAttempt[] => {
    const state = bookSnapshot.isRead ? "completed" : bookSnapshot.isReading ? "reading" : "unmarked";
    const currentRow = base.find((row) => row.current);
    const hasAny = bookSnapshot.isRead || bookSnapshot.isReading || !!bookSnapshot.readStart || !!bookSnapshot.readDate ||
      bookSnapshot.rating != null || !!currentRow?.note;
    if (currentRow) {
      if (!hasAny) return base.filter((row) => row.id !== currentRow.id);
      return base.map((row) => row.id === currentRow.id
        ? { ...row, state, start: bookSnapshot.readStart, end: bookSnapshot.readDate, rating: bookSnapshot.rating }
        : row);
    }
    if (!hasAny) return base;
    return [
      { id: nextTempId.current, bookId: bookSnapshot.id, current: true, revision: 0, state, start: bookSnapshot.readStart, end: bookSnapshot.readDate, rating: bookSnapshot.rating, note: "" },
      ...base
    ];
  };

  const effectiveHistory: ReadingAttempt[] | undefined = serverHistory
    ? stagedOps.current.length
      ? applyReadingOps(serverHistory, stagedOps.current)
      : applyReadingPreview(serverHistory, b)
    : undefined;

  const summaryFromRows = (rows: ReadingAttempt[], fallback?: Pick<BookRow, "rereading">) => {
    const current = rows.find((row) => row.current);
    const priorCompleted = rows.some((row) => !row.current && row.state === "completed");
    if (!current) {
      return { isRead: false, isReading: false, rereading: false, readStart: "", readDate: "", rating: null };
    }
    return {
      isRead: current.state === "completed",
      isReading: current.state === "reading",
      rereading: current.state === "reading" ? priorCompleted : !!fallback?.rereading && priorCompleted,
      readStart: current.start,
      readDate: current.end,
      rating: current.rating
    };
  };

  const syncFromOps = (ops: StagedReadingOp[]) => {
    stagedOps.current = ops;
    const base = serverHistory ?? applyReadingPreview([], data.book);
    const rows = applyReadingOps(base, ops);
    setUiReading(summaryFromRows(rows, data.book));
    if (saveNasBook) setNasDraftDirty(readingMarker.current, ops.length > 0);
    setOpsTick((n) => n + 1);
  };

  const stripBufferedReadingKeys = () => {
    const old = buffered.current;
    if (!old) return;
    const cleaned: BookPatch = { ...old.patch };
    delete cleaned.isRead;
    delete cleaned.isReading;
    delete cleaned.readStart;
    delete cleaned.readDate;
    delete cleaned.rating;
    if (Object.keys(cleaned).length) {
      buffered.current = { original: old.original, patch: cleaned };
      setPending(cleaned);
    } else {
      buffered.current = undefined;
      setPending(undefined);
      if (saveNasBook) setNasDraftDirty(buffered, false);
    }
  };

  const ensureOpsMode = (): StagedReadingOp[] => {
    const ops = [...stagedOps.current];
    if (ops.length > 0) return ops;
    const p = buffered.current?.patch;
    const hasBufferedReading = !!p && (
      Object.hasOwn(p, "isRead") || Object.hasOwn(p, "isReading") ||
      Object.hasOwn(p, "readStart") || Object.hasOwn(p, "readDate") || Object.hasOwn(p, "rating")
    );
    if (!hasBufferedReading) return ops;
    const base = serverHistory ?? applyReadingPreview([], data.book);
    const cur = base.find((row) => row.current);
    const nextState = b.isRead ? "completed" : b.isReading ? "reading" : "unmarked";
    if (cur) {
      ops.push({ kind: "save", targetId: cur.id, patch: { state: nextState, start: b.readStart, end: b.readDate, rating: b.rating, note: cur.note } });
    } else if (b.isRead || b.isReading || b.readStart || b.readDate || b.rating != null) {
      const tempId = nextTempId.current++;
      ops.push({ kind: "start", tempId, day: b.readStart || localReadingDay() });
      ops.push({ kind: "save", targetId: tempId, patch: { state: nextState, start: b.readStart, end: b.readDate, rating: b.rating, note: "" } });
    }
    stripBufferedReadingKeys();
    return ops;
  };

  const upsertSaveOp = (ops: StagedReadingOp[], targetId: number, patch: Omit<ReadingAttemptInput, "revision">): StagedReadingOp[] => {
    const last = ops[ops.length - 1];
    if (last && last.kind === "save" && last.targetId === targetId) {
      return [...ops.slice(0, -1), { kind: "save", targetId, patch }];
    }
    return [...ops, { kind: "save", targetId, patch }];
  };

  function clearPendingWish() {
    setClearWish(true);
    const entry = buffered.current;
    if (!entry || entry.patch.wishDay === undefined) return;
    const patch = { ...entry.patch };
    delete patch.wishDay;
    buffered.current = Object.keys(patch).length ? { ...entry, patch } : undefined;
    setPending(buffered.current?.patch);
    if (saveNasBook) setNasDraftDirty(buffered, !!buffered.current);
  }

  const stageStartReading = (day: string) => {
    if (saving.current) return;
    if (!readingFeatures) {
      stage({ isReading: true, isRead: false, readStart: day, readDate: "" });
      return;
    }
    const ops = ensureOpsMode();
    const cur = applyReadingOps(serverHistory ?? applyReadingPreview([], data.book), ops);
    if (cur.some((row) => row.current && row.state === "reading")) return;
    clearPendingWish();
    const tempId = nextTempId.current++;
    syncFromOps([...ops, { kind: "start", tempId, day }]);
  };

  const finishReading = async (day: string, rating: number | null) => {
    if (saving.current) throw new Error("正在保存，请稍候");
    if (!readingFeatures) {
      stage({ isRead: true, isReading: false, readDate: day, rating });
      if (!await flush()) throw new Error("读毕未保存，请检查连接或书目冲突");
      return [];
    }
    const ops = ensureOpsMode();
    const current = applyReadingOps(serverHistory ?? [], ops).find(row => row.current);
    if (!current) throw new Error("阅读记录已变化，请重新打开核对");
    if (ops.length) syncFromOps(ops);
    const completion = {
      op: { kind: "save" as const, targetId: current.id, patch: {
        state: "completed" as const, start: current.start, end: day, rating, note: current.note
      } },
      result: [] as ReadingAttempt[]
    };
    if (!await flush(false, completion)) throw new Error("读毕未保存，请检查连接或阅读记录冲突");
    return completion.result;
  };

  const stageSaveEntry = (row: ReadingAttempt, patch: ReadingAttemptInput): string | void => {
    if (saving.current) return "正在保存，请稍候";
    const ops = ensureOpsMode();
    const nextPatch: Omit<ReadingAttemptInput, "revision"> = {
      state: patch.state,
      start: patch.start,
      end: patch.end,
      rating: patch.rating,
      note: patch.note
    };
    syncFromOps(upsertSaveOp(ops, row.id, nextPatch));
  };

  const stageDeleteEntry = (row: ReadingAttempt) => {
    if (saving.current) return;
    const ops = ensureOpsMode();
    syncFromOps([...ops, { kind: "delete", targetId: row.id }]);
  };

  const stage = (p: BookPatch, expected = data.book) => {
    if (saving.current) return;
    const linked: BookPatch = { ...p };
    if (Object.hasOwn(linked, "readDate")) {
      const end = linked.readDate || "";
      if (end) {
        linked.isRead = true;
        linked.isReading = false;
      } else {
        const start = Object.hasOwn(linked, "readStart") ? (linked.readStart || "") : b.readStart;
        linked.isRead = false;
        linked.isReading = !!start;
      }
    } else if (Object.hasOwn(linked, "readStart")) {
      const start = linked.readStart || "";
      const end = b.readDate;
      if (start && !end) {
        linked.isReading = true;
        linked.isRead = false;
      } else if (!start && !end && b.rating == null) {
        linked.isReading = false;
        linked.isRead = false;
      }
    }
    if (linked.isRead) linked.isReading = false;
    if (linked.isReading) linked.isRead = false;
    if (linked.isReading || linked.isRead) {
      clearPendingWish();
    } else if (linked.wishDay !== undefined) setClearWish(false);

    const touchedReading = Object.hasOwn(linked, "isRead") || Object.hasOwn(linked, "isReading") ||
      Object.hasOwn(linked, "readStart") || Object.hasOwn(linked, "readDate") || Object.hasOwn(linked, "rating");
    if (readingFeatures && stagedOps.current.length > 0 && touchedReading) {
      const ops = ensureOpsMode();
      const rows = applyReadingOps(serverHistory ?? applyReadingPreview([], data.book), ops);
      const cur = rows.find((row) => row.current);
      const nextRead = Object.hasOwn(linked, "isRead") ? !!linked.isRead : b.isRead;
      const nextReading = Object.hasOwn(linked, "isReading") ? !!linked.isReading : b.isReading;
      const nextStart = Object.hasOwn(linked, "readStart") ? (linked.readStart || "") : b.readStart;
      const nextEnd = Object.hasOwn(linked, "readDate") ? (linked.readDate || "") : b.readDate;
      const nextRating = Object.hasOwn(linked, "rating") ? (linked.rating ?? null) : b.rating;
      const nextState = nextRead ? "completed" : nextReading ? "reading" : "unmarked";
      if (cur) {
        syncFromOps(upsertSaveOp(ops, cur.id, { state: nextState, start: nextStart, end: nextEnd, rating: nextRating, note: cur.note }));
      } else if (nextRead || nextReading || nextStart || nextEnd || nextRating != null) {
        const tempId = nextTempId.current++;
        syncFromOps([
          ...ops,
          { kind: "start", tempId, day: nextStart || localReadingDay() },
          { kind: "save", targetId: tempId, patch: { state: nextState, start: nextStart, end: nextEnd, rating: nextRating, note: "" } }
        ]);
      }
      const rest: BookPatch = { ...linked };
      delete rest.isRead;
      delete rest.isReading;
      delete rest.readStart;
      delete rest.readDate;
      delete rest.rating;
      if (!Object.keys(rest).length) return;
      const old = buffered.current;
      const patch: BookPatch = { ...old?.patch, ...rest };
      if (rest.custom) patch.custom = { ...old?.patch.custom, ...rest.custom };
      buffered.current = { original: old?.original ?? expected, patch };
      setPending(patch);
      if (saveNasBook) setNasDraftDirty(buffered, true);
      return;
    }

    const old = buffered.current;
    const patch: BookPatch = { ...old?.patch, ...linked };
    if (linked.custom) patch.custom = { ...old?.patch.custom, ...linked.custom };
    if (patch.isRead) patch.isReading = false;
    if (patch.isReading) patch.isRead = false;
    buffered.current = { original: old?.original ?? expected, patch };
    setPending(patch);
    if (saveNasBook) setNasDraftDirty(buffered, true);
  };

  async function tagRemovalBase(original: BookRow): Promise<BookRow> {
    if (!saveNasBook) return original;
    const latest = (await api.getBook(original.id).catch(() => null))?.book;
    return latest && JSON.stringify(latest.categories) === JSON.stringify(original.categories) ? latest : original;
  }

  function flush(closing = false, completion?: {
    op: Extract<StagedReadingOp, { kind: "save" }>;
    result: ReadingAttempt[];
  }): boolean | Promise<boolean> {
    if (saving.current) return closing ? saving.current.then(ok => ok && flush(true)) : saving.current;
    const active = document.activeElement;
    if (active instanceof HTMLElement && scrollBody.current?.contains(active)) active.blur();
    const entry = buffered.current;
    const ops = completion ? upsertSaveOp(stagedOps.current, completion.op.targetId, completion.op.patch)
      : [...stagedOps.current];
    const removal = closing ? pendingTags.get(b.id) : undefined;
    if (!entry && !ops.length && (!closing || !pendingTags.size)) return true;
    setBusy(true);
    saving.current = (async () => {
      try {
        let patchedBook: BookRow | undefined;
        if (entry || removal) {
          const expected = entry?.original ?? await tagRemovalBase(removal!.book);
          const patch = { ...entry?.patch };
          if (removal) {
            patch.categories = (patch.categories || expected.categories).filter(name => !removal.names.has(name));
            const create = patch.catalogTags?.create?.filter(item => patch.categories!.includes(item.name));
            if (modern) patch.catalogTags = { create, prune: [...removal.names] };
          }
          const book = await (saveNasBook ? saveNasBook(expected, patch) : api.updateBook(expected.id, patch));
          if (!book && !saveNasBook) { flash("保存失败，当前输入已保留"); return false; }
          buffered.current = undefined;
          setPending(undefined);
          if (saveNasBook) setNasDraftDirty(buffered, false);
          if (removal) onMarkTags(expected, new Set());
          if (!book) { flash("请核对未保存的 NAS 草稿"); return false; }
          patchedBook = book;
          onPatched(book);
          if (!saveNasBook && !ops.length) onSaved();
          if (pendingTags.has(b.id)) onMarkTags(book, pendingTags.get(b.id)!.names);
        }
        if (closing) {
          for (const { book, names } of [...pendingTags.values()]) {
            const expected = await tagRemovalBase(book);
            const patch: BookPatch = { categories: expected.categories.filter(name => !names.has(name)) };
            if (modern) patch.catalogTags = { prune: [...names] };
            const saved = await (saveNasBook ? saveNasBook(expected, patch) : api.updateBook(book.id, patch));
            if (saved || saveNasBook) onMarkTags(book, new Set());
            if (!saved) {
              flash(saveNasBook ? "请核对未保存的 NAS 草稿" : "《" + book.title + "》的标签移除未能保存");
              return false;
            }
            if (!saveNasBook) onSaved();
          }
        }
        if (ops.length) {
          let latestRows = serverHistory ?? await api.readingHistory(b.id);
          if (atomicReading) {
            const versions = latestRows.map(({ id, revision }) => ({ id, revision }));
            const result = await api.applyReadingEntries(b.id, versions, ops);
            if (!result.ok) throw new Error(result.msg);
            latestRows = result.value;
          } else {
            // v0.3.15–16 使用逐条提交接口。
            const tempToReal = new Map<number, number>();
            for (const op of ops) {
              if (op.kind === "start") {
                const res = await api.startReadingEntry(b.id, op.day);
                if (!res.ok) throw new Error(res.msg);
                latestRows = res.value;
                const created = latestRows.find((row) => row.current);
                if (created) tempToReal.set(op.tempId, created.id);
              } else if (op.kind === "save") {
                const realId = tempToReal.get(op.targetId) ?? op.targetId;
                const target = latestRows.find((row) => row.id === realId);
                if (!target) throw new Error("阅读记录不存在或已被修改");
                const res = await api.saveReadingEntry(b.id, realId, { ...op.patch, revision: target.revision });
                if (!res.ok) throw new Error(res.msg);
                latestRows = res.value;
              } else if (op.kind === "delete") {
                const realId = tempToReal.get(op.targetId) ?? op.targetId;
                const target = latestRows.find((row) => row.id === realId);
                if (!target) throw new Error("阅读记录不存在或已被修改");
                const res = await api.deleteReadingReread(b.id, realId, target.revision);
                if (!res.ok) throw new Error(res.msg);
                latestRows = res.value;
              }
            }
          }
          if (completion) completion.result = latestRows;
          stagedOps.current = [];
          setUiReading(undefined);
          setClearWish(false);
          setServerHistory(latestRows);
          if (saveNasBook) setNasDraftDirty(readingMarker.current, false);
          setOpsTick((n) => n + 1);
          // 写入已经确认，读回失败不应重新提交整批阅读。
          const fresh = await api.getBook(b.id).catch(() => null);
          if (fresh) onPatched(fresh.book);
          onSaved();
        } else if (patchedBook) {
          setClearWish(false);
          if (saveNasBook) onSaved();
        }
        flash("已保存");
        return true;
      } catch (error) {
        flash(error instanceof Error ? error.message : "保存失败，当前输入已保留");
        return false;
      } finally {
        saving.current = undefined;
        setBusy(false);
      }
    })();
    return saving.current;
  }

  useLayoutEffect(() => { flushRef.current = flush; return () => { flushRef.current = undefined; }; });
  useEffect(() => () => {
    if (saveNasBook) {
      setNasDraftDirty(buffered, false);
      setNasDraftDirty(readingMarker.current, false);
    }
    window.clearTimeout(msgTimer.current);
  }, [!!saveNasBook]);

  const defaultCoverSearchQuery = (book: BookRow, editionId?: string): string => {
    const eds = book.editions ?? [];
    const target = editionId
      ? eds.find((item) => item.id === editionId)
      : (book.defaultEditionId ? eds.find((item) => item.id === book.defaultEditionId) : eds[0]) || eds[0];
    const subjectUrl = doubanSubjectUrl(target?.doubanSubject);
    if (subjectUrl) return subjectUrl;
    const edIsbn = target?.isbns?.find((item) => item.isbn?.trim())?.isbn?.trim();
    if (edIsbn) return edIsbn;
    const firstIsbn = book.firstEditionIsbn?.isbn?.trim();
    if (firstIsbn) return firstIsbn;
    return book.title;
  };

  /* 删封面会把图片一起删掉，跟删书一样先问一句 */
  const clearCover = async () => {
    if (!await flush()) return;
    setAskCover(false);
    const r = await api.resetCover(b.id);
    if (!r.ok) {
      flash(r.msg || "没有可移除的封面");
      return;
    }
    const d = await api.getBook(b.id);
    if (d) onPatched(d.book);
    onSaved();
    flash("封面已移除");
  };

  const usable = fields.filter((field) => !field.deletedAt && field.builtin !== 3 && (field.patchKey !== "wishDay" || readingFeatures));
  const byKey = new Map(usable.map((field) => [field.key, field]));
  const keys = usable.filter(field =>
    !["categories", "states", "ebookState"].includes(field.patchKey) &&
    !(field.type === "switch" && (field.patchKey === "wishDay" || field.patchKey === "isReading" || field.patchKey === "isRead"))
  ).flatMap(field => field.key === "series" ? [field.key, "series-original"] : [field.key]);
  const order = normalizeFieldOrder(keys, layout.order ?? loadJson<string[]>("detailFieldOrder", []));
  function sectionOf(key: string): string {
    const savedGroup = layout.groups?.[key];
    if (savedGroup && editableFieldGroups.includes(savedGroup)) return savedGroup;
    const patchKey = byKey.get(key)?.patchKey;
    if (key === "series-original" || ["seriesName", "seriesIndex", "publishYear", "publishDate", "country"].includes(patchKey || "")) return "publication";
    if (["isRead", "isReading", "wishDay", "readStart", "readDate", "rating"].includes(patchKey || "")) return "history";
    return "basic";
  }
  function move(source: string, target: string) {
    const next = order.filter(key => key !== source);
    next.splice(order.indexOf(target), 0, source);
    saveLayout({ ...layout, order: next, groups: { ...layout.groups, [source]: sectionOf(target) } });
  }
  function moveToGroup(key: string, group: string) {
    saveLayout({ ...layout, order, groups: { ...layout.groups, [key]: group } });
  }
  useLayoutEffect(() => {
    if (!editingKey) return;
    const field = [...(scrollBody.current?.querySelectorAll<HTMLElement>("[data-field-key]") || [])].find(node => node.dataset.fieldKey === editingKey);
    const input = field?.querySelector<HTMLElement>("input, textarea, select, .mp-show, button:not(.catalog-field-display)");
    input?.focus();
  }, [editingKey]);

  const editor = (f: FieldDef) => (
    <FieldEditor
      key={f.key}
      field={f}
      values={valuesOf(f, b)}
      bookId={b.id}
      nasBook={saveNasBook ? data.book : undefined}
      deferred
      autoOpen={f.type === "select" || f.type === "multiselect"}
      pickAll={f.patchKey === "categories" ? cats : undefined}
      onCommit={(v, expected) => stage(patchOf(f, v), expected)}
    />
  );

  const row = (key: string) => {
    const field = byKey.get(key);
    const preserveEditor = offline && focusedEdit === key;
    const isHoverDate = !!field && field.type === "date" &&
      (field.patchKey === "wishDay" || field.patchKey === "readStart" || field.patchKey === "readDate");
    const body = () => {
      if (editingKey !== key) {
        const value = field ? valuesText(field, b) : b.seriesOriginal;
        const editable = field ? (!canEditField || canEditField(field)) : canMaintain;
        const empty = value === "—" || !value;
        return editable ? <button type="button"
          className={"catalog-field-display" + (empty && isHoverDate ? " hover-placeholder" : "")}
          aria-label={"编辑 " + (field?.label || "系列原名")} onClick={() => setEditingKey(key)}>
          {empty ? (isHoverDate ? <span className="hover-placeholder-text">点击填写</span> : "点击填写") : value}</button> : <span>{value || "—"}</span>;
      }
      if (!field) return canMaintain || preserveEditor ? <SeriesNameField book={b} original={data.book} onPatched={onPatched} onSaved={onSaved} flash={flash}
        stage={stage} flush={flush} /> :
        <span>{b.seriesOriginal || "—"}</span>;
      if (canEditField && !canEditField(field) && !preserveEditor) return <FieldCell field={field} row={b} pickAll={cats}
        readOnly editing={false} onPatch={() => undefined} onDismiss={() => undefined} />;
      if (field.patchKey !== "categories") return editor(field);
      return (
        <div onContextMenu={(e) => {
          const name = (e.target as Element).closest("[data-pick-name]")?.getAttribute("data-pick-name");
          const tag = cats.find((item) => item.name === name);
          if (!tag) return;
          e.preventDefault();
          setEditingTag(tag);
        }}>
          {editor(field)}
        </div>
      );
    };
    return (
      <div key={key} data-field-key={key} className={"detail-row" + (overField === key ? " detail-over" : "")}
        onDragOver={(event) => {
          if (dragKind.current !== "field" || !dragField.current || dragField.current === key) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "move";
          setOverField(key);
        }}
        onDragLeave={(event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setOverField((current) => current === key ? null : current);
        }}
        onDrop={(event) => {
          const source = dragField.current;
          if (dragKind.current !== "field" || !source) return;
          event.preventDefault();
          event.stopPropagation();
          move(source, key);
          dragField.current = null;
          dragKind.current = null;
          setOverField(null);
        }}
      >
        <span>{field?.patchKey === "isReading" && field.label === "正在阅读" ? "在读" : field?.label || "系列原名"}</span>
        <span className="ctl" onFocusCapture={(event) => {
          if (event.target instanceof Element && event.target.matches("input, textarea, [contenteditable=true]")) setFocusedEdit(key);
        }} onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setFocusedEdit(current => current === key ? undefined : current);
            if (field && ["text", "longtext", "date", "number", "rating"].includes(field.type)) {
              setEditingKey(current => current === key ? undefined : current);
            }
          }
        }}>{body()}</span>
        <span className="detail-grip" draggable role="button" tabIndex={0} aria-label="调整字段顺序" title="拖动调整位置。Alt 加上下键排序，Alt 加左右键移动分组。"
          onKeyDown={event => {
            if (!event.altKey) return;
            const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
            if (direction) {
              event.preventDefault();
              const peers = order.filter(item => sectionOf(item) === sectionOf(key));
              const target = peers[peers.indexOf(key) + direction];
              if (target) move(key, target);
            }
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              const target = editableFieldGroups[editableFieldGroups.indexOf(sectionOf(key)) + (event.key === "ArrowLeft" ? -1 : 1)];
              if (target) moveToGroup(key, target);
            }
          }}
          onDragStart={(event) => {
            dragKind.current = "field";
            dragField.current = key;
            event.stopPropagation();
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", key);
          }}
          onDragEnd={() => {
            dragField.current = null;
            if (dragKind.current === "field") dragKind.current = null;
            setOverField(null);
          }}
        />
      </div>
    );
  };

  const returnHere = (author = returnView?.author || b.authors[0] || ""): DetailReturnView =>
    ({ author, historyOpen, scrollTop: scrollBody.current?.scrollTop ?? 0 });
  const removing = pendingTags.get(b.id)?.names ?? new Set<string>();
  const fieldGroup = (group: string) => {
    const list = order.filter((key) => sectionOf(key) === group && (key !== "series-original" || b.seriesId));
    const isEmpty = (key: string) => {
      const field = byKey.get(key);
      if (!field) return !b.seriesOriginal;
      if (field.type === "switch") return false;
      if (field.patchKey === "wishDay" || field.patchKey === "readStart" || field.patchKey === "readDate") return false;
      if (field.patchKey === "authorOriginals" && isFoldedAuthorOriginal(b.country, b.authors, b.authorOriginals || [])) {
        return true;
      }
      return !valuesOf(field, b).some(Boolean);
    };
    const hidden = list.filter(key => isEmpty(key) && key !== editingKey);
    const content = <div className="kv edit">{list.filter(key => showEmpty.includes(group) || !hidden.includes(key)).map(row)}</div>;
    const headerAction = hidden.length ? (
      <button
        type="button"
        className="catalog-ghost-action catalog-empty-toggle"
        aria-expanded={showEmpty.includes(group)}
        onClick={(e) => {
          e.currentTarget.blur();
          setSuppressedGhost(group);
          setShowEmpty(values => values.includes(group) ? values.filter(key => key !== group) : [...values, group]);
        }}
      >
        {showEmpty.includes(group) ? "隐藏空字段" : "显示空字段 · " + hidden.length}
      </button>
    ) : undefined;
    return { content, headerAction };
  };

  const sectionOrder = normalizeFieldOrder(defaultSectionOrder, layout.sectionOrder || []);
  const visibleSectionIds = sectionOrder.filter((id) => {
    if (id === "readingAxis") return !!readingFeatures;
    if (id === "authorWorks") return !!(readingFeatures && onPickAuthorBook && b.authors.length);
    if (id === "notes") return Boolean(onNewNote || bookNotes.length);
    if (id === "review") return !!data.review?.md;
    return true;
  });
  const moveSection = (source: string, target: string) => {
    const next = sectionOrder.filter((item) => item !== source);
    next.splice(sectionOrder.indexOf(target), 0, source);
    saveLayout({ ...layout, sectionOrder: next });
  };
  const moveTag = (orderedTags: string[], source: string, target: string) => {
    const a = orderedTags.indexOf(source);
    const bIdx = orderedTags.indexOf(target);
    if (a < 0 || bIdx < 0 || a === bIdx) return;
    const nextLocal = [...orderedTags];
    const [moved] = nextLocal.splice(a, 1);
    nextLocal.splice(bIdx, 0, moved);
    const rest = (layout.tagOrder || []).filter((item) => !orderedTags.includes(item));
    saveLayout({ ...layout, tagOrder: [...nextLocal, ...rest] });
  };

  const section = (
    id: string,
    title: string,
    hint: string,
    initial: boolean,
    content: React.ReactNode,
    options?: { className?: string; expanded?: boolean; keepMounted?: boolean; onToggle?: () => void; headerAction?: React.ReactNode }
  ) => {
    const expanded = options?.expanded ?? (layout.sections?.[id] ?? initial);
    const receivesField = editableFieldGroups.includes(id);
    const toggle = options?.onToggle ?? (() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && scrollBody.current?.contains(focused)) focused.blur();
      saveLayout({ ...layout, sections: { ...layout.sections, [id]: !expanded } });
    });
    return (
      <section
        key={id}
        className={"catalog-section" + (options?.className ? " " + options.className : "") +
          (overSection === id ? " section-over" : "") + (suppressedGhost === id ? " ghost-suppressed" : "")}
        data-section={id}
        onMouseLeave={() => setSuppressedGhost((current) => (current === id ? null : current))}
        onDragOver={(e) => {
          if (dragKind.current === "section" && dragSection.current && dragSection.current !== id) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setOverSection(id);
          } else if (receivesField && dragKind.current === "field" && dragField.current) {
            e.preventDefault();
          }
        }}
        onDragLeave={(e) => {
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
          setOverSection((current) => (current === id ? null : current));
        }}
        onDrop={(e) => {
          if (dragKind.current === "section" && dragSection.current) {
            const source = dragSection.current;
            e.preventDefault();
            dragSection.current = null;
            dragKind.current = null;
            setOverSection(null);
            if (source !== id) moveSection(source, id);
            return;
          }
          const source = dragField.current;
          if (!receivesField || dragKind.current !== "field" || !source || e.defaultPrevented) return;
          e.preventDefault();
          dragField.current = null;
          dragKind.current = null;
          setOverField(null);
          moveToGroup(source, id);
        }}
      >
        <div className="catalog-section-header">
          <span
            className="detail-grip section-grip"
            draggable
            role="button"
            tabIndex={0}
            aria-label={"调整分组顺序 " + title}
            title="拖动调整分组顺序。Alt 加上下键排序。"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(event) => {
              if (!event.altKey) return;
              const dir = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
              if (!dir) return;
              event.preventDefault();
              const target = visibleSectionIds[visibleSectionIds.indexOf(id) + dir];
              if (target) moveSection(id, target);
            }}
            onDragStart={(event) => {
              dragKind.current = "section";
              dragSection.current = id;
              event.stopPropagation();
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", id);
            }}
            onDragEnd={() => {
              dragSection.current = null;
              if (dragKind.current === "section") dragKind.current = null;
              setOverSection(null);
            }}
          />
          <button
            type="button"
            className="catalog-section-heading"
            aria-label={title}
            title={hint ? `${title}：${hint}` : undefined}
            aria-expanded={expanded}
            onClick={toggle}
          >
            <span>{title}</span>
          </button>
          {expanded ? options?.headerAction : null}
          {hint ? <small className="catalog-section-hint" onClick={toggle}>{hint}</small> : null}
          <button type="button" className="catalog-section-chevron" tabIndex={-1} aria-hidden="true" onClick={toggle}>
            {expanded ? "⌄" : "›"}
          </button>
        </div>
        {options?.keepMounted ? (
          <div className="catalog-section-body" hidden={!expanded}>{content}</div>
        ) : expanded ? (
          <div className="catalog-section-body">{content}</div>
        ) : null}
      </section>
    );
  };

  const renderSection = (id: string) => {
    switch (id) {
      case "basic": {
        const g = fieldGroup("basic");
        return section("basic", "基本信息", "", true, g.content, { headerAction: g.headerAction });
      }
      case "publication": {
        const g = fieldGroup("publication");
        return section("publication", "出版与系列", b.seriesName || "非系列书籍", false, <>
          {g.content}
          <BookIsbnFields key={b.id} book={b} editable={canMaintain && !busy && !offline} onChange={stage} />
        </>, { headerAction: g.headerAction });
      }
      case "inventory": {
        const editions = b.editions || [];
        const count = editions.length;
        const emptyCount = countEmptyEditionFields(editions);
        const showingEmpty = showEmpty.includes("inventory");
        const canEditInventory = canMaintain && !busy && !offline;
        const headerAction = (emptyCount > 0 || (canEditInventory && editingEditionIndex === null)) ? (
          <span className="catalog-header-actions">
            {emptyCount > 0 ? (
              <button
                type="button"
                className="catalog-ghost-action catalog-empty-toggle"
                aria-expanded={showingEmpty}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSuppressedGhost("inventory");
                  setShowEmpty((values) =>
                    values.includes("inventory")
                      ? values.filter((key) => key !== "inventory")
                      : [...values, "inventory"]
                  );
                }}
              >
                {showingEmpty ? "隐藏空字段" : "显示空字段 · " + emptyCount}
              </button>
            ) : null}
            {canEditInventory && editingEditionIndex === null ? (
              <button
                type="button"
                className="catalog-ghost-action catalog-edition-add"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSuppressedGhost("inventory");
                  setEditingEditionIndex(editions.length);
                }}
              >
                ＋ 添加藏本版本
              </button>
            ) : null}
          </span>
        ) : undefined;
        return section(
          "inventory",
          "库存",
          count ? `${count} 个藏本版本` : "暂无藏本",
          true,
          <BookEditionsSection
            key={b.id}
            editions={editions}
            editable={canEditInventory}
            editingIndex={editingEditionIndex}
            onEditingIndexChange={setEditingEditionIndex}
            showEmpty={showingEmpty}
            onChange={stage}
          />,
          { headerAction }
        );
      }
      case "tags":
        return section("tags", "分类与标签", "", true, <DetailCategories names={b.categories} cats={cats}
          created={pending?.catalogTags?.create || []} removing={removing} editable={canMaintain} canCreate={canManageLibrary && modern}
          tagOrder={layout.tagOrder} onMoveTag={canMaintain ? moveTag : undefined} dragKind={dragKind}
          adding={addingTags} onAddingChange={setAddingTags}
          onAdd={(name, create) => stage({ categories: [...new Set([...b.categories, name])],
            ...(create ? { catalogTags: { create: [...(pending?.catalogTags?.create || []), create] } } : {}) })}
          onRemove={name => {
            const next = new Set(removing);
            if (next.has(name)) next.delete(name); else next.add(name);
            onMarkTags(pendingTags.get(b.id)?.book || data.book, next);
          }} />,
          {
            headerAction: canMaintain ? (
              <button
                type="button"
                className="catalog-ghost-action catalog-tag-add"
                aria-expanded={addingTags}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSuppressedGhost("tags");
                  setAddingTags((x) => !x);
                }}
              >
                {addingTags ? "完成" : "＋ 添加分类或标签"}
              </button>
            ) : undefined
          });
      case "history": {
        const g = fieldGroup("history");
        return section("history", "阅读状态", "", true, g.content, { headerAction: g.headerAction });
      }
      case "readingAxis":
        return readingFeatures ? section("readingAxis", "阅读历史", historyHint, true,
          <ReadingHistory embedded scope={scope} bookId={b.id} editable={!!canRecordReading} nas={!!saveNasBook} refresh={refresh} beforeWrite={flush}
            onSummary={setHistoryHint}
            stagedRows={effectiveHistory}
            onLoadedRows={loaded => { if (!serverHistory || (!stagedOps.current.length && !buffered.current && !saving.current)) setServerHistory(loaded); }}
            onStagedStart={stageStartReading}
            onStagedSave={stageSaveEntry}
            onStagedDelete={stageDeleteEntry}
            open={historyOpen} onToggle={() => { setHistoryOpen(!historyOpen); saveLayout({ ...layout, sections: { ...layout.sections, readingAxis: !historyOpen } }); }}
            onSaved={() => {
              void api.getBook(b.id).then((row) => { if (row) onPatched(row.book); }).catch(() => undefined);
              onSaved();
            }} />,
          {
            className: "reading-history",
            expanded: historyOpen,
            keepMounted: true,
            onToggle: () => {
              const focused = document.activeElement;
              if (focused instanceof HTMLElement && scrollBody.current?.contains(focused)) focused.blur();
              setHistoryOpen(!historyOpen);
              saveLayout({ ...layout, sections: { ...layout.sections, readingAxis: !historyOpen } });
            }
          }
        ) : null;
      case "authorWorks":
        return readingFeatures && onPickAuthorBook && b.authors.length ? section("authorWorks", "作者作品表", authorHint, false,
          <AuthorWorks embedded scope={scope} open={authorOpen} onSummary={setAuthorHint} names={b.authors} currentBook={b.id} seriesId={b.seriesId}
            seriesName={b.seriesName} initialAuthor={returnView?.author}
            ownershipOptions={usable.find((field) => field.patchKey === "states")?.options}
            refresh={refresh} onPick={(id, author) => onPickAuthorBook(id, returnHere(author))}
            onOpenAuthor={onOpenAuthor ? (author) => onOpenAuthor(b.id, author) : undefined}
            onStatus={canRecordReading ? change : undefined}
            onReady={() => {
              if (!returnView || restored.current || !scrollBody.current) return;
              scrollBody.current.scrollTop = returnView.scrollTop;
              restored.current = true;
            }} />,
          {
            className: "author-works",
            expanded: authorOpen,
            keepMounted: true,
            onToggle: () => {
              const focused = document.activeElement;
              if (focused instanceof HTMLElement && scrollBody.current?.contains(focused)) focused.blur();
              setAuthorOpen(!authorOpen);
              saveLayout({ ...layout, sections: { ...layout.sections, authorWorks: !authorOpen } });
            }
          }
        ) : null;
      case "notes":
        return section(
          "notes",
          "摘录与笔记",
          bookNotes.length ? `${bookNotes.length} 条` : "",
          false,
          <div className="detail-notes-box">
            {bookNotes.length ? (
              <div className="detail-notes-list">
                {bookNotes.slice(0, 5).map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className="detail-note-row"
                    onClick={() => onOpenNote?.(n.id)}
                  >
                    <span className="detail-note-text">{(n.quote || n.thought).slice(0, 64)}</span>
                    <small className="dim">{n.recordedAt}</small>
                  </button>
                ))}
              </div>
            ) : <p className="dim" style={{ margin: "2px 0 8px", fontSize: 12 }}>暂无笔记或摘录</p>}
            <div className="detail-notes-actions">
              {canRecordReading && onNewNote ? (
                <button type="button" className="mini xs" onClick={() => onNewNote(b.id)}>记一条笔记</button>
              ) : null}
              {onOpenBookNotes && bookNotes.length > 0 ? (
                <button type="button" className="mini xs" onClick={() => onOpenBookNotes(b.id)}>查看全部笔记 ↗</button>
              ) : null}
            </div>
          </div>
        );
      case "review":
        return data.review?.md ? section("review", "我的书评", "", false, <div className="review">{data.review.md}</div>) : null;
      default:
        return null;
    }
  };

  const layoutCustomized = order.some((key, i) => key !== keys[i]) ||
    Object.keys(layout.groups || {}).length > 0 ||
    sectionOrder.some((id, i) => id !== defaultSectionOrder[i]) ||
    (layout.tagOrder?.length || 0) > 0;
  async function change(id: string, action: "wish" | "start" | "finish" | "unread" | "set-wish", anchor?: DOMRect) {
    if (!onReading || !await flush()) return false;
    if (!await onReading(id, action, anchor)) return false;
    if (id === b.id) {
      const next = await api.getBook(b.id);
      if (next) onPatched(next.book);
    }
    return true;
  }

  return (
    <div className={"dwrap" + (reordering ? " reordering" : "")} ref={settingsRef}>
      <div className="dh">
        <h2>书目详情</h2>
        {onBack ? <button type="button" className="xbtn" onClick={() => onBack(returnHere())} title="返回上一条书目详情" aria-label="返回">←</button> : null}
        {onForward ? <button type="button" className="xbtn" onClick={() => onForward(returnHere())} title="前进到下一条书目详情" aria-label="前进">→</button> : null}
        {bookPosition ? <>
          <button type="button" className="mini xs" disabled={bookPosition.index < 1} onClick={() => bookPosition.onMove(-1)} aria-label="上一本">‹</button>
          <small>{bookPosition.index + 1} / {bookPosition.total}</small>
          <button type="button" className="mini xs" disabled={bookPosition.index + 1 >= bookPosition.total} onClick={() => bookPosition.onMove(1)} aria-label="下一本">›</button>
        </> : null}
        {canMaintain && !offline ? (
          <button
            type="button"
            className="mini xs"
            title="AI 补缺此书缺失字段"
            onClick={() => setAiOpen(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: 4, marginRight: 2 }}
          >
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8Z" />
            </svg>
            AI 补缺
          </button>
        ) : null}
        {onPin ? (
          <button
            type="button"
            className={"xbtn catalog-pin-btn" + (pinned ? " pinned" : "")}
            aria-label={pinned ? "取消固定" : "固定"}
            title={pinned ? "取消固定详情栏" : "固定详情栏"}
            aria-pressed={pinned}
            onClick={onPin}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 17v5M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5Z" />
            </svg>
          </button>
        ) : null}
        <button className="xbtn" onClick={onClose} title="关闭（Esc）" aria-label="关闭">×</button>
      </div>
      <div className="db" ref={scrollBody} onMouseDown={(event) => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || !event.currentTarget.contains(active)) return;
        if (event.target instanceof Element && event.target.closest("input, textarea, select, button, label, [role=button]")) return;
        if (event.target !== active) active.blur();
      }}>
        <div className="dtop" ref={dtopRef}>
          <div className="dcwrap" onContextMenu={!canMaintain ? undefined : (event) => {
            event.preventDefault();
            setCoverMenu({ x: event.clientX, y: event.clientY });
          }}>
            <CatalogCover book={b} variant={appearance.placeholder} className="dc" onZoom={b.cover ? () => setCoverOpen(true) : undefined} onTone={coverTone.onTone} />
            <CoverReadingBadge book={b} />
          </div>
          <div className="catalog-summary">
            <div className="catalog-summary-info">
              <div className="catalog-summary-top">
                <DetailTitle title={b.title} />
                {(b.authors.length || b.seriesName) ? (
                  <div className="catalog-summary-meta">
                    {b.authors.length ? <p className="catalog-summary-author">{onOpenAuthor ? b.authors.map((name, index) => {
                      const author = bookAuthors.find((entry) => entry.name === name);
                      return <span className="detail-author-entry" key={name + index}>
                        {index > 0 && "、"}
                        <button type="button" className="author-page-link" onClick={() => onOpenAuthor(b.id, name)}>{name}</button>
                        {author && <AuthorFollowButton key={author.id} author={author} canWrite={!offline} onError={flash}
                          onChanged={(favorite) => {
                            setBookAuthors((old) => old.map((entry) => entry.id === author.id ? { ...entry, favorite } : entry));
                            onSaved();
                          }} />}
                      </span>;
                    }) : b.authors.join("、")}</p> : null}
                    {b.seriesId && b.seriesName ? (
                      <DetailSeriesPopover
                        seriesId={b.seriesId}
                        seriesName={b.seriesName}
                        mediaType={b.mediaType}
                        seriesIndex={b.seriesIndex}
                        currentBookId={b.id}
                        refresh={refresh}
                        portalTarget={dtopRef.current}
                        onPickBook={onPickAuthorBook ? (targetId) => onPickAuthorBook(targetId, returnHere()) : undefined}
                      />
                    ) : b.seriesName ? (
                      <p className="catalog-summary-series">
                        <span className="catalog-series-name">{b.seriesName}</span>
                        {b.seriesIndex != null ? <span className="catalog-series-vol">卷{b.seriesIndex}</span> : null}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {b.rating != null && b.rating > 0 ? (
                <div className="catalog-summary-rating">
                  <DetailRatingRing rating={b.rating} />
                </div>
              ) : null}
            </div>
            {canRecordReading ? <div className="catalog-actions">
              {readingFeatures ? <button type="button" className="mini catalog-wish-cta" aria-pressed={b.wishDay != null} disabled={busy}
                title={b.wishDay != null ? "移出待读清单" : "加入待读清单"}
                onClick={() => stage({ wishDay: b.wishDay != null ? null : localReadingDay() })}>{b.wishDay != null ? "待读" : "想读"}</button> : null}
              <button type="button" className="mini catalog-read-cta" data-action={!b.isReading && b.isRead ? "reread" : undefined}
                disabled={busy || (readingFeatures && !serverHistory)}
                onClick={event => {
                  if (b.isReading) requestFinish(b, event.currentTarget.getBoundingClientRect(), finishReading);
                  else stageStartReading(localReadingDay());
                }}>
                {b.isReading ? "读毕" : b.isRead ? "重读" : "阅读"}</button>
            </div> : null}
          </div>
          <InventoryRail book={b} editable={canMaintain && !busy} onChange={states => stage({ states })} />
        </div>

        <fieldset className="detail-fields" disabled={busy}>
          {sectionOrder.map(renderSection)}
        </fieldset>
      </div>
      <div className="catalog-detail-footer" role="status">
        <span>{busy ? "正在保存…" : msg || (pending || stagedOps.current.length ? "有未同步修改，关闭侧栏时保存" : "已保存")}</span>
        {pendingTags.size ? <span>· 关闭侧栏时移除划线标签</span> : null}
        <span className="catalog-footer-actions" ref={resetAnchorRef}>
          {pending || removing.size || stagedOps.current.length ? <button type="button" className="mini xs catalog-abandon-btn" disabled={busy} onClick={() => {
            buffered.current = undefined; setPending(undefined); setEditingKey(undefined); setEditingEditionIndex(null);
            stagedOps.current = []; setUiReading(undefined); setClearWish(false); setOpsTick((n) => n + 1);
            if (saveNasBook) { setNasDraftDirty(buffered, false); setNasDraftDirty(readingMarker.current, false); }
            onMarkTags(b, new Set()); flash("已放弃本次修改");
          }}>放弃本次修改</button> : null}
          {resetMenuOpen && layoutCustomized ? (
            <div className="catalog-reset-menu" role="menu" aria-label="确认恢复默认布局">
              <div className="catalog-reset-menu-head">恢复默认布局？</div>
              <button
                type="button"
                role="menuitem"
                className="catalog-reset-menu-item is-danger"
                onClick={() => {
                  saveLayout({ ...layout, order: keys, groups: {}, sectionOrder: defaultSectionOrder, tagOrder: [] });
                  setResetMenuOpen(false);
                  flash("已恢复默认布局");
                }}
              >
                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                </svg>
                <span>确认恢复默认</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="catalog-reset-menu-item"
                onClick={() => setResetMenuOpen(false)}
              >
                <span>取消</span>
              </button>
            </div>
          ) : null}
          {layoutCustomized ? (
            <button
              type="button"
              className="catalog-footer-icon-btn is-reset"
              disabled={busy}
              aria-haspopup="menu"
              aria-expanded={resetMenuOpen}
              title="恢复默认布局"
              aria-label="恢复默认布局"
              onClick={() => setResetMenuOpen((v) => !v)}
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
          ) : null}
          <button
            type="button"
            className={"catalog-footer-icon-btn catalog-reorder-btn" + (reordering ? " active" : "")}
            disabled={busy}
            title={reordering ? "完成调整" : "调整顺序"}
            aria-label={reordering ? "完成调整" : "调整顺序"}
            aria-pressed={reordering}
            onClick={() => setReordering((v) => !v)}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 7h9M4 12h6M4 17h9" />
              <path d="M17.5 6v12M14.5 9l3-3 3 3M14.5 15l3 3 3-3" />
            </svg>
          </button>
        </span>
      </div>

      {coverMenu ? (
        <CtxMenu
          {...coverMenu}
          items={[
            { key: "change", label: "换封面" },
            { key: "search", label: "搜封面" },
            { key: "remove", label: "移除", danger: true, disabled: !b.cover }
          ]}
          onPick={(key) => {
            if (key === "change") void Promise.resolve(flush()).then((ok) => { if (ok) setCoverPickerOpen(true); });
            if (key === "search") void Promise.resolve(flush()).then((ok) => { if (ok) setCoverSearchTarget({ defaultQuery: defaultCoverSearchQuery(b) }); });
            if (key === "remove") setAskCover(true);
          }}
          onClose={() => setCoverMenu(null)}
        />
      ) : null}

      {editingTag && canManageLibrary ? (
        <CategoryTagDialog
          tag={editingTag}
          onClose={() => setEditingTag(null)}
          onSaved={() => {
            void api.getBook(b.id).then((d) => { if (d) onPatched(d.book); });
            onSaved();
          }}
        />
      ) : null}

      {coverPickerOpen ? (
        <CoverPickerDialog
          book={b}
          onClose={() => setCoverPickerOpen(false)}
          onChanged={async () => {
            const d = await api.getBook(b.id);
            if (d) onPatched(d.book);
            onSaved();
          }}
          onOpenSearch={(target) => {
            setCoverPickerOpen(false);
            setCoverSearchTarget(target
              ? { editionId: target.editionId, editionName: target.editionName, defaultQuery: target.defaultQuery }
              : { defaultQuery: defaultCoverSearchQuery(b) });
          }}
          onRequestRemoveDefault={() => {
            setCoverPickerOpen(false);
            setAskCover(true);
          }}
        />
      ) : null}

      {coverSearchTarget ? (
        <CoverSearch
          canBackfill={canManageLibrary}
          bookId={b.id}
          bookTitle={b.title}
          bookAuthors={b.authors || []}
          defaultQuery={coverSearchTarget.defaultQuery}
          targetEditionId={coverSearchTarget.editionId}
          targetEditionName={coverSearchTarget.editionName}
          onClose={() => setCoverSearchTarget(null)}
          onApplied={(r) => {
            setCoverSearchTarget(null);
            void api.getBook(b.id).then((d) => {
              if (d) onPatched(d.book);
            });
            onSaved();
            const extra = r.filled && r.filled.length ? "，补了" + r.filled.join("、") : "";
            flash("封面已换上" + extra);
          }}
        />
      ) : null}

      {askCover ? (
        <Confirm
          text="移除这张封面？封面图片会一起删掉。"
          okText="移除"
          onOk={clearCover}
          onCancel={() => setAskCover(false)}
        />
      ) : null}

      {b.cover && coverOpen ? (
        <CoverViewer src={coverUrl(b.cover, b.coverV)} title={b.title} onClose={() => setCoverOpen(false)} />
      ) : null}

      {aiOpen && canMaintain && !offline ? (
        <AiWorkbenchModal
          open={aiOpen}
          initialMode="single"
          purpose="existing"
          initialDraft={{
            title: b.title,
            subtitle: b.subtitle,
            originalTitle: b.originalTitle,
            originalSubtitle: b.originalSubtitle,
            authors: b.authors,
            authorOriginals: b.authorOriginals,
            country: b.country,
            mediaType: b.mediaType === "漫画" ? "漫画" : "小说",
            seriesName: b.seriesName,
            seriesOriginal: b.seriesOriginal,
            seriesIndex: b.seriesIndex,
            publishDate: b.publishDate,
            firstEditionPublisher: b.firstEditionPublisher,
            firstEditionIsbn: b.firstEditionIsbn,
            editions: b.editions,
            states: b.states,
            categories: b.categories
          }}
          fields={fields}
          cats={cats}
          canCreateCategory={canManageLibrary}
          onClose={() => setAiOpen(false)}
          onCategoriesCreated={onSaved}
          onApplyDraft={(patch) => {
            const { newCategories: _nc, seriesId: _sid, ...bookPatch } = patch;
            const cleaned = Object.fromEntries(
              Object.entries(bookPatch).filter(([, v]) => v !== undefined)
            ) as BookPatch;
            if (Object.keys(cleaned).length) {
              stage(cleaned);
              flash("AI 补缺已填入草稿，关闭详情栏时保存");
            }
          }}
        />
      ) : null}
    </div>
  );
}

function SeriesNameField({
  book,
  original,
  onPatched,
  onSaved,
  flash,
  stage,
  flush
}: {
  book: BookRow;
  original: BookRow;
  onPatched: (b: BookRow) => void;
  onSaved: () => void;
  flash: (t: string) => void;
  stage: (patch: BookPatch, expected: BookRow) => void;
  flush: () => boolean | Promise<boolean>;
}) {
  const cur = book.seriesOriginal || "";
  const [draft, setDraft] = useState(cur);
  const [bound, setBound] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const expected = useRef(original);

  /* 换书、或者改完重取回来，输入框跟着库里的值走 */
  useEffect(() => {
    if (document.activeElement === nameInput.current) return;
    setDraft(cur);
    setErr("");
  }, [cur, book.id]);

  const save = async () => {
    const v = draft.trim();
    if (saving.current || v === cur) return;
    if (bound && !v) {
      setErr("系列原名不能为空");
      return;
    }
    const sid = book.seriesId;
    if (!sid) return;
    if (!bound) { stage({ seriesOriginal: v || null }, expected.current); return; }
    saving.current = true;
    setBusy(true);
    try {
      if (!await flush()) return;
      const result = await api.seriesUpdate(sid, { name: v, sourceBookId: book.id });
      if (!result.ok) {
        setErr(result.msg || "修改系列原名失败");
        return;
      }
      const next = (await api.getBook(book.id))?.book;
      if (!next) {
        setErr("保存系列原名失败");
        return;
      }
      setDraft(next.seriesOriginal);
      onPatched(next);
      onSaved();
      setErr("");
      flash(result.msg || "系列原名已保存");
    } catch (error) {
      setErr(error instanceof Error ? error.message : "保存系列原名失败");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="dcol" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) void save();
    }}>
      <div className="drow2">
        <input
          ref={nameInput}
          aria-label="系列原名"
          value={draft}
          disabled={busy}
          onFocus={() => { expected.current = original; }}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(cur);
              setErr("");
            }
          }}
        />
        <label className="chk" onMouseDown={(event) => {
          if (document.activeElement === nameInput.current) event.preventDefault();
        }}>
          <input type="checkbox" checked={bound} disabled={busy} onChange={(event) => setBound(event.target.checked)} />
          <span>绑定系列</span>
        </label>
      </div>
      {err ? <div className="dcol-err" role="alert">{err}</div> : null}
    </div>
  );
}
