import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import api from "../api";
import { setNasDraftDirty } from "../nas/drafts";
import { isReadingDay, localReadingDay } from "../../shared/readingFeatures";
import type { ReadingAttempt, ReadingAttemptInput } from "../../shared/readingFeatures";
import "./readingFeatures.css";

function dateOnTrack(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!match) return 2;
  const year = Number(match[1]);
  const time = Date.UTC(year, Number(match[2]) - 1, Number(match[3]));
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  return Number.isFinite(time) && end > start
    ? Math.min(98, Math.max(2, ((time - start) * 100) / (end - start)))
    : 2;
}

function yearLabel(day: string): string {
  const m = /^(\d{4})/.exec(day);
  return m ? m[1] : "未填";
}

export default function ReadingHistory({ bookId, editable, nas, refresh, open, onToggle, onSaved, beforeWrite, wishDay, onWishChange, embedded, onSummary, stagedRows, onLoadedRows, onStagedStart, onStagedSave, onStagedDelete }: {
  bookId: string;
  editable: boolean;
  nas: boolean;
  refresh?: number;
  open: boolean;
  onToggle: () => void;
  onSaved: () => void;
  beforeWrite: () => boolean | Promise<boolean>;
  wishDay?: string | null;
  onWishChange?: (day: string | null) => void;
  embedded?: boolean;
  onSummary?: (hint: string) => void;
  stagedRows?: ReadingAttempt[];
  onLoadedRows?: (rows: ReadingAttempt[]) => void;
  onStagedStart?: (day: string) => void;
  onStagedSave?: (row: ReadingAttempt, patch: ReadingAttemptInput) => string | void;
  onStagedDelete?: (row: ReadingAttempt) => void;
}) {
  const [rows, setRows] = useState<ReadingAttempt[]>();
  const [editing, setEditing] = useState<ReadingAttempt>();
  const [draft, setDraft] = useState<ReadingAttemptInput>();
  const [editingWish, setEditingWish] = useState<string | null>(null);
  const [wishDraft, setWishDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const draftKey = useRef({});
  const activeRows = stagedRows ?? rows;

  useEffect(() => {
    if (!open && !embedded) return;
    let current = true;
    void api.readingHistory(bookId).then((data) => {
      if (!current) return;
      setRows(data);
      onLoadedRows?.(data);
    }).catch((error) => {
      if (current) setMessage(error?.message || "读取阅读历史失败");
    });
    return () => { current = false; };
  }, [open, embedded, bookId, refresh]);

  const hasWish = !!(wishDay && isReadingDay(wishDay));
  useEffect(() => {
    if (!onSummary) return;
    const hint = activeRows?.length ? `${activeRows.length} 次阅读` : hasWish ? "想读" : "";
    onSummary(hint);
  }, [activeRows, hasWish, onSummary]);

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, [editing, editingWish]);

  useEffect(() => {
    if (!nas || stagedRows) return;
    const key = draftKey.current;
    const changed = !!editing && !!draft &&
      (editing.start !== draft.start || editing.end !== draft.end || editing.rating !== draft.rating);
    setNasDraftDirty(key, changed);
    return () => setNasDraftDirty(key, false);
  }, [nas, stagedRows, draft, editing]);

  function closeEditor() {
    setEditing(undefined);
    setDraft(undefined);
    setEditingWish(null);
    setWishDraft("");
    setConfirmDelete(false);
    setMessage("");
  }

  function edit(row: ReadingAttempt) {
    setEditingWish(null);
    setEditing(row);
    setDraft({ state: row.state, start: row.start, end: row.end, rating: row.rating, note: row.note, revision: row.revision });
    setConfirmDelete(false);
    setMessage("");
  }

  function editWish(day: string) {
    setEditing(undefined);
    setDraft(undefined);
    setEditingWish(day);
    setWishDraft(day);
    setConfirmDelete(false);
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
    if (!editable || busy || confirmDelete) return;
    if (editingWish !== null) {
      if (!isReadingDay(wishDraft)) { setMessage("请输入有效的想读日期"); return; }
      onWishChange?.(wishDraft);
      closeEditor();
      return;
    }
    if (!draft || !editing) return;
    const state = draft.end && draft.end !== editing.end
      ? "completed"
      : !draft.end && editing.end && draft.start
        ? "reading"
        : !draft.end && !draft.start && editing.state === "completed" && draft.rating == null
          ? "unmarked"
          : draft.state;
    const nextPatch = { ...draft, state };
    if (onStagedSave) {
      if (nextPatch.start && !isReadingDay(nextPatch.start)) { setMessage("请输入有效的阅读日期"); return; }
      if (nextPatch.end && !isReadingDay(nextPatch.end)) { setMessage("请输入有效的阅读日期"); return; }
      if (nextPatch.start && nextPatch.end && nextPatch.start > nextPatch.end) { setMessage("读完日期不能早于开始日期"); return; }
      if (nextPatch.rating !== null && (!Number.isFinite(nextPatch.rating) || nextPatch.rating <= 0 || nextPatch.rating > 10)) {
        setMessage("请检查阅读状态、评分或随记");
        return;
      }
      if (state === "reading" && nextPatch.end) { setMessage("在读的记录请清空读完日期"); return; }
      const error = onStagedSave(editing, nextPatch);
      if (error) { setMessage(error); return; }
      closeEditor();
      return;
    }
    void run(() => api.saveReadingEntry(bookId, editing.id, nextPatch), "阅读记录未保存");
  }

  const active = activeRows?.some((row) => row.current && row.state === "reading");
  const reread = activeRows?.some((row) => row.state === "completed" || (row.state !== "reading" && !!row.end));
  const wish: ReadingAttempt | undefined = wishDay && isReadingDay(wishDay) ?
    { id: 0, bookId, current: false, revision: 0, state: "unmarked", start: wishDay, end: wishDay, rating: null, note: "" } : undefined;
  const timeline = [...(activeRows || []), ...(wish ? [wish] : [])].sort((a, b) => {
    const da = a.end || a.start || "9999";
    const db = b.end || b.start || "9999";
    return da.localeCompare(db) || a.id - b.id;
  });
  const canDelete = editable && (!!editing || editingWish !== null);

  const startButton = activeRows && editable && !active ? (
    <button
      type="button"
      className="mini xs"
      disabled={busy}
      onClick={() => {
        if (onStagedStart) onStagedStart(localReadingDay());
        else void run(() => api.startReadingEntry(bookId, localReadingDay()), "未能开始本次阅读");
      }}
    >
      {reread ? "重读" : "阅读"}
    </button>
  ) : null;

  const content = (
    <>
      {open ? (
        <>
          {timeline.length ? (
            <>
              <div className="reading-mini-axis reading-timeline" aria-label="阅读历史时间轴">
                {timeline.map((row) => {
                  const isWish = row.id === 0;
                  const anchorDay = row.end || row.start || "";
                  const hasDate = isReadingDay(anchorDay);
                  const anchorPos = hasDate ? dateOnTrack(anchorDay) : 2;
                  const sameYear = hasDate && isReadingDay(row.start) && isReadingDay(row.end) && row.start.slice(0, 4) === row.end.slice(0, 4);
                  const point = sameYear ? (dateOnTrack(row.start) + Math.max(dateOnTrack(row.start), anchorPos)) / 2 : anchorPos;
                  const when = row.start && row.end && row.start !== row.end
                    ? `${row.start} 至 ${row.end}`
                    : hasDate
                      ? row.state === "reading" && !row.end
                        ? `${anchorDay} 至今`
                        : anchorDay
                      : "日期未填";
                  const score = row.rating == null ? "" : "★ " + row.rating.toFixed(1);
                  const ongoing = row.state === "reading" && row.current && !row.end;
                  const badgeText = isWish
                    ? "想读"
                    : score || (!hasDate ? "未填日期" : row.state === "reading" ? "在读" : row.state === "completed" ? "已读" : "未读完");
                  const label = [editable ? "编辑阅读记录" : "查看阅读记录", when, score].filter(Boolean).join(" · ");

                  return (
                    <div className="reading-time-row" key={row.id}>
                      <span className="reading-time-year">{yearLabel(anchorDay)}</span>
                      <div className="reading-axis-track">
                        {isWish ? <span className="reading-wish-tick" style={{ left: `${point}%` }} aria-hidden="true" /> : null}
                        <button
                          type="button"
                          className={"reading-axis-mark" + (hasDate ? "" : " undated") + (ongoing ? " ongoing" : "")}
                          data-state={isWish ? "wish" : row.state}
                          aria-label={isWish ? "编辑想读时间 " + wishDay : label}
                          title={isWish ? `想读 · ${wishDay}` : [when, score].filter(Boolean).join(" · ")}
                          disabled={busy}
                          onClick={() => (isWish ? editWish(wishDay || "") : edit(row))}
                          style={{ "--reading-point": `${point}%` } as CSSProperties}
                        >
                          <span className="reading-axis-score">{badgeText}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {startButton ? <div className="reading-history-actions">{startButton}</div> : null}
            </>
          ) : activeRows ? (
            <div className="reading-history-empty">
              <span className="dim">暂无阅读记录</span>
              {startButton}
            </div>
          ) : null}
          {!draft && editingWish === null && message ? <p role="status">{message}</p> : !activeRows ? <p className="dim">正在读取阅读历史…</p> : null}
        </>
      ) : null}
      {(draft && editing) || editingWish !== null ? (
        <dialog
          ref={dialog}
          className="reading-dialog reading-entry-dialog"
          aria-labelledby="reading-entry-title"
          onCancel={(event) => { event.preventDefault(); if (!busy) closeEditor(); }}
        >
          <header className="reading-feature-head">
            <h3 id="reading-entry-title">
              {editingWish !== null ? (editable ? "编辑想读记录" : "想读记录") : (editable ? "编辑阅读记录" : "阅读记录")}
            </h3>
            <button type="button" className="xbtn" aria-label="关闭" disabled={busy} onClick={closeEditor}>×</button>
          </header>
          <form onSubmit={save} className="reading-dialog-body reading-form">
            {editingWish !== null ? (
              <fieldset disabled={busy || !editable || confirmDelete}>
                <label>想读日期<input type="date" value={isReadingDay(wishDraft) ? wishDraft : ""}
                  onChange={(event) => setWishDraft(event.target.value)} /></label>
              </fieldset>
            ) : draft ? (
              <fieldset disabled={busy || !editable || confirmDelete}>
                <label>开始日期<input type="date" value={isReadingDay(draft.start) ? draft.start : ""}
                  onChange={(event) => setDraft({ ...draft, start: event.target.value })} /></label>
                <label>结束日期<input type="date" value={isReadingDay(draft.end) ? draft.end : ""}
                  onChange={(event) => setDraft({ ...draft, end: event.target.value })} /></label>
                <label>评分<input type="number" min="0.1" max="10" step="0.1" value={draft.rating ?? ""}
                  onChange={(event) => setDraft({ ...draft, rating: event.target.value ? Number(event.target.value) : null })} /></label>
              </fieldset>
            ) : null}
            {message ? <p role="status">{message}</p> : null}
            {confirmDelete ? (
              <p>{editingWish !== null ? "删除该想读记录？"
                : activeRows && activeRows.length <= 1 ? "删除该阅读记录？删除后当前阅读状态与评分将清空。"
                : editing && !activeRows?.some((row) => row.id < editing.id) ? "删除这条阅读记录？其他阅读记录会保留。"
                : "删除这次重读记录？其他阅读记录会保留。"}</p>
            ) : null}
            <div className="reading-feature-actions">
              {confirmDelete ? (
                <>
                  <button type="button" className="mini danger" disabled={busy} onClick={() => {
                    if (editingWish !== null) {
                      onWishChange?.(null);
                      closeEditor();
                      return;
                    }
                    if (!editing) return;
                    if (onStagedDelete) {
                      onStagedDelete(editing);
                      closeEditor();
                      return;
                    }
                    void run(() => api.deleteReadingReread(bookId, editing.id, editing.revision), "阅读记录未删除");
                  }}>确认删除</button>
                  <button type="button" className="mini" disabled={busy} onClick={() => setConfirmDelete(false)}>返回编辑</button>
                </>
              ) : (
                <>
                  {canDelete ? <button type="button" className="mini danger" disabled={busy} onClick={() => setConfirmDelete(true)}>删除该记录</button> : null}
                  <button type="button" className="mini" disabled={busy} onClick={closeEditor}>{editable ? "取消" : "关闭"}</button>
                  {editable ? <button type="submit" className="mini primary" disabled={busy}>保存</button> : null}
                </>
              )}
            </div>
          </form>
        </dialog>
      ) : null}
    </>
  );

  if (embedded) return content;

  return (
    <section className="reading-feature reading-history">
      <h4>
        <button type="button" className="reading-disclosure" aria-expanded={open} onClick={onToggle}>
          阅读历史<span className="reading-arrow" aria-hidden="true" />
        </button>
      </h4>
      {content}
    </section>
  );
}
