import { randomUUID } from "node:crypto";
import type { DB } from "../../desktop/electron/db";

const identities = new WeakMap<DB, string>();

export function databaseStamp(db: DB): string {
  let identity = identities.get(db);
  if (!identity) {
    identity = randomUUID();
    identities.set(db, identity);
  }
  // 同一连接的写入由 total_changes 捕获，其他连接的写入由 data_version 捕获。
  const changes = db.prepare("SELECT total_changes()").pluck().get();
  const dataVersion = db.pragma("data_version", { simple: true });
  return [identity, changes, dataVersion].join(":");
}
