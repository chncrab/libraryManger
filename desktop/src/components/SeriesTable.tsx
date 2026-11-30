import type { SeriesInfo } from "../../shared/types";
import ColumnResizeHandle, { useColumnWidths } from "./ColumnResizeHandle";

const COLUMNS = [
  { key: "label", label: "系列名", width: 320 },
  { key: "original", label: "原名", width: 320 },
  { key: "n", label: "册数", width: 84 },
  { key: "read", label: "已读", width: 84 },
  { key: "avg", label: "均分", width: 84 }
];

/** 系列表格：一行一个系列。册数、已读、均分与系列卡一致，点行开系列详情 */
export default function SeriesTable({ list, onOpen }: { list: SeriesInfo[]; onOpen: (s: SeriesInfo) => void }) {
  const { widthFor, resize } = useColumnWidths("seriesColumnWidths");
  const columns = COLUMNS.map((c) => ({ ...c, width: widthFor(c.key, c.width) }));
  if (!list.length) return <div className="empty">没有符合条件的系列</div>;
  return (
    <table className="table sertable resizable-table" style={{ width: columns.reduce((total, c) => total + c.width, 0) }}>
      <colgroup>{columns.map((c) => <col key={c.key} style={{ width: c.width }} />)}</colgroup>
      <thead>
        <tr>
          {columns.map((c, index) => (
            <th key={c.key} data-col={c.key} className={index >= 2 ? "sertable-num" : undefined}>
              {c.label}
              <ColumnResizeHandle label={c.label} width={c.width} onResize={(width, save) => resize(c.key, width, save)} />
            </th>
          ))}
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
            <td className="title">{s.label}</td>
            <td className="dim">{s.original && s.original !== s.label ? s.original : ""}</td>
            <td className="sertable-num">{s.n}</td>
            <td className="sertable-num">{s.read}</td>
            <td className="sertable-num">{s.avg != null ? s.avg.toFixed(1) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
