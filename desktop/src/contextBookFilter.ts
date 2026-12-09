import { filterOpsFor, type BookFilterRule } from "../shared/filterRules";
import type { BookRow, FieldDef } from "../shared/types";
import { valuesOf } from "./components/FieldRenderer";

export interface BookFilterCell {
  field?: string;
  value?: string;
}

export function contextFilterFields(fields: FieldDef[]): FieldDef[] {
  return fields.filter((field) => !field.deletedAt && (field.builtin || field.filterable) && filterOpsFor(field).includes("eq"));
}

export function contextBookRules(fields: FieldDef[], book: BookRow, preference: string, cell?: BookFilterCell): BookFilterRule[] {
  const fieldKey = preference === "auto" ? cell?.field : preference.startsWith("field:") ? preference.slice(6) : undefined;
  if (!fieldKey) return [];
  const field = fields.find(({ key }) => key === fieldKey);
  if (!field) return [];
  const values = valuesOf(field, book).map((value) => value.trim()).filter(Boolean);
  const clickedValue = cell?.field === fieldKey ? cell.value?.trim() : undefined;
  const choices = clickedValue && values.includes(clickedValue) ? [clickedValue] : [...new Set(values)];
  return choices.map((value) => ({ key: fieldKey, op: "eq", value }));
}
