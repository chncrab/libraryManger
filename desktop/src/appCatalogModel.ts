import {
  EMPTY_ADV,
  EMPTY_VIEW_FILTER,
  FIXED_VIEW_ID,
  type AdvFilter,
  type BookRow,
  type LibraryView,
  type SeriesInfo,
  type SortSpec
} from "../shared/types";
import type { CatalogFacetJoins, CatalogFacetRule } from "../shared/catalogFacets";
import type { BookFilterRule } from "../shared/filterRules";
import { EMPTY_FILTER, type FilterState } from "./components/Sidebar";
import type { CtxItem } from "./components/CtxMenu";

export type Page = "home" | "library" | "author" | "read";

export const PAGE = 120;

/** 「全部」不存配置，界面按固定规则造一份 */
export const ALL_VIEW: LibraryView = {
  id: FIXED_VIEW_ID,
  name: "全部",
  unit: "book",
  layout: "table",
  filter: { ...EMPTY_VIEW_FILTER },
  ord: -1
};

export interface TempState {
  q: string;
  qNow: string;
  filter: FilterState;
  adv: AdvFilter;
  contextFilter?: BookFilterRule;
  /** 暂时隐藏的旧版高级筛选键，组规则的隐藏记在规则自己的 paused 上 */
  pausedAdv: string[];
  quickFacets?: CatalogFacetRule[];
  quickFacetJoins?: CatalogFacetJoins;
}

export const makeTemp = (): TempState => ({
  q: "",
  qNow: "",
  filter: { ...EMPTY_FILTER },
  adv: { ...EMPTY_ADV, fvals: [] },
  pausedAdv: []
});

export const EMPTY_TEMP = makeTemp();

export type SerSort = "n" | "name" | "original" | "read" | "rating" | "updated";

export const SERIES_SORTS = [
  { key: "n", label: "册数" },
  { key: "name", label: "系列名" },
  { key: "original", label: "原名" },
  { key: "read", label: "已读" },
  { key: "rating", label: "均分" },
  { key: "updated", label: "最近改动" }
];

export const seriesSortDirection = (key: string): 1 | -1 => (key === "name" || key === "original" ? 1 : -1);

export interface CtxState {
  x: number;
  y: number;
  items: CtxItem[];
  book: BookRow;
  filterRules?: BookFilterRule[];
}

export const PERSONAL_BOOK_FIELDS = new Set(["isRead", "isReading", "readStart", "readDate", "rating", "wishDay"]);

/** 系列在内存里按册数、名字、原名、已读、均分或最近改动排 */
export function sortSeriesRows(seriesRows: SeriesInfo[], serSorts: SortSpec[]): SeriesInfo[] {
  const cmp: Record<SerSort, (a: SeriesInfo, b: SeriesInfo) => number> = {
    n: (a, b) => a.n - b.n,
    name: (a, b) => a.label.localeCompare(b.label, "zh"),
    original: (a, b) =>
      String(a.original && a.original !== a.label ? a.original : "").localeCompare(
        String(b.original && b.original !== b.label ? b.original : ""),
        "zh"
      ),
    read: (a, b) => a.read - b.read,
    rating: (a, b) => (a.avg ?? -1) - (b.avg ?? -1),
    updated: (a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt))
  };
  if (!serSorts.length) return seriesRows;
  return seriesRows.slice().sort((a, b) => {
    for (const { key, dir } of serSorts) {
      if (!Object.hasOwn(cmp, key)) continue;
      if (key === "rating" && (a.avg == null) !== (b.avg == null)) return a.avg == null ? 1 : -1;
      if (key === "original") {
        const ao = a.original && a.original !== a.label ? a.original : "";
        const bo = b.original && b.original !== b.label ? b.original : "";
        if (!ao !== !bo) return ao ? -1 : 1;
      }
      const compared = cmp[key as SerSort](a, b);
      if (compared) return compared * dir;
    }
    return a.label.localeCompare(b.label, "zh");
  });
}
