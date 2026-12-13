import { useEffect, useRef, useState } from "react";
import { loadJson, saveJson } from "../store";
import type { FieldDef } from "../../shared/types";
import { normalizeFieldOrder } from "./useFieldOrder";

type Layout = { widths: Record<string, number>; order: string[]; frozen: string[]; hidden?: string[] };
type Layouts = Record<string, Layout>;
const key = "sheetLayouts";
export const seriesSheet = "series-completion";

function readLayout(id: string): Layout {
  const saved = loadJson<Layouts>(key, {})[id];
  return {
    widths: saved?.widths || loadJson(id === seriesSheet ? "seriesCompletionColumnWidths" : "bookColumnWidths", {}),
    order: saved?.order || (id === seriesSheet ? [] : loadJson("bookFieldOrder", [])),
    frozen: saved?.frozen || [],
    hidden: saved?.hidden
  };
}

export function useSheetLayout(viewId: string | number, fields: FieldDef[], hidden: string[]) {
  const id = String(viewId);
  const [, repaint] = useState(0);
  const preview = useRef<{ id: string; field: string; width: number }>();
  useEffect(() => {
    const refresh = () => repaint(value => value + 1);
    window.addEventListener("sheet-layout", refresh);
    return () => window.removeEventListener("sheet-layout", refresh);
  }, []);
  const layout = readLayout(id);
  const excluded = layout.hidden ?? hidden;
  const keys = normalizeFieldOrder(fields.map(f => f.key), layout.order);
  const byKey = new Map(fields.map(f => [f.key, f]));
  const sorted = keys.map(k => byKey.get(k)!);
  const columns = sorted.filter(f => !excluded.includes(f.key))
    .sort((a, b) => Number(layout.frozen.includes(b.key)) - Number(layout.frozen.includes(a.key)))
    .map(field => {
      const width = preview.current?.id === id && preview.current.field === field.key
        ? preview.current.width : layout.widths[field.key] || field.width || 120;
      return { field, width: Math.min(1200, Math.max(36, width)) };
    });
  function update(patch: Partial<Layout>) {
    const next = { ...readLayout(id), ...patch };
    saveJson(key, { ...loadJson<Layouts>(key, {}), [id]: next });
    if (id === "all" || id.endsWith(',"all"]')) {
      if (patch.widths) saveJson("bookColumnWidths", patch.widths);
      if (patch.order) saveJson("bookFieldOrder", patch.order);
    }
    window.dispatchEvent(new Event("sheet-layout"));
  }
  function resize(field: string, width: number, save: boolean) {
    width = Math.round(Math.max(36, Math.min(width, 1200)));
    preview.current = save ? undefined : { id, field, width };
    if (save) update({ widths: { ...layout.widths, [field]: width } });
    else repaint(value => value + 1);
  }
  function move(from: string, to: string) {
    const a = keys.indexOf(from);
    const b = keys.indexOf(to);
    if (a < 0 || b < 0 || a === b) return;
    const order = [...keys];
    order.splice(a, 1);
    order.splice(b, 0, from);
    update({ order });
  }
  return { layout, sorted, excluded, columns, move, resize, update };
}

export function useFrozenColumns(table: React.RefObject<HTMLTableElement>, columns: { field: FieldDef; width: number }[], frozen: string[], start: number, visible = true) {
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const viewport = table.current?.parentElement;
    if (!viewport) return;
    const observer = new ResizeObserver(() => setAvailable(viewport.clientWidth));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [table, visible]);
  const offsets = new Map<string, number>();
  let left = start;
  for (const { field, width } of columns) {
    if (!frozen.includes(field.key) || left + width > available - 112) break;
    offsets.set(field.key, left);
    left += width;
  }
  return (field: string) => offsets.has(field) ? { position: "sticky" as const, left: offsets.get(field) } : undefined;
}

export function fitColumn(table: HTMLTableElement, index: number) {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = getComputedStyle(table).font;
  let width = 44;
  for (const row of table.rows) {
    const cell = row.cells[index];
    const text = cell.querySelector("input")?.value || cell.textContent || "";
    width = Math.max(width, context.measureText(text).width + 36);
    if (width > 720) return 720;
  }
  return width;
}
