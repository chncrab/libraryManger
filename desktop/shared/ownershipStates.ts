export const SHIPPING_STATE = "发货";
export const SHIPPING_COLOR = "#a24e5b";

export const OWNERSHIP_STATES: readonly string[] = [
  "实体",
  "私印",
  "电子书",
  "预定中",
  "购物车",
  SHIPPING_STATE,
  "无"
];

const CONFLICTING_STATES = ["预定中", "购物车", "无"];
const KNOWN_STATES = new Set<string>(OWNERSHIP_STATES);

export function normalizeOwnershipStates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const deduped: string[] = [];

  for (const value of values) {
    if (!KNOWN_STATES.has(value) || seen.has(value)) continue;
    seen.add(value);
    deduped.push(value);
  }

  // Pickers append the new selection. Resolve against that selection before deduplication hides it.
  let lastSide: "shipping" | "conflict" | null = null;
  for (const value of values) {
    if (value === SHIPPING_STATE) {
      lastSide = "shipping";
    } else if (CONFLICTING_STATES.includes(value)) {
      lastSide = "conflict";
    }
  }

  if (lastSide === "shipping") {
    return deduped.filter((state) => !CONFLICTING_STATES.includes(state));
  }
  if (lastSide === "conflict") {
    return deduped.filter((state) => state !== SHIPPING_STATE);
  }
  return deduped;
}
