import { useEffect, useRef, type RefObject } from "react";
import { loadJson, saveJson } from "../store";
import "./TableZoom.css";

/** 表格字号下限就是当前的默认字号 */
const TABLE_ZOOM_MIN = 12;
/** 上限压在能看清又不至于把行撑爆的范围内 */
const TABLE_ZOOM_MAX = 22;
const TABLE_ZOOM_VAR = "--table-zoom-size";
const TABLE_ZOOM_KEY = "tableZoomSize";

const clampSize = (size: number) => Math.min(TABLE_ZOOM_MAX, Math.max(TABLE_ZOOM_MIN, Math.round(size)));

function readTableZoom(): number {
  const saved = loadJson<unknown>(TABLE_ZOOM_KEY, TABLE_ZOOM_MIN);
  return typeof saved === "number" && Number.isFinite(saved) ? clampSize(saved) : TABLE_ZOOM_MIN;
}

/**
 * 书库表格的 Ctrl+滚轮缩放。
 * 监听挂在 .scroll 本体上，空白处也能缩放；书架布局不挂，普通滚轮原样放行。
 * 字号只写进 CSS 变量，由 TableZoom.css 作用到表格和就地编辑控件，
 * 列宽、编辑器行为都不动。
 */
export default function useTableZoom(active: boolean, scrollRef: RefObject<HTMLDivElement>, branchKey: string) {
  /* 同一个字号跟着表格走，切页面或重启后仍是上次的大小 */
  const sizeRef = useRef(readTableZoom());

  useEffect(() => {
    const el = scrollRef.current;
    if (!active || !el) return;
    sizeRef.current = readTableZoom();
    el.style.setProperty(TABLE_ZOOM_VAR, sizeRef.current + "px");

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      /* 到上下限也要拦，避免 Electron 把整页放大 */
      event.preventDefault();
      if (!event.deltaY) return;
      const next = clampSize(sizeRef.current + (event.deltaY < 0 ? 1 : -1));
      if (next === sizeRef.current) return;
      sizeRef.current = next;
      saveJson(TABLE_ZOOM_KEY, next);
      el.style.setProperty(TABLE_ZOOM_VAR, next + "px");
    };

    /* 必须显式 nonpassive，React 的 onWheel 拦不住页面缩放 */
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.style.removeProperty(TABLE_ZOOM_VAR);
    };
  }, [active, branchKey, scrollRef]);
}
