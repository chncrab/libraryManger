import { useRef, useState } from "react";
import type { SeriesInfo, SortSpec } from "../../shared/types";
import ColumnResizeHandle, { useColumnWidths } from "./ColumnResizeHandle";
import { useFieldOrder } from "./useFieldOrder";
import "./fieldOrder.css";

const COLUMNS = [
  { key: "label", label: "系列名", width: 320 },
  { key: "original", label: "原名", width: 320 },
  { key: "n", label: "册数", width: 84 },
  { key: "read", label: "已读", width: 84 },
  { key: "avg", label: "均分", width: 84 }
];

const SORT_KEY: Record<string, string> = {
  label: "name",
  original: "original",
  n: "n",
  read: "read",
  avg: "rating"
};

/* 数字列按 key 判，不依赖列位置 */
const NUMERIC = new Set(["n", "read", "avg"]);

/** 系列表格：一行一个系列。册数、已读、均分与系列卡一致，点行开系列详情 */
export default function SeriesTable({
  list,
  sorts,
  onSort,
  onOpen
}: {
  list: SeriesInfo[];
  sorts?: SortSpec[];
  onSort?: (key: string) => void;
  onOpen: (s: SeriesInfo) => void;
}) {
  const { widthFor, resize } = useColumnWidths("seriesColumnWidths");
  const { order, move } = useFieldOrder("seriesFieldOrder", COLUMNS.map((c) => c.key));
  const byKey = new Map(COLUMNS.map((c) => [c.key, c]));
  const columns = order
    .map((key) => byKey.get(key))
    .filter((c): c is (typeof COLUMNS)[number] => !!c)
    .map((c) => ({ ...c, width: widthFor(c.key, c.width) }));
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const noDrag = useRef(false);
  const suppressClick = useRef(false);

  const cellFor = (key: string, s: SeriesInfo) => {
    const value =
      key === "label" ? s.label
        : key === "original" ? (s.original && s.original !== s.label ? s.original : "")
          : key === "n" ? s.n
            : key === "read" ? s.read
              : key === "avg" ? (s.avg != null ? s.avg.toFixed(1) : "—")
                : "";
    const cls = key === "label" ? "title" : key === "original" ? "dim" : NUMERIC.has(key) ? "sertable-num" : undefined;
    return <td key={key} data-col={key} className={cls}>{value}</td>;
  };

  if (!list.length) return <div className="empty">没有符合条件的系列</div>;
  return (
    <table className="table sertable resizable-table" style={{ width: columns.reduce((total, c) => total + c.width, 0) }}>
      <colgroup>{columns.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
      <thead>
        <tr>
          {columns.map((c) => {
            const sortKey = SORT_KEY[c.key];
            const sortable = !!onSort && !!sortKey;
            const sortIndex = sortable && sorts ? sorts.findIndex((s) => s.key === sortKey) : -1;
            const activeSort = sortIndex >= 0 ? sorts![sortIndex] : undefined;
            return (
            <th
              key={c.key}
              data-col={c.key}
              aria-sort={sortable ? (sortIndex === 0 && activeSort ? (activeSort.dir === 1 ? "ascending" : "descending") : "none") : undefined}
              title={sortable ? "点击按「" + c.label + "」排序；拖动调整列顺序" : undefined}
              className={[
                NUMERIC.has(c.key) ? "sertable-num" : "",
                sortable ? "col-sortable" : "",
                activeSort ? (sortIndex === 0 ? "col-sorted col-sorted-primary" : "col-sorted") : "",
                dragging === c.key ? "col-dragging" : "",
                over === c.key && dragging !== c.key ? "col-over" : ""
              ].filter(Boolean).join(" ") || undefined}
              draggable
              onClick={(e) => {
                if (!sortable) return;
                if (suppressClick.current || (e.target instanceof Element && e.target.closest(".col-resize"))) {
                  suppressClick.current = false;
                  return;
                }
                onSort!(sortKey);
              }}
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
        {list.map((s) => (
          <tr
            key={s.id}
            tabIndex={0}
            title="打开系列详情"
            onClick={() => onOpen(s)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpen(s);
              }
            }}
          >
            {columns.map((c) => cellFor(c.key, s))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
