import { useRef, useState } from "react";
import type { SortSpec } from "../../shared/types";
import { defaultBookSortDir, sortKeyForColumn } from "../columns";

export const DEFAULT_SORTS: SortSpec[] = [{ key: "title", dir: 1 }];

/* 老配置里可能存着旧键，排序时找不到会被忽略，这里只把形状理正。
   数组原样过滤，空数组也保留：最后一条排序允许删掉 */
export function normalizeSorts(v: unknown): SortSpec[] {
  if (Array.isArray(v)) {
    const out = v.filter((x) => x && typeof x.key === "string" && (x.dir === 1 || x.dir === -1)) as SortSpec[];
    if (out.length) return out;
    /* 空数组是有意的结果（最后一条排序被删掉）；坏条目仍退回默认 */
    return v.length === 0 ? [] : DEFAULT_SORTS;
  }
  if (typeof v === "string" && v) {
    return [{ key: v, dir: v === "rating" || v === "year" || v === "read" ? -1 : 1 }];
  }
  return DEFAULT_SORTS;
}

interface SortBarProps {
  sorts: SortSpec[];
  onChange: (s: SortSpec[]) => void;
  sortables: { key: string; label: string }[];
}

/**
 * 已选排序条件的圆片。左键翻方向，右键删除，拖到别的位置换优先级。
 * 可排序字段由外部传入，自定义字段建出来就能用。
 */
export function SortChips({ sorts, onChange, sortables }: SortBarProps) {
  const [drag, setDrag] = useState<number | null>(null);
  const labelOf = (key: string) =>
    sortables.find((s) => s.key === key || s.key === sortKeyForColumn(key))?.label || key;

  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = sorts.slice();
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    onChange(next);
  };

  return (
    <div className="sortbar">
      {sorts.map((s, i) => (
        <span
          key={s.key}
          className={"chip sort" + (drag === i ? " dragging" : "")}
          draggable
          onDragStart={() => setDrag(i)}
          onDragEnd={() => setDrag(null)}
          onDragOver={(e) => {
            e.preventDefault();
            if (drag !== null && drag !== i) {
              move(drag, i);
              setDrag(i);
            }
          }}
          onClick={() => onChange(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 1 ? -1 : 1 } : x)))}
          onContextMenu={(e) => {
            e.preventDefault();
            onChange(sorts.filter((_, j) => j !== i));
          }}
          title="拖到别处换优先级；左键翻方向，右键删除"
        >
          {labelOf(s.key)} {s.dir === 1 ? "↑" : "↓"}
        </span>
      ))}
    </div>
  );
}

/**
 * 「＋排序」按钮与候选弹层。弹层按按钮位置夹在窗口内，窄窗口也不会跑出去；
 * 关闭时整块卸载，不留下遮罩。
 */
export function SortAdd({
  sorts,
  onChange,
  sortables,
  defaultDir,
  iconOnly
}: SortBarProps & { defaultDir?: (key: string) => 1 | -1; iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);

  const dirOf: (key: string) => 1 | -1 = defaultDir || defaultBookSortDir;
  const labelOf = (key: string) =>
    sortables.find((s) => s.key === key || s.key === sortKeyForColumn(key))?.label || key;

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const r = btn.current?.getBoundingClientRect();
    if (r) {
      const width = iconOnly ? 210 : 180;
      const height = 260;
      const left = Math.max(8, Math.min(iconOnly ? r.right - width : r.left, window.innerWidth - width - 8));
      let top = r.bottom + 6;
      if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6);
      setPos({ left, top });
    }
    setOpen(true);
  };

  const add = (key: string) => {
    if (sorts.some((s) => s.key === key)) return;
    onChange([...sorts, { key, dir: dirOf(key) }]);
    if (!iconOnly) setOpen(false);
  };

  const rest = sortables.filter((s) => !sorts.some((x) => x.key === s.key));

  return (
    <div className="sort-add">
      {iconOnly ? (
        <button
          ref={btn}
          type="button"
          className={"pill-icon-btn" + (sorts.length ? " active" : "") + (open ? " open" : "")}
          onClick={toggle}
          aria-label="排序"
          aria-expanded={open}
          data-tip="排序"
        >
          <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h10M4 12h7M4 17h4M17 5v14M17 19l-3-3M17 19l3-3" />
          </svg>
          {sorts.length > 1 ? <span className="pill-dot" aria-hidden="true" /> : null}
        </button>
      ) : (
        <button ref={btn} className="mini" onClick={toggle} title="再加一个排序条件">
          ＋排序
        </button>
      )}
      {open ? (
        <>
          <div className="sort-mask" onClick={() => setOpen(false)} />
          <div
            className="sort-pop"
            style={{
              position: "fixed",
              left: pos ? pos.left : 8,
              top: pos ? pos.top : 8,
              right: "auto",
              minWidth: iconOnly ? 200 : undefined,
              maxWidth: "calc(100vw - 16px)",
              maxHeight: "55vh",
              overflowY: "auto"
            }}
          >
            {iconOnly ? (
              <>
                <div className="sort-sec-label">当前排序（点方向切换）</div>
                {sorts.length ? sorts.map((s) => (
                  <div key={s.key} className="sort-cur-row">
                    <span>{labelOf(s.key)}</span>
                    <span className="sort-cur-actions">
                      <button
                        type="button"
                        className="sort-mini-btn"
                        onClick={() => onChange(sorts.map((x) => (x.key === s.key ? { ...x, dir: x.dir === 1 ? -1 : 1 } : x)))}
                      >
                        {s.dir === 1 ? "↑ 升序" : "↓ 降序"}
                      </button>
                      <button
                        type="button"
                        className="sort-mini-btn"
                        aria-label={"移除排序 " + labelOf(s.key)}
                        onClick={() => onChange(sorts.filter((x) => x.key !== s.key))}
                      >
                        ×
                      </button>
                    </span>
                  </div>
                )) : <div className="dim sort-empty">暂无排序</div>}
                <div className="sort-sep" />
                <div className="sort-sec-label">添加排序</div>
              </>
            ) : null}
            {rest.map((s) => (
              <div key={s.key} className="sort-item" onClick={() => add(s.key)}>
                <span>{s.label}</span>
                {iconOnly ? <span className="dim">{dirOf(s.key) === 1 ? "↑" : "↓"}</span> : null}
              </div>
            ))}
            {rest.length === 0 ? <div className="dim">都加上了</div> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** 旧调用点继续可用：圆片与加号并排，内部仍是两个可单独摆放的组件 */
export default function SortBar({ sorts, onChange, sortables }: SortBarProps & { compact?: boolean }) {
  return (
    <>
      <SortChips sorts={sorts} onChange={onChange} sortables={sortables} />
      <SortAdd sorts={sorts} onChange={onChange} sortables={sortables} />
    </>
  );
}
