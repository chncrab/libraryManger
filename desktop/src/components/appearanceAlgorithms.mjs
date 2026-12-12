/**
 * Dependency-free appearance helpers: dominant pixel color extraction and
 * deterministic palette indexing.
 *
 * @module appearanceAlgorithms
 */

/**
 * A compact RGBA pixel buffer: `[r, g, b, a, r, g, b, a, ...]` with each
 * channel in the 0-255 range.
 *
 * @typedef {ArrayLike<number>} RgbaPixels
 */

/** @typedef {{ r: number, g: number, b: number }} Rgb */

/** Alpha at or below this value is treated as fully invisible. */
const MIN_ALPHA = 128;

/** Chroma (max channel - min channel) below this is treated as neutral. */
const MIN_CHROMA = 24;

/** A pixel whose brightest channel is below this is "very dark". */
const DARK_MAX_CHANNEL = 32;

/** A pixel whose dimmest channel is above this is "very bright". */
const BRIGHT_MIN_CHANNEL = 240;

/** Bits per channel kept when quantizing into clusters. */
const QUANT_BITS = 4;
const QUANT_SHIFT = 8 - QUANT_BITS;

/**
 * Clamp a number into the byte range and round it.
 *
 * @param {number} value
 * @returns {number}
 */
function toByte(value) {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded < 0) return 0;
  if (rounded > 255) return 255;
  return rounded;
}

/**
 * Format three byte channels as `#rrggbb`.
 *
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {string}
 */
function toHex(r, g, b) {
  const hex = (n) => toByte(n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * Pick a representative hue from a compact RGBA pixel array.
 *
 * Fully/nearly transparent pixels are skipped, as are nearly neutral pixels
 * (grays, whites, blacks) and pixels that are very dark or very bright. The
 * remaining pixels are quantized into a coarse RGB grid, the most frequent
 * cluster wins (ties broken by the lowest cluster key, so the result does not
 * depend on input order), and the winning cluster is averaged back into a
 * `#rrggbb` string.
 *
 * @param {RgbaPixels | null | undefined} rgba Compact RGBA pixel array.
 * @returns {string | null} `#rrggbb` representative color, or `null` when no
 *   pixel qualifies.
 */
export function dominantPixelColor(rgba) {
  if (!rgba || typeof rgba.length !== 'number' || rgba.length < 4) return null;

  /** @type {Map<number, { count: number, r: number, g: number, b: number }>} */
  const clusters = new Map();

  const pixelCount = Math.floor(rgba.length / 4);
  for (let i = 0; i < pixelCount; i += 1) {
    const base = i * 4;
    const r = Number(rgba[base]);
    const g = Number(rgba[base + 1]);
    const b = Number(rgba[base + 2]);
    const a = Number(rgba[base + 3]);

    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
    if (!Number.isFinite(a) || a < MIN_ALPHA) continue;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < MIN_CHROMA) continue;
    if (max < DARK_MAX_CHANNEL) continue;
    if (min > BRIGHT_MIN_CHANNEL) continue;

    const key =
      ((toByte(r) >> QUANT_SHIFT) << (QUANT_BITS * 2)) |
      ((toByte(g) >> QUANT_SHIFT) << QUANT_BITS) |
      (toByte(b) >> QUANT_SHIFT);

    const cluster = clusters.get(key);
    if (cluster) {
      cluster.count += 1;
      cluster.r += r;
      cluster.g += g;
      cluster.b += b;
    } else {
      clusters.set(key, { count: 1, r, g, b });
    }
  }

  if (clusters.size === 0) return null;

  let bestKey = -1;
  /** @type {{ count: number, r: number, g: number, b: number } | null} */
  let best = null;

  for (const [key, cluster] of clusters) {
    if (
      best === null ||
      cluster.count > best.count ||
      (cluster.count === best.count && key < bestKey)
    ) {
      best = cluster;
      bestKey = key;
    }
  }

  if (best === null) return null;
  return toHex(best.r / best.count, best.g / best.count, best.b / best.count);
}

/**
 * Map arbitrary text onto a palette slot in a stable, platform-independent way.
 *
 * Uses a 32-bit FNV-1a hash over UTF-16 code units with unsigned arithmetic,
 * so the same input always yields the same slot regardless of run order or
 * locale.
 *
 * @param {unknown} text Text to hash; non-strings are coerced via `String()`.
 * @param {number} count Palette size. Non-positive or non-finite sizes yield 0.
 * @returns {number} Index in `[0, count)`.
 */
export function stablePaletteIndex(text, count) {
  const size = Math.floor(Number(count));
  if (!Number.isFinite(size) || size <= 0) return 0;

  const value = typeof text === 'string' ? text : String(text ?? '');

  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0) % size;
}
