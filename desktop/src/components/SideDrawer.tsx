import { forwardRef, useEffect, type KeyboardEventHandler, type ReactNode } from "react";

export interface SideDrawerProps {
  open: boolean;
  onClose: () => void;
  /** 固定模式不显示遮罩 */
  pinned?: boolean;
  /** 层级：under-detail 位于详情抽屉（40/41）下方一层（38/39），保证遮罩始终压在自身抽屉之下 */
  layer?: "default" | "under-detail";
  maskClassName?: string;
  drawerClassName?: string;
  role?: string;
  ariaModal?: boolean;
  ariaLabel?: string;
  ariaBusy?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLElement>;
  /** 开启时按 Esc 关闭抽屉（自动避让输入框、打开中的模态 dialog 与上层详情抽屉） */
  closeOnEscape?: boolean;
  children: ReactNode;
}

/**
 * 统一右侧抽屉原语：复用 .mask.drawer-mask 与 .drawer，起点永远为 var(--titlebar-height)，
 * 避免与 Windows 无边框窗口右上角按钮冲突，并统一提供点击遮罩空白处关闭。
 */
const SideDrawer = forwardRef<HTMLElement, SideDrawerProps>(function SideDrawer(
  {
    open,
    onClose,
    pinned = false,
    layer = "default",
    maskClassName,
    drawerClassName,
    role,
    ariaModal,
    ariaLabel,
    ariaBusy,
    onKeyDown,
    closeOnEscape = false,
    children
  },
  ref
) {
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest("[contenteditable=true]"))) return;
      if (document.querySelector("dialog[open], .drawer.catalog-detail.on")) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeOnEscape, onClose]);

  const maskClasses =
    "mask drawer-mask" +
    (maskClassName ? " " + maskClassName : "") +
    (open && !pinned ? " on" : "");
  const drawerClasses =
    "drawer" +
    (drawerClassName ? " " + drawerClassName : "") +
    (open ? " on" : "") +
    (pinned ? " pinned" : "");

  const maskStyle = layer === "under-detail" ? { zIndex: 38 } : undefined;
  const drawerStyle = layer === "under-detail" ? { zIndex: 39 } : undefined;

  return (
    <>
      <div className={maskClasses} style={maskStyle} onClick={onClose} />
      <aside
        ref={ref}
        className={drawerClasses}
        style={drawerStyle}
        role={role}
        aria-modal={ariaModal || undefined}
        aria-hidden={!open}
        aria-label={ariaLabel}
        aria-busy={ariaBusy || undefined}
        onKeyDown={onKeyDown}
      >
        {children}
      </aside>
    </>
  );
});

export default SideDrawer;
