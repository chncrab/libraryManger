export interface AxisTitleLayout {
  /** 1× 封面尺度下的基础字号（px），渲染时再乘 --rd-hcover-scale */
  size: number;
  /** 1 行（不换行或超长自然折行）或显式均衡 2 行 */
  lines: string[];
  /** true 时强制单行不换行，避免子像素误差导致 1~2 字掉到第二行 */
  single: boolean;
}

export type TextWidthMeasurer = (text: string, fontSize: number, hasCover: boolean) => number;

interface BoxSpec {
  innerWidth: number;
  defaultSize: number;
  minSingleSize: number;
  minTwoLineSize: number;
}

const COVERED_SPEC: BoxSpec = {
  innerWidth: 94,
  defaultSize: 11,
  minSingleSize: 8.5,
  minTwoLineSize: 8
};

const PLAIN_SPEC: BoxSpec = {
  innerWidth: 79,
  defaultSize: 13,
  minSingleSize: 8.5,
  minTwoLineSize: 8.5
};

const STEP = 0.5;
const FALLBACK_SANS = '"Segoe UI Variable", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
const FALLBACK_SERIF = '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif';

const NO_BREAK_BEFORE = new Set(Array.from("：:·•—–-、，,。.!！?？;；)）]】》」』”’"));
const NO_BREAK_AFTER = new Set(Array.from("(（[【《「『“‘"));
const PREFERRED_AFTER = new Set(Array.from("：:·•—–-、，, "));
const PREFERRED_BEFORE = new Set(Array.from("(（《「"));
const ASCII_WORD = /[A-Za-z0-9]/;

let measureCtx: CanvasRenderingContext2D | null | undefined;
let cachedSans: string | null = null;
let cachedSerif: string | null = null;
const layoutCache = new Map<string, AxisTitleLayout>();

function resolveFontFamily(hasCover: boolean): string {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return hasCover ? FALLBACK_SANS : FALLBACK_SERIF;
  }
  if (hasCover) {
    if (!cachedSans) {
      cachedSans = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim() || FALLBACK_SANS;
    }
    return cachedSans;
  }
  if (!cachedSerif) {
    cachedSerif = getComputedStyle(document.documentElement).getPropertyValue("--font-serif").trim() || FALLBACK_SERIF;
  }
  return cachedSerif;
}

function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === " ") width += fontSize * 0.32;
    else if (code < 0x80) width += fontSize * (/[A-ZMW@]/.test(ch) ? 0.68 : /[ilI1.,:;'|!]/.test(ch) ? 0.34 : 0.55);
    else width += fontSize;
  }
  return width;
}

export function measureAxisTitleWidth(text: string, fontSize: number, hasCover: boolean): number {
  if (typeof document === "undefined") return estimateTextWidth(text, fontSize);
  if (measureCtx === undefined) {
    try {
      const canvas = document.createElement("canvas");
      measureCtx = canvas.getContext("2d");
    } catch {
      measureCtx = null;
    }
  }
  if (!measureCtx) return estimateTextWidth(text, fontSize);
  measureCtx.font = `600 ${fontSize}px ${resolveFontFamily(hasCover)}`;
  return measureCtx.measureText(text).width;
}

function findBalancedTwoLineSplit(
  chars: string[],
  fontSize: number,
  innerWidth: number,
  hasCover: boolean,
  measure: TextWidthMeasurer,
  allowAsciiSplit: boolean
): [string, string] | null {
  const minLineChars = chars.length >= 8 ? 3 : 2;
  let bestScore = Infinity;
  let bestPair: [string, string] | null = null;

  for (let i = 1; i < chars.length; i++) {
    const prev = chars[i - 1];
    const curr = chars[i];
    if (NO_BREAK_BEFORE.has(curr) || NO_BREAK_AFTER.has(prev)) continue;
    if (!allowAsciiSplit && ASCII_WORD.test(prev) && ASCII_WORD.test(curr)) continue;

    const left = chars.slice(0, i).join("").trimEnd();
    const right = chars.slice(i).join("").trimStart();
    if (!left || !right) continue;
    if (Array.from(left).length < minLineChars || Array.from(right).length < minLineChars) continue;

    const w1 = measure(left, fontSize, hasCover);
    const w2 = measure(right, fontSize, hasCover);
    if (w1 > innerWidth || w2 > innerWidth) continue;

    const ratio = Math.min(w1, w2) / Math.max(w1, w2);
    if (ratio < 0.42) continue;

    let score = Math.abs(w1 - w2) / innerWidth;
    if (w1 < w2) score += 0.08;
    if (PREFERRED_AFTER.has(prev) || PREFERRED_BEFORE.has(curr)) score -= 0.28;

    if (score < bestScore) {
      bestScore = score;
      bestPair = [left, right];
    }
  }
  return bestPair;
}

export function computeAxisCoverTitle(
  rawTitle: string,
  hasCover: boolean,
  measure: TextWidthMeasurer = measureAxisTitleWidth
): AxisTitleLayout {
  const title = rawTitle.trim();
  const spec = hasCover ? COVERED_SPEC : PLAIN_SPEC;
  if (!title) return { size: spec.defaultSize, lines: [rawTitle], single: true };

  /* 1. 优先缩字号到单行可完整放下，避免不必要地折成两行 */
  for (let size = spec.defaultSize; size >= spec.minSingleSize - 1e-6; size -= STEP) {
    const s = Math.round(size * 10) / 10;
    if (measure(title, s, hasCover) <= spec.innerWidth) {
      return { size: s, lines: [title], single: true };
    }
  }

  /* 2. 确实太长时，选一个合适字号并按语义或居中拆成均衡两行 */
  const chars = Array.from(title);
  for (let size = spec.defaultSize; size >= spec.minTwoLineSize - 1e-6; size -= STEP) {
    const s = Math.round(size * 10) / 10;
    const pair =
      findBalancedTwoLineSplit(chars, s, spec.innerWidth, hasCover, measure, false) ??
      findBalancedTwoLineSplit(chars, s, spec.innerWidth, hasCover, measure, true);
    if (pair) {
      return { size: s, lines: pair, single: false };
    }
  }

  /* 3. 极端超长书名：退回最小双行字号并交给 CSS 截断 */
  return { size: spec.minTwoLineSize, lines: [title], single: false };
}

export function fitAxisCoverTitle(title: string, hasCover: boolean): AxisTitleLayout {
  const key = (hasCover ? "1:" : "0:") + title;
  const cached = layoutCache.get(key);
  if (cached) return cached;
  const result = computeAxisCoverTitle(title, hasCover);
  if (layoutCache.size > 2000) layoutCache.clear();
  layoutCache.set(key, result);
  return result;
}
