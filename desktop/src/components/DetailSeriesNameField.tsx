import { useEffect, useRef, useState } from "react";
import api from "../api";
import type { BookPatch, BookRow } from "../../shared/types";

export default function SeriesNameField({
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
