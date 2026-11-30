import type { CSSProperties } from "react";
import { categoryTagStyle } from "./CategoryTagDialog";

/* 拥有选项的固定底色。已知的六项按截图取值，
   库里若另有名字不在表内的选项，才用给出的 fallback 兜底；
   表格、编辑器、详情和左栏筛选都从这里取色 */
const STATE_COLORS: Record<string, string> = {
  实体: "#3F6F54",
  私印: "#3F6F54",
  电子书: "#3B6591",
  预定中: "#824E67",
  购物车: "#686762",
  无: "#373736"
};

export function stateColor(name: string, fallback?: string): string | undefined {
  return STATE_COLORS[name] ?? fallback;
}

export function stateTagStyle(name: string, fallback?: string): CSSProperties | undefined {
  return categoryTagStyle(stateColor(name, fallback));
}
