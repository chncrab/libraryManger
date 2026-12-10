import { app } from "electron";
import path from "node:path";
import type { NasConnection } from "../shared/nas";
import { DiskCache } from "./diskCache";

const MiB = 1024 * 1024;
export const NAS_CACHE_LIMIT = 512 * MiB;
const LOGIN_SCOPE = "confirmed-logins";
let disk: DiskCache | undefined;
const storage = () => disk ??= new DiskCache(path.join(app.getPath("userData"), "nas-browse-cache-v1"), NAS_CACHE_LIMIT, 24 * MiB);

export const cacheScope = ({ address, id, username }: NasConnection): string =>
  JSON.stringify([address, id ?? "", username]);

function loginKey(address: string, username: string): string {
  return JSON.stringify([address, username]);
}

export function readNasCache<T>(scope: string, key: string): T | undefined {
  try {
    const bytes = storage().read(scope, key);
    return bytes && JSON.parse(bytes.toString("utf8")) as T;
  } catch {
    return undefined;
  }
}

export function writeNasCache(scope: string, key: string, value: unknown): void {
  try {
    storage().write(scope, key, Buffer.from(JSON.stringify(value)));
  } catch { /* 浏览数据可重新请求。 */ }
}

export function cachedNasLogin(address: string, username: string): NasConnection | undefined {
  const saved = readNasCache<NasConnection>(LOGIN_SCOPE, loginKey(address, username));
  if (saved?.address === address && saved.username === username && typeof saved.id === "string" && saved.id &&
      typeof saved.name === "string" && storage().size(cacheScope(saved)) > 0) return saved;
}

export function cacheNasLogin(connection: NasConnection): void {
  const { address, username, id, name, layout, serverVersion, profile } = connection;
  if (!id) return;
  writeNasCache(LOGIN_SCOPE, loginKey(address, username), {
    address, username, id, name, layout, serverVersion, readOnly: true,
    profile: profile && { nickname: profile.nickname, avatar: null }
  });
}

export const nasCacheBytes = (scope: string) => storage().size(scope);
export const clearNasCache = (scope: string) => storage().clear(scope);
export const readNasConfirmation = (scope: string) => readNasCache<number>(LOGIN_SCOPE, "confirmed:" + scope);
export const writeNasConfirmation = (scope: string, time: number) => writeNasCache(LOGIN_SCOPE, "confirmed:" + scope, time);
export const readNasCoverBytes = (scope: string, id: string) => storage().read(scope, "image:" + id);
export const writeNasCoverBytes = (scope: string, id: string, value: Buffer) => storage().write(scope, "image:" + id, value);
