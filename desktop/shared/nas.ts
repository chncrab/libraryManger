import type {
  BookRow, CatNode, Facets, FieldDef, ListResult, ReadEntry, ReadStats,
  ReviewFileContent, ReviewRow, SeriesInfo, ViewConfigResult
} from "./types";

export const NAS_API_VERSION = 1;
export const NAS_API_PATH = "/api/v1";

export interface NasLibrary {
  name: string;
  readOnly: boolean;
}

export interface NasConnection extends NasLibrary {
  address: string;
  username: string;
  id?: string;
  notice?: string;
}

export type NasSavedLogin = Pick<NasConnection, "address"> & { username: string };
export type NasSyncDirection = "auto" | "push" | "pull";
export type NasStatus = "local" | "connected" | "offline" | "syncing" | "synced";
export type NasSyncResult = { message: string; synced: boolean; changedNas?: boolean };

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
  probe(address: string): Promise<NasResult<{ version: number }>>;
  login(address: string, username: string, password: string): Promise<NasResult<NasConnection>>;
  logout(): Promise<void>;
  current(): Promise<NasConnection | null>;
  savedLogin(): Promise<NasSavedLogin | null>;
  savedAccounts(): Promise<NasSavedLogin[]>;
  changePassword(current: string, next: string): Promise<NasResult<{ notice?: string }>>;
  sync(direction: NasSyncDirection): Promise<NasResult<NasSyncResult>>;
  onStatus(cb: (status: NasStatus) => void): () => void;
  onExpired(cb: () => void): () => void;
  onNotice(cb: (message: string) => void): () => void;
  read<K extends keyof NasReads>(operation: K, args: NasReads[K][0]): Promise<NasResult<NasReads[K][1]>>;
}
