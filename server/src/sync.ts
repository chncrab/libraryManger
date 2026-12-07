import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LibraryPaths } from "../../desktop/electron/services/libraryService";
import { reconcileReviewFiles } from "../../desktop/electron/services/reviewFiles";
import {
  applySyncSnapshot, captureSync, readSyncChunk, revisionValid, SyncError, syncChunk, SYNC_CHUNK, type SyncRevision
} from "../../desktop/electron/services/syncSnapshot";
import type { createCommandService } from "./commands";
import { CommandError } from "./requestError";

const TTL = 10 * 60 * 1000;
let active = 0;

type Transfer = { file: string; directory: string; timer: NodeJS.Timeout; session: string } & (
  | { kind: "download"; revision: SyncRevision }
  | { kind: "upload"; revision: SyncRevision; expected: string; offset: number; applying: boolean }
);

export function createSyncService(paths: LibraryPaths, service: ReturnType<typeof createCommandService>, pristineHash: string) {
  const transfers = new Map<string, Transfer>();

  function close(id: string): void {
    const item = transfers.get(id);
    if (!item) return;
    clearTimeout(item.timer);
    transfers.delete(id);
    active--;
    fs.rmSync(item.directory, { recursive: true, force: true });
  }

  function start(session: string) {
    if (transfers.size >= 2 || active >= 6) throw new CommandError(429, "书库正在同步，请稍后重试");
    const id = randomUUID();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-sync-"));
    return { id, entry: { directory, file: path.join(directory, "snapshot"), session } };
  }

  function timer(id: string): NodeJS.Timeout {
    return setTimeout(() => close(id), TTL).unref();
  }

  return {
    close() {
      for (const id of transfers.keys()) close(id);
    },
    closeSession(session: string) {
      for (const [id, item] of transfers) if (item.session === session && !(item.kind === "upload" && item.applying)) close(id);
    },
    async request(session: string, action: string, raw: unknown) {
      const input = raw as { id?: unknown; offset?: unknown; data?: unknown; revision?: unknown; expected?: unknown } | null;
      try {
        if (action === "revision") {
          return await service.sync((db) => {
            reconcileReviewFiles(db, paths.reviewDir, false);
            return { ...captureSync(db, paths), generation: service.revision() };
          });
        }
        if (action === "snapshot") {
          return await service.sync((db) => {
            reconcileReviewFiles(db, paths.reviewDir, false);
            const { id, entry } = start(session);
            try {
              const revision = captureSync(db, paths, entry.file);
              transfers.set(id, { ...entry, kind: "download", revision, timer: timer(id) });
              active++;
              return { id, revision, generation: service.revision(), pristine: revision.hash === pristineHash };
            } catch (error) { fs.rmSync(entry.directory, { recursive: true, force: true }); throw error; }
          });
        }
        if (action === "upload") {
          const revision = input?.revision;
          const expected = input?.expected;
          if (!revisionValid(revision) || typeof expected !== "string" || !/^[0-9a-f]{64}$/.test(expected)) {
            throw new CommandError(400, "同步版本无效");
          }
          const { id, entry } = start(session);
          try { fs.writeFileSync(entry.file, "", { flag: "wx", mode: 0o600 }); }
          catch (error) { fs.rmSync(entry.directory, { recursive: true, force: true }); throw error; }
          transfers.set(id, { ...entry, kind: "upload", expected, revision, offset: 0, applying: false, timer: timer(id) });
          active++;
          return { id };
        }
        const id = input?.id;
        const item = typeof id === "string" ? transfers.get(id) : undefined;
        if (typeof id !== "string" || !item || item.session !== session) throw new CommandError(404, "同步任务已过期");
        if (item.kind === "upload" && item.applying) throw new CommandError(409, "书库正在应用同步内容");
        item.timer.refresh();
        if (action === "close") { close(id); return { ok: true }; }
        if (action === "download" && item.kind === "download" && typeof input?.offset === "number") {
          return { data: readSyncChunk(item.file, input.offset, item.revision.size).toString("base64") };
        }
        if (action === "chunk" && item.kind === "upload" && input?.offset === item.offset && item.offset < item.revision.size) {
          const bytes = syncChunk(input?.data, Math.min(SYNC_CHUNK, item.revision.size - item.offset));
          fs.appendFileSync(item.file, bytes);
          item.offset += bytes.length;
          return { offset: item.offset };
        }
        if (action === "apply" && item.kind === "upload" && item.offset === item.revision.size) {
          item.applying = true;
          clearTimeout(item.timer);
          try {
            const revision = await service.sync((db) => {
              reconcileReviewFiles(db, paths.reviewDir, false);
              applySyncSnapshot(db, paths, item.file, item.revision, item.expected);
              return captureSync(db, paths);
            }, true);
            return { generation: service.revision(), revision };
          } finally { close(id); }
        }
        throw new CommandError(400, "同步步骤无效");
      } catch (error) {
        if (error instanceof SyncError) throw new CommandError(409, error.message);
        if ((error as { code?: string }).code?.startsWith("SQLITE_CONSTRAINT")) {
          throw new CommandError(409, "同步包的书库数据不符合当前版本");
        }
        throw error;
      }
    }
  };
}
