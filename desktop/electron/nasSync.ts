import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { app, dialog, type BrowserWindow } from "electron";
import { openLibraryDb, type DB } from "./db";
import { nasConnection, nasSessionRequest } from "./nasClient";
import type { NasConnection, NasReadingRecord, NasSyncDirection, NasSyncResult } from "../shared/nas";
import type { LibraryPaths } from "./services/libraryService";
import { SyncError, writeSyncJson } from "./services/syncSnapshot";

export type LocalSyncLibrary = { db: DB; paths: LibraryPaths; pristine?: boolean };
export type SyncOutcome = NasSyncResult & { generation?: number };
type RecordMap = ReadonlyMap<string, NasReadingRecord>;
type ReadingState = { records: NasReadingRecord[]; revision: string; generation: number; stamp?: string };
type Remote = ReadingState & { bookIds: string[] };
type Unchanged = { unchanged: true; stamp: string; generation: number };
type Baseline = { records: NasReadingRecord[]; at: number; remoteStamp?: string; localStamp?: string };

export const nasLocalRoot = () => path.join(app.getPath("userData"), "nas-libraries");

export function nasLocalLibrary(account: NasConnection): string {
  if (!account.id) throw new SyncError("需要更新 NAS 服务端才能使用个人同步");
  const key = createHash("sha256").update(JSON.stringify([account.address, account.id])).digest("hex");
  return path.join(nasLocalRoot(), key);
}

function baseline(root: string): Baseline | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(root, "reading-sync.json"), "utf8")) as Baseline;
    if (Array.isArray(value.records) && Number.isFinite(value.at)) return value;
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return undefined;
}

export function lastReadingSync(account: NasConnection): number | undefined {
  try { return account.id ? baseline(nasLocalLibrary(account))?.at : undefined; }
  catch { return undefined; }
}

export const hasNasLocalCopy = (account: NasConnection): boolean =>
  fs.existsSync(path.join(nasLocalLibrary(account), "library.db"));

async function saveBaseline(root: string, value: Baseline): Promise<void> {
  const file = path.join(root, "reading-sync.json");
  for (let attempt = 0; ; attempt++) {
    try {
      writeSyncJson(file, value);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || attempt >= 4 || !["EPERM", "EBUSY", "EACCES"].includes(code || "")) throw error;
      // Windows 的索引或文件同步可能暂时占用目标，原子替换时短暂重试。
      await delay(40 * 2 ** attempt);
    }
  }
}

async function createCache(root: string, source: LocalSyncLibrary, seedReading: boolean): Promise<void> {
  fs.mkdirSync(path.dirname(root), { recursive: true });
  const stage = fs.mkdtempSync(path.join(path.dirname(root), ".library-"));
  try {
    const dbFile = path.join(stage, "library.db");
    await source.db.backup(dbFile);
    const db = openLibraryDb(dbFile);
    try {
      // An offline copy is a standalone library. It carries only this account's visible progress.
      if (!seedReading) db.exec("UPDATE books SET is_read = 0, is_reading = 0, read_start = '', read_date = '', rating = NULL");
      for (const table of ["reading_entries", "reading_wishes", "author_wishes", "author_picks", "author_favorites", "author_review_owners"]) {
        db.exec(`DELETE FROM ${table}${seedReading ? " WHERE account_id <> 'local'" : ""}`);
      }
      db.exec("DROP TABLE IF EXISTS nas_reading; DROP TABLE IF EXISTS nas_reading_migrations; DROP TABLE IF EXISTS nas_command_history");
    } finally { db.close(); }
    for (const [from, name] of [[source.paths.coverDir, "covers"], [source.paths.reviewDir, "reviews"]]) {
      if (fs.existsSync(from)) fs.cpSync(from, path.join(stage, name), { recursive: true, filter: (file) => !fs.lstatSync(file).isSymbolicLink() });
    }
    fs.renameSync(stage, root);
  } finally {
    if (fs.existsSync(stage)) fs.rmSync(stage, { recursive: true, force: true });
  }
}

function localRecords(db: DB): NasReadingRecord[] {
  const rows = db.prepare(`SELECT id AS bookId, is_read AS isRead, is_reading AS isReading, read_start AS readStart,
    read_date AS readDate, rating FROM books WHERE is_read <> 0 OR is_reading <> 0 OR read_start <> '' OR read_date <> '' OR rating > 0
    ORDER BY id`).all() as NasReadingRecord[];
  return rows.map(({ isRead, isReading, ...row }) => ({ bookId: row.bookId, isRead: Boolean(isRead),
    isReading: Boolean(isReading) && !isRead, readStart: row.readStart, readDate: row.readDate, rating: row.rating }));
}

const localBookIds = (db: DB): string[] => db.prepare("SELECT id FROM books ORDER BY id").pluck().all() as string[];
const localStamp = (records: NasReadingRecord[], ids: string[]): string =>
  createHash("sha256").update(JSON.stringify([records, ids])).digest("hex");

const entries = (records: NasReadingRecord[]) => new Map(records.map((record) => [record.bookId, record]));
const equal = (a?: NasReadingRecord, b?: NasReadingRecord) => !a || !b ? a === b :
  a.isRead === b.isRead && a.isReading === b.isReading && a.readStart === b.readStart && a.readDate === b.readDate && a.rating === b.rating;

// Three-way merge by book ID. An absent row represents empty reading progress.
function mergeRecords(base: RecordMap, local: RecordMap, remote: RecordMap) {
  const merged = new Map<string, NasReadingRecord>();
  const conflicts: string[] = [];
  for (const key of new Set([...base.keys(), ...local.keys(), ...remote.keys()])) {
    const before = base.get(key);
    const here = local.get(key);
    const there = remote.get(key);
    const localChanged = !equal(before, here);
    const remoteChanged = !equal(before, there);
    if (localChanged && remoteChanged && !equal(here, there)) conflicts.push(key);
    const value = !localChanged || remoteChanged ? there : here;
    if (value) merged.set(key, value);
  }
  return { merged, conflicts };
}

function replaceLocal(db: DB, root: string, current: RecordMap, desired: RecordMap, bookIds: Set<string>): void {
  const changes = [...new Set([...current.keys(), ...desired.keys()])]
    .filter((id) => bookIds.has(id) && !equal(current.get(id), desired.get(id)));
  if (!changes.length) return;
  const backups = path.join(root, "backups", "reading");
  fs.mkdirSync(backups, { recursive: true });
  writeSyncJson(path.join(backups, Date.now() + "-" + randomUUID() + ".json"), [...current.values()]);
  const update = db.prepare("UPDATE books SET is_read = ?, is_reading = ?, read_start = ?, read_date = ?, rating = ? WHERE id = ?");
  db.transaction(() => {
    for (const id of changes) {
      const row = desired.get(id);
      update.run(Number(row?.isRead ?? false), Number(row?.isReading ?? false), row?.readStart ?? "", row?.readDate ?? "", row?.rating ?? null, id);
    }
  })();
}

export async function synchronizeLibrary(win: BrowserWindow, account: NasConnection, direction: NasSyncDirection,
  getLocal: () => Promise<LocalSyncLibrary | null>): Promise<SyncOutcome> {
  if (account.grants?.reading === false) throw new SyncError("当前账号没有更新个人阅读的权限");
  const root = nasLocalLibrary(account);
  const dbFile = path.join(root, "library.db");
  if (!fs.existsSync(dbFile)) {
    const source = await getLocal();
    if (!source) return { message: "已取消同步", synced: false };
    const sourceIsNas = path.relative(nasLocalRoot(), source.paths.root).split(path.sep)[0] !== "..";
    await createCache(root, source, account.owner === true && !sourceIsNas);
  }
  const db = openLibraryDb(dbFile);
  try {
    const request = <T>(suffix: string, body?: unknown) => {
      if (nasConnection() !== account) throw new SyncError("NAS 账号已切换，请重新同步");
      return nasSessionRequest<T>(suffix, body);
    };
    const fetchReading = (stamp?: string) => request<Remote | Unchanged>(
      "/reading" + (stamp && /^[a-f\d]{64}$/.test(stamp) ? "?ifStamp=" + stamp : "")
    );
    const original = localRecords(db);
    const hereIds = localBookIds(db);
    const originalStamp = localStamp(original, hereIds);
    const unchanged = () => localStamp(localRecords(db), localBookIds(db)) === originalStamp;
    const prior = baseline(root);
    const remote = await fetchReading(direction === "auto" && prior?.localStamp === originalStamp ? prior.remoteStamp : undefined);
    if ("unchanged" in remote) {
      if (!prior || remote.stamp !== prior.remoteStamp || !unchanged()) {
        throw new SyncError("同步期间阅读记录已变化，请重新同步");
      }
      const syncedAt = Date.now();
      await saveBaseline(root, { ...prior, at: syncedAt });
      return { synced: true, syncedAt, changedNas: false, generation: remote.generation, message: "个人阅读记录没有变化" };
    }
    const sharedIds = new Set(remote.bookIds);
    const matched = new Set(hereIds.filter((id) => sharedIds.has(id)));
    if (!matched.size && sharedIds.size) throw new SyncError("本地副本和 NAS 没有相同书目。请使用同一书库的本地副本。");
    const subset = (rows: NasReadingRecord[]) => entries(rows.filter((row) => matched.has(row.bookId)));
    const here = subset(original);
    const there = subset(remote.records);
    let desired: RecordMap;
    if (direction === "auto") {
      const result = mergeRecords(subset(prior?.records || []), here, there);
      if (result.conflicts.length) return { synced: false,
        message: `${result.conflicts.length} 本书的阅读记录在两边均有改动，已保留双方。请选择同步方向。` };
      desired = result.merged;
    } else desired = direction === "push" ? here : there;
    const differences = [...matched].filter((id) => !equal(here.get(id), there.get(id)));
    if (differences.length || direction !== "auto") {
      const describe = (row?: NasReadingRecord) => row
        ? `${row.isRead ? "已读" : row.isReading ? "在读" : "未读"} · 开始 ${row.readStart || "—"} · 读完 ${row.readDate || "—"} · 评分 ${row.rating ?? "—"}`
        : "无记录";
      const title = db.prepare("SELECT title FROM books WHERE id = ?").pluck();
      const preview = differences.slice(0, 5).map((id) =>
        `${title.get(id) || id}\n本地 ${describe(here.get(id))}\nNAS ${describe(there.get(id))}`).join("\n\n");
      const confirm = await dialog.showMessageBox(win, {
        type: "warning", title: "预览个人阅读记录差异",
        message: direction === "auto" ? "自动同步阅读记录" : direction === "push" ? "本地同步到 NAS" : "NAS 同步到本地",
        detail: `账号 ${account.profile?.nickname || account.username} · ${account.address}\n${matched.size} 本书目编号相同，${differences.length} 本阅读记录不同。目标端的原记录会先备份。` +
          (preview ? `\n\n${preview}${differences.length > 5 ? "\n\n以上为前 5 条差异。" : ""}` : ""),
        buttons: ["取消", "备份并同步"], defaultId: 0, cancelId: 0, noLink: true
      });
      if (confirm.response !== 1) return { message: "已取消同步", synced: false };
    }
    if (!unchanged()) throw new SyncError("本地阅读记录已变化，请重新同步");
    const changedNas = [...new Set([...there.keys(), ...desired.keys()])].some((id) => !equal(there.get(id), desired.get(id)));
    let next: { stamp?: string; generation: number };
    if (changedNas) {
      next = await request<ReadingState>("/reading", { expected: remote.revision, expectedStamp: remote.stamp,
        records: [...remote.records.filter(({ bookId }) => !matched.has(bookId)), ...desired.values()] });
    } else {
      const verified = await fetchReading(remote.stamp);
      if (!("unchanged" in verified) && (verified.revision !== remote.revision ||
          verified.bookIds.length !== sharedIds.size || verified.bookIds.some((id) => !sharedIds.has(id)))) {
        throw new SyncError("NAS 阅读记录或书目已变化，请重新同步");
      }
      next = verified;
    }
    if (!unchanged()) throw new SyncError("本地阅读记录已变化，仍保留当前修改。请重新同步。");
    replaceLocal(db, root, entries(original), desired, matched);
    const syncedAt = Date.now();
    await saveBaseline(root, {
      records: [...desired.values()], at: syncedAt, remoteStamp: next.stamp,
      localStamp: localStamp(localRecords(db), hereIds)
    });
    return { synced: true, syncedAt, changedNas, generation: next.generation, message: "个人阅读记录已同步" };
  } finally { db.close(); }
}
