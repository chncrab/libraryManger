import { readBounds } from "../../shared/readScale";
import type { ReadEntry } from "../../shared/types";

/** 轴上按天计数的一段：start 含、end 不含，count 是这段里同时压着的本数 */
export interface ReadingSpan {
  start: number;
  end: number;
  count: number;
}

interface Edge {
  day: number;
  delta: number;
}

/**
 * 把每本书的起止摊成轴上按天计数的若干段。
 *
 * 每本书只贡献两个切点：起点 +1、读完日的次日 −1。切点排一次序就够，
 * 不逐天展开，段数只随书数走（O(n log n)）。
 *
 * 切点按天归组后再落段：同一天一本书收尾、另一本接上，净变化是零，
 * 这一段仍旧要断开 —— 否则点击落在中间时分不清点的是哪一本。
 *
 * 没有书覆盖的那些天不落段，中间空多久就留多长。
 */
export function buildReadingSpans(entries: ReadEntry[]): ReadingSpan[] {
  const edges: Edge[] = [];
  for (const e of entries) {
    const { a, b } = readBounds(e);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    edges.push({ day: a, delta: 1 }, { day: b + 1, delta: -1 });
  }
  edges.sort((x, y) => x.day - y.day);

  const out: ReadingSpan[] = [];
  let segStart = NaN;
  let count = 0;
  let i = 0;
  while (i < edges.length) {
    const day = edges[i].day;
    if (count > 0 && Number.isFinite(segStart)) out.push({ start: segStart, end: day, count });
    while (i < edges.length && edges[i].day === day) {
      count += edges[i].delta;
      i++;
    }
    segStart = count > 0 ? day : NaN;
  }
  return out;
}
