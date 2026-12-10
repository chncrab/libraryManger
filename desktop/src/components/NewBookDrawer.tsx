import { useEffect, useRef, useState } from "react";
import { setNasDraftDirty } from "../nas/drafts";
import type { DraftBookInput } from "../../shared/bookCreation";
import type { BookPatch, CatNode, FieldDef } from "../../shared/types";
import { FieldEditor, patchOf } from "./FieldRenderer";
import BookAiDraft from "./BookAiDraft";

interface Props {
  initial: DraftBookInput;
  fields: FieldDef[];
  cats: CatNode[];
  onSave: (draft: DraftBookInput) => Promise<{ ok: boolean; msg?: string }>;
  onClose: () => void;
  nas?: boolean;
  canCreateCategory?: boolean;
}

function fieldValues(field: FieldDef, draft: DraftBookInput): string[] {
  if (!field.builtin) return draft.custom?.[field.key] || [];
  const value = draft[field.patchKey as keyof BookPatch];
  if (Array.isArray(value)) return value;
  if (typeof value === "boolean") return value ? ["1"] : [];
  if (typeof value === "number" || typeof value === "string") return value === "" ? [] : [String(value)];
  return [];
}

export default function NewBookDrawer({ initial, fields, cats, onSave, onClose, nas, canCreateCategory = true }: Props) {
  const [draft, setDraft] = useState<DraftBookInput>(() => ({ mediaType: "小说", ...initial }));
  const current = useRef(draft);
  const saving = useRef(false);
  const drawer = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!nas) return;
    setNasDraftDirty(current, true);
    return () => setNasDraftDirty(current, false);
  }, [nas]);

  const change = (patch: DraftBookInput) => {
    if (saving.current) return;
    const previous = current.current;
    const next = { ...previous, ...patch };
    if (patch.custom) next.custom = { ...previous.custom, ...patch.custom };
    if (patch.seriesName !== undefined && patch.seriesName !== previous.seriesName) next.seriesId = undefined;
    if (patch.mediaType && patch.mediaType !== previous.mediaType && next.seriesId) {
      next.seriesId = undefined;
      next.seriesName = "";
    }
    if (patch.isRead === true) next.isReading = false;
    else if (patch.isReading === true) next.isRead = false;
    current.current = next;
    setDraft(next);
    setError("");
  };

  const save = async () => {
    if (saving.current) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && drawer.current?.contains(active)) active.blur();
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await onSave(current.current);
      if (!result.ok) setError(result.msg || "保存失败");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const cancel = () => { if (!saving.current) onClose(); };
  const usable = fields.filter((field) => !field.deletedAt && field.builtin !== 3 && field.type !== "image" && field.key !== "title");

  return (
    <>
      <div className="mask drawer-mask on" onClick={cancel} />
      <aside className="drawer on new-book-drawer" ref={drawer} role="dialog" aria-modal="true" aria-label="新增书目"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          cancel();
        }}>
        <div className="dh">
          <h2>新增书目</h2>
          <button className="xbtn" type="button" onClick={cancel} aria-label="关闭" disabled={busy}>×</button>
        </div>
        <div className="db">
          <div className="kv edit">
            <div>
              <span id="new-book-title">书名</span>
              <span className="ctl">
                <input aria-labelledby="new-book-title" aria-label="书名" name="title" autoFocus value={draft.title || ""}
                  onChange={(event) => change({ title: event.target.value })} />
              </span>
            </div>
          </div>
          <BookAiDraft draft={draft} current={() => current.current} cats={cats} canCreateCategory={canCreateCategory} change={change} />
          <div className="kv edit">
            {usable.map((field) => (
              <div key={field.key}>
                <span>{field.label}</span>
                <span className="ctl">
                  {field.patchKey === "publishDate" ? <input aria-label="出版日期" value={draft.publishDate || ""}
                    placeholder="YYYY、YYYY-MM 或 YYYY-MM-DD" onChange={(event) => change({ publishDate: event.target.value })} />
                  : <FieldEditor field={field} values={fieldValues(field, draft)}
                    pickAll={field.patchKey === "categories" ? cats : undefined}
                    onCommit={(values) => change(patchOf(field, values))} />}
                </span>
              </div>
            ))}
          </div>
          {error ? <p className="dcol-err" role="alert">{error}</p> : null}
        </div>
        <div className="cad-foot new-book-actions">
          <button className="mini" type="button" onClick={cancel} disabled={busy}>取消</button>
          <button className="mini primary" type="button" onClick={() => void save()} disabled={busy}>保存</button>
        </div>
      </aside>
    </>
  );
}
