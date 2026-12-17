const ISBN_PREFIX = /^isbn(?:[\s-]*(?:10|13)(?!\d))?[\s:]*/i;
const HYPHEN_VARIANTS = /[\u00ad\u2010-\u2015\u2043\u2212\u2e3a\u2e3b\ufe58\ufe63\uff0d]/g;
const ISBN_SEPARATORS = /[\s-]/g;

const SIMPLIFIED_TAG = /(?:^|[^a-z])hans(?:$|[^a-z])/;
const TRADITIONAL_TAG = /(?:^|[^a-z])hant(?:$|[^a-z])/;
const CHINESE_BASE = /(?:^|[^a-z])(?:zh|chi|zho|chinese)(?:$|[^a-z])/;

function isbn13CheckDigit(first12: string): string {
  let sum = 0;

  for (let i = 0; i < 12; i += 1) {
    const digit = first12.charCodeAt(i) - 48;
    sum += digit * (i % 2 === 0 ? 1 : 3);
  }

  return String((10 - (sum % 10)) % 10);
}

function hasValidIsbn10Checksum(isbn: string): boolean {
  let sum = 0;

  for (let i = 0; i < 10; i += 1) {
    const character = isbn.charAt(i);
    const digit = character === "X" ? 10 : character.charCodeAt(0) - 48;
    sum += digit * (10 - i);
  }

  return sum % 11 === 0;
}

function hasValidIsbn13Checksum(isbn: string): boolean {
  return isbn13CheckDigit(isbn.slice(0, 12)) === isbn.charAt(12);
}

/**
 * Returns "" for empty input, null for invalid input, or the canonical
 * ISBN-13 for valid ISBN-10 and ISBN-13 values.
 */
export function normalizeIsbn(value: string): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const prepared = value
    .normalize("NFKC")
    .replace(HYPHEN_VARIANTS, "-")
    .trim();

  if (prepared === "") {
    return "";
  }

  const compact = prepared
    .replace(ISBN_PREFIX, "")
    .replace(ISBN_SEPARATORS, "")
    .toUpperCase();

  // A non-empty input consisting only of a prefix or separators is invalid.
  if (compact === "") {
    return null;
  }

  if (/^\d{9}[\dX]$/.test(compact)) {
    if (!hasValidIsbn10Checksum(compact)) {
      return null;
    }

    const isbn13Body = `978${compact.slice(0, 9)}`;
    return `${isbn13Body}${isbn13CheckDigit(isbn13Body)}`;
  }

  if (/^\d{13}$/.test(compact)) {
    if (!hasValidIsbn13Checksum(compact)) {
      return null;
    }

    if (compact.slice(0, 3) !== "978" && compact.slice(0, 3) !== "979") {
      return null;
    }

    return compact;
  }

  return null;
}

/**
 * Classifies Chinese language labels. A bare Chinese language is "unknown"
 * because it does not resolve the script; non-Chinese languages are "other".
 */
export function classifyIsbnLanguage(
  language: string,
): "simplified" | "traditional" | "unknown" | "other" {
  if (typeof language !== "string") {
    return "unknown";
  }

  const normalized = language.normalize("NFKC").trim().toLowerCase();

  if (normalized === "") {
    return "unknown";
  }

  const tag = normalized
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/.test(tag)) {
    const subtags = tag.split("-");
    const base = subtags[0];

    if (base === "zh" || base === "chi" || base === "zho") {
      const hasSimplifiedScript = subtags.indexOf("hans") !== -1;
      const hasTraditionalScript = subtags.indexOf("hant") !== -1;

      if (hasSimplifiedScript || hasTraditionalScript) {
        if (hasSimplifiedScript && hasTraditionalScript) {
          return "unknown";
        }
        return hasSimplifiedScript ? "simplified" : "traditional";
      }

      const hasSimplifiedRegion =
        subtags.indexOf("cn") !== -1 || subtags.indexOf("sg") !== -1;
      const hasTraditionalRegion =
        subtags.indexOf("tw") !== -1 ||
        subtags.indexOf("hk") !== -1 ||
        subtags.indexOf("mo") !== -1;

      if (hasSimplifiedRegion && hasTraditionalRegion) {
        return "unknown";
      }
      if (hasSimplifiedRegion) {
        return "simplified";
      }
      if (hasTraditionalRegion) {
        return "traditional";
      }

      return "unknown";
    }

    return "other";
  }

  const hasSimplifiedLabel =
    SIMPLIFIED_TAG.test(normalized) ||
    normalized.indexOf("simplified") !== -1 ||
    normalized.indexOf("简") !== -1 ||
    normalized.indexOf("簡") !== -1;
  const hasTraditionalLabel =
    TRADITIONAL_TAG.test(normalized) ||
    normalized.indexOf("traditional") !== -1 ||
    normalized.indexOf("繁") !== -1 ||
    normalized.indexOf("正体") !== -1 ||
    normalized.indexOf("正體") !== -1;

  if (hasSimplifiedLabel && hasTraditionalLabel) {
    return "unknown";
  }
  if (hasSimplifiedLabel) {
    return "simplified";
  }
  if (hasTraditionalLabel) {
    return "traditional";
  }

  if (CHINESE_BASE.test(normalized) || normalized.indexOf("中文") !== -1) {
    return "unknown";
  }

  return "other";
}
