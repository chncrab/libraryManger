import { useRef, useState } from "react";
import type { FieldDef } from "../../shared/types";
import { bounds, formatTSV, nextCell, parseTSV, type Point } from "./sheet";
import SheetPaste, { type PastePlan, type SheetTarget } from "./SheetPaste";

interface Options {
  ids: string[];
  fields: FieldDef[];
  editable: PastePlan["editable"];
  text: (p: Point) => string;
  target: (index: number) => Omit<SheetTarget, "values">;
  submit: PastePlan["submit"];
  categories: string[];
  canAdd: boolean;
  edit?: (row: string, col: string) => void;
  stop?: () => void;
  limit?: number;
  disabled?: boolean;
  filteredSelection?: string[];
  existingTitles?: string[];
}

function point(element: EventTarget): Point | undefined {
  const td = element instanceof Element && element.closest<HTMLTableCellElement>("td[data-sheet]");
  if (td) return { row: (td.parentElement as HTMLTableRowElement).sectionRowIndex, col: Number(td.dataset.sheet) };
}

export function useSheet(options: Options) {
  const { ids, fields, editable, text } = options;
  const table = useRef<HTMLTableElement>(null);
  const [plan, setPlan] = useState<PastePlan>();
  const anchor = useRef<Point>();
  const edge = useRef<Point>();
  const dragging = useRef(false);
  const navigationOrder = useRef<string[]>();
  const editStart = useRef("");
  const painted = useRef<HTMLElement[]>([]);
  function cell(p: Point) {
    return table.current?.tBodies[0]?.rows[p.row]?.querySelector<HTMLElement>('td[data-sheet="' + p.col + '"]');
  }
  function clear() {
    for (const td of painted.current) td.removeAttribute("data-selected");
    painted.current = [];
    anchor.current = undefined;
    edge.current = undefined;
  }
  function select(from: Point, to: Point) {
    clear();
    anchor.current = from;
    edge.current = to;
    const r = bounds(from, to);
    for (let row = r.top; row <= r.bottom; row++) {
      for (let col = r.left; col <= r.right; col++) {
        const td = cell({ row, col });
        if (td) {
          td.setAttribute("data-selected", "");
          painted.current.push(td);
        }
      }
    }
  }
  function selection(p: Point) {
    const start = anchor.current && cell(anchor.current);
    const target = cell(p);
    if (!start || !target || !anchor.current || !edge.current ||
        !painted.current.includes(start) || !painted.current.includes(target)) return bounds(p, p);
    return bounds(anchor.current, edge.current);
  }
  function preview(data: string[][], p: Point) {
    if (options.disabled || !data.length) return;
    const width = data.reduce((max, row) => Math.max(max, row.length), 0);
    const cols = fields.slice(p.col, p.col + width);
    const subset = options.filteredSelection;
    const selectedRows = subset && subset.length > 1 && subset.includes(ids[p.row])
      ? ids.map((id, i) => subset.includes(id) ? i : -1).filter(i => i >= p.row) : undefined;
    const error = width > cols.length ? "超出可见列范围，请减少粘贴列数" :
      selectedRows && selectedRows.length < data.length ? "超出已选行范围，请重新选择起点" :
      options.limit && p.row + data.length > options.limit ? "超过最大行数 " + options.limit : undefined;
    const targets = data.map((_, i) => {
      const row = selectedRows ? selectedRows[i] ?? ids.length : p.row + i;
      return { ...options.target(row), values: cols.map((_, k) => ids[row] ? text({ row, col: p.col + k }) : "") };
    });
    const titles = new Set(options.existingTitles || []);
    for (let i = 0; i < ids.length; i++) titles.add(options.target(i).title.trim());
    setPlan({ fields: cols, targets, titles, data, canAdd: options.canAdd, error, start: p.row,
      editable, categories: options.categories, submit: options.submit });
  }
  function navigate(p: Point, edit: boolean) {
    if (!ids[p.row] || !fields[p.col]) return;
    const td = cell(p);
    if (!td) return;
    select(p, p);
    td.focus({ preventScroll: true });
    td.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (edit && editable(fields[p.col])) {
      if (options.edit) options.edit(ids[p.row], fields[p.col].key);
      else td.querySelector<HTMLElement>("input,textarea,.mp-show")?.focus();
    }
  }
  function key(e: React.KeyboardEvent<HTMLTableElement>) {
    if (e.nativeEvent.isComposing || !(e.target instanceof HTMLElement)) return;
    const p = point(e.target);
    if (!p || options.disabled) return;
    const input = e.target.matches("input,textarea");
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (options.stop && (input || e.target.closest(".active-cell"))) {
        options.stop();
        requestAnimationFrame(() => cell(p)?.focus());
      } else if (input) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e.target), "value")?.set;
        setter?.call(e.target, editStart.current);
        e.target.dispatchEvent(new Event("input", { bubbles: true }));
        e.target.blur();
        cell(p)?.focus();
      } else clear();
      return;
    }
    if (e.target.closest(".mp-pop") || (input && e.key === "Enter" && e.target.matches("textarea"))) return;
    if (e.key === "Tab" || e.key === "Enter") {
      // 同一轮连续录入沿用第一格时的行序，保存评分后的重新排序不会重复编辑。
      if (!navigationOrder.current?.includes(ids[p.row])) navigationOrder.current = ids;
      const order = navigationOrder.current;
      const start = { row: order.indexOf(ids[p.row]), col: p.col };
      const next = nextCell(start, order.length, fields.length, e.key, e.shiftKey,
        n => editable(fields[n.col]) && ids.includes(order[n.row]));
      if (next === start && e.key === "Tab") return;
      e.preventDefault();
      e.stopPropagation();
      if (input) e.target.blur();
      options.stop?.();
      navigate({ row: ids.indexOf(order[next.row]), col: next.col }, next !== start);
      return;
    }
    if (input && !(dragging.current && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d")) return;
    if (e.key === "F2") {
      e.preventDefault();
      navigate(p, true);
    } else if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const row = p.row + Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
      const col = p.col + Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
      options.stop?.();
      navigate({ row, col }, false);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
      e.preventDefault();
      const { top, bottom, left, right } = selection(p);
      const values = fields.slice(left, right + 1).map((_, i) => text({ row: top, col: left + i }));
      preview(Array.from({ length: bottom - top }, () => values), { row: top + 1, col: left });
    }
  }

  const handlers: React.TableHTMLAttributes<HTMLTableElement> = {
    onKeyDownCapture: key,
    onFocusCapture(e) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) editStart.current = e.target.value;
    },
    onMouseDownCapture(e) {
      if (e.button !== 0 || (e.target as Element).closest(".mp-pop")) return;
      const p = point(e.target);
      if (!p) return;
      navigationOrder.current = ids;
      dragging.current = false;
      select(p, p);
    },
    onMouseOver(e) {
      if (!(e.buttons & 1) || !anchor.current) return;
      const p = point(e.target);
      if (!p || cell(p) === cell(edge.current!)) return;
      dragging.current = true;
      select(anchor.current, p);
      window.getSelection()?.removeAllRanges();
      cell(p)?.focus({ preventScroll: true });
    },
    onClickCapture(e) {
      if (!dragging.current) return;
      e.stopPropagation();
      dragging.current = false;
    },
    onCopy(e) {
      const p = point(e.target);
      if (!p || ((e.target as Element).matches("input,textarea") && window.getSelection()?.toString())) return;
      const { top, left, right, bottom } = selection(p);
      const data = ids.slice(top, bottom + 1).map((_, i) =>
        fields.slice(left, right + 1).map((_, j) => text({ row: top + i, col: left + j })));
      e.preventDefault();
      e.clipboardData.setData("text/plain", formatTSV(data));
    },
    onPaste(e) {
      const p = point(e.target);
      if (!p || (e.target as Element).closest(".mp-pop")) return;
      const raw = e.clipboardData.getData("text/plain");
      if ((e.target as Element).matches("input,textarea") && !/[\t\r\n]/.test(raw)) return;
      e.preventDefault();
      const { top, left } = selection(p);
      preview(parseTSV(raw), { row: top, col: left });
    }
  };
  return { table, handlers, dialog: plan ? <SheetPaste plan={plan} close={() => setPlan(undefined)} /> : null };
}
