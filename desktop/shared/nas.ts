import type {
  BookRow, CatNode, Facets, FieldDef, ListResult, ReadEntry, ReadStats,
  ReviewFileContent, ReviewRow, SeriesInfo, ViewConfigResult
} from "./types";

export const NAS_API_VERSION = 1;
export const NAS_API_PATH = "/api/v1";

export const NAS_GRANTS = ["reading", "metadata", "addBooks", "deleteBooks"] as const;
export type NasGrant = typeof NAS_GRANTS[number];
export type NasGrants = Record<NasGrant, boolean>;
export type NasProfile = { nickname: string; avatar: string | null };
export type NasProfilePatch = { nickname?: string; avatar?: string | null };
export type NasAppearance = { theme: "dark" | "light"; darkPreset: string; lightPreset: string; buttonStyle: string };

export interface NasLibrary {
  name: string;
  readOnly: boolean;
}

export interface NasConnection extends NasLibrary {
  address: string;
  username: string;
  serverVersion?: string;
  id?: string;
  profile?: NasProfile;
  grants?: NasGrants;
  admin?: boolean;
  owner?: boolean;
  appearance?: NasAppearance;
  layout?: "grid" | "table";
  lastSyncedAt?: number;
  notice?: string;
  offline?: boolean;
  confirmedAt?: number;
}

export type NasSavedLogin = Pick<NasConnection, "address"> & { username: string; nickname?: string };
export type NasSyncDirection = "auto" | "push" | "pull";
export type NasStatus = "local" | "connected" | "connecting" | "offline" | "syncing" | "synced";
export type NasActivity = {
  refreshedAt?: number;
  confirmedAt?: number;
  save?: "saving" | "pending" | "saved" | "error";
  error?: string;
};
export type NasSyncResult = { message: string; synced: boolean; changedNas?: boolean; syncedAt?: number };

export interface NasReadingRecord {
  bookId: string;
  isRead: boolean;
  isReading: boolean;
  readStart: string;
  readDate: string;
  rating: number | null;
}

export interface NasBooksQuery {
  q?: string;
  media?: string;
  category?: string;
  view?: string;
  offset?: number;
  limit?: number;
}

export interface NasMetadata {
  categories: CatNode[];
  facets: Facets;
  fields: FieldDef[];
  views: ViewConfigResult;
}

export interface NasBookDetail {
  book: BookRow;
  review: ReviewFileContent | null;
}

export interface NasSeriesDetail {
  books: BookRow[];
  review: ReviewFileContent | null;
}

export interface NasReviewRef {
  kind: ReviewRow["kind"];
  id: number;
}

export interface NasReads {
  metadata: [void, NasMetadata];
  books: [NasBooksQuery, ListResult];
  book: [string, NasBookDetail];
  series: [NasBooksQuery, { total: number; rows: SeriesInfo[] }];
  seriesDetail: [number, NasSeriesDetail];
  reviews: [string, ReviewRow[]];
  review: [NasReviewRef, ReviewFileContent];
  timeline: [void, ReadEntry[]];
  stats: [void, ReadStats];
}

export type NasResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: "auth" | "connection" | "request" | "version"; message: string };

export interface NasApi {
  probe(address: string): Promise<NasResult<{ version: number; serverVersion?: string }>>;
  login(address: string, username: string, password: string): Promise<NasResult<NasConnection>>;
  logout(): Promise<void>;
  current(): Promise<NasConnection | null>;
  refresh(): Promise<void>;
  cacheInfo(): Promise<NasResult<{ bytes: number; limit: number; confirmedAt?: number }>>;
  clearCache(): Promise<NasResult<true>>;
  onConnection(cb: (connection: NasConnection) => void): () => void;
  onActivity(cb: (activity: NasActivity) => void): () => void;
  setUnsaved(unsaved: boolean): void;
  hasLegacyCopy(): Promise<boolean>;
  savedLogin(): Promise<NasSavedLogin | null>;
  savedAccounts(): Promise<NasSavedLogin[]>;
  changePassword(current: string, next: string): Promise<NasResult<{ notice?: string }>>;
  getProfile(): Promise<NasResult<NasProfile>>;
  updateProfile(patch: NasProfilePatch): Promise<NasResult<NasProfile>>;
  saveAppearance(appearance: NasAppearance): Promise<NasResult<{ ok: true }>>;
  openOffline(): Promise<NasResult<true>>;
  sync(direction: NasSyncDirection): Promise<NasResult<NasSyncResult>>;
  onStatus(cb: (status: NasStatus) => void): () => void;
  onRefreshRequired(cb: () => void): () => void;
  onExpired(cb: () => void): () => void;
  onNotice(cb: (message: string) => void): () => void;
  read<K extends keyof NasReads>(operation: K, args: NasReads[K][0]): Promise<NasResult<NasReads[K][1]>>;
}
