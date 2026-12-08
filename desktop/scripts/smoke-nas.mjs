import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const require = createRequire(import.meta.url);
const root = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const port = Number(process.env.CDP_PORT || 9346);
const debug = "http://127.0.0.1:" + port;
const server = process.env.BOOKLIB_TEST_URL || "http://127.0.0.1:18080";
const username = process.env.BOOKLIB_USERNAME || "booklib";
const password = process.env.BOOKLIB_PASSWORD;
assert.ok(password, "Set the synthetic library password as BOOKLIB_PASSWORD");
const occupied = await fetch(debug + "/json/version", { signal: AbortSignal.timeout(1200) }).catch(() => null);
assert.ok(!occupied, "The CDP test port is already in use");

const work = fs.mkdtempSync(path.join(root, ".smoke-nas-"));
const profile = path.join(work, "profile");
const localLibrary = path.join(work, "local");
fs.mkdirSync(localLibrary);
fs.closeSync(fs.openSync(path.join(localLibrary, "library.db"), "wx"));
const env = { ...process.env, BOOKLIB_NAS_DEV_HTTP: "1" };
delete env.BOOKLIB_ROOT;
delete env.LIBRARY_DB;
delete env.BOOKLIB_PASSWORD;
delete env.NODE_OPTIONS;
delete env.ELECTRON_RUN_AS_NODE;
let child;
let socket;
let logs = "";
let phase = "原有 NAS 功能";

async function until(message, predicate, timeout = 16_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (child?.exitCode != null) throw new Error("Electron stopped early: " + child.exitCode + "\n" + logs);
    try {
      if (await predicate()) return;
    } catch (error) {
      if (!/execution context|cannot find context|CDP evaluation timed out/i.test(error.message)) throw error;
    }
    await delay(120);
  }
  throw new Error(message + "\n" + logs);
}

function connect(target) {
  assert.equal(new URL(target).hostname, "127.0.0.1");
  socket = new WebSocket(target);
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error("CDP connection timed out")), 8000);
    socket.addEventListener("open", () => { clearTimeout(deadline); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(deadline); reject(new Error("CDP connection failed")); }, { once: true });
  });
}

let next = 0;
function evaluate(fn, ...args) {
  const id = ++next;
  const expression = "(" + fn.toString() + ")(" + args.map((value) => JSON.stringify(value)).join(",") + ")";
  const transport = socket;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      transport.removeEventListener("message", handler);
      reject(new Error("CDP evaluation timed out: " + fn.toString().replace(/\s+/g, " ").slice(0, 160) + "\n" + logs));
    }, 12_000);
    function handler(event) {
      const msg = JSON.parse(event.data);
      if (msg.id !== id) return;
      clearTimeout(timer);
      transport.removeEventListener("message", handler);
      if (msg.error || msg.result?.exceptionDetails) {
        reject(new Error(msg.error?.message || msg.result.exceptionDetails.exception?.description || "CDP evaluation failed"));
      } else resolve(msg.result?.result?.value);
    }
    transport.addEventListener("message", handler);
    transport.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }));
  });
}

async function click(label, scope = "body") {
  const clicked = await evaluate((text, selector) => {
    const button = [...document.querySelectorAll(selector + " button")]
      .find((item) => (item.textContent.trim() === text || item.getAttribute("aria-label") === text) && !item.disabled);
    button?.click();
    return !!button;
  }, label, scope);
  assert.ok(clicked, "Missing button: " + label);
}

const has = (selector, text) => evaluate((sel, content) =>
  !!document.querySelector(sel)?.textContent.includes(content), selector, text);
const filled = (selector, value) => evaluate((sel, text) => {
  const input = document.querySelector(sel);
  if (!input) return false;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return input.value === text;
}, selector, value);

async function launch(appEnv = env) {
  logs = "";
  child = spawn(require("electron"), [
    ".", "--user-data-dir=" + profile, "--remote-debugging-port=" + port,
    "--disable-gpu", "--in-process-gpu", "--disable-background-timer-throttling"
  ], { cwd: root, env: appEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { logs = (logs + chunk).slice(-3500); });
  let target;
  await until("No local Electron test window", async () => {
    try {
      const pages = await (await fetch(debug + "/json/list", { signal: AbortSignal.timeout(1000) })).json();
      target = pages.find((item) => item.type === "page" && item.url.startsWith("file:"))?.webSocketDebuggerUrl;
      return !!target;
    } catch { return false; }
  });
  await connect(target);
}

async function closeNormally() {
  const exited = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Electron did not close normally\n" + logs)), 16_000);
    child.once("exit", (code) => { clearTimeout(timeout); resolve(code); });
  });
  socket.send(JSON.stringify({ id: ++next, method: "Browser.close" }));
  assert.equal(await exited, 0);
  socket.close();
}

function remembered() {
  const saved = fs.readFileSync(path.join(profile, "nas-login.json"), "utf8");
  assert.ok(!saved.includes(password), "The synthetic login password was written in plaintext");
  return JSON.parse(saved);
}

try {
  await launch();
  await until("No local library gate", () => has(".gate", "连接 NAS"));
  await click("连接 NAS…", ".gate");
  assert.ok(await filled('input[name="address"]', server));
  assert.ok(await filled('input[name="username"]', username));
  await click("测试连接", ".nas-connect");
  await until("Connection probe did not succeed", () => has(".nas-connect", "服务可连接"));
  assert.ok(await filled('input[name="password"]', password));
  await click("登录", ".nas-connect");
  await until("Original library view did not open after NAS login", () => has(".body", "冬夜列车"));
  assert.equal(await evaluate(() => document.querySelectorAll(".nas-library, .nas-catalog").length), 0);
  assert.equal(await evaluate(() => [...document.querySelectorAll(".topbar button")]
    .filter((item) => item.textContent.trim() === "刷新").length), 1);
  assert.equal(await has(".topbar", "退出 NAS"), false);
  assert.equal(await evaluate(() => document.querySelectorAll('.topbar button[aria-label="更多"]').length), 1);
  const serverVersion = JSON.parse(fs.readFileSync(new URL("../../server/package.json", import.meta.url), "utf8")).version;
  const clientVersion = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
  assert.equal(await evaluate(async () => (await window.nasApi.current()).serverVersion), serverVersion);
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  await until("The More menu did not open", () => has("#nas-account-panel", "版本与更新"));
  await click("版本与更新", "#nas-account-panel");
  await until("The More panel did not show the client version", () => has("#nas-account-panel .version-rows dd:nth-of-type(1)", "当前 v" + clientVersion));
  assert.ok(await has("#nas-account-panel .version-rows dd:nth-of-type(2)", "当前 v" + serverVersion));
  assert.ok(await has("#nas-account-panel .version-panel", "服务端更新暂未开放"));
  await click("返回", "#nas-account-panel");
  await until("Returning from version information did not restore More", () => has("#nas-account-panel", "设置…"));
  await click("设置…", "#nas-account-panel");
  await until("Settings did not open", () => has(".settings-dlg", "快捷键与关于"));
  await click("快捷键与关于", ".settings-dlg");
  await until("About did not show the server version", () => has(".settings-dlg .version-rows dd:nth-of-type(2)", "当前 v" + serverVersion));
  await click("关闭", ".settings-dlg");
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  await click("合成管理员", "#nas-account-panel");
  assert.ok(await has("#nas-account-panel", "切换账号"));
  assert.ok(await has("#nas-account-panel", "退出账号"));
  await click("管理账号", "#nas-account-panel");
  await until("Account menu did not show endpoint", () => has("#nas-account-panel", new URL(server).origin));
  assert.ok(await has("#nas-account-panel", "修改密码"));
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  phase = "封面加载";
  const cover = await evaluate(async () => {
    const { book } = await window.api.getBook("demo-winter");
    return book.cover ? "cover://c/" + encodeURIComponent(book.cover) + "?v=" + encodeURIComponent(book.coverV) : "";
  });
  assert.ok(cover);
  assert.ok(await evaluate((url) => new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => reject(new Error("封面请求未完成")), 10_000);
    img.onload = () => { clearTimeout(timer); resolve(img.naturalWidth > 0); };
    img.onerror = () => { clearTimeout(timer); reject(new Error("封面请求失败")); };
    img.src = url;
  }), cover));
  phase = "原有 NAS 功能";
  await click("刷新", ".topbar");
  await until("Refresh lost NAS catalog", () => has(".body", "冬夜列车"));
  await click("阅读记录", ".topbar");
  await until("Original reading statistics not shown", () => has(".rd-left", "本有日期"));

  const remote = await evaluate(async () => {
    const created = await window.api.createDraftBook({ title: "NAS 客户端回归图书", mediaType: "小说" });
    if (!created.ok) throw new Error(created.msg || "NAS create failed");
    const id = created.book.id;
    const updated = await window.api.updateBook(id, { title: "NAS 客户端已保存", rating: 8.5 });
    if (updated?.title !== "NAS 客户端已保存") throw new Error("NAS update failed");
    const review = await window.api.createReview({ bookId: id, md: "同一书评编辑器", grade: "normal" });
    if (!review.ok) throw new Error(review.msg || "NAS review create failed");
    const opened = await window.api.readReview("book", review.id);
    const saved = await window.api.stageReview("book", review.id, {
      md: "Windows 主窗口写入的 Markdown", expectedVersion: opened.version,
      expectedFileName: opened.fileName, editRevision: 1
    }, false);
    if (!saved.ok) throw new Error(saved.msg || "NAS review stage failed");
    const flushed = await window.api.flushReviews();
    if (!flushed.ok || !(await window.api.readReview("book", review.id)).md.includes("主窗口写入")) {
      throw new Error("NAS review save failed");
    }
    if (!(await window.api.deleteReview("book", review.id)).ok) throw new Error("NAS review delete failed");
    if (!await window.api.deleteBook(id) ||
        (await window.api.listBooks({ q: "NAS 客户端已保存" })).rows.some((row) => row.id === id)) {
      throw new Error("NAS book delete failed");
    }
    return id;
  });
  assert.equal(remembered().resume, true);
  assert.deepEqual(await evaluate(async () => await window.nasApi.savedLogin()),
    { address: new URL(server).origin, username });
  await closeNormally();
  if (new URL(server).protocol === "http:") {
    await launch({ ...env, BOOKLIB_NAS_DEV_HTTP: "0" });
    await until("Automatic login failure did not show the connection form", () =>
      has(".nas-connect", "无法自动连接 NAS")
    );
    await until("The connection form remained covered by startup", () => evaluate(() => !document.getElementById("root").inert));
    assert.ok(!(await has(".gate", "选择书库文件夹")));
    await closeNormally();
  }
  await launch();
  await until("The remembered NAS account did not restore its last page", () => has(".topbar .seg .on", "阅读记录"));
  assert.equal(await evaluate(async () => (await window.nasApi.current())?.address), new URL(server).origin);
  await click("书库", ".topbar");
  await until("The application did not reopen the remembered NAS library", () => has(".body", "冬夜列车"));
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  for (const hidden of ["切换书库", "目录与路径"]) assert.equal(await has("#nas-account-panel", hidden), false);
  await click("合成管理员", "#nas-account-panel");
  await evaluate(() => document.querySelector('#nas-account-panel button[title="同步"]')?.click());
  for (const label of ["自动同步", "本地同步到 NAS", "NAS 同步到本地"]) {
    await until("Missing sync option " + label, () => has("#nas-account-panel", label));
  }
  await evaluate(() => document.querySelector('#nas-account-panel button[aria-label="返回"]')?.click());
  await click("退出账号", "#nas-account-panel");
  await until("Logout did not return to local library", () => has(".gate", "选择书库文件夹"));
  assert.equal(await evaluate(async () => await window.nasApi.current()), null);
  assert.equal(remembered().resume, false);
  await closeNormally();
  await launch();
  await until("An explicit NAS exit must keep the local gate at next startup", () => has(".gate", "选择书库文件夹"));
  const local = await evaluate(async (folder, nasId) => {
    const opened = await window.api.openLibrary(folder);
    if (!opened.ok) return opened;
    if (await window.api.getBook(nasId)) throw new Error("NAS write was routed into local data");
    const created = await window.api.createDraftBook({ title: "本机烟测图书", mediaType: "小说" });
    if (!created.ok) return created;
    await window.api.updateBook(created.book.id, { title: "本机烟测已保存" });
    return (await window.api.getBook(created.book.id)).book.title;
  }, localLibrary, remote);
  assert.equal(local, "本机烟测已保存");
  const reuse = await evaluate(async (address, account) => {
    const invalid = await window.nasApi.login(address, account + "-other", "");
    const valid = await window.nasApi.login(address, account, "");
    await window.nasApi.logout();
    return { rejectedOtherAccount: !invalid.ok, reusedPassword: valid.ok };
  }, server, username);
  assert.deepEqual(reuse, { rejectedOtherAccount: true, reusedPassword: true });

  phase = "创建并登录读者账号";
  const personal = "desktop-" + randomUUID().slice(0, 8);
  const firstPassword = "desktop-synthetic-password";
  const secondPassword = "desktop-updated-password";
  const headers = { "content-type": "application/json", origin: new URL(server).origin };
  const webSession = await fetch(server + "/web/session", { method: "POST", headers, body: JSON.stringify({ username, password }) });
  assert.equal(webSession.status, 200);
  const cookie = webSession.headers.get("set-cookie").split(";", 1)[0];
  const registration = await fetch(server + "/web/accounts", { method: "POST", headers: { ...headers, cookie },
    body: JSON.stringify({ username: personal, nickname: "桌面烟测读者", password: firstPassword }) });
  assert.equal(registration.status, 201);
  const sqlite = new DatabaseSync(path.join(localLibrary, "library.db"));
  sqlite.prepare("INSERT INTO books(id,title,created_at,updated_at) VALUES(?, ?, ?, ?)").run("demo-winter", "冬夜列车", "2026-01-01", "2026-01-01");
  sqlite.close();
  await evaluate(() => window.location.reload());
  await until("Local library did not show More", () => evaluate(() => !!document.querySelector('.nas-more-trigger')));
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  await click("连接账号", "#nas-account-panel");
  await until("Account switch form was unavailable", () => has(".nas-connect", "已保存的账号"));
  assert.ok(await filled('input[name="address"]', new URL(server).host));
  assert.ok(await filled('input[name="username"]', personal));
  assert.ok(await filled('input[name="password"]', firstPassword));
  await click("登录", ".nas-connect");
  await until("New reader did not enter the shared library", () => has(".body", "冬夜列车"));
  assert.equal(await has(".topbar .seg .on", "书库"), true);
  assert.equal(await evaluate(async () => (await window.api.getBook("demo-winter")).book.readDate), "");
  assert.equal(await evaluate(async () => (await window.nasApi.current()).profile.nickname), "桌面烟测读者");

  phase = "推送与拉取";
  const initial = await evaluate(async () => window.nasApi.sync("auto"));
  assert.ok(initial.ok && initial.value.synced, JSON.stringify(initial));
  const caches = path.join(profile, "nas-libraries");
  const copy = path.join(caches, fs.readdirSync(caches)[0], "library.db");
  const localDate = (next) => {
    const db = new DatabaseSync(copy);
    try {
      if (next) db.prepare("UPDATE books SET is_read = 1, read_date = ? WHERE id = ?").run(next, "demo-winter");
      return db.prepare("SELECT read_date FROM books WHERE id = ?").get("demo-winter").read_date;
    } finally { db.close(); }
  };
  localDate("2026-05-01");
  const pushed = await evaluate(async () => window.nasApi.sync("auto"));
  assert.ok(pushed.ok && pushed.value.synced && pushed.value.changedNas, JSON.stringify(pushed));
  await evaluate(async () => window.api.updateBook("demo-winter", { readDate: "2026-05-02" }));
  const pulled = await evaluate(async () => window.nasApi.sync("auto"));
  assert.ok(pulled.ok && pulled.value.synced && !pulled.value.changedNas, JSON.stringify(pulled));
  assert.equal(localDate(), "2026-05-02");
  const changedPassword = await evaluate(async (current, next) => window.nasApi.changePassword(current, next), firstPassword, secondPassword);
  assert.deepEqual(changedPassword, { ok: true, value: {} });
  assert.equal(remembered().others.some((entry) => entry.username === username), true);
  phase = "双边冲突";
  localDate("2026-05-03");
  await evaluate(async () => window.api.updateBook("demo-winter", { readDate: "2026-05-04" }));
  const conflict = await evaluate(async () => window.nasApi.sync("auto"));
  assert.ok(conflict.ok && !conflict.value.synced, JSON.stringify(conflict));
  assert.match(conflict.value.message, /保留双方/);
  assert.equal(localDate(), "2026-05-03");
  assert.equal(await evaluate(async () => (await window.api.getBook("demo-winter")).book.readDate), "2026-05-04");
  assert.ok(fs.readdirSync(path.join(path.dirname(copy), "backups", "reading")).length);
  console.log("Windows NAS 冒烟通过：两级账号菜单、书库读写、自动重连、个人同步和冲突保留");
} catch (error) {
  console.error("Windows 测试阶段：" + phase + "\n" + logs);
  throw error;
} finally {
  socket?.close();
  if (child?.pid && child.exitCode == null) {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else child.kill();
  }
  const resolved = fs.realpathSync(work);
  assert.equal(path.dirname(resolved), root);
  assert.match(path.basename(resolved), /^\.smoke-nas-/);
  fs.rmSync(resolved, { recursive: true, maxRetries: 5, retryDelay: 200 });
}
