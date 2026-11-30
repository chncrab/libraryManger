import { cloneElement, useEffect, useRef, useState, type ReactElement } from "react";
import type { BookPatch, BookRow, FieldDef } from "../../shared/types";
import { gradeIcon } from "./GridView";
import { FieldCell } from "./FieldRenderer";
import type { PickItem } from "./Pickers";
import { colsFromFields, type ColDef } from "../columns";
import ColumnResizeHandle, { useColumnWidths } from "./ColumnResizeHandle";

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
  onCtx: (e: React.MouseEvent, b: BookRow) => void;
  onPatch: (id: string, p: BookPatch) => void;
}

/* 每一格按字段类型出控件，与详情页共用同一套，不再逐列手写 */
export default function TableView({ rows, selected, fields, cats, hidden, onSelect, onCtx, onPatch }: Props) {
  const { widthFor, resize } = useColumnWidths("bookColumnWidths");
  const cols = colsFromFields(fields, hidden).map((col) => ({ ...col, width: widthFor(col.key, col.width || 100) }));
  const byKey = new Map(fields.map((f) => [f.key, f]));
  /* 全表只维护一个活动格：书号 + 字段键 */
  const [active, setActive] = useState<string | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);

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
    const f = byKey.get(c.key);
    if (!f) return <td />;
    const key = b.id + "|" + c.key;
    return (
      <td
        data-field-cell
        className={[c.key === "title" ? "title" : "", active === key ? "active-cell" : ""].filter(Boolean).join(" ")}
        onClick={() => { if (active !== key) setActive(key); }}
      >
        <FieldCell
          field={f}
          row={b}
          pickAll={f.patchKey === "categories" || f.patchKey === "country" ? cats : undefined}
          editing={active === key}
          onDismiss={() => setActive((k) => (k === key ? null : k))}
          onPatch={onPatch}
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
            onContextMenu={(e) => onCtx(e, b)}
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
