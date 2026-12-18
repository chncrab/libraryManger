import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { desktopPreferenceFormats, isViewPreferenceKey, normalizeViewPreferences, type ViewPreferences } from "../../shared/viewPreferences";
import type { BookAiSettings } from "../../shared/bookAi";

/**
 * 一个书库就是一个普通文件夹，里面装着自己全部的用户数据。
 * 换机器、重装软件只要把这个文件夹搬过去，软件里看到的东西一模一样。
 *
 *   我的书库/
 *     library.db     书目、作者、分类、评分、书评正文
 *     covers/        封面图
 *     reviews/       书评 markdown，与库双向同步
 *     backups/       每次启动自动留的库备份
 *     .booklib.json  标识文件，写清这是哪个版本的库
 *
 * 程序本身不碰这个文件夹之外的用户数据。软件的配置（记得哪个书库、窗口多大）
 * 放在 userData 里，那份丢了也不影响书。
 */

export interface LibraryPaths {
  root: string;
  dbFile: string;
  coverDir: string;
  reviewDir: string;
  backupDir: string;
  markFile: string;
}

export const MARK_NAME = ".booklib.json";
export const DB_NAME = "library.db";

export function pathsOf(root: string): LibraryPaths {
  const r = path.resolve(root);
  return {
    root: r,
    dbFile: path.join(r, DB_NAME),
    coverDir: path.join(r, "covers"),
    reviewDir: path.join(r, "reviews"),
    backupDir: path.join(r, "backups"),
    markFile: path.join(r, MARK_NAME)
  };
}

/** 目录建齐。重复调用没有副作用，打开旧库时也走一遍，缺什么补什么 */
export function ensureStructure(root: string, createReviewDir = true): LibraryPaths {
  const p = pathsOf(root);
  for (const d of [p.root, p.coverDir, ...(createReviewDir ? [p.reviewDir] : []), p.backupDir]) {
    fs.mkdirSync(d, { recursive: true });
  }
  if (!fs.existsSync(p.markFile)) {
    fs.writeFileSync(
      p.markFile,
      JSON.stringify({ kind: "booklib-library", version: 1, createdAt: new Date().toISOString() }, null, 2),
      "utf8"
    );
  }
  return p;
}

/** 认库只看有没有 library.db。`.booklib.json` 只是标记，老的库没有也照开 */
export function isLibrary(root: string): boolean {
  try {
    return fs.existsSync(path.join(path.resolve(root), DB_NAME));
  } catch {
    return false;
  }
}

export function libraryEmpty(root: string): boolean {
  try {
    return fs.readdirSync(path.resolve(root)).length === 0;
  } catch {
    return false;
  }
}

/** 书库里各处的文件数，选择界面与自检用 */
export function survey(root: string): { db: boolean; books: number; covers: number; reviews: number } {
  const p = pathsOf(root);
  const count = (d: string, re?: RegExp) => {
    try {
      const all = fs.readdirSync(d);
      return re ? all.filter((f) => re.test(f)).length : all.length;
    } catch {
      return 0;
    }
  };
  return { db: fs.existsSync(p.dbFile), books: 0, covers: count(p.coverDir), reviews: count(p.reviewDir, /\.md$/i) };
}

/* ---- 软件自己的配置：书库位置、备份与界面偏好 ---- */

export interface AppConfig {
  root: string;
  recent: string[];
  autoBackup?: boolean;
  backupKeep?: number;
  viewPreferences?: ViewPreferences;
  desktopPreferencesMigrated?: boolean;
  bookAi?: { settings: BookAiSettings; encrypted?: string; doubanIntervalMigrated?: boolean };
}

export function clampBackupKeep(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return 8;
  return Math.max(1, Math.min(50, Math.round(n)));
}

export function readConfig(userData: string): AppConfig {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(userData, "config.json"), "utf8")) as Partial<AppConfig>;
    return {
      root: typeof c.root === "string" ? c.root : "",
      recent: Array.isArray(c.recent) ? c.recent.filter((x) => typeof x === "string").slice(0, 8) : [],
      autoBackup: typeof c.autoBackup === "boolean" ? c.autoBackup : true,
      backupKeep: clampBackupKeep(c.backupKeep),
      ...(c.desktopPreferencesMigrated === true ? { desktopPreferencesMigrated: true } : {}),
      ...(c.bookAi && typeof c.bookAi === "object" && !Array.isArray(c.bookAi) ? { bookAi: c.bookAi } : {}),
      ...(c.viewPreferences !== undefined ? { viewPreferences: normalizeViewPreferences(c.viewPreferences) } : {})
    };
  } catch {
    return { root: "", recent: [], autoBackup: true, backupKeep: 8 };
  }
}

export function writeConfig(userData: string, cfg: AppConfig): boolean {
  const temporary = path.join(userData, "config." + randomUUID() + ".tmp");
  try {
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify(cfg, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
    fs.renameSync(temporary, path.join(userData, "config.json"));
    return true;
  } catch (e) {
    console.error("[config] 写不进去", e);
    try { fs.rmSync(temporary, { force: true }); } catch { /* 保留原配置 */ }
    return false;
  }
}

export function loadViewPreferences(userData: string, legacy: unknown): ViewPreferences {
  const config = readConfig(userData);
  if (config.viewPreferences && config.desktopPreferencesMigrated) return config.viewPreferences;
  const old = normalizeViewPreferences(legacy);
  const viewPreferences = config.viewPreferences ?? old;
  if (config.viewPreferences) {
    for (const key of Object.keys(desktopPreferenceFormats) as (keyof typeof desktopPreferenceFormats)[]) {
      if (viewPreferences[key] === undefined && old[key] !== undefined) viewPreferences[key] = old[key];
    }
  }
  writeConfig(userData, { ...config, viewPreferences, desktopPreferencesMigrated: true });
  return viewPreferences;
}

export function setViewPreference(userData: string, key: unknown, value: unknown): boolean {
  if (!isViewPreferenceKey(key)) return false;
  const config = readConfig(userData);
  const viewPreferences = config.viewPreferences ?? {};
  if (value === null) {
    if (!Object.hasOwn(viewPreferences, key)) return true;
    delete viewPreferences[key];
  } else {
    const clean = normalizeViewPreferences({ [key]: value })[key];
    if (clean === undefined) return false;
    if (JSON.stringify(viewPreferences[key]) === JSON.stringify(clean)) return true;
    viewPreferences[key] = clean;
  }
  return writeConfig(userData, { ...config, viewPreferences });
}

export function rememberRoot(userData: string, root: string): AppConfig {
  const c = readConfig(userData);
  const r = path.resolve(root);
  const recent = [r, ...c.recent.filter((x) => path.resolve(x) !== r)].slice(0, 8);
  const next: AppConfig = { ...c, root: r, recent };
  writeConfig(userData, next);
  return next;
}

export function forgetRecent(userData: string, root: string): AppConfig {
  const c = readConfig(userData);
  const r = path.resolve(root);
  const next: AppConfig = { ...c, recent: c.recent.filter((x) => path.resolve(x) !== r) };
  writeConfig(userData, next);
  return pruneRecent(next);
}

export function getAutoBackupConfig(userData: string): { enabled: boolean; keep: number } {
  const c = readConfig(userData);
  return { enabled: c.autoBackup !== false, keep: clampBackupKeep(c.backupKeep) };
}

export function setAutoBackupConfig(
  userData: string,
  patch: { enabled?: boolean; keep?: number }
): { enabled: boolean; keep: number } {
  const c = readConfig(userData);
  const enabled = typeof patch.enabled === "boolean" ? patch.enabled : c.autoBackup !== false;
  const keep = patch.keep !== undefined ? clampBackupKeep(patch.keep) : clampBackupKeep(c.backupKeep);
  writeConfig(userData, { ...c, autoBackup: enabled, backupKeep: keep });
  return { enabled, keep };
}

/** 记过但已经被删掉或挪走的书库，别在最近列表里留着误导人 */
export function pruneRecent(cfg: AppConfig): AppConfig {
  return { ...cfg, recent: cfg.recent.filter((r) => isLibrary(r)) };
}

/**
 * 自己走一遍目录，逐个文件复制并顺手计数。
 * 不用 fs.cpSync：它一次吞掉整棵子树，复制到哪一步、有多少个文件都拿不到，
 * 中途失败也没有可回退的细粒度信息。
 */
function copyTree(from: string, to: string): number {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    let n = 0;
    for (const name of fs.readdirSync(from)) {
      n += copyTree(path.join(from, name), path.join(to, name));
    }
    return n;
  }
  fs.copyFileSync(from, to);
  return 1;
}

/**
 * 整个书库复制一份到别处，用于备份到移动硬盘或换机器。
 * backups 不跟着走，那是这台机器的历史，搬过去只会占地方。
 * library.db 的 -wal/-shm 跟着一起走，库里还开着的时候靠这两个文件恢复。
 */
export function copyLibrary(srcRoot: string, target: string): { ok: boolean; msg?: string; files: number } {
  const src = path.resolve(srcRoot);
  const dst = path.resolve(target);
  if (src === dst) return { ok: false, msg: "目标就是当前书库", files: 0 };
  if (dst.startsWith(src + path.sep)) return { ok: false, msg: "不能复制到书库自己里面", files: 0 };
  if (!isLibrary(src)) return { ok: false, msg: "当前书库不完整，找不到 library.db", files: 0 };
  try {
    fs.mkdirSync(dst, { recursive: true });
    let files = 0;
    for (const name of fs.readdirSync(src)) {
      if (name === "backups") continue;
      files += copyTree(path.join(src, name), path.join(dst, name));
    }
    return { ok: true, files };
  } catch (e) {
    return { ok: false, msg: e instanceof Error ? e.message : String(e), files: 0 };
  }
}
