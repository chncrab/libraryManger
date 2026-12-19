import type { FieldDef, FieldType } from "../shared/types";

/** 表格列。列定义不再写死，从字段表生成，改一处两边一致。
 *  顺序与详情抽屉的字段一一对应，详情里能改的条目表格里都得有 */
export interface ColDef {
  key: string;
  label: string;
  width?: number;
  type?: FieldType;
  builtin?: number;
}

/* 默认全部显示。想让表格窄一点在列设置里隐藏，选择会记住 */
export const DEFAULT_HIDDEN: string[] = [];

/** 字段表 → 表格列。inTable 为假的字段（备注这类长文本）不出列 */
export function colsFromFields(fields: FieldDef[], hidden: string[]): ColDef[] {
  const cols: ColDef[] = fields
    .filter((f) => f.inTable && !f.deletedAt && !hidden.includes(f.key))
    .map((f) => ({
      key: f.key,
      label: f.label,
      width: f.width || undefined,
      type: f.type,
      builtin: f.builtin
    }));
  return cols;
}

const DESC_FIRST_SORTS = new Set([
  "rating",
  "read",
  "readDate",
  "readStart",
  "wish",
  "wishDate",
  "reading",
  "publishDate",
  "year",
  "updated"
]);

export const sortKeyForColumn = (key: string): string => (key === "authors" ? "author" : key);

export const defaultBookSortDir = (key: string): 1 | -1 => (DESC_FIRST_SORTS.has(key) ? -1 : 1);

/** 排序键与标签。长文本与图片排不了，其余都能 */
export function sortablesOf(fields: FieldDef[]): { key: string; label: string }[] {
  const extra = [
    { key: "author", label: "作者" },
    { key: "updated", label: "最近改动" },
    { key: "year", label: "出版年" }
  ];
  const seen = new Set<string>();
  const mine: { key: string; label: string }[] = [];
  for (const f of fields) {
    if (f.deletedAt || f.type === "longtext" || f.type === "image") continue;
    const key = sortKeyForColumn(f.key);
    if (seen.has(key)) continue;
    seen.add(key);
    mine.push({ key, label: f.label });
  }
  return [...mine, ...extra.filter((e) => !seen.has(e.key))];
}
