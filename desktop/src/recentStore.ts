export type RecentItem = {
  kind: 'book' | 'series' | 'author' | 'review';
  id: string;
  title: string;
  detail: string;
  time: number;
  position?: number;
  view?: string;
  top?: number;
};

export type RecentTab = 'browse' | 'edit';

export interface RecentStore {
  list(tab: RecentTab): RecentItem[];
  add(tab: RecentTab, item: RecentItem): void;
  remove(tab: RecentTab, kind: RecentItem['kind'], id: string): void;
  clear(tab: RecentTab): void;
  paused(): boolean;
  pause(value: boolean): void;
}

const MAX_ITEMS = 100;
const KEY_PREFIX = 'recent-store';
const SIGNATURE_SEPARATOR = '\u0000';

// Per-key cache keeps behavior consistent even when localStorage throws
// (private mode, quota, or a storage implementation that appears later).
const cache = new Map<string, string | null>();

function tabKey(scope: string, tab: RecentTab): string {
  return `${KEY_PREFIX}:${encodeURIComponent(scope)}:${tab}`;
}

function pausedKey(scope: string): string {
  return `${KEY_PREFIX}:${encodeURIComponent(scope)}:paused`;
}

function readRaw(key: string): string | null {
  if (cache.has(key)) {
    return cache.get(key) ?? null;
  }
  let value: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') {
      value = localStorage.getItem(key);
    }
  } catch {
    value = null;
  }
  cache.set(key, value);
  return value;
}

function writeRaw(key: string, value: string | null): void {
  cache.set(key, value);
  try {
    if (typeof localStorage === 'undefined') {
      return;
    }
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // Storage is unavailable: the in-memory cache remains the fallback.
  }
}

function isKind(value: unknown): value is RecentItem['kind'] {
  return value === 'book' || value === 'series' || value === 'author' || value === 'review';
}

function sanitizeItem(value: unknown): RecentItem | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const kind = record.kind;
  if (!isKind(kind)) {
    return null;
  }
  const id = record.id;
  const title = record.title;
  const detail = record.detail;
  const time = record.time;
  if (typeof id !== 'string' || id.length === 0) {
    return null;
  }
  if (typeof title !== 'string' || typeof detail !== 'string') {
    return null;
  }
  if (typeof time !== 'number' || !Number.isFinite(time)) {
    return null;
  }
  const item: RecentItem = { kind, id, title, detail, time };
  const position = record.position;
  if (typeof position === 'number' && Number.isFinite(position)) {
    item.position = position;
  }
  const view = record.view;
  if (typeof view === 'string') {
    item.view = view;
  }
  const top = record.top;
  if (typeof top === 'number' && Number.isFinite(top)) {
    item.top = top;
  }
  return item;
}

function signatureOf(kind: RecentItem['kind'], id: string): string {
  return `${kind}${SIGNATURE_SEPARATOR}${id}`;
}

function readList(scope: string, tab: RecentTab): RecentItem[] {
  const raw = readRaw(tabKey(scope, tab));
  if (raw === null) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const items: RecentItem[] = [];
  const seen = new Set<string>();
  for (const entry of parsed) {
    const item = sanitizeItem(entry);
    if (item === null) {
      continue;
    }
    const signature = signatureOf(item.kind, item.id);
    if (seen.has(signature)) {
      continue;
    }
    seen.add(signature);
    items.push(item);
    if (items.length >= MAX_ITEMS) {
      break;
    }
  }
  return items;
}

function writeList(scope: string, tab: RecentTab, items: RecentItem[]): void {
  try {
    writeRaw(tabKey(scope, tab), JSON.stringify(items));
  } catch {
    // Serialization of sanitized items cannot normally fail; ignore if it does.
  }
}

function readPaused(scope: string): boolean {
  return readRaw(pausedKey(scope)) === '1';
}

export function recentStore(scope: string): RecentStore {
  return {
    list(tab) {
      return readList(scope, tab);
    },
    add(tab, item) {
      if (readPaused(scope)) {
        return;
      }
      const clean = sanitizeItem(item);
      if (clean === null) {
        return;
      }
      const signature = signatureOf(clean.kind, clean.id);
      const items = readList(scope, tab).filter(
        (existing) => signatureOf(existing.kind, existing.id) !== signature,
      );
      items.unshift(clean);
      writeList(scope, tab, items.slice(0, MAX_ITEMS));
    },
    remove(tab, kind, id) {
      const items = readList(scope, tab).filter(
        (existing) => !(existing.kind === kind && existing.id === id),
      );
      writeList(scope, tab, items);
    },
    clear(tab) {
      writeRaw(tabKey(scope, tab), null);
    },
    paused() {
      return readPaused(scope);
    },
    pause(value) {
      writeRaw(pausedKey(scope), value ? '1' : '0');
    },
  };
}
