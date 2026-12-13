/**
 * 独立通用 TSV 工具：解析、生成与单元格导航。无第三方依赖。
 */

/** 单元格坐标，行列均从 0 开始。 */
export type Point = { row: number; col: number };

/** 矩形区域，四边均包含边界。 */
export type Rect = { top: number; left: number; bottom: number; right: number };

/**
 * 解析 TSV。
 * 支持 Excel/Windows 风格的双引号转义（"" 表示一个引号），引号内可含制表符与换行；
 * 保留空白与行尾空单元格；忽略末尾单个换行；LF、CRLF、CR 均可；
 * 空文本视为一个空单元格。
 */
export function parseTSV(text: string): string[][] {
  if (text === "") return [[""]];

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (quoted) {
      if (ch !== '"') {
        field += ch;
      } else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
      }
      continue;
    }

    if (ch === '"' && field === "") {
      quoted = true;
    } else if (ch === "\t") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else {
      field += ch;
    }
  }

  // 末尾换行只表示行结束，不额外产生空行。
  if (row.length > 0 || field !== "" || !/[\r\n]$/.test(text)) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/** 生成 TSV：含制表符、换行或双引号的单元格加引号包裹，内部引号写成 ""。 */
export function formatTSV(rows: string[][]): string {
  return rows
    .map((row) => row.length === 1 && row[0] === "" ? '""' :
      row
        .map((cell) =>
          /[\t\r\n"]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell,
        )
        .join("\t"),
    )
    .join("\r\n");
}

/** 由两个对角点求包含边界的外接矩形。 */
export function bounds(a: Point, b: Point): Rect {
  return {
    top: Math.min(a.row, b.row),
    left: Math.min(a.col, b.col),
    bottom: Math.max(a.row, b.row),
    right: Math.max(a.col, b.col),
  };
}

/**
 * 求下一个可编辑单元格。
 * Tab 按行优先前后移动，Enter 在同一列前后移动；跳过只读单元格；
 * 到达边缘仍未找到时停留在 start。
 */
export function nextCell(
  start: Point,
  rows: number,
  cols: number,
  direction: "Tab" | "Enter",
  backward: boolean,
  editable: (p: Point) => boolean,
): Point {
  if (rows <= 0 || cols <= 0) return start;

  const stride = direction === "Tab" ? 1 : cols;
  const delta = backward ? -stride : stride;
  const limit = rows * cols;
  const from = start.row * cols + start.col;

  for (let i = from + delta; i >= 0 && i < limit; i += delta) {
    const p = { row: Math.floor(i / cols), col: i % cols };
    if (editable(p)) return p;
  }

  return start;
}
