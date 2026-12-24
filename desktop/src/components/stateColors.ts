import type { CSSProperties } from "react";
import { categoryTagStyle } from "./CategoryTagDialog";
import { SHIPPING_COLOR, SHIPPING_STATE } from "../../shared/ownershipStates";

export const SHIPPING_TRUCK_PATH = "M3 6h11v10H8m-4 0H3V6m11 4h4l3 3v3h-2m-4 0h-1m-6 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm11 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z";

/* 拥有选项的固定底色（方案 A · 雅致柔印基准色）。
   实际展示时会由主题变量与 categoryTagStyle 自动派生半透柔底、细边框与适配字色；
   库里若另有名字不在表内的选项，才用给出的 fallback 兜底 */
const STATE_COLORS: Record<string, string> = {
  实体: "#3f8f64",
  私印: "#2c8a85",
  电子书: "#3b7cc4",
  预定中: "#9b5ca8",
  购物车: "#b87a2e",
  [SHIPPING_STATE]: SHIPPING_COLOR,
  无: "#7a766e"
};

export function stateColor(name: string, fallback?: string): string | undefined {
  return STATE_COLORS[name] ?? fallback;
}

export function stateTagStyle(name: string, fallback?: string): CSSProperties | undefined {
  return categoryTagStyle(stateColor(name, fallback));
}
