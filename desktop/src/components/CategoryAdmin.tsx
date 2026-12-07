import { useEffect, useRef, useState, type DragEvent } from "react";
import type { CategoryDraftRow } from "../../shared/categoryDraft";
import api from "../api";
import { CATEGORY_PRESET_COLORS, categoryTagStyle } from "./CategoryTagDialog";
import "./CategoryAdmin.css";

interface Props {
  onClose: () => void;
  onChanged: () => void;
}

export default function CategoryAdmin({ onClose, onChanged }: Props) {
  const [expected, setExpected] = useState<CategoryDraftRow[] | null>(null);
  const [rows, setRows] = useState<CategoryDraftRow[]>([]);
  const [editing, setEditing] = useState<{ id: number; previous: string } | null>(null);
  const [colorId, setColorId] = useState<number | null>(null);
  const [dropId, setDropId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nextId = useRef(-1);
  const dragId = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    api.categoryTree().then((list) => {
      if (!active) return;
      const snapshot = list.map(({ id, name, parentId, color }) => ({ id, name, parentId, color: color ?? "" }));
      setExpected(snapshot);
      setRows(snapshot);
    }).catch(() => { if (active) setError("无法读取分类"); });
    return () => { active = false; };
  }, []);

  const kidsOf = (id: number) => rows.filter((entry) => entry.parentId === id);
  const roots = rows.filter((entry) => entry.parentId === null);

  const updateRow = (id: number, patch: Partial<Pick<CategoryDraftRow, "name" | "color">>) => {
    setRows((current) => current.map((entry) => entry.id === id ? { ...entry, ...patch } : entry));
    setError("");
  };

  const add = (parentId: number | null, afterId?: number) => {
    const id = nextId.current--;
    setRows((current) => {
      const i = current.findIndex((entry) => entry.id === afterId);
      const at = i < 0 ? current.length : i + 1;
      return [...current.slice(0, at), { id, name: "", parentId, color: "" }, ...current.slice(at)];
    });
    setEditing({ id, previous: "" });
    setColorId(null);
    setError("");
  };

  const remove = (entry: CategoryDraftRow) => {
    if (kidsOf(entry.id).length) {
      setError("请先移走或删除下属小标签");
      return;
    }
    setRows((current) => current.filter((item) => item.id !== entry.id));
    setColorId(null);
    setError("");
  };

  const dragSource = (target: CategoryDraftRow) => {
    const from = rows.find((entry) => entry.id === dragId.current);
    if (!from || from.id === target.id || busy || editing) return;
    if (from.parentId === null && target.parentId !== null) return;
    return from;
  };

  const drop = (event: DragEvent, target: CategoryDraftRow) => {
    const from = dragSource(target);
    if (!from) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const after = event.clientY >= bounds.top + bounds.height / 2;
    setRows((current) => {
      const next = current.filter((entry) => entry.id !== from.id);
      let index = next.findIndex((entry) => entry.id === target.id);
      if (index < 0) return current;
      let parentId = target.parentId;
      if (from.parentId !== null && target.parentId === null) {
        parentId = target.id;
        index = next.reduce((last, entry, i) => entry.parentId === target.id ? i : last, index) + 1;
      } else if (after) {
        index += 1;
      }
      next.splice(index, 0, { ...from, parentId });
      return next;
    });
    dragId.current = null;
    setDropId(null);
    setError("");
  };

  const save = async () => {
    if (busy || !expected) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.saveCategoryDraft({ expected, rows });
      if (!result.ok) {
        setError(result.msg || "分类保存失败");
        return;
      }
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "分类保存失败");
    } finally {
      setBusy(false);
    }
  };

  const row = (entry: CategoryDraftRow) => {
    const sub = entry.parentId !== null;
    const renamed = editing?.id === entry.id;
    return (
      <div
        key={entry.id}
        className={"cad-r" + (sub ? " sub" : "") + (dropId === entry.id ? " cad-drop" : "")}
        data-category-id={entry.id}
        draggable={!busy && !renamed && colorId !== entry.id}
        onDragStart={(e) => {
          dragId.current = entry.id;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", String(entry.id));
        }}
        onDragOver={(e) => {
          if (!dragSource(entry)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setDropId(entry.id);
        }}
        onDragLeave={(e) => {
          if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
          setDropId((current) => current === entry.id ? null : current);
        }}
        onDrop={(e) => drop(e, entry)}
        onDragEnd={() => { dragId.current = null; setDropId(null); }}
      >
        {renamed ? (
          <input
            className="cad-in"
            aria-label={sub ? "小标签名称" : "大分类名称"}
            autoFocus
            value={entry.name}
            disabled={busy}
            onChange={(e) => updateRow(entry.id, { name: e.target.value })}
            onBlur={() => setEditing(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                e.stopPropagation();
                if (entry.id < 0 && !editing.previous) remove(entry);
                else updateRow(entry.id, { name: editing.previous });
                setEditing(null);
              }
            }}
          />
        ) : (
          <span
            className="cad-n"
            style={categoryTagStyle(entry.color)}
            onDoubleClick={() => { if (!busy) setEditing({ id: entry.id, previous: entry.name }); }}
            onContextMenu={(e) => {
              e.preventDefault();
              if (!busy) setColorId(entry.id === colorId ? null : entry.id);
            }}
          >{entry.name || "未命名"}</span>
        )}
        {colorId === entry.id ? (
          <div className="cad-color">
            <input type="color" aria-label="分类背景色" value={entry.color || "#4e8a52"} disabled={busy}
              onChange={(e) => updateRow(entry.id, { color: e.target.value })} />
            <div className="tag-swatches" role="group" aria-label="推荐配色">
              {CATEGORY_PRESET_COLORS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  className={"tag-swatch" + ((entry.color || "").toLowerCase() === preset.value ? " on" : "")}
                  title={preset.name}
                  aria-label={preset.name}
                  style={{ backgroundColor: preset.value }}
                  disabled={busy}
                  onClick={() => updateRow(entry.id, { color: preset.value })}
                />
              ))}
            </div>
            <button type="button" className="mini" onClick={() => updateRow(entry.id, { color: "" })} disabled={busy || !entry.color}>恢复默认</button>
            <button type="button" className="mini" onClick={() => setColorId(null)}>完成</button>
          </div>
        ) : null}
        <span className="cad-acts">
          <button type="button" className="mini" title={sub ? "新增小标签" : "新增大分类"} disabled={busy} onClick={() => add(entry.parentId, entry.id)}>＋</button>
          <button type="button" className="mini danger" title="删除分类" disabled={busy} onClick={() => remove(entry)}>−</button>
        </span>
      </div>
    );
  };

  return (
    <>
      <div className="mask on" onClick={() => { if (!busy) onClose(); }} />
      <div className="cadmin category-admin" role="dialog" aria-modal="true" aria-label="分类管理">
        <div className="cad-h">
          <h3>分类管理</h3>
          <span className="spacer" />
          <button className="xbtn" onClick={onClose} disabled={busy} aria-label="关闭">×</button>
        </div>
        <div className="cad-body">
          {error ? <div className="cad-msg" role="alert">{error}</div> : null}
          {roots.map((root) => {
            const kids = kidsOf(root.id);
            return (
              <div className="cad-grp" key={root.id}>
                {row(root)}
                {kids.map(row)}
                {!kids.length ? <button className="mini cad-add-first" disabled={busy} onClick={() => add(root.id, root.id)}>＋ 小标签</button> : null}
              </div>
            );
          })}
          {expected && !roots.length ? <button className="mini" disabled={busy} onClick={() => add(null)}>＋ 大分类</button> : null}
        </div>
        <div className="cad-foot">
          <button className="mini" onClick={onClose} disabled={busy}>取消</button>
          <button className="mini primary" onClick={() => void save()} disabled={busy || !expected}>保存</button>
        </div>
      </div>
    </>
  );
}
