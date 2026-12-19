import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import api from "../api";
import { categoryTagStyle } from "./CategoryTagDialog";

export interface PickItem {
  id: number | string;
  name: string;
  parentId: number | null;
  color?: string;
}

/** 点开面板，点面板以外的地方收起 */
function usePopover(auto = false, onDismiss?: () => void, portal = false) {
  const [open, setOpen] = useState(auto);
  const [popStyle, setPopStyle] = useState<CSSProperties | undefined>(undefined);
  const box = useRef<HTMLDivElement | null>(null);
  const pop = useRef<HTMLDivElement | null>(null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (box.current?.contains(target) || pop.current?.contains(target)) return;
      setOpen(false);
      dismiss.current?.();
    };
    window.addEventListener("mousedown", away);
    return () => window.removeEventListener("mousedown", away);
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !portal) {
      setPopStyle(undefined);
      return;
    }
    const update = () => {
      const el = box.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const below = Math.max(0, window.innerHeight - rect.bottom - 12);
      const above = Math.max(0, rect.top - 12);
      const openUp = below < 220 && above > below;
      const maxHeight = Math.max(120, Math.min(260, openUp ? above : below));
      const minWidth = Math.max(160, Math.round(rect.width));
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - minWidth - 8));
      setPopStyle(openUp
        ? { left, bottom: Math.max(8, window.innerHeight - rect.top + 4), top: "auto", minWidth, maxHeight }
        : { left, top: rect.bottom + 4, minWidth, maxHeight });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, portal]);
  return { open, setOpen, box, pop, popStyle };
}

function renderPopover(
  portal: boolean,
  pop: RefObject<HTMLDivElement>,
  popStyle: CSSProperties | undefined,
  content: ReactNode
) {
  const node = (
    <div
      ref={pop}
      className={"mp-pop" + (portal ? " mp-pop-portal" : "")}
      style={portal ? popStyle : undefined}
    >
      {content}
    </div>
  );
  return portal ? createPortal(node, document.body) : node;
}

/* 单选下拉。详情页的媒介、电子书，表格里的单元格都用它，外观与多选保持一套 */
export function SinglePick({
  options,
  value,
  onCommit,
  placeholder = "未选择",
  title,
  autoOpen = false,
  onDismiss,
  portal = false
}: {
  options: string[];
  value: string | null;
  onCommit: (v: string) => void;
  placeholder?: string;
  title?: string;
  autoOpen?: boolean;
  onDismiss?: () => void;
  portal?: boolean;
}) {
  const { open, setOpen, box, pop, popStyle } = usePopover(autoOpen, onDismiss, portal);
  return (
    <div className="mp" ref={box}>
      <div className="mp-show" onClick={() => setOpen(!open)} title={title || "点开选择"}>
        {value ? <span className="mp-one">{value}</span> : <span className="dim">{placeholder}</span>}
        <span className="mp-arrow">▾</span>
      </div>
      {open ? renderPopover(portal, pop, popStyle, <>
          {options.map((o) => (
            <div
              key={o}
              className={"mp-o" + (o === value ? " on" : "")}
              onClick={() => {
                setOpen(false);
                if (o !== value) onCommit(o);
              }}
            >
              {o}
            </div>
          ))}
          {options.length === 0 ? <div className="dim">没有可选项</div> : null}
      </>) : null}
    </div>
  );
}

/**
 * 国籍单选。选项来自本库已用过的国籍，每次展开重新取一遍；
 * 已选项之外还能直接输入一个新国家，提交后只改当前这本书。
 */
export function CountryPick({
  value,
  onCommit,
  autoOpen = false,
  onDismiss,
  portal = false
}: {
  value: string | null;
  onCommit: (v: string) => void;
  autoOpen?: boolean;
  onDismiss?: () => void;
  portal?: boolean;
}) {
  const { open, setOpen, box, pop, popStyle } = usePopover(autoOpen, onDismiss, portal);
  const [options, setOptions] = useState<string[]>([]);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    if (!open) {
      setDraft("");
      return;
    }
    let alive = true;
    api
      .bookCountries()
      .then((list) => {
        if (alive) setOptions(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (alive) setOptions([]);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const close = (dismiss = false) => {
    setDraft("");
    setOpen(false);
    if (dismiss) onDismiss?.();
  };

  const pick = (name: string) => {
    close();
    if (name !== (value || "")) onCommit(name);
  };

  const add = () => {
    const name = draft.trim();
    if (!name) return;
    close();
    if (name !== (value || "")) onCommit(name);
  };

  return (
    <div className="mp" ref={box}>
      <div className="mp-show" onClick={() => setOpen(!open)} title="点开选择或输入新国家">
        {value ? <span className="mp-one">{value}</span> : <span className="dim">未选择</span>}
        <span className="mp-arrow">▾</span>
      </div>
      {open ? renderPopover(portal, pop, popStyle, <>
          {value ? (
            <div className="mp-o" role="option" aria-selected={false} onClick={() => pick("")}>
              清空
            </div>
          ) : null}
          <div role="listbox" aria-label="已有国籍">
            {options.map((o) => (
              <div
                key={o}
                className={"mp-o" + (o === value ? " on" : "")}
                role="option"
                aria-selected={o === value}
                onClick={() => pick(o)}
              >
                {o}
              </div>
            ))}
          </div>
          {options.length === 0 ? <div className="dim">还没有国籍</div> : null}
          <div className="cp-add">
            <input
              className="cp-input"
              aria-label="输入新国籍"
              placeholder="输入新国家"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  add();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  close(true);
                }
              }}
            />
            <button type="button" className="mini xs" onClick={add} disabled={!draft.trim()}>
              添加
            </button>
          </div>
      </>) : null}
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
  portal = false
}: {
  all: PickItem[];
  picked: string[];
  onCommit: (names: string[]) => void;
  emptyText?: string;
  autoOpen?: boolean;
  onDismiss?: () => void;
  /** 列表本身都是可选项，不再按父子分组 */
  flat?: boolean;
  portal?: boolean;
}) {
  const { open, setOpen, box, pop, popStyle } = usePopover(autoOpen, onDismiss, portal);
  const roots = all.filter((x) => !x.parentId);
  const kidsOf = (id: number | string) => all.filter((x) => x.parentId === id);
  const toggle = (name: string) => {
    onCommit(picked.includes(name) ? picked.filter((x) => x !== name) : [...picked, name]);
  };

  /* 父分类没出现在列表里的子项，单独兜底一档，不然选不到 */
  const orphan = all.filter((x) => x.parentId && !all.some((p) => p.id === x.parentId));

  /* 候选项用色块标出颜色，行本身留给 hover 和选中态，别被整片纯色盖住 */
  const item = (x: PickItem) => (
    <div key={x.id} data-pick-name={x.name} className={"mp-i" + (picked.includes(x.name) ? " on" : "")} onClick={() => toggle(x.name)}>
      <span className="mp-tag" style={categoryTagStyle(x.color)}>{x.name}</span>
    </div>
  );

  return (
    <div className="mp" ref={box}>
      <div className="mp-show" onClick={() => setOpen(!open)} title="点开选择">
        {picked.length ? (
          picked.map((p) => (
            <span key={p} className="mp-tag" data-pick-name={p} style={categoryTagStyle(all.find((x) => x.name === p)?.color)}>
              {p}
            </span>
          ))
        ) : (
          <span className="dim">{emptyText}</span>
        )}
        <span className="mp-arrow">▾</span>
      </div>
      {open ? renderPopover(portal, pop, popStyle, <>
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
      </>) : null}
    </div>
  );
}
