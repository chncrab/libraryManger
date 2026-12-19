import { useRef, useState, type PointerEvent } from "react";
import { loadJson, saveJson } from "../store";

const MIN_WIDTH = 36;
const MAX_WIDTH = 1200;
const clampWidth = (width: number) => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));

export function useColumnWidths(storageKey: string) {
  const [widths, setWidths] = useState(() => loadJson<Record<string, number>>(storageKey, {}) || {});
  const current = useRef(widths);

  return {
    widthFor(key: string, fallback: number) {
      const width = widths[key];
      return clampWidth(Number.isFinite(width) ? width : fallback);
    },
    resize(key: string, width: number, save: boolean) {
      const next = { ...current.current, [key]: clampWidth(width) };
      current.current = next;
      setWidths(next);
      if (save) saveJson(storageKey, next);
    }
  };
}

export default function ColumnResizeHandle({ label, width, onResize }: {
  label: string;
  width: number;
  onResize: (width: number, save: boolean) => void;
}) {
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null);

  const cancel = (e: PointerEvent<HTMLElement>) => {
    if (drag.current?.pointer !== e.pointerId) return;
    onResize(drag.current.width, false);
    drag.current = null;
  };

  return (
    <span
      className="col-resize"
      role="separator"
      tabIndex={0}
      aria-label={"调整" + label + "列宽"}
      aria-orientation="vertical"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      aria-valuenow={width}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.preventDefault();
        drag.current = { pointer: e.pointerId, x: e.clientX, width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (start?.pointer === e.pointerId) onResize(start.width + e.clientX - start.x, false);
      }}
      onPointerUp={(e) => {
        const start = drag.current;
        if (start?.pointer !== e.pointerId) return;
        drag.current = null;
        onResize(start.width + e.clientX - start.x, true);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onResize(width + (e.key === "ArrowLeft" ? -10 : 10), true);
      }}
    />
  );
}
