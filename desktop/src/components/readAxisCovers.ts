import type { ReadBucket, Scale } from "../../shared/readScale";
import type { ReadEntry } from "../../shared/types";

/**
 * 横排书封的尺寸与堆叠几何。100% 时封面 108×158、露边 31px；
 * Ctrl+滚轮改的是 coverScale（1–5），封面宽高等比放大，
 * 露边只按 √scale 放大（见 coverMetrics），避免大尺寸时一叠封面横向撑得太远；
 * 和时间线镜头缩放（zoom）互不影响。
 */
export const COVER_WIDTH = 108;
export const COVER_HEIGHT = 158;
export const COVER_EDGE = 31;
export const MAX_COVERS = 7;
export const COVER_SCALE_MIN = 1;
export const COVER_SCALE_MAX = 5;

export interface CoverPile {
  /** 叠的代表日（这叠里最早那天） */
  day: number;
  /** 世界坐标左缘 */
  left: number;
  entries: ReadEntry[];
}

export interface CoverMetrics {
  /** 世界坐标宽度 */
  width: number;
  /** 世界坐标里每张封面露出的步长（随 √scale 增长，比封面宽度慢） */
  step: number;
}

export function clampCoverScale(v: number): number {
  if (!Number.isFinite(v)) return COVER_SCALE_MIN;
  return Math.min(COVER_SCALE_MAX, Math.max(COVER_SCALE_MIN, v));
}

/** 连续缩放，只做范围钳制；不逐次取整，触控板的小增量才能累积起来 */
export function nextCoverScale(current: number, deltaY: number): number {
  return clampCoverScale(clampCoverScale(current) * Math.exp(-deltaY * 0.002));
}

export function coverMetrics(zoom: number, scale: number): CoverMetrics {
  const z = zoom > 0 ? zoom : 1;
  const s = clampCoverScale(scale);
  /* 封面宽 108→540（1–5×），露边 31→约 69（√s），100% 时仍恰好 31 */
  return { width: (COVER_WIDTH * s) / z, step: (COVER_EDGE * Math.sqrt(s)) / z };
}

export const visibleCoverCount = (pile: CoverPile) => Math.min(pile.entries.length, MAX_COVERS);

/** 一叠封面在世界坐标里占的宽度（只算露出的那几张） */
export function pileWorldWidth(pile: CoverPile, m: CoverMetrics): number {
  return m.width + Math.max(0, visibleCoverCount(pile) - 1) * m.step;
}

/** 相邻日期靠得过近时合成一叠，给每张封面留出可点击的边。 */
export function layoutCoverPiles(
  days: ReadBucket<ReadEntry>[],
  sc: Scale,
  zoom: number,
  scale: number,
  lo: number,
  hi: number
): CoverPile[] {
  const m = coverMetrics(zoom, scale);
  const piles: CoverPile[] = [];
  for (const bucket of days) {
    const anchor = sc.xOf(bucket.day);
    if (anchor < lo || anchor >= hi) continue;
    const left = Math.max(lo, anchor - m.width / 2);
    const last = piles[piles.length - 1];
    if (last && left < last.left + visibleCoverCount(last) * m.step) {
      last.entries.push(...bucket.entries);
    } else {
      piles.push({ day: bucket.day, left, entries: bucket.entries.slice() });
    }
  }

  /* 右端把最后一叠向内靠齐。和前一叠挤到一起时合并，保持露边。 */
  while (piles.length) {
    const last = piles[piles.length - 1];
    const width = pileWorldWidth(last, m);
    if (last.left + width <= hi) break;
    last.left = hi - width;
    const previous = piles[piles.length - 2];
    if (previous && last.left < previous.left + visibleCoverCount(previous) * m.step) {
      previous.entries.push(...last.entries);
      piles.pop();
      continue;
    }
    if (last.left < lo) last.left = (lo + hi - width) / 2;
    break;
  }
  return piles;
}

export type CoverItem =
  | { key: string; kind: "cover"; entry: ReadEntry; wx: number }
  | { key: string; kind: "more"; pile: CoverPile; wx: number };

/**
 * 把所有封面摊平成同一层的兄弟节点，键固定用书 id。
 * 日期合并或拆开时 React 只挪位置，不重建按钮，封面图片就不会重载闪一下。
 */
export function flattenCoverItems(piles: CoverPile[], m: CoverMetrics): CoverItem[] {
  const items: CoverItem[] = [];
  for (const pile of piles) {
    const shown = visibleCoverCount(pile);
    for (let i = 0; i < shown; i++) {
      const entry = pile.entries[i];
      items.push({ key: "cover:" + (entry.readingId ?? entry.id), kind: "cover", entry, wx: pile.left + i * m.step });
    }
    if (pile.entries.length > MAX_COVERS) {
      items.push({ key: "more:" + pile.day, kind: "more", pile, wx: pile.left + pileWorldWidth(pile, m) });
    }
  }
  return items;
}
