import { cloneElement, useEffect, useRef, useState, type ReactElement } from "react";
import type { BookPatch, BookRow, FieldDef } from "../../shared/types";
import { gradeIcon } from "./GridView";
import { FieldCell } from "./FieldRenderer";
import type { PickItem } from "./Pickers";
import { colsFromFields, type ColDef } from "../columns";
import ColumnResizeHandle, { useColumnWidths } from "./ColumnResizeHandle";
import { useFieldOrder } from "./useFieldOrder";
import type { BookFilterCell } from "../contextBookFilter";
import "./fieldOrder.css";

interface Props {
  rows: BookRow[];
  selected: string[];
  /** 字段定义，表格列、单元格控件都从这里取 */
  fields: FieldDef[];
  /** 分类树，分类字段的多选要用整棵树 */
  cats?: PickItem[];
  /** 被列设置隐藏掉的列 */
  hidden: string[];
  onSelect: (id: string, multi?: boolean) => void;
  onCtx: (e: React.MouseEvent, b: BookRow, cell: BookFilterCell) => void;
  onPatch: (id: string, p: BookPatch, expected?: BookRow) => void;
  nas?: boolean;
  offline?: boolean;
  canEditField?: (field: FieldDef) => boolean;
  /** 刚新建的书，真正出现在 rows 里后自动进入书名编辑 */
  newBookId?: string;
}

/* 每一格按字段类型出控件，与详情页共用同一套，不再逐列手写 */
export default function TableView({ rows, selected, fields, cats, hidden, onSelect, onCtx, onPatch, newBookId, canEditField, nas, offline }: Props) {
  const { widthFor, resize } = useColumnWidths("bookColumnWidths");
  /* 顺序存全部可用列（含隐藏列），显示时最后再按 hidden 过滤 */
  const allCols = colsFromFields(fields, []);
  const { order, move } = useFieldOrder("bookFieldOrder", allCols.map((c) => c.key));
  const byKey = new Map(allCols.map((c) => [c.key, c]));
  const cols = order
    .map((key) => byKey.get(key))
    .filter((c): c is ColDef => !!c)
    .filter((c) => !hidden.includes(c.key))
    .map((col) => ({ ...col, width: widthFor(col.key, col.width || 100) }));
  const fieldByKey = new Map(fields.map((f) => [f.key, f]));
  /* 全表只维护一个活动格：书号 + 字段键 */
  const [active, setActive] = useState<string | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const noDrag = useRef(false);
  /* 每个新书 ID 只自动开一次书名编辑 */
  const autoOpened = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!newBookId || autoOpened.current.has(newBookId)) return;
    if (!rows.some((b) => b.id === newBookId)) return;
    autoOpened.current.add(newBookId);
    /* 书名列被隐藏时不强行展示，也不改活动格 */
    if (cols.some((c) => c.key === "title")) setActive(newBookId + "|title");
  }, [newBookId, rows, cols]);

  /* 点编辑框与控件以外的地方（含 .scroll 空白）都收起当前输入 */
  useEffect(() => {
    const clearBlank = (e: Event) => {
      const cell = e.target instanceof Element ? e.target.closest("td[data-field-cell]") : null;
      if (cell && tableRef.current?.contains(cell)) return;
      setActive(null);
    };
    /* 用 click 而非 mousedown：先让输入框失焦提交，再收起 */
    document.addEventListener("click", clearBlank, true);
    return () => document.removeEventListener("click", clearBlank, true);
  }, []);

  const cell = (c: ColDef, b: BookRow) => {
    if (c.key === "grade") {
      return (
        <td
          className="dim iconcell"
          title="点一下打开详情，Shift 或 Ctrl 点击多选"
          onClick={(e) => onSelect(b.id, e.shiftKey || e.ctrlKey || e.metaKey)}
        >
          {gradeIcon(b.reviewGrade)}
        </td>
      );
    }
    const f = fieldByKey.get(c.key);
    if (!f) return <td />;
    const key = b.id + "|" + c.key;
    const readOnly = canEditField ? !canEditField(f) : false;
    return (
      <td
        data-field-cell
        className={[c.key === "title" ? "title" : "", active === key ? "active-cell" : ""].filter(Boolean).join(" ")}
        onClick={readOnly ? (e) => onSelect(b.id, e.shiftKey || e.ctrlKey || e.metaKey) : () => { if (active !== key) setActive(key); }}
      >
        <FieldCell
          field={f}
          row={b}
          pickAll={f.patchKey === "categories" ? cats : undefined}
          editing={active === key}
          readOnly={readOnly && !(offline && active === key)}
          onDismiss={() => setActive((k) => (k === key ? null : k))}
          onPatch={onPatch}
          nas={nas}
        />
      </td>
    );
  };

  return (
    <table
      className="table resizable-table"
      ref={tableRef}
      style={{ width: cols.reduce((total, c) => total + c.width, 0) }}
      onKeyDown={(e) => { if (e.key === "Escape") setActive(null); }}
    >
      <colgroup>{cols.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
      <thead>
        <tr>
          {cols.map((c) => (
            <th
              key={c.key}
              data-col={c.key}
              title={c.key === "grade" ? "点图标进详情" : undefined}
              draggable
              className={[
                dragging === c.key ? "col-dragging" : "",
                over === c.key && dragging !== c.key ? "col-over" : ""
              ].filter(Boolean).join(" ") || undefined}
              onPointerDown={(e) => {
                /* 从列宽手柄按下时不发起整列拖动 */
                noDrag.current = e.target instanceof Element && !!e.target.closest(".col-resize");
              }}
              onPointerUp={() => { noDrag.current = false; }}
              onDragStart={(e) => {
                if (noDrag.current) {
                  e.preventDefault();
                  return;
                }
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", c.key);
                setDragging(c.key);
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== c.key) setOver(c.key);
              }}
              onDragLeave={() => { if (over === c.key) setOver(null); }}
              onDrop={(e) => {
                e.preventDefault();
                const from = e.dataTransfer.getData("text/plain") || dragging;
                if (from && from !== c.key) move(from, c.key);
                setDragging(null);
                setOver(null);
              }}
              onDragEnd={() => {
                noDrag.current = false;
                setDragging(null);
                setOver(null);
              }}
            >
              {c.label}
              <ColumnResizeHandle label={c.label} width={c.width} onResize={(width, save) => resize(c.key, width, save)} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((b) => (
          <tr
            key={b.id}
            data-book-id={b.id}
            className={selected.includes(b.id) ? "on" : ""}
            onContextMenu={(e) => {
              const target = e.target instanceof Element ? e.target : null;
              const cell = target?.closest<HTMLElement>("td[data-field-cell][data-col]");
              const tag = target?.closest<HTMLElement>("[data-filter-value]");
              onCtx(e, b, { field: cell?.dataset.col, value: tag?.dataset.filterValue });
            }}
          >
            {cols.map((c) => {
              /* 每格补上列名，测试与脚本按列名取格子，不靠第几个孩子 */
              const el = cell(c, b) as ReactElement;
              return cloneElement(el, { key: c.key, "data-col": c.key });
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
