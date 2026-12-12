import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const work = fs.mkdtempSync(path.join(root, ".smoke-disk-"));
try {
  const script = `
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  const path = require("node:path");
  const { DiskCache } = require("./dist-electron/electron/diskCache.js");
  const base = process.argv[1];
  const catalog = path.join(base, "cache");
  const entry = Buffer.alloc(20, "a");
  const privateFile = path.join(base, "config.json");
  fs.writeFileSync(privateFile, "{}");
  function access() {
    return new DiskCache(catalog, 45, 24);
  }
  let now = 1000;
  Date.now = () => ++now;
  const one = '["https://nas-a","library","same-name"]';
  const two = '["https://nas-b","library","same-name"]';
  const three = '["https://nas-a","library","other-name"]';
  const cache = access();
  cache.write(one, "page1", entry);
  cache.write(two, "page1", entry);
  assert.deepEqual(cache.read(one, "page1"), entry);
  cache.write(three, "page1", entry);
  assert.equal(cache.read(two, "page1"), undefined);
  assert.deepEqual(cache.read(one, "page1"), entry);
  assert.deepEqual(cache.read(three, "page1"), entry);
  assert.equal(cache.read(one, "page2"), undefined);
  cache.write(two, "oversized", Buffer.alloc(30));
  assert.equal(cache.read(two, "oversized"), undefined);
  const reopened = access();
  assert.deepEqual(reopened.read(one, "page1"), entry);
  assert.equal(reopened.size(one), 20);
  assert.ok(reopened.clear(one));
  assert.equal(reopened.size(one), 0);
  assert.equal(reopened.size(three), 20);
  assert.equal(fs.readFileSync(privateFile, "utf8"), "{}");
  const legacyDir = path.join(base, "legacy");
  fs.mkdirSync(legacyDir);
  const legacy = new (require("better-sqlite3"))(path.join(legacyDir, "entries.sqlite"));
  const { createHash } = require("node:crypto");
  const hash = text => createHash("sha256").update(text).digest("hex");
  legacy.exec("PRAGMA recursive_triggers=OFF; CREATE TABLE entries(scope TEXT NOT NULL,key TEXT NOT NULL,value BLOB NOT NULL,touched INTEGER NOT NULL,PRIMARY KEY(scope,key))");
  const oldPut = legacy.prepare("INSERT OR REPLACE INTO entries VALUES (?, ?, ?, ?)");
  oldPut.run(hash(one), hash("legacy"), entry, Date.now());
  const migrated = new DiskCache(legacyDir, 45, 24);
  assert.deepEqual(migrated.read(one, "legacy"), entry);
  const used = () => legacy.prepare("SELECT bytes FROM cache_budget").get().bytes;
  assert.equal(used(), 20);
  oldPut.run(hash(one), hash("legacy"), Buffer.alloc(14), Date.now());
  assert.equal(used(), 14);
  migrated.write(two, "one", Buffer.alloc(24));
  migrated.write(three, "two", Buffer.alloc(18));
  assert.equal(migrated.read(one, "legacy"), undefined);
  assert.equal(used(), 42);
  assert.ok(migrated.clear(two));
  assert.equal(used(), 18);
  legacy.close();
  const corrupt = path.join(base, "corrupt");
  fs.mkdirSync(corrupt);
  fs.writeFileSync(path.join(corrupt, "entries.sqlite"), "corrupt test fixture");
  const repair = new DiskCache(corrupt, 45, 24);
  assert.equal(repair.read(one, "page1"), undefined);
  repair.write(one, "page1", entry);
  assert.deepEqual(repair.read(one, "page1"), entry);
  `;
  const result = spawnSync(require("electron"), ["-e", script, work], {
    cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "inherit", windowsHide: true
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0);
  console.log("磁盘缓存通过：重开、服务器与账号隔离、页键、限额、最久未读淘汰、清理和损坏重建");
} finally {
  const target = fs.realpathSync(work);
  assert.equal(path.dirname(target), root);
  assert.match(path.basename(target), /^\.smoke-disk-/);
  fs.rmSync(target, { recursive: true, maxRetries: 5, retryDelay: 200 });
}
