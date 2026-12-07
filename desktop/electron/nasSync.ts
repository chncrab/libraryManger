import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dialog, type BrowserWindow } from "electron";
import type { DB } from "./db";
import { callNasCommand, nasConnection, nasSessionRequest } from "./nasClient";
import type { NasConnection, NasSyncDirection, NasSyncResult } from "../shared/nas";
import type { LibraryPaths } from "./services/libraryService";
import { reconcileReviewFiles } from "./services/reviewFiles";
import {
  applySyncSnapshot, captureSync, readSyncChunk, revisionValid, SyncError, syncChunk, SYNC_CHUNK, writeSyncJson, type SyncRevision
} from "./services/syncSnapshot";

export type LocalSyncLibrary = { db: DB; paths: LibraryPaths; pristine?: boolean };
type Snapshot = { id: string; revision: SyncRevision; pristine: boolean; generation: number };
export type SyncOutcome = NasSyncResult & { generation?: number };

function baseline(file: string): { local: SyncRevision; remote: SyncRevision } | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    if (revisionValid(value?.local) && revisionValid(value?.remote)) return value;
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return undefined;
}

function changed(now: SyncRevision, before: SyncRevision): boolean {
  // Observation time is monotonic on each device. The digest catches deleted files and timestamp-preserving edits.
  return now.time > before.time || now.hash !== before.hash;
}

export async function synchronizeLibrary(win: BrowserWindow, account: NasConnection, direction: NasSyncDirection,
  getLocal: () => Promise<LocalSyncLibrary | null>): Promise<SyncOutcome> {
  if (!account.id) throw new SyncError("需要更新 NAS 服务端才能使用同步");
  const flush = await callNasCommand<{ ok: boolean; msg?: string }>("reviews:flush");
  if (!flush?.ok) throw new SyncError(flush?.msg || "有 NAS 书评尚未保存，请先处理再同步");
  const local = await getLocal();
  if (!local) return { message: "已取消同步", synced: false };
  const { db, paths } = local;
  const accountKey = createHash("sha256").update(JSON.stringify([account.address, account.id])).digest("hex");
  const stateFile = path.join(paths.backupDir, ".sync-account-" + accountKey + ".json");
  const prior = baseline(stateFile);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-sync-"));
  const outgoing = path.join(directory, "local.snapshot");
  const incoming = path.join(directory, "nas.snapshot");
  const tasks = new Set<string>();
  const request = <T>(action: string, body: unknown) => {
    if (nasConnection() !== account) throw new SyncError("NAS 账号已切换，请重新同步");
    return nasSessionRequest<T>("/sync/" + action, body);
  };
  const complete = (revision: SyncRevision, generation: number, message: string, changedNas = false) => {
    const now = captureSync(db, paths);
    if (now.hash !== revision.hash) throw new SyncError("本地书库在同步期间已经变化，请重新同步");
    writeSyncJson(stateFile, { local: now, remote: revision });
    return { message, synced: true, generation, changedNas };
  };
  try {
    reconcileReviewFiles(db, paths.reviewDir, true);
    const here = captureSync(db, paths, outgoing);
    const remote = await request<Snapshot>("snapshot", {});
    if (!remote || typeof remote.id !== "string" || !revisionValid(remote.revision)) throw new SyncError("NAS 返回的同步版本无效");
    tasks.add(remote.id);
    if (here.hash === remote.revision.hash) return complete(remote.revision, remote.generation, "本地与 NAS 内容一致");

    if (direction === "auto") {
      if (prior) {
        const localChanged = changed(here, prior.local);
        const remoteChanged = changed(remote.revision, prior.remote);
        if (localChanged !== remoteChanged) direction = localChanged ? "push" : "pull";
      } else if (remote.pristine) direction = "push";
      else if (local.pristine) direction = "pull";
      if (direction === "auto") {
        return { message: prior ? "本地和 NAS 都有改动，已保留两边。请手动选择同步方向。"
          : "两边还没有共同的同步版本。请先手动选择一次同步方向。", synced: false };
      }
    } else {
      const push = direction === "push";
      const time = (value: number) => new Date(value).toLocaleString("zh-CN", { hour12: false });
      const confirm = await dialog.showMessageBox(win, {
        type: "warning", title: "确认同步方向", message: push ? "本地同步到 NAS" : "NAS 同步到本地",
        detail: `本地书库：${paths.root}\nNAS：${account.address} · ${account.username}\n本地版本：${time(here.time)}\nNAS 版本：${time(remote.revision.time)}\n\n${push ? "NAS" : "本地"}的书目、封面和书评将以来源书库为准。覆盖前会在目标书库的 backups 目录保存完整快照。`,
        buttons: ["取消", "备份并同步"], defaultId: 0, cancelId: 0, noLink: true
      });
      if (confirm.response !== 1) return { message: "已取消同步", synced: false };
    }

    if (direction === "push") {
      await request("close", { id: remote.id });
      tasks.delete(remote.id);
      const { id } = await request<{ id: string }>("upload", { revision: here, expected: remote.revision.hash });
      tasks.add(id);
      for (let offset = 0; offset < here.size; offset += SYNC_CHUNK) {
        const bytes = readSyncChunk(outgoing, offset, here.size);
        const ack = await request<{ offset: number }>("chunk", { id, offset, data: bytes.toString("base64") });
        if (ack.offset !== offset + bytes.length) throw new SyncError("NAS 未确认同步数据，请重试");
      }
      if (captureSync(db, paths).hash !== here.hash) throw new SyncError("本地书库在同步期间已经变化，请重试");
      const { generation, revision } = await request<{ generation: number; revision: SyncRevision }>("apply", { id });
      tasks.delete(id);
      if (!revisionValid(revision) || revision.hash !== here.hash) throw new SyncError("NAS 未确认同步后的书库版本，请重试");
      return complete(revision, generation, "已将本地书库同步到 NAS", true);
    }

    fs.writeFileSync(incoming, "", { flag: "wx", mode: 0o600 });
    for (let offset = 0; offset < remote.revision.size; offset += SYNC_CHUNK) {
      const { data } = await request<{ data: string }>("download", { id: remote.id, offset });
      fs.appendFileSync(incoming, syncChunk(data, Math.min(SYNC_CHUNK, remote.revision.size - offset)));
    }
    const latest = await request<SyncRevision & { generation: number }>("revision", {});
    if (latest.hash !== remote.revision.hash || latest.generation !== remote.generation) {
      throw new SyncError("NAS 书库在同步期间已经变化，请重试");
    }
    if (nasConnection() !== account) throw new SyncError("NAS 账号已切换，请重新同步");
    applySyncSnapshot(db, paths, incoming, remote.revision, here.hash);
    return complete(remote.revision, remote.generation, "已将 NAS 书库同步到本地");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
    if (nasConnection() === account) {
      for (const id of tasks) await request("close", { id }).catch(() => undefined);
    }
  }
}
