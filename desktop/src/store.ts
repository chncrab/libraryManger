import api from "./api";
import {
  isViewPreferenceKey, normalizeViewPreferences, viewPreferenceFormats, type ViewPreferences
} from "../shared/viewPreferences";

const PREFIX = "booklib.";
let viewPreferences: ViewPreferences | undefined;

/** 在挂载界面前，从旧 localStorage 一次迁移视图偏好到本机配置。 */
export async function initializeViewPreferences(): Promise<void> {
  const legacy: Record<string, unknown> = {};
  for (const [key, format] of Object.entries(viewPreferenceFormats)) {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      if (raw !== null) legacy[key] = format === "text" ? raw : JSON.parse(raw);
    } catch { /* 忽略损坏的旧值 */ }
  }
  const clean = normalizeViewPreferences(legacy);
  try {
    viewPreferences = await api.loadViewPreferences(clean);
  } catch {
    viewPreferences = clean;
  }
}

function saveViewPreference(key: string, value: unknown): void {
  if (!viewPreferences || !isViewPreferenceKey(key)) return;
  if (value === null) {
    if (!Object.hasOwn(viewPreferences, key)) return;
    delete viewPreferences[key];
  } else {
    const clean = normalizeViewPreferences({ [key]: value })[key];
    if (clean === undefined || JSON.stringify(viewPreferences[key]) === JSON.stringify(clean)) return;
    viewPreferences[key] = clean;
    value = clean;
  }
  void api.setViewPreference(key, value).catch(() => undefined);
}

export function loadJson<T>(key: string, def: T): T {
  if (viewPreferences && isViewPreferenceKey(key)) return (viewPreferences[key] as T | undefined) ?? def;
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return def;
    return JSON.parse(raw) as T;
  } catch {
    return def;
  }
}

export function saveJson(key: string, value: unknown): void {
  saveViewPreference(key, value);
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* 存不下就算了，不影响使用 */
  }
}

export function loadStr(key: string, def: string): string {
  if (viewPreferences && isViewPreferenceKey(key)) {
    const value = viewPreferences[key];
    return typeof value === "string" && value ? value : def;
  }
  try {
    return localStorage.getItem(PREFIX + key) || def;
  } catch {
    return def;
  }
}

export function saveStr(key: string, value: string): void {
  saveViewPreference(key, value);
  try {
    localStorage.setItem(PREFIX + key, value);
  } catch {
    /* 同上 */
  }
}

export function removePref(key: string): void {
  saveViewPreference(key, null);
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* 同上 */
  }
}
