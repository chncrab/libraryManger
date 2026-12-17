import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const compiled = new URL("../dist/", import.meta.url);
const require = createRequire(import.meta.url);
const { openLibraryDb } = require(fileURLToPath(new URL("desktop/electron/db/index.js", compiled)));
const server = fileURLToPath(new URL("server/src/main.js", compiled));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-upgrade-"));
const library = path.join(root, "library");
const config = path.join(root, "config");
const priorPassword = "synthetic-upgrade-password";
const newPassword = "synthetic-admin-new-password";
const originalId = randomUUID();
const memberId = randomUUID();
let child;

async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
}

async function start(data, cfg) {
  const listener = net.createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  const origin = "http://127.0.0.1:" + port;
  child = spawn(process.execPath, [server], { windowsHide: true, stdio: "pipe", env: {
    ...process.env, BOOKLIB_DATA: data, BOOKLIB_CONFIG: cfg, BOOKLIB_DEMO: "0", BOOKLIB_PORT: String(port),
    BOOKLIB_SETUP_CODE: "", BOOKLIB_PASSWORD: ""
  } });
  let logs = "";
  child.stderr.on("data", (chunk) => { logs += chunk; });
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(logs || "服务器启动失败");
    const health = await fetch(origin + "/healthz").catch(() => null);
    if (health?.ok) return origin;
    await delay(50);
  }
  throw new Error("服务器健康检查超时");
}

async function request(origin, route, data, token, status = 200) {
  const result = await fetch(origin + route, {
    method: data ? "POST" : "GET", headers: { origin, "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}) },
    body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(5_000)
  });
  const value = await result.json();
  assert.equal(result.status, status, value.error || route);
  return value;
}

try {
  const db = openLibraryDb(path.join(library, "library.db"));
  db.prepare(`INSERT INTO books (id, title, created_at, updated_at, is_read, read_start, read_date, rating)
    VALUES ('legacy-book', '旧版书目', '2025-01-01', '2025-01-01', 1, '2025-01-02', '2025-01-03', 9)`).run();
  db.exec(`
    DROP INDEX idx_books_current_isbn;
    ALTER TABLE books DROP COLUMN first_edition_isbn;
    ALTER TABLE books DROP COLUMN first_edition_isbn_source;
    ALTER TABLE books DROP COLUMN current_edition_isbn;
    ALTER TABLE books DROP COLUMN current_edition_isbn_source;
    DELETE FROM schema_migrations WHERE version=23;
  `);
  db.close();
  const old = path.join(library, ".accounts");
  const archived = path.join(old, memberId);
  fs.mkdirSync(archived, { recursive: true });
  fs.writeFileSync(path.join(archived, "legacy-library-test"), "旧版个人库留档");
  const legacyRecords = [["owner", "booklib", "admin", originalId], [memberId, "old-reader", "member", undefined]]
    .map(([id, username, role, libraryId]) => {
      const salt = randomBytes(16);
      return { id, username, role, libraryId, enabled: true, salt: salt.toString("hex"), digest: scryptSync(priorPassword, salt, 32).toString("hex") };
    });
  fs.writeFileSync(path.join(old, "accounts.json"), JSON.stringify(legacyRecords));

  let origin = await start(library, config);
  const { setup } = await request(origin, "/web/setup");
  assert.equal(setup.upgrade, true);
  assert.equal(setup.readings, 1);
  const credentials = { current: priorPassword, username: "new-admin", nickname: "管理员旧进度", password: newPassword, library: "升级后的书库", layout: "grid" };
  await request(origin, "/web/setup", credentials);
  let admin = await request(origin, "/api/v1/session", { username: "new-admin", password: newPassword });
  assert.equal(admin.library.id, originalId);
  const reader = await request(origin, "/api/v1/session", { username: "old-reader", password: priorPassword });
  assert.equal(reader.library.id, memberId);
  const upgradedBook = (await request(origin, "/api/v1/books/legacy-book", undefined, admin.token)).book;
  assert.equal(upgradedBook.readDate, "2025-01-03");
  assert.equal(upgradedBook.firstEditionIsbn, null);
  assert.equal(upgradedBook.currentEditionIsbn, null);
  assert.equal((await request(origin, "/api/v1/books/legacy-book", undefined, reader.token)).book.readDate, "");
  assert.ok(fs.existsSync(path.join(archived, "legacy-library-test")));
  assert.ok(fs.existsSync(path.join(config, ".accounts", "accounts.json")));

  // Pull both halves of a complete backup and boot from those folders alone.
  const command = async (name, args) => (await request(origin, "/api/v1/commands", { name, args, key: randomUUID() }, admin.token)).value;
  const oldHistory = await command("read:history", ["legacy-book"]);
  assert.equal(oldHistory[0].end, "2025-01-03");
  const started = await command("read:startEntry", ["legacy-book", "2025-01-03"]);
  assert.ok(started.ok, started.msg);
  const active = started.value[0];
  const saved = await command("read:saveEntry", ["legacy-book", active.id, {
    ...active, state: "completed", end: "2025-01-03", note: "成对恢复时也保留重读随记"
  }]);
  assert.ok(saved.ok, saved.msg);
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8zwAAAgEBAY+e2ioAAAAASUVORK5CYII=";
  const avatar = "data:image/png;base64," + png;
  assert.ok((await command("covers:upload", ["legacy-book", { name: "synthetic.png", data: png }])).ok);
  assert.ok((await command("reviews:create", [{ bookId: "legacy-book", md: "验证成对恢复的合成书评" }])).ok);
  await request(origin, "/api/v1/account/profile", { nickname: "合成读者", avatar }, reader.token);
  const appearance = { theme: "dark", darkPreset: "obsidian", lightPreset: "paper", buttonStyle: "ghost" };
  await request(origin, "/api/v1/account/appearance", appearance, reader.token);
  const skin = { schemaVersion: 1, id: "restore-smoke", name: "恢复测试皮肤", version: "1.0.0",
    provides: { controls: { tokens: { ctrlR: "8px" } } } };
  const installed = await request(origin, "/api/v1/skins", {
    files: [{ path: "manifest.json", data: Buffer.from(JSON.stringify(skin)).toString("base64") }]
  }, admin.token);
  assert.ok(installed.ok, installed.msg);
  const backup = await command("files:export", ["installation"]);
  const restored = path.join(root, "restored");
  for (const [index, entry] of backup.entries.entries()) {
    const file = path.resolve(restored, entry.name);
    assert.ok(file.startsWith(restored + path.sep));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "");
    for (let offset = 0; offset < entry.size;) {
      const chunk = Buffer.from(await command("files:chunk", [backup.id, index, offset]), "base64");
      assert.ok(chunk.length > 0);
      fs.appendFileSync(file, chunk);
      offset += chunk.length;
    }
  }
  await command("files:close", [backup.id]);
  await stop();
  origin = await start(path.join(restored, "library"), path.join(restored, "config"));
  assert.equal((await request(origin, "/web/setup")).setup, null);
  admin = await request(origin, "/api/v1/session", { username: "new-admin", password: newPassword });
  assert.equal(admin.library.id, originalId);
  assert.equal((await request(origin, "/api/v1/reading", undefined, admin.token)).records[0].readDate, "2025-01-03");
  assert.deepEqual((await command("read:history", ["legacy-book"])).map((row) => row.note),
    ["成对恢复时也保留重读随记", ""]);
  const restoredReader = await request(origin, "/api/v1/session", { username: "old-reader", password: priorPassword });
  assert.equal(restoredReader.library.id, memberId);
  assert.deepEqual(restoredReader.grants, reader.grants);
  assert.deepEqual(restoredReader.profile, { nickname: "合成读者", avatar });
  assert.deepEqual(restoredReader.appearance, appearance);
  const restoredBook = await request(origin, "/api/v1/books/legacy-book", undefined, restoredReader.token);
  assert.equal(restoredBook.book.title, "旧版书目");
  assert.match(restoredBook.review.md, /验证成对恢复的合成书评/);
  const restoredCover = await fetch(origin + "/api/v1/assets/" + restoredBook.book.cover, {
    headers: { authorization: "Bearer " + restoredReader.token }, signal: AbortSignal.timeout(5_000)
  });
  assert.equal(restoredCover.status, 200);
  assert.deepEqual(Buffer.from(await restoredCover.arrayBuffer()), Buffer.from(png, "base64"));
  assert.ok((await request(origin, "/api/v1/skins", undefined, restoredReader.token)).packs.some((pack) => pack.id === skin.id));
  console.log("旧卷升级及双目录恢复通过：书目、封面、书评、阅读记录、账号、权限、头像和皮肤");
} finally {
  await stop();
  assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
  assert.match(path.basename(root), /^booklib-upgrade-/);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
