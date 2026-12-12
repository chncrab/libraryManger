import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import api, { coverUrl } from "../api";
import type { BookPatch, BookRow, CatNode, FieldDef } from "../../shared/types";
import { gradeIcon } from "./GridView";
import { FieldCell, FieldEditor, patchOf, valuesOf } from "./FieldRenderer";
import CoverSearch from "./CoverSearch";
import CoverViewer from "./CoverViewer";
import Confirm from "./Confirm";
import CategoryTagDialog from "./CategoryTagDialog";
import CtxMenu from "./CtxMenu";
import { useFieldOrder } from "./useFieldOrder";
import ReadingHistory from "./ReadingHistory";
import AuthorWorks from "./AuthorWorks";
import { setNasDraftDirty } from "../nas/drafts";
import "./fieldOrder.css";

export interface DetailReturnView {
  author: string;
  scrollTop: number;
  historyOpen: boolean;
}

interface Props {
  id: string | null;
  flushRef: MutableRefObject<(() => boolean | Promise<boolean>) | undefined>;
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
  onBack?: () => void;
  returnView?: DetailReturnView;
  refresh?: number;
  saveNasBook?: (book: BookRow, patch: BookPatch) => Promise<BookRow | null>;
}

interface Loaded {
  book: BookRow;
  review: { md: string; grade: string; happenedAt: string } | null;
  wishDay?: string | null;
}

/* 详情是右侧抽屉，点外侧遮罩或按 Esc 收起，和 demo 一致；字段全部可直接改，改完自动落库 */
export default function DetailPanel({ id, fields, cats, flushRef, onClose, onSaved, canMaintain = true, canManageLibrary = true,
  canEditField, offline, refresh, saveNasBook, readingFeatures, canRecordReading, onPickAuthorBook, onBack, returnView }: Props) {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState("");
  /* 大图开着的时候，Esc 先收大图，别把整个抽屉一起收掉 */
  const [coverOpen, setCoverOpen] = useState(false);
  const [revTick, setRevTick] = useState(0);

  useEffect(() => {
    setCoverOpen(false);
  }, [id]);

  useEffect(() => api.onReviewsChanged(() => setRevTick((t) => t + 1)), []);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setLoadError("");
    api.getBook(id).then((d) => {
      if (!alive) return;
      setData(d);
      if (!d) setLoadError("这本书已不在书库中");
    }).catch((error) => {
      if (!alive) return;
      setData((previous) => previous?.book.id === id ? previous : null);
      setLoadError(error?.message?.includes("缓存") ? "此书目详情尚无可用缓存，联网后可查看" : "暂时无法读取书目详情");
    });
    return () => {
      alive = false;
    };
  }, [id, revTick, refresh]);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      /* 正在输入框里按 Esc 是取消输入，不该把抽屉关掉 */
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("dialog[open]"))) return;
      if (e.key === "Escape" && !coverOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, onClose, coverOpen]);

  const matchingData = data?.book.id === id ? data : null;
  const open = !!id;

  return (
    <>
      <div className={"mask drawer-mask" + (open ? " on" : "")} onClick={onClose} />
      <aside className={"drawer" + (open ? " on" : "")} aria-hidden={!open}>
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
            onBack={onBack}
            returnView={returnView}
            refresh={refresh}
            saveNasBook={saveNasBook}
            onPatched={(nb) => setData((d) => (d?.book.id === nb.id ? { ...d, book: nb } : d))}
          />
        ) : id ? <div className="dwrap">
          <div className="dh">
            <h2>书目详情</h2>
            {onBack ? <button type="button" className="xbtn" onClick={onBack} aria-label="返回">←</button> : null}
            <button type="button" className="xbtn" onClick={onClose} aria-label="关闭">×</button>
          </div>
          <div className="db" role="status">{loadError || "正在读取书目…"}</div>
        </div> : null}
      </aside>
    </>
  );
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
  onBack,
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
  onBack?: Props["onBack"];
  returnView?: DetailReturnView;
  refresh?: number;
  saveNasBook?: Props["saveNasBook"];
}) {
  const buffered = useRef<{ original: BookRow; patch: BookPatch }>();
  const saving = useRef<Promise<boolean>>();
  const [pending, setPending] = useState<BookPatch>();
  const [busy, setBusy] = useState(false);
  const b: BookRow = pending ? {
    ...data.book, ...pending, seriesOriginal: Object.hasOwn(pending, "seriesOriginal") ? pending.seriesOriginal || "" : data.book.seriesOriginal,
    custom: { ...data.book.custom, ...pending.custom }
  } : data.book;
  const [focusedEdit, setFocusedEdit] = useState<string>();
  const [editingTag, setEditingTag] = useState<CatNode | null>(null);
  const [msg, setMsg] = useState("");
  const [finding, setFinding] = useState(false);
  const [askCover, setAskCover] = useState(false);
  const [coverMenu, setCoverMenu] = useState<{ x: number; y: number } | null>(null);
  const dragField = useRef<string | null>(null);
  const [overField, setOverField] = useState<string | null>(null);
  const msgTimer = useRef<number>(0);
  const scrollBody = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(returnView?.historyOpen ?? false);

  const flash = (t: string) => {
    setMsg(t);
    window.clearTimeout(msgTimer.current);
    msgTimer.current = window.setTimeout(() => setMsg(""), 1800);
  };

  const stage = (p: BookPatch, expected = data.book) => {
    if (saving.current) return;
    const old = buffered.current;
    const patch: BookPatch = { ...old?.patch, ...p };
    if (p.custom) patch.custom = { ...old?.patch.custom, ...p.custom };
    if (p.isRead) patch.isReading = false;
    if (p.isReading) patch.isRead = false;
    buffered.current = { original: old?.original ?? expected, patch };
    setPending(patch);
    if (saveNasBook) setNasDraftDirty(buffered, true);
  };

  function flush(): boolean | Promise<boolean> {
    if (saving.current) return saving.current;
    const active = document.activeElement;
    if (active instanceof HTMLElement && scrollBody.current?.contains(active)) active.blur();
    const entry = buffered.current;
    if (!entry) return true;
    setBusy(true);
    saving.current = (async () => {
      try {
        const book = await (saveNasBook ? saveNasBook(entry.original, entry.patch) : api.updateBook(entry.original.id, entry.patch));
        if (!book && !saveNasBook) { flash("保存失败，当前输入已保留"); return false; }
        buffered.current = undefined;
        setPending(undefined);
        if (saveNasBook) setNasDraftDirty(buffered, false);
        if (book) { onPatched(book); if (!saveNasBook) onSaved(); flash("已保存"); }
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
    if (saveNasBook) setNasDraftDirty(buffered, false);
    window.clearTimeout(msgTimer.current);
  }, [!!saveNasBook]);

  const changeCover = async () => {
    if (!await flush()) return;
    const r = await api.pickCover(b.id);
    if (!r.ok) {
      flash(r.msg || "没有更换");
      return;
    }
    const d = await api.getBook(b.id);
    if (d) onPatched(d.book);
    onSaved();
    flash("封面已更换");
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
  const keys = usable.flatMap((field) => field.key === "series"
    ? [field.key, "series-original"] : [field.key]);
  const { order, move } = useFieldOrder("detailFieldOrder", keys);

  const editor = (f: FieldDef) => (
    <FieldEditor
      key={f.key}
      field={f}
      values={valuesOf(f, b)}
      bookId={b.id}
      nasBook={saveNasBook ? data.book : undefined}
      deferred
      pickAll={f.patchKey === "categories" ? cats : undefined}
      onCommit={(v, expected) => stage(patchOf(f, v), expected)}
    />
  );

  const row = (key: string) => {
    const field = byKey.get(key);
    const preserveEditor = offline && focusedEdit === key;
    const body = () => {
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
          if (!dragField.current || dragField.current === key) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setOverField(key);
        }}
        onDragLeave={(event) => {
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setOverField((current) => current === key ? null : current);
        }}
        onDrop={(event) => {
          const source = dragField.current;
          if (!source) return;
          event.preventDefault();
          move(source, key);
          dragField.current = null;
          setOverField(null);
        }}
      >
        <span>{field?.patchKey === "isReading" && field.label === "正在阅读" ? "在读" : field?.label || "系列原名"}</span>
        <span className="ctl" onFocusCapture={(event) => {
          if (event.target instanceof Element && event.target.matches("input, textarea, [contenteditable=true]")) setFocusedEdit(key);
        }} onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocusedEdit((current) => current === key ? undefined : current);
        }}>{body()}</span>
        <span className="detail-grip" draggable aria-hidden="true" title="拖动调整位置"
          onDragStart={(event) => {
            dragField.current = key;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", key);
          }}
          onDragEnd={() => {
            dragField.current = null;
            setOverField(null);
          }}
        />
      </div>
    );
  };

  return (
    <div className="dwrap">
      <div className="dh">
        <h2>
          {gradeIcon(b.reviewGrade)} {b.title}
        </h2>
        <span className="dstat" role="status">{busy ? "正在保存…" : msg || (pending ? "待保存" : "")}</span>
        {onBack ? <button type="button" className="xbtn" onClick={onBack} title="返回上一条书目详情" aria-label="返回">←</button> : null}
        <button className="xbtn" onClick={onClose} title="关闭（Esc）" aria-label="关闭">
          ×
        </button>
      </div>
      <div className="db" ref={scrollBody}>
        <div className="dtop">
          <div className="dcwrap" onContextMenu={!canMaintain ? undefined : (event) => {
            event.preventDefault();
            setCoverMenu({ x: event.clientX, y: event.clientY });
          }}>
            {b.cover ? (
              <img
                className="dc click"
                src={coverUrl(b.cover, b.coverV)}
                alt=""
                title="点击看大图"
                onClick={() => setCoverOpen(true)}
              />
            ) : (
              <div className="dc empty">无封面</div>
            )}
          </div>
        </div>

        <fieldset className="detail-fields" disabled={busy}><div className="kv edit">
          {order.filter((key) => key !== "series-original" || b.seriesId).map(row)}
        </div></fieldset>

        {readingFeatures ? <>
          <ReadingHistory bookId={b.id} editable={!!canRecordReading} nas={!!saveNasBook} refresh={refresh} beforeWrite={flush}
            open={historyOpen} onToggle={() => setHistoryOpen(!historyOpen)} onSaved={() => {
            void api.getBook(b.id).then((row) => { if (row) onPatched(row.book); }).catch(() => undefined);
            onSaved();
          }} />
          {onPickAuthorBook ? <AuthorWorks names={b.authors} currentBook={b.id} initialAuthor={returnView?.author}
            ownershipOptions={usable.find((field) => field.patchKey === "states")?.options}
            refresh={refresh} onPick={(id, author) => onPickAuthorBook(id, { author, historyOpen, scrollTop: scrollBody.current?.scrollTop ?? 0 })}
            onReady={() => {
              if (!returnView || restored.current || !scrollBody.current) return;
              scrollBody.current.scrollTop = returnView.scrollTop;
              restored.current = true;
            }} /> : null}
        </> : null}

        {data.review && data.review.md ? (
          <>
            <h4 className="dsec">书评</h4>
            <div className="review">{data.review.md}</div>
          </>
        ) : null}
      </div>

      {coverMenu ? createPortal(
        <CtxMenu
          {...coverMenu}
          items={[
            { key: "change", label: "换封面" },
            { key: "search", label: "搜封面" },
            { key: "remove", label: "移除", danger: true, disabled: !b.cover }
          ]}
          onPick={(key) => {
            if (key === "change") void changeCover();
            if (key === "search") void Promise.resolve(flush()).then((ok) => { if (ok) setFinding(true); });
            if (key === "remove") setAskCover(true);
          }}
          onClose={() => setCoverMenu(null)}
        />, document.body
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

      {finding ? (
        <CoverSearch
          canBackfill={canManageLibrary}
          bookId={b.id}
          bookTitle={b.title}
          bookAuthors={b.authors || []}
          onClose={() => setFinding(false)}
          onApplied={(r) => {
            setFinding(false);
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
