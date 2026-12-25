import { useEffect, type RefObject } from "react";
import { FIXED_VIEW_ID, type LibraryView } from "../../shared/types";
import type { ReadSubTab } from "../components/ReadingWorkspace";
import type { Page } from "../appCatalogModel";

/**
 * 全局快捷键：
 * - `/` 聚焦搜索框
 * - `Escape` 关闭书库浮层
 * - `Ctrl/Cmd + ,` 打开设置
 * - `Ctrl/Cmd + Shift + L` 切换深浅色
 * - `Ctrl/Cmd + 1/2/3/4` 切到首个书柜/全部/笔记与书评/阅读记录
 */
export function useGlobalShortcuts({
  page,
  views,
  searchRef,
  selectView,
  onEscapeOverlays,
  onOpenSettings,
  onToggleTheme,
  onOpenWriting,
  onOpenRead
}: {
  page: Page;
  views: LibraryView[];
  searchRef: RefObject<HTMLInputElement | null>;
  selectView: (id: string) => void;
  onEscapeOverlays: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
  onOpenWriting: (sub: ReadSubTab) => void;
  onOpenRead: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest("dialog[open], .aiwb-mask")) return;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (e.key === "/" && !typing && searchRef.current) {
        e.preventDefault();
        searchRef.current.focus();
        return;
      }
      if (e.key === "Escape") {
        onEscapeOverlays();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === ",") {
        e.preventDefault();
        onOpenSettings();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "L" || e.key === "l")) {
        e.preventDefault();
        onToggleTheme();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        if (e.key === "1") {
          e.preventDefault();
          const first = views.find((v) => v.layout === "shelf");
          selectView(first ? first.id : FIXED_VIEW_ID);
          return;
        }
        if (e.key === "2") {
          e.preventDefault();
          selectView(FIXED_VIEW_ID);
          return;
        }
        if (e.key === "3") {
          e.preventDefault();
          onOpenWriting("writing");
          return;
        }
        if (e.key === "4") {
          e.preventDefault();
          onOpenRead();
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, views]);
}
