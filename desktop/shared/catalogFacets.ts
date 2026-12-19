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
export type CatalogFacetJoin = "or" | "and";
export type CatalogFacetJoins = Partial<Record<CatalogFacetKind, CatalogFacetJoin>>;
export const AND_CAPABLE_FACET_KINDS: readonly CatalogFacetKind[] = ["read", "state", "category"];
const VALID_FACET_KINDS = new Set<string>(["read", "category", "country", "state", "decade", "cover", "media", "series"]);
export interface CatalogFacetRule {
  kind: CatalogFacetKind;
  value: string;
  excluded?: boolean;
  paused?: boolean;
}

export const catalogFacetKey = (rule: Pick<CatalogFacetRule, "kind" | "value">) => rule.kind + ":" + rule.value;

export function normalizeCatalogFacetJoins(input: unknown): CatalogFacetJoins {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out: CatalogFacetJoins = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (VALID_FACET_KINDS.has(key) && value === "and") {
      out[key as CatalogFacetKind] = "and";
    }
  }
  return out;
}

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
