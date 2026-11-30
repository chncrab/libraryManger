import { useEffect, useRef, useState, type CSSProperties } from "react";
import { categoryTagStyle } from "./CategoryTagDialog";

export interface PickItem {
  id: number | string;
  name: string;
  parentId: number | null;
  color?: string;
}

/** 点开面板，点面板以外的地方收起 */
function usePopover(auto = false, onDismiss?: () => void) {
  const [open, setOpen] = useState(auto);
  const box = useRef<HTMLDivElement | null>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) {
        setOpen(false);
        dismiss.current?.();
      }
    };
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
  }, [open]);
  return { open, setOpen, box };
}

/* 单选下拉。详情页的媒介、电子书，表格里的单元格都用它，外观与多选保持一套 */
export function SinglePick({
  options,
  value,
  onCommit,
  placeholder = "未选择",
  title,
  optionStyle,
  emptyOption,
  autoOpen = false,
  onDismiss
}: {
  options: string[];
  value: string | null;
  onCommit: (v: string) => void;
  placeholder?: string;
  title?: string;
  optionStyle?: (value: string) => CSSProperties | undefined;
  emptyOption?: string;
  autoOpen?: boolean;
  onDismiss?: () => void;
}) {
  const { open, setOpen, box } = usePopover(autoOpen, onDismiss);
  return (
    <div className="mp" ref={box}>
      <div className="mp-show" onClick={() => setOpen(!open)} title={title || "点开选择"}>
        {value ? <span className="mp-one" style={optionStyle?.(value)}>{value}</span> : <span className="dim">{placeholder}</span>}
        <span className="mp-arrow">▾</span>
      </div>
      {open ? (
        <div className="mp-pop">
          {options.map((o) => (
            <div
              key={o}
              className={"mp-o" + (o === value ? " on" : "")}
              onClick={() => {
                setOpen(false);
                if (o !== value) onCommit(o);
              }}
            >
              <span style={optionStyle?.(o)}>{o || emptyOption}</span>
            </div>
          ))}
          {options.length === 0 ? <div className="dim">没有可选项</div> : null}
        </div>
      ) : null}
    </div>
  );
}

/* 多选下拉：点一项勾一项。分类按大分类分组列出，大分类只当标题，不参与勾选；
   字段自带的扁平选项（实体书这类）直接把每一项当可勾选条目 */
export function MultiPick({
  all,
  picked,
  onCommit,
  emptyText = "未选择",
  autoOpen = false,
  onDismiss,
  flat = false,
  staged = false
}: {
  all: PickItem[];
  picked: string[];
  onCommit: (names: string[]) => void;
  emptyText?: string;
  autoOpen?: boolean;
  onDismiss?: () => void;
  /** 列表本身都是可选项，不再按父子分组 */
  flat?: boolean;
  /** 先在本面板里攒着，点保存才一次提交；点面板外或再收起就当取消 */
  staged?: boolean;
}) {
  const { open, setOpen, box } = usePopover(autoOpen, onDismiss);
  const [draft, setDraft] = useState(picked);
  useEffect(() => {
    if (!open) setDraft(picked);
  }, [open, picked]);

  const chosen = staged ? draft : picked;
  const roots = all.filter((x) => !x.parentId);
  const kidsOf = (id: number | string) => all.filter((x) => x.parentId === id);
  const toggle = (name: string) => {
    if (staged) {
      setDraft((cur) => (cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name]));
      return;
    }
    onCommit(picked.includes(name) ? picked.filter((x) => x !== name) : [...picked, name]);
  };
  const save = () => {
    setOpen(false);
    onCommit(draft);
  };

  /* 父分类没出现在列表里的子项，单独兜底一档，不然选不到 */
  const orphan = all.filter((x) => x.parentId && !all.some((p) => p.id === x.parentId));

  /* 候选项用色块标出颜色，行本身留给 hover 和选中态，别被整片纯色盖住 */
  const item = (x: PickItem) => (
    <div key={x.id} data-pick-name={x.name} className={"mp-i" + (chosen.includes(x.name) ? " on" : "")} onClick={() => toggle(x.name)}>
      <span className="mp-tag" style={categoryTagStyle(x.color)}>{x.name}</span>
    </div>
  );

  return (
    <div className="mp" ref={box}>
      <div className="mp-show" onClick={() => setOpen(!open)} title="点开选择">
        {chosen.length ? (
          chosen.map((p) => (
            <span key={p} className="mp-tag" data-pick-name={p} style={categoryTagStyle(all.find((x) => x.name === p)?.color)}>
              {p}
            </span>
          ))
        ) : (
          <span className="dim">{emptyText}</span>
        )}
        <span className="mp-arrow">▾</span>
      </div>
      {open ? (
        <div className="mp-pop">
          {flat
            ? all.map(item)
            : roots.map((r) => (
                <div key={r.id}>
                  <div className="mp-g">{r.name}</div>
                  {kidsOf(r.id).map(item)}
                </div>
              ))}
          {!flat ? orphan.map(item) : null}
          {all.length === 0 ? <div className="dim">{flat ? "还没有选项" : "还没有分类"}</div> : null}
          {staged ? (
            <div style={{ display: "flex", justifyContent: "flex-end", padding: "4px 2px 0" }}>
              <button type="button" className="mini xs" onClick={save}>保存</button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
