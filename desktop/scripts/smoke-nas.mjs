import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import http from "node:http";

const require = createRequire(import.meta.url);
const root = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const port = Number(process.env.CDP_PORT || 9346);
const debug = "http://127.0.0.1:" + port;
const backend = new URL(process.env.BOOKLIB_TEST_URL || "http://127.0.0.1:18080");
const username = process.env.BOOKLIB_USERNAME || "booklib";
const password = process.env.BOOKLIB_PASSWORD;
assert.ok(password, "Set the synthetic library password as BOOKLIB_PASSWORD");
const occupied = await fetch(debug + "/json/version", { signal: AbortSignal.timeout(1200) }).catch(() => null);
assert.ok(!occupied, "The CDP test port is already in use");

// A loopback proxy counts requests and can fail one poll without touching the NAS container.
const observed = { events: 0, failEvents: 0, lostWrites: 0, writeBodies: [], assets: new Map(), conditional: 0,
  assetsBySession: new Map(), firstRequestValidators: 0, versionReply: undefined, offline: false, commands: 0 };
const proxy = backend.protocol === "http:" && backend.hostname === "127.0.0.1" ? http.createServer(async (req, res) => {
  const route = new URL(req.url, backend);
  if (route.pathname === "/api/v1/commands") observed.commands++;
  if (observed.offline && route.pathname.startsWith("/api/v1")) {
    res.writeHead(503, { "content-type": "application/json" }).end('{"error":"synthetic outage"}');
    return;
  }
  if (route.pathname === "/api/v1" && observed.versionReply !== undefined) {
    const status = observed.versionReply === null ? 503 : 200;
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(observed.versionReply));
    return;
  }
  if (route.pathname === "/api/v1/events") {
    observed.events++;
    if (observed.failEvents > 0) {
      observed.failEvents--;
      res.writeHead(503, { "content-type": "application/json" }).end('{"error":"synthetic transient failure"}');
      return;
    }
  }
  if (route.pathname.startsWith("/api/v1/assets/")) {
    observed.assets.set(route.pathname, (observed.assets.get(route.pathname) || 0) + 1);
    if (req.headers["if-none-match"]) observed.conditional++;
    const session = req.headers.authorization;
    if (!observed.assetsBySession.has(session)) observed.assetsBySession.set(session, new Set());
    const requested = observed.assetsBySession.get(session);
    if (!requested.has(route.pathname) && req.headers["if-none-match"]) observed.firstRequestValidators++;
    requested.add(route.pathname);
  }
  let body;
  let drop = false;
  if (observed.lostWrites && route.pathname === "/api/v1/commands") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = Buffer.concat(chunks);
    const command = JSON.parse(body.toString());
    if (command.name === "books:update" && command.args[1]?.rating === 9.4) {
      observed.writeBodies.push(body.toString());
      drop = observed.lostWrites-- > 1;
    }
  }
  const upstream = http.request(route, { method: req.method, headers: req.headers }, (response) => {
    if (drop) {
      response.resume().on("end", () => res.destroy());
      return;
    }
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  res.on("close", () => upstream.destroy());
  if (body) upstream.end(body);
  else req.pipe(upstream);
}) : undefined;
if (proxy) await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
const server = proxy ? "http://127.0.0.1:" + proxy.address().port : backend.origin;

const work = fs.mkdtempSync(path.join(root, ".smoke-nas-"));
const profile = path.join(work, "profile");
const localLibrary = path.join(work, "local");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const testApp = path.join(work, "app");
const dialogs = path.join(work, "dialogs.jsonl");
fs.mkdirSync(testApp);
fs.writeFileSync(path.join(testApp, "package.json"), JSON.stringify({ name: manifest.name, version: manifest.version, main: "test.cjs" }));
fs.writeFileSync(path.join(testApp, "test.cjs"), `
const { app, dialog } = require("electron");
const fs = require("node:fs");
app.setAppPath(${JSON.stringify(root)});
const original = dialog.showMessageBox.bind(dialog);
dialog.showMessageBox = (...args) => {
  const options = args.at(-1);
  const preview = options.title === "预览个人阅读记录差异";
  const unsaved = options.message === "NAS 还有未保存或待确认的修改";
  if (!preview && !unsaved) return original(...args);
  fs.appendFileSync(${JSON.stringify(dialogs)}, JSON.stringify(options) + "\\n");
  return Promise.resolve({ response: preview ? 1 : 0, checkboxChecked: false });
};
require(${JSON.stringify(path.join(root, manifest.main))});
`);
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
function debugCommand(method, params, label = method) {
  const id = ++next;
  const transport = socket;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      transport.removeEventListener("message", handler);
      reject(new Error("CDP evaluation timed out: " + label + "\n" + logs));
    }, 12_000);
    function handler(event) {
      const msg = JSON.parse(event.data);
      if (msg.id !== id) return;
      clearTimeout(timer);
      transport.removeEventListener("message", handler);
      if (msg.error || msg.result?.exceptionDetails) {
        reject(new Error(msg.error?.message || msg.result.exceptionDetails.exception?.description || "CDP evaluation failed"));
      } else resolve(msg.result);
    }
    transport.addEventListener("message", handler);
    transport.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(fn, ...args) {
  const expression = "(" + fn.toString() + ")(" + args.map((value) => JSON.stringify(value)).join(",") + ")";
  const response = await debugCommand("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true },
    fn.toString().replace(/\s+/g, " ").slice(0, 160));
  return response?.result?.value;
}

async function click(label, scope = "body") {
  const clicked = await evaluate((text, selector) => {
    const button = [...document.querySelectorAll(selector + ' :is(button, [role="menuitem"])')]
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

const readCover = (url) => evaluate((src) => new Promise((resolve, reject) => {
  const image = new Image();
  const timer = setTimeout(() => reject(new Error("封面请求未完成")), 10_000);
  image.onload = () => { clearTimeout(timer); resolve(image.naturalWidth > 0); };
  image.onerror = () => { clearTimeout(timer); reject(new Error("封面请求失败")); };
  image.src = src;
}), url);

async function launch(appEnv = env) {
  logs = "";
  child = spawn(require("electron"), [
    testApp, "--user-data-dir=" + profile, "--remote-debugging-port=" + port,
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
  await evaluate(() => document.querySelector('tr[data-book-id="demo-winter"] td[data-col="authors"]').dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
  ));
  await until("NAS table did not offer the selected field as a filter", () => has(".ctx", "按作者筛选「林舟」"));
  await click("按作者筛选「林舟」", ".ctx");
  await until("NAS author filter did not narrow the table", () => evaluate(() => {
    const ids = [...document.querySelectorAll('.table tbody [data-book-id]')].map((row) => row.dataset.bookId).sort();
    return ids.join(",") === "demo-spring,demo-winter";
  }));
  await evaluate(() => document.querySelector(".adv-chip").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await until("Removing the filter did not restore NAS rows", () => has(".body", "窗边漫游"));
  const combined = await evaluate(async () => (await window.api.listBooks({
    adv: { group: { join: "or", rules: [
      { key: "title", op: "eq", value: "冬夜列车" }, { key: "title", op: "eq", value: "窗边漫游" }
    ] }, contextRule: { key: "authors", op: "eq", value: "林舟" } }
  })).rows.map((row) => row.id));
  assert.deepEqual(combined, ["demo-winter"]);
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  await until("The More menu did not open", () => has("#nas-account-panel", "版本与更新"));
  await click("版本与更新", "#nas-account-panel");
  await until("The More panel did not show the client version", () => has("#nas-account-panel .version-rows dd:nth-of-type(1)", "当前 v" + clientVersion));
  assert.ok(await has("#nas-account-panel .version-rows dd:nth-of-type(2)", "当前 v" + serverVersion));
  assert.ok(await has("#nas-account-panel .version-panel", "GitHub 最新稳定版"));
  assert.ok(await has("#nas-account-panel .version-panel", "GitHub 最新开发版"));
  assert.equal(await has("#nas-account-panel .version-panel", "服务端更新暂未开放"), false);
  await until("The panel did not show the source or check time of the version manifest", () => evaluate(() => {
    const note = document.querySelector("#nas-account-panel .version-note.dim")?.textContent || "";
    return note.includes("上次成功检查") || note.includes("随客户端附带的发行记录");
  }), 15000);
  if (proxy) {
    await until("The initial update check did not finish", () => evaluate(() => [...document.querySelectorAll(".version-actions button")]
      .some((button) => button.textContent === "检查更新" && !button.disabled)), 15000);
    observed.versionReply = { version: 1, serverVersion: "0.3.13-dev.10" };
    await click("检查更新", "#nas-account-panel");
    await until("Checking updates reused the login-time server version", () => has("#nas-account-panel .version-rows dd:nth-of-type(2)", "当前 v0.3.13-dev.10"), 15000);
    for (const [response, state] of [[{ version: 1 }, "unreported"], [null, "unreachable"]]) {
      observed.versionReply = response;
      assert.equal(await evaluate(async () => (await window.api.checkUpdates()).currentServer.state), state);
    }
    observed.versionReply = undefined;
  }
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
  const assetPath = "/api/v1/assets/" + Buffer.from(decodeURIComponent(new URL(cover).pathname.slice(1))).toString("base64url");
  const coverHits = () => observed.assets.get(assetPath) || 0;
  const coverRequestsBefore = coverHits();
  assert.ok(await readCover(cover));
  assert.ok(await readCover(cover));
  if (proxy) {
    assert.ok(coverHits() - coverRequestsBefore <= 1, "The same cover missed the session cache");
    const conditionalBefore = observed.conditional;
    const coverCheck = new URL(cover);
    coverCheck.searchParams.set("v", "revalidate-test");
    assert.ok(await readCover(coverCheck.href));
    assert.equal(observed.conditional - conditionalBefore, 1, "Changed cover revision did not revalidate");
    phase = "轮询失败退避与重连补查";
    await evaluate(() => {
      window.__pollTest = { status: "", refreshes: 0 };
      window.nasApi.onStatus((value) => { window.__pollTest.status = value; });
      window.nasApi.onRefreshRequired(() => { window.__pollTest.refreshes++; });
    });
    const start = observed.events;
    observed.failEvents = 1;
    await evaluate(() => Promise.all([window.nasApi.refresh(), window.nasApi.refresh()]));
    assert.equal(observed.events - start, 1, "Simultaneous refreshes should share one request");
    assert.equal(await evaluate(() => window.__pollTest.status), "offline");
    await delay(300);
    assert.equal(observed.events - start, 1, "Transient failure was retried immediately");
    await until("The recovered connection did not reconcile the library", () =>
      evaluate(() => window.__pollTest.refreshes > 0 && window.__pollTest.status === "connected"), 10_000);
    phase = "同账号跨设备更新与丢失保存响应";
    // CDP can drive a background window, but Chromium only delivers normal form blur
    // events when the document has focus.
    await debugCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    assert.ok(await evaluate(() => document.hasFocus()), "The rating editor test needs document focus");
    const login = await fetch(backend.origin + "/api/v1/session", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password }) }).then((res) => res.json());
    const before = await evaluate(() => window.__pollTest.refreshes);
    const snapshot = await evaluate(async () => (await window.api.getBook("demo-winter")).book);
    const ratingCell = 'tr[data-book-id="demo-winter"] td[data-col="rating"]';
    assert.ok(await evaluate((selector) => {
      const cell = document.querySelector(selector);
      cell?.click();
      return !!cell;
    }, ratingCell));
    await until("Rating edit did not open", () => evaluate((selector) =>
      document.activeElement === document.querySelector(selector), ratingCell + " input"));
    assert.ok(await filled(ratingCell + " input", "8.8"));
    const write = await fetch(backend.origin + "/api/v1/commands", { method: "POST", headers: {
      "content-type": "application/json", authorization: "Bearer " + login.token
    }, body: JSON.stringify({ name: "books:update", args: ["demo-winter", { rating: 8.7 }], key: randomUUID() }) });
    assert.equal(write.status, 200);
    await until("Same-account write did not trigger automatic refresh",
      () => evaluate((count) => window.__pollTest.refreshes > count, before), 75_000);
    assert.equal(await evaluate((selector) => document.querySelector(selector)?.value, ratingCell + " input"), "8.8");
    assert.ok(await evaluate((selector) => {
      const input = document.querySelector(selector);
      if (document.activeElement !== input) return false;
      input.blur();
      return true;
    }, ratingCell + " input"), "Rating editor lost focus before the conflict check");
    await until("The conflict dialog did not preserve both values", () => has(".nas-draft-dialog", "8.7"));
    assert.ok(await has(".nas-draft-dialog", "8.8"));
    const stale = await evaluate(async (opened) =>
      window.api.updateBook("demo-winter", { rating: 8.8 }, opened).catch((error) => error.message), snapshot);
    assert.match(stale, /已被其他设备修改/);
    await click("确认提交当前输入", ".nas-draft-dialog");
    await until("Confirmed book edit did not save", () => has(ratingCell, "8.8"));
    const fresh = await evaluate(async () => (await window.api.getBook("demo-winter")).book);
    assert.equal(fresh.rating, 8.8);
    observed.lostWrites = 3;
    const result = await evaluate(async (opened) => {
      window.__saveStates = [];
      const unsubscribe = window.nasApi.onActivity((activity) => window.__saveStates.push(activity.save));
      try {
        const saved = await window.api.updateBook("demo-winter", { rating: 9.4 }, opened);
        return { rating: saved.rating, states: window.__saveStates };
      } finally { unsubscribe(); }
    }, fresh);
    assert.equal(result.rating, 9.4);
    assert.ok(result.states.includes("pending") && result.states.includes("saved"));
    assert.equal(observed.writeBodies.length, 3);
    assert.equal(new Set(observed.writeBodies).size, 1, "Replayed requests changed the operation ID or payload");
    await fetch(backend.origin + "/api/v1/session", { method: "DELETE", headers: { authorization: "Bearer " + login.token } });

    phase = "未保存草稿关闭提示";
    await evaluate(() => window.nasApi.setUnsaved(true));
    socket.send(JSON.stringify({ id: ++next, method: "Browser.close" }));
    await until("Closing did not prompt for unsaved changes", () => fs.existsSync(dialogs) &&
      fs.readFileSync(dialogs, "utf8").includes("NAS 还有未保存或待确认的修改"));
    assert.equal(child.exitCode, null);
    await evaluate(() => window.nasApi.setUnsaved(false));
  }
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
  if (proxy) {
    phase = "NAS 磁盘缓存跨重启与重连";
    await evaluate(() => window.nasApi.refresh());
    const query = { q: "冬夜", limit: 10, offset: 0 };
    const bookId = "demo-winter";
    const expected = await evaluate(async (args, id) => {
      const review = (await window.api.reviews()).find((entry) => entry.bookId === id);
      if (!review) throw new Error("Missing synthetic review");
      return { list: await window.api.listBooks(args), book: await window.api.getBook(id),
        review: await window.api.readReview(review.kind, review.id), reviewId: review.id, reviewKind: review.kind };
    }, query, bookId);
    assert.ok(expected.list.rows.length);
    assert.match(expected.review.md, /合成书评/);
    assert.ok(await readCover(cover));
    assert.ok(await evaluate(async () => (await window.nasApi.cacheInfo()).value.bytes > 0));
    await closeNormally();
    observed.offline = true;
    const previousCommands = observed.commands;
    await launch();
    await until("Offline restart did not render the cached library", () => has(".body", "冬夜列车"));
    assert.ok(await has(".nas-drafts", "离线缓存"));
    const saved = await evaluate(async (args, id, reviewId, reviewKind) => ({
      list: await window.api.listBooks(args), book: await window.api.getBook(id),
      review: await window.api.readReview(reviewKind, reviewId),
      missing: await window.api.listBooks({ q: "从未查询的内容" }).catch((error) => error.message),
      rejected: await window.api.updateBook(id, { rating: 0 }).catch((error) => error.message)
    }), query, bookId, expected.reviewId, expected.reviewKind);
    assert.deepEqual(saved.list, expected.list);
    assert.deepEqual(saved.book, expected.book);
    assert.equal(saved.review.md, expected.review.md);
    assert.match(saved.missing, /缓存/);
    assert.match(saved.rejected, /暂停写入/);
    assert.ok(await readCover(cover));
    assert.equal(observed.commands, previousCommands, "Offline cache sent book queries or writes");
    observed.offline = false;
    const conditions = observed.conditional;
    await evaluate(() => window.nasApi.refresh());
    await until("Cached session could not reauthenticate", async () => !await has(".nas-drafts", "离线缓存"));
    assert.ok(await readCover(cover));
    assert.ok(observed.conditional > conditions, "Disk cover did not carry ETag across restart");
    assert.deepEqual(await evaluate(() => window.nasApi.clearCache()), { ok: true, value: true });
    assert.equal(await evaluate(async () => (await window.nasApi.cacheInfo()).value.bytes), 0);
    phase = "原有 NAS 功能";
  }
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  for (const hidden of ["切换书库", "目录与路径"]) assert.equal(await has("#nas-account-panel", hidden), false);
  await click("合成管理员", "#nas-account-panel");
  assert.equal(await has("#nas-account-panel", "自动同步"), false);
  await click("返回", "#nas-account-panel");
  await click("设置…", "#nas-account-panel");
  await click("备份与迁移", ".settings-dlg");
  for (const label of ["自动同步", "本地同步到 NAS", "NAS 同步到本地"]) {
    await until("Missing sync option " + label, () => has(".settings-dlg", label));
  }
  await click("关闭", ".settings-dlg");
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  await click("合成管理员", "#nas-account-panel");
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
  if (proxy) {
    const previousHits = coverHits();
    const priorValidatorCount = observed.firstRequestValidators;
    const readerCover = new URL(cover);
    readerCover.searchParams.set("v", "reader-cache-test");
    assert.ok(await readCover(readerCover.href));
    assert.equal(coverHits() - previousHits, 1, "Reader did not fetch the cover in its own session");
    assert.equal(observed.firstRequestValidators, priorValidatorCount, "A different account reused another account's validator");
  }

  phase = "推送与拉取";
  const initial = await evaluate(async () => window.nasApi.sync("auto"));
  assert.ok(initial.ok && initial.value.synced, JSON.stringify(initial));
  const unchanged = await evaluate(async () => window.nasApi.sync("auto"));
  assert.ok(unchanged.ok && unchanged.value.synced, JSON.stringify(unchanged));
  assert.match(unchanged.value.message, /没有变化/);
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
  assert.ok(await evaluate(() => window.nasApi.hasLegacyCopy()));
  assert.match(fs.readFileSync(dialogs, "utf8"), /本书目编号相同/);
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
  phase = "轮询识别失效会话";
  const users = await fetch(server + "/web/accounts", { headers: { ...headers, cookie } });
  assert.equal(users.status, 200);
  const profileUser = (await users.json()).accounts.find(({ username }) => username === personal);
  assert.ok(profileUser);
  const disabled = await fetch(server + "/web/accounts/" + profileUser.id, {
    method: "PATCH", headers: { ...headers, cookie }, body: JSON.stringify({
      permissions: { role: profileUser.role, enabled: false, grants: profileUser.grants },
      expected: { role: profileUser.role, enabled: profileUser.enabled, grants: profileUser.grants }
    })
  });
  assert.equal(disabled.status, 200);
  await evaluate(() => window.nasApi.refresh());
  await until("Expired NAS session did not return to sign-in", () => has(".nas-connect", "NAS 登录已失效"));
  assert.equal(remembered().resume, false);
  assert.equal(await evaluate(() => window.nasApi.current()), null);
  console.log("Windows NAS 冒烟通过：菜单、书库读写、封面缓存、断线补查、会话失效、空同步与冲突保留");
} catch (error) {
  console.error("Windows 测试阶段：" + phase + "\n" + logs);
  throw error;
} finally {
  proxy?.closeAllConnections();
  proxy?.close();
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
