import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import api from "../api";
import { setNasDraftDirty } from "../nas/drafts";
import { historyAxis, isReadingDay, localReadingDay } from "../../shared/readingFeatures";
import type { ReadingAttempt, ReadingAttemptInput } from "../../shared/readingFeatures";
import "./readingFeatures.css";

export default function ReadingHistory({ bookId, editable, nas, refresh, open, onToggle, onSaved, beforeWrite, wishDay, onWishChange }: {
  bookId: string;
  editable: boolean;
  nas: boolean;
  refresh?: number;
  open: boolean;
  onToggle: () => void;
  onSaved: () => void;
  beforeWrite: () => boolean | Promise<boolean>;
  wishDay?: string | null;
  onWishChange?: (day: string) => void;
}) {
  const [rows, setRows] = useState<ReadingAttempt[]>();
  const [editing, setEditing] = useState<ReadingAttempt>();
  const [draft, setDraft] = useState<ReadingAttemptInput>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [wishEdit, setWishEdit] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const draftKey = useRef({});

  useEffect(() => {
    if (!open) return;
    let current = true;
    void api.readingHistory(bookId).then((data) => { if (current) setRows(data); }).catch((error) => {
      if (current) setMessage(error?.message || "读取阅读历史失败");
    });
    return () => { current = false; };
  }, [open, bookId, refresh]);

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, [editing]);

  useEffect(() => {
    if (!nas) return;
    const key = draftKey.current;
    const changed = !!editing && !!draft &&
      (editing.start !== draft.start || editing.end !== draft.end || editing.rating !== draft.rating);
    setNasDraftDirty(key, changed);
    return () => setNasDraftDirty(key, false);
  }, [nas, draft, editing]);

  function closeEditor() {
    setEditing(undefined);
    setDraft(undefined);
    setConfirmDelete(false);
    setMessage("");
  }

  function edit(row: ReadingAttempt) {
    setEditing(row);
    setDraft({ state: row.state, start: row.start, end: row.end, rating: row.rating, note: row.note, revision: row.revision });
    setMessage("");
  }

  async function run(action: () => ReturnType<typeof api.saveReadingEntry>, failure: string) {
    setBusy(true);
    setMessage("");
    try {
      if (!await beforeWrite()) { setMessage("请先保存书目草稿"); return; }
      const result = await action();
      if (!result.ok) { setMessage(result.msg); return; }
      setRows(result.value);
      closeEditor();
      onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : failure);
    } finally { setBusy(false); }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !editing || !editable || busy || confirmDelete) return;
    const state = draft.end && draft.end !== editing.end ? "completed" : draft.state;
    void run(() => api.saveReadingEntry(bookId, editing.id, { ...draft, state }), "阅读记录未保存");
  }

  const active = rows?.some((row) => row.current && row.state === "reading");
  const reread = rows?.some((row) => row.state === "completed" || (row.state !== "reading" && !!row.end));
  const wish: ReadingAttempt | undefined = wishDay && isReadingDay(wishDay) ?
    { id: 0, bookId, current: false, revision: 0, state: "unmarked", start: wishDay, end: wishDay, rating: null, note: "" } : undefined;
  const timeline = [...(rows || []), ...(wish ? [wish] : [])];
  const axis = open ? historyAxis(timeline, localReadingDay()) : null;
  const marks = new Map(axis?.marks.map((mark) => [mark.row.id, mark]));
  const canDelete = editable && editing && rows?.some((row) => row.id < editing.id);

  return <section className="reading-feature reading-history">
    <h4><button type="button" className="reading-disclosure" aria-expanded={open} onClick={onToggle}>
      阅读历史<span className="reading-arrow" aria-hidden="true" />
    </button></h4>
    {open ? <>
      {timeline.length ? <div className="reading-mini-axis" aria-label="阅读历史时间轴">
        {axis ? <div className="reading-axis-dates"><time dateTime={axis.first}>{axis.first}</time>
          {axis.last !== axis.first ? <time dateTime={axis.last}>{axis.last}</time> : null}
        </div> : null}
        {timeline.sort((a, b) => (marks.get(a.id)?.from || "9999").localeCompare(marks.get(b.id)?.from || "9999") || a.id - b.id).map((row) => {
          const mark = marks.get(row.id);
          const when = mark ? mark.from === mark.to ? mark.from : mark.from + " 至 " + mark.to : "日期未填";
          const score = row.rating == null ? "" : "★ " + row.rating.toFixed(1);
          const label = [editable ? "编辑阅读记录" : "查看阅读记录", when, score].filter(Boolean).join(" · ");
          const isWish = row.id === 0;
          return <div className="reading-axis-track" key={row.id}>
            <button type="button" className={"reading-axis-mark" + (mark ? "" : " undated")} data-state={isWish ? "wish" : row.state}
              aria-label={isWish ? "想读时间 " + wishDay : label} title={isWish ? "想读时间 " + wishDay : label} disabled={busy}
              onClick={() => isWish ? setWishEdit(value => !value) : edit(row)}
              style={{ "--reading-point": mark ? mark.left + mark.width / 2 + "%" : "0%" } as CSSProperties}>
              <span className="reading-axis-score">{isWish ? "想读" : score || (!mark ? "未填日期" : row.state === "reading" ? "在读" : "已读")}</span>
            </button>
            {isWish && wishEdit && editable && onWishChange && <input type="date" aria-label="想读时间"
              className="catalog-wish-date" defaultValue={wishDay || ""} onChange={event => {
                if (isReadingDay(event.target.value)) { onWishChange(event.target.value); setWishEdit(false); }
              }} />}
          </div>;
        })}
      </div> : rows ? <p className="dim">暂无阅读记录</p> : null}
      {rows && editable && !active ? <button type="button" className="mini primary" disabled={busy}
        onClick={() => void run(() => api.startReadingEntry(bookId, localReadingDay()), "未能开始本次阅读")}>
        {reread ? "开始重读" : "开始阅读"}
      </button> : null}
      {!draft && message ? <p role="status">{message}</p> : !rows ? <p className="dim">正在读取阅读历史…</p> : null}
    </> : null}
    {draft && editing ? <dialog ref={dialog} className="reading-dialog reading-entry-dialog" aria-labelledby="reading-entry-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) closeEditor(); }}>
      <header className="reading-feature-head"><h3 id="reading-entry-title">{editable ? "编辑阅读记录" : "阅读记录"}</h3>
        <button type="button" className="xbtn" aria-label="关闭" disabled={busy} onClick={closeEditor}>×</button>
      </header>
      <form onSubmit={save} className="reading-dialog-body reading-form">
        <fieldset disabled={busy || !editable || confirmDelete}>
          <label>开始日期<input type="date" value={isReadingDay(draft.start) ? draft.start : ""}
            onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label>
          <label>结束日期<input type="date" value={isReadingDay(draft.end) ? draft.end : ""}
            onChange={(event) => setDraft({ ...draft, end: event.target.value })} /></label>
          <label>评分<input type="number" min="0.1" max="10" step="0.1" value={draft.rating ?? ""}
            onChange={(event) => setDraft({ ...draft, rating: event.target.value ? Number(event.target.value) : null })} /></label>
        </fieldset>
        {message ? <p role="status">{message}</p> : null}
        {confirmDelete ? <p>删除这次重读记录？其他阅读记录会保留。</p> : null}
        <div className="reading-feature-actions">
          {confirmDelete ? <>
            <button type="button" className="mini danger" disabled={busy} onClick={() =>
              void run(() => api.deleteReadingReread(bookId, editing.id, editing.revision), "重读记录未删除")}>确认删除</button>
            <button type="button" className="mini" disabled={busy} onClick={() => setConfirmDelete(false)}>返回编辑</button>
          </> : <>
            {canDelete ? <button type="button" className="mini danger" disabled={busy} onClick={() => setConfirmDelete(true)}>删除这次重读</button> : null}
            <button type="button" className="mini" disabled={busy} onClick={closeEditor}>{editable ? "取消" : "关闭"}</button>
            {editable ? <button type="submit" className="mini primary" disabled={busy}>保存</button> : null}
          </>}
        </div>
      </form>
    </dialog> : null}
  </section>;
}
