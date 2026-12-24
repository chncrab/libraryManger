export type HomeModuleId = "current" | "month" | "wishes" | "added" | "anniversary";

export interface HomeModuleConfig {
  id: HomeModuleId;
  limit: number;
  visible: boolean;
}

export const HOME_MODULE_LABELS: Record<HomeModuleId, string> = {
  current: "手边在读",
  month: "本月阅读",
  wishes: "最近想读",
  added: "最近入藏",
  anniversary: "那年今日"
};

export const DEFAULT_HOME_MODULES: HomeModuleConfig[] = [
  { id: "current", limit: 4, visible: true },
  { id: "month", limit: 0, visible: true },
  { id: "wishes", limit: 5, visible: true },
  { id: "added", limit: 5, visible: true },
  { id: "anniversary", limit: 5, visible: true }
];

const VALID_IDS = new Set<HomeModuleId>(["current", "month", "wishes", "added", "anniversary"]);

export function normalizeHomeModules(raw: unknown): HomeModuleConfig[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<HomeModuleId>();
  const result: HomeModuleConfig[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Partial<HomeModuleConfig>;
    if (typeof entry.id !== "string" || !VALID_IDS.has(entry.id as HomeModuleId)) continue;
    const id = entry.id as HomeModuleId;
    if (seen.has(id)) continue;
    seen.add(id);
    const fallback = DEFAULT_HOME_MODULES.find((def) => def.id === id)!;
    const limit = id === "month"
      ? 0
      : typeof entry.limit === "number" && Number.isFinite(entry.limit)
        ? Math.max(1, Math.min(12, Math.floor(entry.limit)))
        : fallback.limit;
    result.push({ id, limit, visible: typeof entry.visible === "boolean" ? entry.visible : fallback.visible });
  }
  for (const def of DEFAULT_HOME_MODULES) {
    if (!seen.has(def.id)) result.push({ ...def });
  }
  return result;
}

export interface HomeBookItem {
  id: string;
  title: string;
  authors: string[];
  mediaType: string;
  cover: string;
  coverV: string;
  day: string;
  readingId?: number;
}

export interface HomeAnniversaryItem extends HomeBookItem {
  year: number;
  rating: number | null;
  note: string;
}

export interface ReadingHomeData {
  today: string;
  emptyLibrary: boolean;
  inProgress: HomeBookItem[];
  monthSummary: {
    month: string;
    worksCount: number;
    readsCount: number;
    activeCount: number;
    avgWorkScore: number | null;
  };
  recentWishes: HomeBookItem[];
  recentAdded: HomeBookItem[];
  onThisDay: HomeAnniversaryItem[];
}
