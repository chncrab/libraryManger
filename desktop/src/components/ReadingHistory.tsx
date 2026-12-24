import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import api from "../api";
import { setNasDraftDirty } from "../nas/drafts";
import { isReadingDay, localReadingDay } from "../../shared/readingFeatures";
import type { ReadingAttempt, ReadingAttemptInput } from "../../shared/readingFeatures";
import type { NoteReadingRef } from "../../shared/readingNotes";
import "./readingFeatures.css";

function historyDate(row: ReadingAttempt): string {
  if (row.start && row.end && row.start !== row.end) return `${row.start} 至 ${row.end}`;
  if (row.start && row.state === "reading" && !row.end) return `${row.start} 至今`;
  return row.end || row.start || "日期未填";
}

const readingHistoryCache = new Map<string, ReadingAttempt[]>();
function writeHistoryCache(key: string, value: ReadingAttempt[]) {
  if (readingHistoryCache.has(key)) readingHistoryCache.delete(key);
  else if (readingHistoryCache.size >= 128) readingHistoryCache.delete(readingHistoryCache.keys().next().value!);
  readingHistoryCache.set(key, value);
}

export default function ReadingHistory({ bookId, scope = "", editable, nas, refresh, open, onToggle, onSaved, beforeWrite, embedded, onSummary, stagedRows, onLoadedRows, onStagedStart, onStagedSave, onStagedDelete }: {
  bookId: string;
  scope?: string;
  editable: boolean;
  nas: boolean;
  refresh?: number;
  open: boolean;
  onToggle: () => void;
  onSaved: () => void;
  beforeWrite: () => boolean | Promise<boolean>;
  embedded?: boolean;
  onSummary?: (hint: string) => void;
  stagedRows?: ReadingAttempt[];
  onLoadedRows?: (rows: ReadingAttempt[]) => void;
  onStagedStart?: (day: string) => void;
  onStagedSave?: (row: ReadingAttempt, patch: ReadingAttemptInput) => string | void;
  onStagedDelete?: (row: ReadingAttempt) => void;
}) {
  const cacheKey = `${scope}:${bookId}`;
  const [rows, setRows] = useState<ReadingAttempt[] | undefined>(() => readingHistoryCache.get(cacheKey));
  const [editing, setEditing] = useState<ReadingAttempt>();
  const [draft, setDraft] = useState<ReadingAttemptInput>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [linkedNotes, setLinkedNotes] = useState<NoteReadingRef[]>([]);
  const [reassignTo, setReassignTo] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const draftKey = useRef({});
  // 单独给未读书评分时，摘要触发器也会生成一行，不计为一次阅读。
  const activeRows = (stagedRows ?? rows)?.filter(row =>
    row.state !== "unmarked" || row.start || row.end || row.note);

  useEffect(() => {
    if (!open && !embedded) return;
    const cached = readingHistoryCache.get(cacheKey);
    if (cached) {
      setRows((prev) => (prev === cached ? prev : cached));
      onLoadedRows?.(cached);
    }
    let current = true;
    void api.readingHistory(bookId).then((data) => {
      if (!current) return;
      writeHistoryCache(cacheKey, data);
      setRows((prev) => (prev && JSON.stringify(prev) === JSON.stringify(data) ? prev : data));
      onLoadedRows?.(data);
    }).catch((error) => {
      if (current) setMessage(error?.message || "读取阅读历史失败");
    });
    return () => { current = false; };
  }, [open, embedded, bookId, cacheKey, refresh]);

  useEffect(() => {
    onSummary?.(activeRows?.length ? `${activeRows.length} 次阅读` : "");
  }, [activeRows?.length, onSummary]);

  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => { if (node?.open) node.close(); };
  }, [editing]);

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
    setConfirmDelete(false);
    setLinkedNotes([]);
    setReassignTo("");
    setMessage("");
  }

  function edit(row: ReadingAttempt) {
    setEditing(row);
    setDraft({ state: row.state, start: row.start, end: row.end, rating: row.rating, note: row.note, revision: row.revision });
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
      writeHistoryCache(cacheKey, result.value);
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
  const history = [...(activeRows || [])].sort((a, b) =>
    Number(b.current) - Number(a.current) || (b.end || b.start).localeCompare(a.end || a.start) || b.id - a.id);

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
          {history.length ? (
            <>
              <div className="reading-history-list" aria-label="阅读历史">
                {history.map(row => {
                  const when = historyDate(row);
                  const status = row.state === "completed" ? "已读" : row.state === "reading" ? "在读" : "未读完";
                  const score = row.state === "completed" && row.rating != null ? "★ " + row.rating.toFixed(1) : "";
                  return (
                    <button type="button" className="reading-history-row" key={row.id} data-state={row.state}
                      title={editable ? "编辑阅读记录" : "查看阅读记录"} disabled={busy} onClick={() => edit(row)}>
                      <span>{when}</span>
                      <span className="reading-history-score">{score}</span>
                      <span className="dim">{status}</span>
                    </button>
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
          {!draft && message ? <p role="status">{message}</p> : !activeRows ? <p className="dim">正在读取阅读历史…</p> : null}
        </>
      ) : null}
      {draft && editing ? (
        <dialog
          ref={dialog}
          className="reading-dialog reading-entry-dialog"
          aria-labelledby="reading-entry-title"
          onCancel={(event) => { event.preventDefault(); if (!busy) closeEditor(); }}
        >
          <header className="reading-feature-head">
            <h3 id="reading-entry-title">
              {editable ? "编辑阅读记录" : "阅读记录"}
            </h3>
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
            {confirmDelete ? (
              <div className="reading-delete-warn">
                <p>{activeRows && activeRows.length <= 1 ? "删除该阅读记录？删除后当前阅读状态与评分将清空。"
                  : editing && !activeRows?.some((row) => row.id < editing.id) ? "删除这条阅读记录？其他阅读记录会保留。"
                  : "删除这次重读记录？其他阅读记录会保留。"}</p>
                {linkedNotes.length > 0 ? (
                  <div className="reading-note-reassign">
                    <p>有 {linkedNotes.length} 条私人笔记关联到此阅读记录，删除后笔记正文会保留：</p>
                    <label>
                      处理方式
                      <select className="mini" value={reassignTo} onChange={(e) => setReassignTo(e.target.value)}>
                        <option value="">解除关联（保留笔记）</option>
                        {(activeRows || []).filter((r) => editing && r.id !== editing.id).map((r) => (
                          <option key={r.id} value={String(r.id)}>转关联到 {historyDate(r)}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="reading-feature-actions">
              {confirmDelete ? (
                <>
                  <button type="button" className="mini danger" disabled={busy} onClick={() => {
                    if (!editing) return;
                    const proceed = async () => {
                      if (linkedNotes.length > 0) {
                        const target = reassignTo ? Number(reassignTo) : null;
                        await api.notesReassignReading(editing.id, target);
                      }
                      if (onStagedDelete) {
                        onStagedDelete(editing);
                        closeEditor();
                        return;
                      }
                      await run(() => api.deleteReadingReread(bookId, editing.id, editing.revision), "阅读记录未删除");
                    };
                    void proceed();
                  }}>{linkedNotes.length > 0 ? (reassignTo ? "转关联并删除" : "解除关联并删除") : "确认删除"}</button>
                  <button type="button" className="mini" disabled={busy} onClick={() => setConfirmDelete(false)}>返回编辑</button>
                </>
              ) : (
                <>
                  {editable ? <button type="button" className="mini danger" disabled={busy} onClick={() => {
                    if (!editing) return;
                    void api.notesForReading(editing.id).then((res) => {
                      setLinkedNotes(res.notes);
                      setReassignTo("");
                      setConfirmDelete(true);
                    }).catch(() => {
                      setLinkedNotes([]);
                      setConfirmDelete(true);
                    });
                  }}>删除该记录</button> : null}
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
