import { useMemo, useRef, useState, type MutableRefObject } from "react";
import type { BookPatch, BookRow, CatNode } from "../../shared/types";
import { categoryTagStyle } from "./CategoryTagDialog";
import { stablePaletteIndex } from "./appearanceAlgorithms.mjs";
import { normalizeFieldOrder } from "./useFieldOrder";
import { normalizeOwnershipStates, SHIPPING_STATE } from "../../shared/ownershipStates";
import { SHIPPING_TRUCK_PATH } from "./stateColors";

const inventory = [
  ["无", "#666a70", "#ecebed", "M19 5a10 10 0 1 0 0 14A10 10 0 0 0 19 5zM5 19 19 5"],
  ["预定中", "#816622", "#faf0cd", "M6 3v4m10-4v4M3 8h17M19 11V6H3v13h8m9 1a4 4 0 1 1 0-6 4 4 0 0 1 0 6Zm-3-5v2l1 1"],
  ["购物车", "#994c20", "#fbe7d5", "M2 5h3l2.8 10h10.6l2.1-7H6m3 10a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm8 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z"],
  [SHIPPING_STATE, "#8f394b", "#f6dfe4", SHIPPING_TRUCK_PATH],
  ["电子书", "#346982", "#e1f0fa", "M5 3h14v18H5zm3 4h8m-8 3h8m-8 3h4m-1 5h2"],
  ["实体", "#386447", "#e4eee1", "M4 4h5v16H4zm5 0h5v16H9zm6 2 4-1 4 14-4 1zM5 8h3m2 0h3"],
  ["私印", "#705783", "#efe6f6", "M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7zm10-2h.1"]
] as const;
const main = ["实体", "预定中", "购物车", "无"];

export function InventoryRail({ book, editable, onChange }: {
  book: BookRow; editable: boolean; onChange: (states: string[]) => void;
}) {
  const shipping = book.states.includes(SHIPPING_STATE);
  const selected = book.states.find(s => main.includes(s)) ?? (shipping ? undefined : "无");
  return <div className="catalog-inventory" role="group" aria-label="库存状态">
    {inventory.map(([key, ink, fill, path]) => {
      const label = key === "实体" ? "实体书" : key;
      const active = main.includes(key) ? selected === key : book.states.includes(key);
      return <button key={key} type="button" title={label} aria-label={label} aria-pressed={active} disabled={!editable}
        style={{ "--stock-ink": ink, "--stock-fill": fill } as React.CSSProperties} onClick={() => {
          if (!main.includes(key)) {
            onChange(normalizeOwnershipStates(active ? book.states.filter(s => s !== key) : [...book.states, key]));
          } else {
            const retained = book.states.filter(s => !main.includes(s));
            if (!active || !shipping) retained.push(active ? "无" : key);
            onChange(normalizeOwnershipStates(retained));
          }
        }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg></button>;
    })}
  </div>;
}

type CreatedTag = NonNullable<NonNullable<BookPatch["catalogTags"]>["create"]>[number];
const colors = ["#96553f", "#416d84", "#547341", "#855c99", "#897038", "#936079", "#39746d", "#5e6792"];

export function DetailCategories({ names, cats, created, removing, editable, canCreate, onAdd, onRemove, tagOrder, onMoveTag, dragKind, adding, onAddingChange }: {
  names: string[];
  cats: CatNode[];
  created: CreatedTag[];
  removing: Set<string>;
  editable: boolean;
  canCreate: boolean;
  onAdd: (name: string, create?: CreatedTag) => void;
  onRemove: (name: string) => void;
  tagOrder?: string[];
  onMoveTag?: (orderedKeys: string[], from: string, to: string) => void;
  dragKind?: MutableRefObject<"section" | "field" | "tag" | null>;
  adding: boolean;
  onAddingChange: (next: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [parent, setParent] = useState<number>();
  const dragTag = useRef<string | null>(null);
  const [overTag, setOverTag] = useState<string | null>(null);
  const roots = useMemo(() => cats.filter(cat => cat.parentId == null &&
    (["地区", "题材", "细分题材"].includes(cat.name) || cats.some(child => child.parentId === cat.id))), [cats]);
  const parentId = parent ?? roots.find(cat => cat.name === "细分题材")?.id ?? roots.at(-1)?.id ?? null;
  const name = query.trim().normalize("NFC");
  const same = (value: string) => value.normalize("NFC").toLocaleLowerCase();
  const pool = useMemo(() => cats.filter(cat => !roots.some(root => root.id === cat.id)), [cats, roots]);
  const options = pool.filter(cat => (!parentId || cat.parentId === parentId) &&
    same(cat.name).includes(same(name)) && !names.includes(cat.name)).slice(0, 20);
  const exact = pool.find(cat => same(cat.name) === same(name));
  const byName = (tag: string) => cats.find(cat => cat.name === tag) || created.find(cat => cat.name === tag);
  const heading = (tag: string) => roots.find(cat => cat.id === byName(tag)?.parentId)?.name || "标签";
  const groupSorted = [...names].sort((a, b) => roots.findIndex(c => c.name === heading(a)) - roots.findIndex(c => c.name === heading(b)));
  const ordered = tagOrder?.length ? normalizeFieldOrder(groupSorted, tagOrder) : groupSorted;
  function add(value: string, entry?: CreatedTag) {
    onAdd(value, entry);
    setQuery("");
  }
  return <div className="catalog-tag-list">
    {ordered.map(tag => <div key={tag} data-tag-key={tag}
      className={"catalog-tag-row" + (removing.has(tag) ? " pending" : "") + (overTag === tag ? " detail-over" : "")}
      onDragOver={(event) => {
        if (!dragTag.current || dragTag.current === tag || dragKind?.current !== "tag") return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        setOverTag(tag);
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setOverTag(current => current === tag ? null : current);
      }}
      onDrop={(event) => {
        const source = dragTag.current;
        if (!source || dragKind?.current !== "tag") return;
        event.preventDefault();
        event.stopPropagation();
        onMoveTag?.(ordered, source, tag);
        dragTag.current = null;
        if (dragKind) dragKind.current = null;
        setOverTag(null);
      }}>
      <span className="dim">{heading(tag)}</span>
      <span className="ctl tag-cell">
        <span className="mp-tag catalog-tag-name" style={categoryTagStyle(byName(tag)?.color)}>{tag}</span>
        {editable && <button type="button" className="mini xs catalog-tag-remove" onClick={() => onRemove(tag)}
          aria-label={(removing.has(tag) ? "撤回删除 " : "移除 ") + tag}>{removing.has(tag) ? "撤回删除" : "×"}</button>}
      </span>
      <span className="detail-grip" draggable={!!onMoveTag} role={onMoveTag ? "button" : undefined}
        tabIndex={onMoveTag ? 0 : undefined} aria-label={"调整标签顺序 " + tag}
        title="拖动调整位置。Alt 加上下键排序。"
        onKeyDown={(event) => {
          if (!event.altKey || !onMoveTag) return;
          const dir = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
          if (!dir) return;
          event.preventDefault();
          const target = ordered[ordered.indexOf(tag) + dir];
          if (target) onMoveTag(ordered, tag, target);
        }}
        onDragStart={(event) => {
          dragTag.current = tag;
          if (dragKind) dragKind.current = "tag";
          event.stopPropagation();
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", tag);
        }}
        onDragEnd={() => {
          dragTag.current = null;
          if (dragKind?.current === "tag") dragKind.current = null;
          setOverTag(null);
        }}
      />
    </div>)}
    {removing.size > 0 && <small className="dim">划线的标签将在关闭侧栏时移除。</small>}
    {!ordered.length && !adding && <div className="catalog-empty-note dim">暂无分类或标签</div>}
    {adding && editable && <>
      <form className="catalog-tag-entry" onSubmit={e => {
        e.preventDefault();
        if (!name) return;
        if (exact && !names.includes(exact.name)) add(exact.name);
        else if (!exact && canCreate && !names.some(item => same(item) === same(name))) {
          add(name, { name, parentId, color: colors[stablePaletteIndex(name, colors.length)] });
        }
      }}>
        {roots.length > 0 && <select value={parentId ?? ""} aria-label="分类分组" onChange={e => setParent(Number(e.target.value))}>
          {roots.map(cat => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
        </select>}
        <input value={query} onChange={e => setQuery(e.target.value)} maxLength={80} aria-label="标签名称" placeholder="选择或输入标签" />
        <button type="submit" className="mini xs" disabled={!name || (exact ? names.includes(exact.name) : !canCreate || names.includes(name))}>
          {name && !exact ? "新建并添加" : "添加"}</button>
        <button type="button" className="mini xs" onClick={() => onAddingChange(false)}>收起</button>
      </form>
      <div className="catalog-tag-options">{options.map(cat => <button type="button" key={cat.id} className="mini xs"
        onClick={() => add(cat.name)}>{cat.name}</button>)}</div>
    </>}
  </div>;
}
