import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { openLibraryDb } = require("../dist-electron/electron/db/index.js");
const { libraryCommands } = require("../dist-electron/electron/services/libraryCommands.js");
const { ReviewRuntime } = require("../dist-electron/electron/services/reviewRuntime.js");
const {
  COMMAND_REGISTRY,
  NAS_CACHEABLE_COMMANDS,
  NAS_DB_WRITE_COMMANDS,
  NAS_PERSONAL_READ_COMMANDS,
  NAS_PERSONAL_WRITE_COMMANDS,
  NAS_READ_COMMANDS,
  checkCommandAccess
} = require("../dist-electron/shared/commandRegistry.js");
const { libraryFiles } = require("../../server/dist/server/src/files.js");
const { coverCommands } = require("../../server/dist/server/src/coverCommands.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-cmd-reg-"));
let db;
try {
  db = openLibraryDb(path.join(root, "library.db"));
  const paths = {
    root,
    dbFile: path.join(root, "library.db"),
    coverDir: path.join(root, "covers"),
    reviewDir: path.join(root, "reviews"),
    backupDir: path.join(root, "backups")
  };
  for (const dir of [paths.coverDir, paths.reviewDir, paths.backupDir]) fs.mkdirSync(dir, { recursive: true });
  const runtime = new ReviewRuntime(() => ({ db, dir: paths.reviewDir, recoveryDir: path.join(paths.backupDir, "review-recovery") }), () => undefined);
  const libCmds = libraryCommands({ D: () => db, paths: () => paths, reviewRuntime: runtime, flushReviews: async () => ({ ok: true }), notify: () => undefined });
  const fileCmds = libraryFiles(() => db, paths, root, () => undefined, { flush() {}, beforeReplace() {}, replace() {} });
  const covCmds = coverCommands(() => db, paths, () => undefined);

  const actualNames = new Set([...Object.keys(libCmds), ...Object.keys(fileCmds), ...Object.keys(covCmds)]);
  const registeredNames = new Set(Object.keys(COMMAND_REGISTRY));

  // 1) Bijection: every real command is registered and every registered command exists
  const missingFromRegistry = [...actualNames].filter((n) => !registeredNames.has(n));
  const extraInRegistry = [...registeredNames].filter((n) => !actualNames.has(n));
  assert.deepEqual(missingFromRegistry, [], `命令未在 commandRegistry.ts 登记: ${missingFromRegistry.join(", ")}`);
  assert.deepEqual(extraInRegistry, [], `commandRegistry.ts 存在多余命令: ${extraInRegistry.join(", ")}`);

  // 2) Naming & invariant checks
  for (const [name, meta] of Object.entries(COMMAND_REGISTRY)) {
    assert.match(name, /^[a-z]+:[a-zA-Z]+$/, `非法命令名格式: ${name}`);
    if (meta.cacheable) assert.equal(meta.kind, "read", `可缓存命令必须为 read: ${name}`);
    if (meta.personalRead) assert.equal(meta.kind, "read", `personalRead 命令必须为 read: ${name}`);
    if (meta.personalWrite) assert.equal(meta.kind, "write", `personalWrite 命令必须为 write: ${name}`);
    if (meta.dbWrite) assert.equal(meta.kind, "write", `dbWrite 命令必须为 write: ${name}`);
  }
  assert.equal(NAS_READ_COMMANDS.has("books:list"), true);
  assert.equal(NAS_READ_COMMANDS.has("notes:list"), true);
  assert.equal(NAS_CACHEABLE_COMMANDS.has("read:analytics"), true);
  assert.equal(NAS_PERSONAL_READ_COMMANDS.has("notes:byReview"), true);
  assert.equal(NAS_PERSONAL_WRITE_COMMANDS.has("notes:save"), true);
  assert.equal(NAS_DB_WRITE_COMMANDS.has("books:delete"), true);

  // 3) Permission matrix verification
  const none = { admin: false, grants: { reading: false, addBooks: false, metadata: false, deleteBooks: false } };
  const readerOnly = { admin: false, grants: { reading: true, addBooks: false, metadata: false, deleteBooks: false } };
  const metaOnly = { admin: false, grants: { reading: false, addBooks: false, metadata: true, deleteBooks: false } };
  const admin = { admin: true, grants: { reading: false, addBooks: false, metadata: false, deleteBooks: false } };

  assert.equal(checkCommandAccess(none, "books:list", [], () => false), true);
  assert.equal(checkCommandAccess(none, "books:trash", [], () => false), false);
  assert.equal(checkCommandAccess(admin, "books:trash", [], () => false), true);
  assert.equal(checkCommandAccess(none, "authors:setFavorite", [], () => false), true);
  assert.equal(checkCommandAccess(none, "authors:previewMerge", [], () => false), false);
  assert.equal(checkCommandAccess(metaOnly, "authors:previewMerge", [], () => false), true);
  assert.equal(checkCommandAccess(readerOnly, "notes:save", [], () => false), true);
  assert.equal(checkCommandAccess(metaOnly, "notes:save", [], () => false), false);
  assert.equal(checkCommandAccess(metaOnly, "covers:apply", ["b1", {}, false], () => false), true);
  assert.equal(checkCommandAccess(metaOnly, "covers:apply", ["b1", {}, true], () => false), false);
  assert.equal(checkCommandAccess(admin, "covers:apply", ["b1", {}, true], () => false), true);
  assert.equal(checkCommandAccess(metaOnly, "cats:create", [], () => false), false);
  assert.equal(checkCommandAccess(metaOnly, "views:save", [], () => false), false);
  assert.equal(checkCommandAccess(metaOnly, "backup:list", [], () => false), false);
  assert.equal(checkCommandAccess(metaOnly, "reviews:fillFront", [], () => false), false);

  console.log(`命令注册表一致性测试通过：全部 ${actualNames.size} 个命令双射吻合，缓存与权限矩阵校验无误`);
} finally {
  db?.close();
  fs.rmSync(root, { recursive: true, force: true });
}
