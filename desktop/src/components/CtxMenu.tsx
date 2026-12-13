import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface CtxItem {
  key: string;
  label: string;
  danger?: boolean;
  sep?: boolean;
  disabled?: boolean;
  shortcut?: string;
  children?: CtxItem[];
}

interface Props {
  x: number;
  y: number;
  items: CtxItem[];
  onPick: (key: string) => void;
  onClose: () => void;
  ignoreOutside?: (target: Node) => boolean;
}

/**
 * 右键与下拉菜单：支持一级菜单及单层嵌套子菜单，自动按视口边界回收位置。
 * 点击别处、按 Esc 或滚动列表时收起。
 */
export default function CtxMenu({ x, y, items, onPick, onClose, ignoreOutside }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const subRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x, y });
  const [openSub, setOpenSub] = useState<{ key: string; anchorRect: DOMRect } | null>(null);
  const [subPos, setSubPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8))
    });
  }, [x, y, items]);

  const activeSub = openSub ? items.find((it) => it.key === openSub.key && it.children?.length) : undefined;

  useLayoutEffect(() => {
    if (!openSub || !activeSub?.children?.length || !subRef.current) {
      setSubPos(null);
      return;
    }
    const subRect = subRef.current.getBoundingClientRect();
    const anchor = openSub.anchorRect;
    const fitsRight = anchor.right + 4 + subRect.width <= window.innerWidth - 8;
    const nextX = fitsRight ? anchor.right + 4 : Math.max(8, anchor.left - subRect.width - 4);
    const nextY = Math.max(8, Math.min(anchor.top - 5, window.innerHeight - subRect.height - 8));
    setSubPos({ x: nextX, y: nextY });
  }, [openSub, activeSub]);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || subRef.current?.contains(target) || ignoreOutside?.(target)) return;
      onClose();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    /* 捕获阶段接，免得被列表自己的点击处理先行拦掉 */
    window.addEventListener("mousedown", away, true);
    window.addEventListener("contextmenu", away, true);
    window.addEventListener("keydown", esc);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("mousedown", away, true);
      window.removeEventListener("contextmenu", away, true);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose, ignoreOutside]);

  const pickLeaf = (it: CtxItem) => {
    /* 灰掉的项点下去也要收菜单，否则看着像没反应 */
    if (it.disabled) {
      onClose();
      return;
    }
    onPick(it.key);
    onClose();
  };

  return (
    <>
      <div className="ctx" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu">
        {items.map((it) => {
          if (it.sep && !it.label) return <div key={it.key} className="ctx-sep" role="separator" />;
          const hasSub = !!it.children?.length && !it.disabled;
          const isSubOpen = hasSub && activeSub?.key === it.key;
          return (
            <div key={it.key}>
              {it.sep ? <div className="ctx-sep" role="separator" /> : null}
              <div
                role="menuitem"
                aria-haspopup={hasSub ? "menu" : undefined}
                aria-expanded={hasSub ? isSubOpen : undefined}
                className={
                  "ctx-i" +
                  (it.danger ? " danger" : "") +
                  (it.disabled ? " off" : "") +
                  (isSubOpen ? " sub-open" : "")
                }
                onMouseEnter={(e) => {
                  if (hasSub) {
                    setOpenSub({ key: it.key, anchorRect: e.currentTarget.getBoundingClientRect() });
                  } else {
                    setOpenSub(null);
                  }
                }}
                onClick={(e) => {
                  if (hasSub) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setOpenSub((prev) => (prev?.key === it.key ? null : { key: it.key, anchorRect: rect }));
                    return;
                  }
                  pickLeaf(it);
                }}
              >
                <span>{it.label}</span>
                {hasSub ? <span className="ctx-caret" aria-hidden="true">›</span> : it.shortcut ? <span className="ctx-hint">{it.shortcut}</span> : null}
              </div>
            </div>
          );
        })}
      </div>

      {activeSub?.children?.length ? (
        <div
          className="ctx ctx-sub"
          ref={subRef}
          role="menu"
          style={subPos ? { left: subPos.x, top: subPos.y } : { left: -9999, top: -9999 }}
        >
          {activeSub.children.map((sub) => (
            <div key={sub.key}>
              {sub.sep ? <div className="ctx-sep" role="separator" /> : null}
              {!sub.label && sub.sep ? null : (
                <div
                  role="menuitem"
                  className={"ctx-i" + (sub.danger ? " danger" : "") + (sub.disabled ? " off" : "")}
                  onClick={() => pickLeaf(sub)}
                >
                  <span>{sub.label}</span>
                  {sub.shortcut ? <span className="ctx-hint">{sub.shortcut}</span> : null}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
