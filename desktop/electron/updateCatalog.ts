import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import bundledVersions from "../shared/releasedVersions.json";
import { readSmallJson, retryAfterTime } from "./httpJson";
import { parseUpdateManifest, type UpdateManifest } from "./releaseUpdates";

export const UPDATE_MANIFEST_URL = "https://chncrab.github.io/libraryManger/updates.json";
const bundledManifest = parseUpdateManifest(bundledVersions);
const MAX_BYTES = 16_384;
const MINUTE = 60_000;
const FRESH_FOR = 15 * MINUTE;

type CachedManifest = { manifest: UpdateManifest; checkedAt: number; etag?: string };
type Lookup = { versions: UpdateManifest; checkedAt?: number; message?: string };

function cleanEtag(value: unknown): string | undefined {
  return typeof value === "string" && /^(?:W\/)?"[\x21\x23-\x7e]{0,240}"$/.test(value) ? value : undefined;
}

async function loadCache(file: string, now: number): Promise<CachedManifest | undefined> {
  try {
    if ((await fs.stat(file)).size > MAX_BYTES) return undefined;
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    if (!Number.isSafeInteger(data?.checkedAt) || data.checkedAt <= 0 || data.checkedAt > now) return undefined;
    return { manifest: parseUpdateManifest(data.manifest), checkedAt: data.checkedAt, etag: cleanEtag(data.etag) };
  } catch {
    return undefined;
  }
}

async function saveCache(file: string, value: CachedManifest): Promise<void> {
  const temporary = file + "." + randomUUID() + ".tmp";
  try {
    await fs.writeFile(temporary, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

export function createUpdateLookup(
  file: string,
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  now = Date.now
): (refresh?: boolean) => Promise<Lookup> {
  let cached: CachedManifest | undefined;
  let checking: Promise<Lookup> | undefined;
  let retryAt = 0;
  let message: string | undefined;
  const ready = loadCache(file, now()).then((value) => { cached = value; });
  const result = (): Lookup => ({ versions: cached?.manifest ?? bundledManifest, checkedAt: cached?.checkedAt, message });

  async function fetchManifest(): Promise<Lookup> {
    try {
      const headers = new Headers({ Accept: "application/json" });
      if (cached?.etag) headers.set("If-None-Match", cached.etag);
      const response = await fetcher(UPDATE_MANIFEST_URL, { headers, redirect: "error", signal: AbortSignal.timeout(8_000) });
      if (response.status === 304 && cached?.etag) {
        cached = { ...cached, checkedAt: now() };
      } else if (response.ok) {
        const manifest = parseUpdateManifest(await readSmallJson(response, MAX_BYTES));
        cached = { manifest, checkedAt: now(), etag: cleanEtag(response.headers.get("etag")) };
      } else {
        const time = now();
        const missing = response.status === 404;
        retryAt = Math.max(time + (missing ? FRESH_FOR : MINUTE), retryAfterTime(response.headers.get("retry-after"), time) ?? 0);
        message = missing ? "在线版本清单暂未发布" : `暂时无法刷新版本清单（HTTP ${response.status}）`;
        await response.body?.cancel().catch(() => undefined);
        return result();
      }
      retryAt = 0;
      message = undefined;
      await saveCache(file, cached).catch(() => undefined);
    } catch {
      retryAt = now() + MINUTE;
      message = "暂时无法刷新版本清单";
    }
    return result();
  }

  return async (refresh = false) => {
    await ready;
    if (checking) return checking;
    const time = now();
    if (time < retryAt || (!message && cached && time - cached.checkedAt < (refresh ? MINUTE : FRESH_FOR))) return result();
    checking = fetchManifest().finally(() => { checking = undefined; });
    return checking;
  };
}
