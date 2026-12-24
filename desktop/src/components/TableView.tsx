import { cloneElement, useEffect, useRef, useState, type ReactElement, type SetStateAction } from "react";
import type { BookPatch, BookRow, FieldDef, SortSpec } from "../../shared/types";
import { gradeIcon } from "./GridView";
import { FieldCell, valuesOf } from "./FieldRenderer";
import type { PickItem } from "./Pickers";
import { sortKeyForColumn, type ColDef } from "../columns";
import ColumnResizeHandle from "./ColumnResizeHandle";
import { useSheet } from "./useSheet";
import { fitColumn, useFrozenColumns, useSheetLayout } from "./sheetLayout";
import type { BatchItem } from "./SheetPaste";
import type { BookFilterCell } from "../contextBookFilter";
import "./fieldOrder.css";

interface Props {
  viewId: string | number;
  canAdd?: boolean;
  batchSelection?: { ids: string[]; setIds: (update: SetStateAction<string[]>) => void; busy: boolean };
  onBatch: (items: BatchItem[]) => Promise<string[]>;
  rows: BookRow[];
  selected: string[];
  /** 字段定义，表格列、单元格控件都从这里取 */
  fields: FieldDef[];
  /** 分类树，分类字段的多选要用整棵树 */
  cats?: PickItem[];
  /** 被列设置隐藏掉的列 */
  hidden: string[];
  sorts?: SortSpec[];
  onSort?: (key: string) => void;
  onSelect: (id: string, multi?: boolean) => void;
  onCtx: (e: React.MouseEvent, b: BookRow, cell: BookFilterCell) => void;
  onPatch: (id: string, p: BookPatch, expected?: BookRow) => void | Promise<BookRow | null | void>;
  nas?: boolean;
  offline?: boolean;
  canEditField?: (field: FieldDef) => boolean;
  /** 刚新建的书，真正出现在 rows 里后自动进入书名编辑 */
  newBookId?: string;
}

/* 每一格按字段类型出控件，与详情页共用同一套，不再逐列手写 */
export default function TableView({ rows, selected, fields, cats, hidden, sorts, onSort, onSelect, onCtx, onPatch, newBookId, canEditField, nas, offline,
  viewId, canAdd, batchSelection, onBatch }: Props) {
  const { columns, layout, resize, move } = useSheetLayout(viewId, fields.filter(f => f.inTable && !f.deletedAt), hidden);
  const cols = columns.map(({ field, width }) => ({ ...field, width }));
  const fieldByKey = new Map(fields.map((f) => [f.key, f]));
  /* 全表只维护一个活动格：书号 + 字段键 */
  const [active, setActive] = useState<string | null>(null);
  const anchor = useRef<string>();
  const selectionWidth = batchSelection ? 48 : 0;
  useEffect(() => { anchor.current = undefined; }, [!!batchSelection, viewId]);
  function selectRow(e: React.MouseEvent<HTMLInputElement>, book: BookRow, index: number) {
    if (!batchSelection || batchSelection.busy) return;
    const checked = e.currentTarget.checked;
    const from = rows.findIndex(row => row.id === anchor.current);
    const range = e.shiftKey && from >= 0
      ? rows.slice(Math.min(from, index), Math.max(from, index) + 1).map(row => row.id)
      : [book.id];
    anchor.current = book.id;
    batchSelection.setIds(ids => checked ? [...new Set([...ids, ...range])] : ids.filter(id => !range.includes(id)));
  }
  const { table: tableRef, handlers, dialog } = useSheet({
    ids: rows.map(row => row.id), fields: cols, canAdd: !!canAdd, disabled: offline,
    categories: cats?.map(c => c.name) || [], filteredSelection: batchSelection?.ids,
    editable: f => !offline && f.type !== "image" && f.builtin !== 3 && (!canEditField || canEditField(f)),
    text: ({ row, col }) => valuesOf(cols[col], rows[row]).join("、"),
    target: i => ({ id: rows[i]?.id, title: rows[i]?.title || "", book: rows[i] }),
    edit: (id, key) => setActive(id + "|" + key),
    stop: () => setActive(null),
    submit: items => onBatch(items.map(({ target, patch }) => ({ row: target.book, patch })))
  });
  const frozen = useFrozenColumns(tableRef, columns, layout.frozen, selectionWidth);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const noDrag = useRef(false);
  const suppressClick = useRef(false);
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
    <>
    <table
      {...handlers}
      className="table resizable-table"
      ref={tableRef}
      style={{ width: cols.reduce((total, c) => total + c.width, selectionWidth) }}
    >
      <colgroup>{batchSelection && <col style={{ width: selectionWidth }} />}{cols.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
      <thead>
        <tr>
          {batchSelection && <th className="sheet-gutter" scope="col">选择</th>}
          {cols.map((c) => {
            const sortable = !!onSort && c.type !== "longtext" && c.type !== "image";
            const sortKey = sortKeyForColumn(c.key);
            const sortIndex = sortable && sorts ? sorts.findIndex((s) => sortKeyForColumn(s.key) === sortKey) : -1;
            const activeSort = sortIndex >= 0 ? sorts![sortIndex] : undefined;
            return (
            <th
              key={c.key}
              data-col={c.key}
              style={frozen(c.key)}
              aria-sort={sortable ? (sortIndex === 0 && activeSort ? (activeSort.dir === 1 ? "ascending" : "descending") : "none") : undefined}
              onDoubleClick={e => {
                if ((e.target as Element).closest(".col-resize")) resize(c.key, fitColumn(e.currentTarget.closest("table")!, e.currentTarget.cellIndex), true);
              }}
              onClick={(e) => {
                if (!sortable) return;
                if (suppressClick.current || (e.target instanceof Element && e.target.closest(".col-resize"))) {
                  suppressClick.current = false;
                  return;
                }
                onSort!(sortKey);
              }}
              title={sortable
                ? (c.key === "grade" ? "点击按「书评」排序；拖动调整列顺序" : "点击按「" + c.label + "」排序；拖动调整列顺序")
                : (c.key === "grade" ? "点图标进详情" : undefined)}
              draggable
              className={[
                sortable ? "col-sortable" : "",
                activeSort ? (sortIndex === 0 ? "col-sorted col-sorted-primary" : "col-sorted") : "",
                dragging === c.key ? "col-dragging" : "",
                over === c.key && dragging !== c.key ? "col-over" : ""
              ].filter(Boolean).join(" ") || undefined}
              onPointerDown={(e) => {
                /* 从列宽手柄按下时不发起整列拖动 */
                noDrag.current = e.target instanceof Element && !!e.target.closest(".col-resize");
                suppressClick.current = noDrag.current;
              }}
              onPointerUp={() => { noDrag.current = false; }}
              onDragStart={(e) => {
                if (noDrag.current) {
                  e.preventDefault();
                  return;
                }
                suppressClick.current = true;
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
                window.setTimeout(() => { suppressClick.current = false; }, 0);
              }}
            >
              <span className="th-label">{c.label}</span>
              {activeSort ? (
                <span className="col-sort-ind" aria-hidden="true">
                  {activeSort.dir === 1 ? "↑" : "↓"}
                </span>
              ) : null}
              <ColumnResizeHandle label={c.label} width={c.width} onResize={(width, save) => resize(c.key, width, save)} />
            </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map((b, index) => (
          <tr
            key={b.id}
            data-book-id={b.id}
            className={(batchSelection?.ids ?? selected).includes(b.id) ? "on" : ""}
            onContextMenu={(e) => {
              const target = e.target instanceof Element ? e.target : null;
              const cell = target?.closest<HTMLElement>("td[data-field-cell][data-col]");
              const tag = target?.closest<HTMLElement>("[data-filter-value]");
              onCtx(e, b, { field: cell?.dataset.col, value: tag?.dataset.filterValue });
            }}
          >
            {batchSelection && <td className="sheet-gutter">
              <input type="checkbox" aria-label={"选择 " + b.title} checked={batchSelection.ids.includes(b.id)}
                disabled={batchSelection.busy} onChange={() => {}} onClick={e => selectRow(e, b, index)} />
            </td>}
            {cols.map((c, col) => {
              /* 每格补上列名，测试与脚本按列名取格子，不靠第几个孩子 */
              const el = cell(c, b) as ReactElement;
              return cloneElement(el, { key: c.key, "data-col": c.key, "data-sheet": col, tabIndex: -1, style: frozen(c.key) });
            })}
          </tr>
        ))}
      </tbody>
    </table>
    {dialog}
    </>
  );
}
