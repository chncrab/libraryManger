import type { SortSpec } from "./types";

export const desktopPreferenceFormats = {
  theme: "text",
  darkPreset: "text",
  lightPreset: "text",
  buttonStyle: "text",
  tagScheme: "text",
  ratingScheme: "text",
  reduceMotion: "text",
  catalogAppearance: "jsonObject",
  confirmBookDelete: "text",
  nasAddress: "text"
} as const;

export const viewPreferenceFormats = {
  ...desktopPreferenceFormats,
  bookColumnWidths: "numberMap",
  sheetLayouts: "jsonObject",
  seriesColumnWidths: "numberMap",
  tableZoomSize: "number",
  "shelfZoom.book": "number",
  "shelfZoom.series": "number",
  readAxisZoom: "number",
  readFeedZoom: "number",
  readAxisCoverScale: "number",
  readFeedRowZoom: "number",
  reviewZoom: "number",
  reviewAsideW: "number",
  settingsDialogSize: "numberMap",
  bookFieldOrder: "strings",
  seriesFieldOrder: "strings",
  detailFieldOrder: "strings",
  detailLayouts: "jsonObject",
  facetLayouts: "jsonObject",
  personalCatalogViews: "jsonObject",
  catalogViewLayouts: "jsonObject",
  cols: "strings",
  sorts: "sorts",
  seriesSorts: "sorts",
  authorIndexSort: "text",
  serSort: "text",
  readLayout: "text",
  readMode: "text",
  readSubTab: "text",
  readRange: "text",
  homeModules: "jsonObject",
  startupView: "text",
  lastPage: "text",
  lastViewId: "text",
  tableContextFilter: "text",
  shelfContextFilter: "text",
  nasViewLocations: "locations"
} as const;

export type ViewPreferenceKey = keyof typeof viewPreferenceFormats;
export type ViewPreferences = Partial<Record<ViewPreferenceKey, unknown>>;
export type ViewLocation = { page: string; viewId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isSortSpec(value: unknown): value is SortSpec {
  return isRecord(value) && typeof value.key === "string" && (value.dir === 1 || value.dir === -1);
}

function normalizeSortPreference(value: unknown): string | SortSpec[] | undefined {
  if (typeof value === "string") return value; // 兼容旧版只保存单个排序键的格式。
  if (!Array.isArray(value)) return undefined;
  const sorts = value.filter(isSortSpec).map(({ key, dir }) => ({ key, dir }));
  return value.length === 0 || sorts.length > 0 ? sorts : undefined;
}

function normalizeViewLocations(value: unknown): Record<string, ViewLocation> | undefined {
  if (!isRecord(value)) return undefined;
  const locations = new Map<string, ViewLocation>();
  for (const [key, entry] of Object.entries(value)) {
    if (isRecord(entry) && typeof entry.page === "string" && typeof entry.viewId === "string") {
      locations.set(key, { page: entry.page, viewId: entry.viewId });
    }
  }
  return Object.fromEntries(locations);
}

const normalize = {
  jsonObject: (value: unknown) => isRecord(value) && JSON.stringify(value).length <= 300_000 ? value : undefined,
  text: (value: unknown) => typeof value === "string" ? value : undefined,
  number: (value: unknown) => isFiniteNumber(value) ? value : undefined,
  strings: (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined,
  numberMap: (value: unknown) => isRecord(value)
    ? Object.fromEntries(Object.entries(value).filter(([, item]) => isFiniteNumber(item)))
    : undefined,
  sorts: normalizeSortPreference,
  locations: normalizeViewLocations
};

export function isViewPreferenceKey(key: unknown): key is ViewPreferenceKey {
  return typeof key === "string" && Object.hasOwn(viewPreferenceFormats, key);
}

export function normalizeViewPreferences(value: unknown): ViewPreferences {
  if (!isRecord(value)) return {};
  const preferences: ViewPreferences = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!isViewPreferenceKey(key)) continue;
    const clean = normalize[viewPreferenceFormats[key]](raw);
    if (clean !== undefined) preferences[key] = clean;
  }
  return preferences;
}
