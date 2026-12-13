export const READING_FACETS = {
  read: "已读",
  unread: "未读",
  wish: "想读",
  reading: "在读",
  reread: "重读",
  rated: "有评分",
  review: "有书评"
} as const;

export type ReadingFacet = keyof typeof READING_FACETS;
export type CatalogFacetKind = "read" | "category" | "country" | "state" | "decade" | "cover" | "media" | "series";
export interface CatalogFacetRule {
  kind: CatalogFacetKind;
  value: string;
  excluded?: boolean;
  paused?: boolean;
}

export const catalogFacetKey = (rule: Pick<CatalogFacetRule, "kind" | "value">) => rule.kind + ":" + rule.value;

export function normalizeCatalogFacets(input: unknown): CatalogFacetRule[] {
  if (!Array.isArray(input)) return [];
  const out = new Map<string, CatalogFacetRule>();
  for (const raw of input.slice(0, 60)) {
    if (typeof raw?.value !== "string") continue;
    const { kind, value } = raw;
    if (!value || value.length > 180) continue;
    if (kind === "read" ? !Object.hasOwn(READING_FACETS, value) :
      kind === "cover" ? !["yes", "no"].includes(value) :
      kind === "decade" ? !/^\d{1,4}0$/.test(value) :
      kind === "series" ? !/^\d{1,12}$/.test(value) :
      !["media", "category", "country", "state"].includes(kind)) continue;
    out.set(catalogFacetKey(raw), { kind, value, excluded: raw.excluded === true, paused: raw.paused === true });
  }
  return [...out.values()];
}
