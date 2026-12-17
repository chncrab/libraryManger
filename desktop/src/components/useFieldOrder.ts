import { useState } from "react";
import { loadJson, saveJson } from "../store";

const defaultAnchors: Record<string, string> = { wish: "reading", wishDate: "readStart", inventory: "tags" };

/**
 * 把存下来的键序套到当前键集合上。
 * 未知键（旧版本删掉的字段）丢掉，重复键只留第一次，新键按自然顺序补在后面。
 * 隐藏列也留在 keys 里，所以重新显示时会回到原来的位置。
 */
export function normalizeFieldOrder(keys: string[], saved: string[]): string[] {
  const exists = new Set(keys);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of saved) {
    if (!exists.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    const at = out.indexOf(defaultAnchors[key]);
    if (at < 0) out.push(key);
    else out.splice(at, 0, key);
  }
  return out;
}

function storedOrder(storageKey: string): string[] {
  const raw = loadJson<unknown>(storageKey, []);
  return Array.isArray(raw) ? raw.filter((key): key is string => typeof key === "string") : [];
}

/**
 * 表格列与详情行的本地顺序。按字段 key 记，不认位置，
 * 存 localStorage，与数据库、列宽各自独立。
 */
export function useFieldOrder(storageKey: string, keys: string[]) {
  const [saved, setSaved] = useState<string[]>(() => storedOrder(storageKey));
  const order = normalizeFieldOrder(keys, saved);

  const move = (from: string, to: string) => {
    const list = normalizeFieldOrder(keys, saved);
    const a = list.indexOf(from);
    const b = list.indexOf(to);
    if (a < 0 || b < 0 || a === b) return;
    const next = [...list];
    const [item] = next.splice(a, 1);
    next.splice(b, 0, item);
    setSaved(next);
    saveJson(storageKey, next);
  };

  return { order, move };
}
