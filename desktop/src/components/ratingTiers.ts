export type RatingTierKey = "bad" | "normal" | "good" | "god";
export type RatingScheme = "c1" | "c2" | "c3" | "c4" | "c5" | "c6";

export interface RatingTierMeta {
  key: RatingTierKey;
  label: string;
  range: string;
  sample: number;
}

export const RATING_TIERS: readonly RatingTierMeta[] = [
  { key: "bad", label: "烂作", range: "< 6.0", sample: 4.8 },
  { key: "normal", label: "良作", range: "6.0–7.9", sample: 7.2 },
  { key: "good", label: "佳作", range: "8.0–8.9", sample: 8.5 },
  { key: "god", label: "神作", range: "≥ 9.0", sample: 9.4 }
];

export const RATING_TIER_LABEL: Record<RatingTierKey, string> = {
  bad: "烂作",
  normal: "良作",
  good: "佳作",
  god: "神作"
};

export interface RatingPaletteColors {
  bad: string;
  normal: string;
  good: string;
  god: string;
}

export interface RatingSchemeMeta {
  id: RatingScheme;
  name: string;
  desc: string;
  isDefault?: boolean;
  light: RatingPaletteColors;
  dark: RatingPaletteColors;
}

export const DEFAULT_RATING_SCHEME: RatingScheme = "c6";

export const RATING_SCHEMES: readonly RatingSchemeMeta[] = [
  {
    id: "c6",
    name: "冷暖避雷对照",
    desc: "暗铁锈红 → 石板蓝 → 森林绿 → 炽金，烂作压低明度一眼避雷",
    isDefault: true,
    light: { bad: "#8f4a45", normal: "#496d8e", good: "#367b54", god: "#b37c12" },
    dark: { bad: "#c4746e", normal: "#7ba4cc", good: "#63ba86", god: "#f0b94a" }
  },
  {
    id: "c1",
    name: "书斋古墨",
    desc: "暮灰蓝 → 暖琥珀 → 黛竹青 → 朱砂印泥，与暖纸及书库朱红同系",
    light: { bad: "#6d7d8f", normal: "#a8772e", good: "#2f7a5a", god: "#b43c29" },
    dark: { bad: "#8fa1b5", normal: "#dca553", good: "#5eb88e", god: "#e67054" }
  },
  {
    id: "c2",
    name: "玉石瓷釉",
    desc: "铅灰 → 靛青 → 翠玉 → 古铜鎏金，东方温润色谱",
    light: { bad: "#7b7874", normal: "#3c6997", good: "#2e8268", god: "#b58120" },
    dark: { bad: "#9c9892", normal: "#6fa1d4", good: "#5fc2a1", god: "#eab44c" }
  },
  {
    id: "c3",
    name: "暮紫鎏金",
    desc: "岩灰 → 苔绿 → 鸢尾紫 → 琥珀金，低饱和经典阶梯",
    light: { bad: "#767982", normal: "#4f7d52", good: "#6f4e91", god: "#b87a18" },
    dark: { bad: "#999ca6", normal: "#74b578", good: "#a883cf", god: "#efb24d" }
  },
  {
    id: "c4",
    name: "暖纸朱墨单色阶",
    desc: "浅烟褐 → 暖赭石 → 陶红 → 绛红金，极简安静同色递增",
    light: { bad: "#8c8279", normal: "#9c6d49", good: "#b45233", god: "#9b2226" },
    dark: { bad: "#a89f95", normal: "#c9966e", good: "#df7e5c", god: "#ec6a5f" }
  },
  {
    id: "c5",
    name: "矿彩宝石",
    desc: "雾灰紫 → 湖蓝 → 橙琥珀 → 绯红，色彩跨度明快易分辨",
    light: { bad: "#7c7388", normal: "#2d719c", good: "#c26d1f", god: "#b82d4a" },
    dark: { bad: "#a69bb5", normal: "#64aedd", good: "#ee9d4d", god: "#ef6480" }
  }
];

export function normalizeRatingScheme(value?: string | null): RatingScheme {
  if (value === "c1" || value === "c2" || value === "c3" || value === "c4" || value === "c5" || value === "c6") {
    return value;
  }
  return DEFAULT_RATING_SCHEME;
}

export function ratingTierOf(rating: number): { key: RatingTierKey; label: string } {
  if (rating >= 9.0) return { key: "god", label: "神作" };
  if (rating >= 8.0) return { key: "good", label: "佳作" };
  if (rating >= 6.0) return { key: "normal", label: "良作" };
  return { key: "bad", label: "烂作" };
}

export function reviewGradeOf(row: { rating?: number | null; grade?: string | null }): RatingTierKey {
  if (row.rating != null && Number.isFinite(row.rating) && row.rating > 0) {
    return ratingTierOf(row.rating).key;
  }
  const g = (row.grade || "").toLowerCase();
  if (g === "god" || g === "神作") return "god";
  if (g === "good" || g === "good2" || g === "佳作") return "good";
  if (g === "bad" || g === "mine" || g === "bomb" || g === "烂作" || g === "扫雷") return "bad";
  return "normal";
}
