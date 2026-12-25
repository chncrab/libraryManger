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
  assetsBySession: new Map(), firstRequestValidators: 0, versionReply: undefined, offline: false, commands: 0,
  drawerWrites: null, listGate: null, listReads: null, tableWriteGate: null };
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
  let holdReply;
  if ((observed.lostWrites || observed.drawerWrites || observed.listReads !== null || observed.tableWriteGate) && route.pathname === "/api/v1/commands") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    body = Buffer.concat(chunks);
    const command = JSON.parse(body.toString());
    if (command.name === "books:list" && observed.listReads !== null) {
      observed.listReads++;
      if (observed.listGate && command.args[0]?.quickFacets?.some(rule => rule.value === "review")) {
        await observed.listGate;
      }
    }
    if (command.name === "books:update") observed.drawerWrites?.push(command.args.slice(0, 2));
    const subtitle = command.args[1]?.subtitle;
    if (command.name === "books:update" && typeof subtitle === "string" && subtitle.startsWith("NAS 快改副标题")) {
      holdReply = observed.tableWriteGate;
    }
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
    const reply = () => {
      if (res.destroyed) return;
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    };
    if (holdReply) void holdReply.then(reply);
    else reply();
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
const annualPng = path.join(work, "annual.png");
fs.mkdirSync(testApp);
fs.writeFileSync(path.join(testApp, "package.json"), JSON.stringify({ name: manifest.name, version: manifest.version, main: "test.cjs" }));
fs.writeFileSync(path.join(testApp, "test.cjs"), `
const { app, dialog } = require("electron");
const fs = require("node:fs");
app.setAppPath(${JSON.stringify(root)});
const networkFetch = globalThis.fetch;
const fixtureUrl = "https://en.wikipedia.org/wiki/Synthetic_series_fixture";
globalThis.fetch = (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname.endsWith(".wikipedia.org") && url.pathname === "/w/api.php") {
    return Promise.resolve(Response.json({ query: { pages: [{ pageid: 17, fullurl: fixtureUrl,
      title: "合成卷目", extract: "第 3 卷由合成作者创作，2024 年 2 月首次出版。" }] } }));
  }
  if (url.href !== "http://127.0.0.1:48290/v1/chat/completions") return networkFetch(input, options);
  const request = JSON.parse(options.body);
  const series = request.messages.some((message) => message.role === "user" && message.content.includes("北线纪行"));
  if (request.model !== "synthetic-book-model" || !series) return Promise.resolve(Response.json({}, { status: 400 }));
  const candidates = request.tools ? [] : [{ title: "合成 AI 补全卷", seriesIndex: 3, authors: ["合成作者"],
    publishDate: "2024-02", sources: ["title", "seriesIndex", "authors", "publishDate"].map((field) => ({ field, url: fixtureUrl })) }];
  if (request.stream && candidates.length) {
    const content = JSON.stringify({ candidates });
    const split = content.indexOf("seriesIndex");
    const delimiter = String.fromCharCode(10, 10);
    const encoder = new TextEncoder();
    const event = (delta) => encoder.encode("data: " + JSON.stringify({ choices: [{ index: 0, delta }] }) + delimiter);
    return Promise.resolve(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(event({ content: content.slice(0, split), reasoning_content: "内部推理不显示" }));
        setTimeout(() => {
          controller.enqueue(event({ content: content.slice(split) }));
          controller.enqueue(encoder.encode("data: [DONE]" + delimiter));
          controller.close();
        }, 850);
      }
    }), { headers: { "content-type": "text/event-stream" } }));
  }
  return Promise.resolve(Response.json({ choices: [{ message: { content: JSON.stringify({ candidates }) } }] }));
};
const original = dialog.showMessageBox.bind(dialog);
const saveFile = dialog.showSaveDialog.bind(dialog);
dialog.showSaveDialog = (...args) => args.at(-1)?.defaultPath?.endsWith("阅读回顾.png")
  ? Promise.resolve({ canceled: false, filePath: ${JSON.stringify(annualPng)} })
  : saveFile(...args);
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

async function switchCatalogLayout(label) {
  await click("更多", ".topbar");
  await until("The More menu did not open", () => evaluate(() => !!document.querySelector(".nas-account-panel")));
  await click("更多操作", ".nas-account-panel");
  await until("The catalog layout action did not appear", () => has(".nas-account-panel", label));
  await click(label, ".nas-account-panel");
}

async function closeReadingBackdrop() {
  const point = await evaluate(() => {
    const box = document.querySelector(".reading-dialog[open]").getBoundingClientRect();
    return { x: box.left / 2, y: box.top + box.height / 2 };
  });
  await debugCommand("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
  await debugCommand("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  await until("Reading dialog stayed open after a backdrop click", () => evaluate(() => !document.querySelector(".reading-dialog[open]")));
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

async function rapidTableEdits() {
  phase = "表格同一行快速修改多个字段";
  await until("Table did not show the synthetic book", () => has(".table", "冬夜列车"));
  await debugCommand("Page.bringToFront", {});
  await debugCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  const writeCell = async (field, text, id = "demo-winter") => {
    const cell = 'tr[data-book-id="' + id + '"] td[data-col="' + field + '"]';
    assert.ok(await evaluate((selector) => {
      const target = document.querySelector(selector);
      target?.click();
      return !!target;
    }, cell), "Missing field " + field);
    await until("The cell did not open: " + field, () => evaluate((selector) =>
      document.activeElement === document.querySelector(selector), cell + " input"));
    assert.ok(await filled(cell + " input", text));
    assert.ok(await evaluate((selector) => {
      const input = document.querySelector(selector);
      if (document.activeElement !== input) return false;
      input.blur();
      return true;
    }, cell + " input"));
  };

  assert.ok(proxy);
  let release;
  observed.tableWriteGate = new Promise(resolve => { release = resolve; });
  observed.drawerWrites = [];
  try {
    await writeCell("subtitle", "NAS 快改副标题");
    await until("First edit was not sent", () => observed.drawerWrites.length === 1);
    await writeCell("originalTitle", "NAS 快改原作名");
    await writeCell("originalSubtitle", "NAS 快改原作副标题");
    await writeCell("subtitle", "NAS 跨行同时保存", "demo-spring");
    await until("Saving another row waited for the first row's acknowledgement", () => evaluate(async () =>
      (await window.api.getBook("demo-spring")).book.subtitle === "NAS 跨行同时保存"));
    assert.equal(observed.drawerWrites.filter(([id]) => id === "demo-winter").length, 1, "The first acknowledgement was not held");
  } finally {
    release();
    observed.tableWriteGate = null;
    observed.drawerWrites = null;
  }
  await until("Rapid table edits did not all persist", () => evaluate(async () => {
    const conflict = document.querySelector(".nas-draft-dialog [role='alert']");
    if (conflict) throw new Error("同一客户端快速改格触发冲突：" + conflict.textContent);
    const { book } = await window.api.getBook("demo-winter");
    return book.subtitle === "NAS 快改副标题" && book.originalTitle === "NAS 快改原作名" &&
      book.originalSubtitle === "NAS 快改原作副标题";
  }));
  console.log("Windows NAS 表格：同一行三格连续保存，其他行可同时提交，无误报冲突");

  phase = "表格连改期间另一会话修改同一本书";
  await until("Updated table row did not render", () =>
    has('tr[data-book-id="demo-winter"] td[data-col="originalSubtitle"]', "NAS 快改原作副标题"));
  const login = await fetch(backend.origin + "/api/v1/session", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }) }).then(res => res.json());
  assert.ok(login.token);
  const headers = { "content-type": "application/json", authorization: "Bearer " + login.token };
  const peerCommand = (name, args) => fetch(backend.origin + "/api/v1/commands", {
    method: "POST", headers, body: JSON.stringify({ name, args, key: randomUUID() })
  });
  try {
    observed.tableWriteGate = new Promise(resolve => { release = resolve; });
    try {
      await writeCell("subtitle", "NAS 快改副标题二");
      await until("First edit did not reach NAS", async () => {
        const reply = await peerCommand("books:get", ["demo-winter"]).then(res => res.json());
        return reply.value?.book?.subtitle === "NAS 快改副标题二";
      });
      await writeCell("originalTitle", "本地尚未提交");
      const peerWrite = await peerCommand("books:update", ["demo-winter", { originalTitle: "另一设备已经保存" }]);
      assert.equal(peerWrite.status, 200);
    } finally {
      release();
      observed.tableWriteGate = null;
    }
    await until("A genuine concurrent change did not preserve the draft", async () =>
      await has(".nas-draft-dialog", "另一设备已经保存") && await has(".nas-draft-dialog", "本地尚未提交"));
    const verified = await peerCommand("books:get", ["demo-winter"]).then(res => res.json());
    assert.equal(verified.value?.book?.originalTitle, "另一设备已经保存");
    await click("丢弃草稿", ".nas-draft-dialog");
    console.log("Windows NAS 表格：跨会话改同一本仍提示冲突，服务端值和本地草稿均保留");
  } finally {
    await fetch(backend.origin + "/api/v1/session", { method: "DELETE", headers });
  }
}

async function run() {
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
  if (process.argv.includes("--table-edits-only")) {
    await rapidTableEdits();
    return;
  }
  if (process.argv.includes("--authors-only")) {
    phase = "作者排序、跨入口关注和作品往返";
    const page = ".author-page:not([hidden])";
    const unrated = "阿未评分的合成长姓名作者用于检查卡片排版";
    const latest = "周近期作者";
    await evaluate(async () => {
      const { book: rated } = await window.api.getBook("demo-winter");
      await window.api.updateBook(rated.id, { rating: 8 }, rated);
    });
    await evaluate(async (unratedName, latestName) => {
      const { book: unread } = await window.api.getBook("demo-comic");
      await window.api.updateBook(unread.id, { authors: [unratedName] }, unread);
      const created = await window.api.createDraftBook({ title: "作者排序合成书", mediaType: "小说", authors: [latestName] });
      if (!created.ok) throw new Error(created.msg);
      await window.api.updateBook(created.book.id, { isRead: true, readDate: "2026-08-01", rating: 6 }, created.book);
    }, unrated, latest);
    await click("作者", ".topbar");
    await until("The author index did not populate the sortable cards", () => has(page, latest));
    for (const [mode, expected] of [
      ["alphabet", [unrated, "林舟", latest]],
      ["lastRead", [latest, "林舟", unrated]],
      ["rating", ["林舟", latest, unrated]]
    ]) {
      await evaluate((value) => {
        const select = document.querySelector('select[aria-label="作者排序"]');
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }, mode);
      await until("Unexpected author order: " + mode, () => evaluate((names) =>
        JSON.stringify([...document.querySelectorAll(".author-page-index-name > b")].map((item) => item.textContent)) === JSON.stringify(names), expected));
    }
    const cardScores = await evaluate((selector) => {
      const cards = [...document.querySelectorAll(selector + " .author-page-index-card")];
      return cards.map((card) => {
        const box = card.getBoundingClientRect();
        const avatar = card.querySelector(".author-page-avatar").getBoundingClientRect();
        const copy = card.querySelector(".author-page-index-copy").getBoundingClientRect();
        const face = card.querySelector(".author-page-index-score svg").getBoundingClientRect();
        return {
          name: card.querySelector("b").textContent,
          score: card.querySelector(".author-page-index-score").textContent,
          avatarOffset: avatar.left - box.left,
          copyOffset: copy.left - box.left,
          copyTop: copy.top - box.top,
          scoreOffset: box.right - face.right,
          square: face.width === face.height && face.width > 0,
          fits: copy.right <= face.left && face.right <= box.right
        };
      });
    }, page);
    assert.equal(cardScores.find((card) => card.name === "林舟")?.score, "8.0");
    assert.equal(cardScores.find((card) => card.name === unrated)?.score, "—");
    for (const key of ["avatarOffset", "copyOffset", "copyTop", "scoreOffset"]) {
      assert.equal(new Set(cardScores.map((card) => card[key])).size, 1, "Card alignment differs: " + key);
    }
    assert.ok(cardScores.every((card) => card.square && card.fits));
    const index = page + " .author-page-index";
    await click("关注 林舟", index);
    await until("The index heart did not follow the author", () => evaluate((selector) =>
      !!document.querySelector(selector + ' button[aria-label="取消关注 林舟"][aria-pressed="true"]'), index));
    assert.ok(await has(index, "林舟"));
    await click("查看作者 林舟", index);
    await until("The author profile did not open", () => has(page + " h1", "林舟"));
    assert.ok(await evaluate((selector) => {
      const dial = document.querySelector(selector + " .author-page-ring");
      const svg = dial.querySelector("svg");
      const rings = [...svg.querySelectorAll("circle")];
      const size = svg.getBoundingClientRect();
      return dial.textContent === "8.0" && size.width === size.height && size.width > 0 &&
        rings.length === 2 && ["cx", "cy", "r"].every((key) => rings[0].getAttribute(key) === rings[1].getAttribute(key));
    }, page));
    await until("The profile did not load the author portrait", () => evaluate((selector) => {
      const image = document.querySelector(selector + " .author-page-hero img");
      return !!image?.naturalWidth;
    }, page));
    assert.ok(await has(page, "合成作者简介"));
    assert.ok(await has(page, "合成笔名"));
    await until("The profile did not inherit the follow state", () => has(page, "已关注"));
    await click("取消关注 林舟", page);
    await until("The profile did not unfollow the author", () => evaluate((selector) =>
      !!document.querySelector(selector + ' button[aria-label="关注 林舟"][aria-pressed="false"]'), page));
    for (const label of ["系列", "阅读时间线", "我的书评", "全部作品"]) {
      await click(label, page + " .author-page-tabs");
      await until("The author tab did not open: " + label, () => has(page + ' .author-page-tabs [aria-pressed="true"]', label));
    }
    await click("春日终站", page);
    await until("The author work did not open its detail drawer", () => has(".drawer.on .catalog-summary h3", "春日终站"));
    await click("关闭", ".drawer.on");
    await until("Closing the drawer did not return to the author", () => has(page + " h1", "林舟"));
    await click("← 返回", page);
    await until("Returning did not restore the author index", () => has(page + " .author-page-index", "林舟"));
    assert.equal(await evaluate((selector) =>
      document.querySelector(selector + ' button[aria-label="关注 林舟"]')?.getAttribute("aria-pressed"), index), "false");
    await click("书库", ".topbar");
    await evaluate(() => document.querySelector('tr[data-book-id="demo-winter"] .iconcell').click());
    await until("Book details did not open", () => has(".drawer.on .catalog-summary h3", "冬夜列车"));
    const sidebarAuthors = ".drawer.on .catalog-summary-author";
    await until("The detail drawer did not show the white heart", () => evaluate((selector) =>
      !!document.querySelector(selector + ' button[aria-label="关注 林舟"][aria-pressed="false"]'), sidebarAuthors));
    await click("关注 林舟", sidebarAuthors);
    await until("The author heart in the drawer did not turn on", () => evaluate((selector) =>
      !!document.querySelector(selector + ' button[aria-label="取消关注 林舟"][aria-pressed="true"]'), sidebarAuthors));
    await click("作者作品表", ".drawer.on");
    await until("The sidebar author entry did not appear", () => has(".drawer.on .author-works", "作者页 →"));
    await click("移除 演示旅行", ".drawer.on");
    assert.ok(await has(".drawer.on .catalog-tag-row.pending", "演示旅行"));
    await evaluate(async () => {
      const { book } = await window.api.getBook("demo-winter");
      await window.api.updateBook(book.id, { rating: 7.9 }, book);
    });
    await click("作者页 →", ".drawer.on .author-works");
    await until("The author page could not open from the sidebar", () => has(page + " h1", "林舟"));
    assert.ok(await has(page, "已关注"));
    const saved = await evaluate(async () => (await window.api.getBook("demo-winter")).book);
    assert.equal(saved.categories.includes("演示旅行"), false);
    assert.equal(saved.rating, 7.9);
    await click("← 返回", page);
    await until("Returning did not restore the book drawer", () => has(".drawer.on .catalog-summary h3", "冬夜列车"));
    console.log("Windows 作者页通过：排序、头像、跨入口关注、页签、作品详情和侧栏往返");
    return;
  }
  assert.equal(await evaluate(() => document.querySelectorAll(".nas-library, .nas-catalog").length), 0);
  assert.equal(await evaluate(() => document.querySelectorAll(".topbar .nas-sync-btn").length), 1);
  assert.equal(await evaluate(() => {
    const svg = document.querySelector(".topbar .nas-sync-btn .nas-sync-rings");
    const r = svg?.getBoundingClientRect();
    return !!r && r.width >= 19 && r.height >= 19;
  }), true);
  if (process.env.NAS_SYNC_DEMO_PATH) {
    const clip = await evaluate(() => {
      const topbar = document.querySelector(".topbar");
      const r = topbar.getBoundingClientRect();
      return { x: Math.max(0, r.right - 260), y: r.top, width: Math.min(260, r.right), height: r.height + 6, scale: 2 };
    });
    const { data } = await debugCommand("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(process.env.NAS_SYNC_DEMO_PATH, Buffer.from(data, "base64"));
  }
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
  await evaluate(() => document.querySelector(".nas-sync-btn").click());
  await until("The sync popover did not show the account name", () => has("#nas-sync-popover .nas-sync-id-btn", "合成管理员"));
  assert.ok(await has("#nas-sync-popover", "切换账号"));
  assert.ok(await has("#nas-sync-popover", "退出账号"));
  await evaluate(() => document.querySelector("#nas-sync-popover .nas-sync-id-btn").click());
  await until("Account menu did not show endpoint", () => has("#nas-sync-popover dd", new URL(server).origin));
  assert.ok(await has("#nas-sync-popover", "修改密码"));
  await evaluate(() => document.querySelector(".nas-sync-btn").click());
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
  const pixels = await evaluate(async (src) => {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("封面读取失败"));
      image.src = src;
    });
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, 1, 1);
    try { return [...context.getImageData(0, 0, 1, 1).data]; }
    catch (error) { return error.name; }
  }, cover);
  assert.ok(Array.isArray(pixels), `NAS cover pixels are unreadable: ${pixels}`);
  if (proxy) {
    assert.ok(coverHits() - coverRequestsBefore <= 1, "The same cover missed the session cache");
    phase = "延迟筛选保留书架与热封面";
    await switchCatalogLayout("切换为书柜");
    const captureCover = () => evaluate((src) => {
      const image = [...document.querySelectorAll(".catalog-shelf .card img")].find(item => item.src === src);
      if (!image) return false;
      image.loading = "eager";
      if (!image.complete || !image.naturalWidth) return false;
      window.__warmCover = image;
      return true;
    }, cover);
    await until("The shelf did not display the warm cover", captureCover);
    const shelfHits = coverHits();
    observed.listReads = 0;
    let releaseList;
    observed.listGate = new Promise(resolve => { releaseList = resolve; });
    try {
      assert.ok(await evaluate(() => {
        const filter = [...document.querySelectorAll(".quick-facet")].find(item => item.firstElementChild?.textContent === "有书评");
        filter?.click();
        return !!filter;
      }));
      await until("The delayed filter did not start", () => observed.listReads === 1);
      assert.ok(await evaluate(() => {
        const image = window.__warmCover;
        return document.querySelector(".catalog-results-status") && image.isConnected && image.naturalWidth > 0 &&
          document.querySelectorAll(".catalog-shelf .card").length === 3;
      }), "Filtering replaced the mounted shelf before the result arrived");
    } finally {
      releaseList();
      observed.listGate = null;
    }
    await until("Delayed filter result did not replace the previous results", () => evaluate(() =>
      document.querySelectorAll(".catalog-shelf .card").length === 1 && window.__warmCover.isConnected));
    assert.equal(coverHits(), shelfHits, "Filtering fetched the same cover again");
    const completedReads = observed.listReads;
    await click("阅读记录", ".topbar");
    await until("Reading page did not render", () => has(".topbar .seg .on", "阅读记录"));
    assert.equal(await evaluate(() => window.__warmCover.isConnected && window.__warmCover.closest(".catalog-page").hidden), true);
    await click("书库", ".topbar");
    await until("Returning to the shelf did not reuse the warm cover", () => evaluate(() =>
      window.__warmCover.isConnected && window.__warmCover.naturalWidth > 0 && !window.__warmCover.closest(".catalog-page").hidden));
    assert.equal(coverHits(), shelfHits, "Returning to the shelf fetched the same cover again");
    assert.equal(observed.listReads, completedReads, "Returning to an unchanged shelf repeated the catalog query");
    observed.listReads = null;
    assert.ok(await evaluate(() => {
      const filter = [...document.querySelectorAll(".quick-facet")].find(item => item.firstElementChild?.textContent === "有书评");
      filter?.click();
      return !!filter;
    }));
    await until("Clearing the filter did not restore the shelf", () => evaluate(() => document.querySelectorAll(".catalog-shelf .card").length === 3));
    await switchCatalogLayout("切换为表格");
    await until("The catalog did not return to the table", () => has(".table", "冬夜列车"));
    const conditionalBefore = observed.conditional;
    const coverCheck = new URL(cover);
    coverCheck.searchParams.set("v", "revalidate-test");
    assert.ok(await readCover(coverCheck.href));
    assert.equal(observed.conditional - conditionalBefore, 1, "Changed cover revision did not revalidate");
    assert.ok(await readCover(cover));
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
    await debugCommand("Page.bringToFront", {});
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
    const pollsAfterWrite = observed.events;
    try {
      await until("Same-account write did not trigger automatic refresh",
        () => evaluate((count) => window.__pollTest.refreshes > count, before), 75_000);
    } catch (error) {
      const state = await evaluate(() => window.__pollTest);
      throw new Error(`After write: ${observed.events - pollsAfterWrite} polls, status ${state.status}, refreshes ${before} → ${state.refreshes}`, { cause: error });
    }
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
  await evaluate(() => document.querySelector(".topbar .nas-sync-btn")?.click());
  await until("Sync popover did not open", () => has(".nas-sync-popover", "立即同步"));
  assert.equal(await evaluate(() => document.querySelectorAll(".nas-sync-popover .nas-sync-rings").length), 0);
  await click("立即同步", ".nas-sync-popover");
  await until("Refresh lost NAS catalog", () => has(".body", "冬夜列车"));
  await click("阅读记录", ".topbar");
  await until("Original reading statistics not shown", () => has(".rd-left", "有日期"));
  phase = "阅读功能入口与 PNG 导出";
  const suggestions = await evaluate(async () => {
    await window.api.updateBook("demo-spring", { states: ["实体"] });
    const books = [];
    for (const title of ["推荐合成甲", "推荐合成乙", "推荐合成丙"]) {
      const result = await window.api.createDraftBook({ title, mediaType: "小说", states: ["实体"] });
      if (!result.ok) throw new Error(result.msg);
      if (!result.book.states.includes("实体")) throw new Error("Recommendation fixture has no copy");
      books.push(result.book.id);
    }
    return books;
  });
  assert.equal(suggestions.length, 3);
  await click("下一本", ".rd-right");
  await until("Recommendations dialog is missing", () => has(".reading-dialog[open]", "接着读系列"));
  await click("换一本单册", ".reading-dialog");
  await until("Recommendations did not show a standalone title", () => has(".reading-suggestion h4", "推荐合成"));
  const suggestedTitle = () => evaluate(() => document.querySelector(".reading-suggestion h4")?.textContent);
  const initialSuggestion = await suggestedTitle();
  await click("换一本", ".reading-dialog");
  await until("Changing a suggestion immediately repeated the current book", async () => await suggestedTitle() !== initialSuggestion);
  const secondSuggestion = await suggestedTitle();
  await click("换一本", ".reading-dialog");
  await until("The third draw repeated a book within the same round", async () => {
    const title = await suggestedTitle();
    return title && title !== initialSuggestion && title !== secondSuggestion;
  });
  const suggestion = await suggestedTitle();
  await click("翻翻存书", ".reading-dialog");
  await until("Stored-book recommendations did not show categories and ownership", () => evaluate(() =>
    [...document.querySelectorAll(".reading-suggestion p")].some((item) => item.textContent.startsWith("分类")) &&
    [...document.querySelectorAll(".reading-suggestion p")].some((item) => item.textContent.startsWith("拥有"))));
  const previousOldest = await suggestedTitle();
  await click("换一本单册", ".reading-dialog");
  assert.equal(await suggestedTitle(), suggestion);
  await click("翻翻存书", ".reading-dialog");
  assert.equal(await suggestedTitle(), previousOldest);
  await click("换一本单册", ".reading-dialog");
  await click("想读", ".reading-dialog");
  await until("Want-to-read was not saved by the recommendations dialog", () => has(".reading-suggestion", "已标想读"));
  await click("查看详情", ".reading-dialog");
  await until("Suggested book details did not open", () => has(".drawer.on .catalog-summary h3", suggestion));
  assert.ok(await has(".drawer.on .catalog-actions", "待读"));
  await click("关闭", ".drawer.on");
  await until("Recommendations did not reopen at the same suggestion", () => has(".reading-dialog[open] .reading-suggestion h4", suggestion));
  assert.ok(await has(".reading-suggestion", "已标想读"));
  await closeReadingBackdrop();
  await click("年度回顾", ".rd-right");
  await until("Annual preview did not render", () => evaluate(() => document.querySelector(".reading-annual-preview")?.width === 1040));
  await evaluate(() => {
    const year = document.querySelector(".reading-dialog select");
    year.value = "2026";
    year.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await until("Annual excerpt row did not render", () => has(".reading-dialog .reading-feature-row", "冬夜列车的摘录"));
  await click("选用书评摘录", ".reading-dialog");
  await until("Annual excerpt was not loaded", () => has(".reading-quote-feedback", "已选用单册书评"));
  assert.equal(await evaluate(() => document.querySelector(".reading-dialog .reading-feature-row input")?.value),
    "跨年读完的合成书评。");
  await click("导出 PNG", ".reading-dialog");
  await until("Annual PNG was not saved", () => fs.existsSync(annualPng) && fs.statSync(annualPng).size > 24);
  assert.equal(fs.readFileSync(annualPng).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  await closeReadingBackdrop();
  await click("书库", ".topbar");
  await until("Book details entry is missing", () => evaluate(() => {
    const cell = document.querySelector('tr[data-book-id="demo-winter"] .iconcell');
    cell?.click();
    return !!cell;
  }));
  await until("Reading history entry is missing", () => has(".drawer.on", "阅读历史"));
  if (!await evaluate(() => document.querySelector('.drawer.on [data-section="history"] .catalog-section-heading')?.getAttribute("aria-expanded") === "true")) {
    await click("阅读状态", ".drawer.on");
  }
  assert.ok(await evaluate(() =>
    !document.querySelector('.drawer.on [data-field-key="wish"]') &&
    document.querySelector('.drawer.on [data-field-key="wishDate"] .detail-grip[draggable=true]') &&
    ["wish", "wishDate"].every((key) => document.querySelector(`.table th[data-col="${key}"]`))));
  const useDrawerField = async (field, value) => {
    const selector = `.drawer.on [data-field-key="${field}"] input`;
    await evaluate((key) => {
      if (!document.querySelector(`.drawer.on [data-field-key="${key}"]`)) {
        document.querySelector('.drawer.on [data-section="basic"] .catalog-empty-toggle')?.click();
      }
    }, field);
    await until("Missing displayed field: " + field, () => evaluate((key) => {
      const button = document.querySelector(`.drawer.on [data-field-key="${key}"] .catalog-field-display`);
      if (!button) return false;
      button.focus();
      button.click();
      return true;
    }, field));
    assert.ok(await evaluate((sel) => { document.querySelector(sel)?.focus(); return document.activeElement?.matches(sel); }, selector));
    assert.ok(await filled(selector, value));
  };
  observed.drawerWrites = [];
  await useDrawerField("subtitle", "侧栏副标题");
  await useDrawerField("originalSubtitle", "侧栏原作副标题");
  const stillStored = await evaluate(async () => (await window.api.getBook("demo-winter")).book);
  assert.notEqual(stillStored.subtitle, "侧栏副标题");
  assert.notEqual(stillStored.originalSubtitle, "侧栏原作副标题");
  assert.deepEqual(observed.drawerWrites, []);
  await click("关闭", ".drawer.on");
  await until("Closing the drawer did not save both fields", () => evaluate(async () => {
    const { book } = await window.api.getBook("demo-winter");
    return book.subtitle === "侧栏副标题" && book.originalSubtitle === "侧栏原作副标题";
  }));
  if (proxy) assert.deepEqual(observed.drawerWrites, [["demo-winter", { subtitle: "侧栏副标题", originalSubtitle: "侧栏原作副标题" }]]);
  observed.drawerWrites = null;
  assert.equal(await evaluate(() => !!document.querySelector(".nas-draft-dialog")), false);
  await evaluate(() => document.querySelector('tr[data-book-id="demo-winter"] .iconcell').click());
  await until("The drawer did not reopen for the navigation test", () => has(".drawer.on", "阅读历史"));
  await useDrawerField("subtitle", "切页保存副标题");
  await click("阅读记录", ".topbar");
  await until("Changing pages did not save the active field", () => evaluate(async () =>
    (await window.api.getBook("demo-winter")).book.subtitle === "切页保存副标题" &&
    !document.querySelector(".drawer.on")));
  await click("书库", ".topbar");
  await until("The catalog did not reopen after the navigation test", () => evaluate(() => {
    const icon = document.querySelector('tr[data-book-id="demo-winter"] .iconcell');
    icon?.click();
    return !!icon;
  }));
  await until("Reading history did not reopen after the batched edit", () => has(".drawer.on", "阅读历史"));
  if (!await evaluate(() => document.querySelector('.drawer.on [data-section="readingAxis"] .catalog-section-heading')?.getAttribute("aria-expanded") === "true")) {
    await click("阅读历史", ".drawer.on");
  }
  await until("Reading history did not display the saved date", () => has(".reading-history-row", "2026-01-02"));
  assert.ok(await has(".reading-history-row", "★"));
  assert.equal(await has(".reading-history", "编辑这次阅读"), false);
  await click("重读", ".reading-history");
  const currentRow = '.reading-history-row[data-state="reading"]';
  await until("New reread row did not appear", () => has(currentRow, "在读"));
  await evaluate(selector => document.querySelector(selector).click(), currentRow);
  const editor = ".reading-entry-dialog[open]";
  await until("Clicking a history row did not open an editor", () => has(editor, "结束日期"));
  assert.ok(await filled(editor + ' input[type="number"]', "7.6"));
  await click("保存", editor);
  await until("Reading history did not stage the new rating", () => has(".drawer.on .detail-rating-num", "7.6"));
  assert.equal(await has(currentRow, "★"), false);
  await click("读毕", ".catalog-actions");
  const finish = ".finish-reading-dialog[open]";
  await until("Completion menu did not open", () => has(finish, "确认及评价"));
  assert.equal(await evaluate(() => document.querySelector('.finish-reading-dialog input[type="number"]').value), "7.6");
  await click("取消", finish);
  await until("Cancellation did not preserve the active reread", () => has(currentRow, "在读"));
  await click("读毕", ".catalog-actions");
  await until("Completion menu did not reopen", () => has(finish, "当前评分"));
  assert.ok(await filled(finish + ' input[type="number"]', "8.1"));
  await click("确认", finish);
  await until("Confirming did not persist the reread score", () => evaluate(async () =>
    !document.querySelector(".finish-reading-dialog") && (await window.api.readingHistory("demo-winter"))[0]?.rating === 8.1));
  await until("Completed reread rating missing", () => has('.reading-history-row[data-state="completed"]', "★ 8.1"));
  await evaluate(() => document.querySelector(".reading-history-row").click());
  await click("删除该记录", editor);
  await click("确认删除", editor);
  await until("Deleting a reread did not restore the previous row", () => evaluate(() =>
    document.querySelectorAll(".reading-history-row").length === 1 && !document.querySelector(".reading-entry-dialog")));
  if (process.env.READING_HISTORY_DEMO_PATH) {
    const clip = await evaluate(async () => {
      const section = document.querySelector(".drawer.on .reading-history");
      section.scrollIntoView({ block: "center", behavior: "instant" });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const { left, top, width, height } = section.getBoundingClientRect();
      return { x: left - 8, y: top - 4, width: width + 16, height: height + 8, scale: 1 };
    });
    const { data } = await debugCommand("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(process.env.READING_HISTORY_DEMO_PATH, Buffer.from(data, "base64"));
  }
  await click("作者作品表", ".drawer.on");
  await until("Author work list did not display a known work", () => has(".drawer.on", "春日终站"));
  assert.ok(await has(".drawer.on .author-works", "未读"));
  assert.equal(await evaluate(() => document.querySelector('.drawer.on [data-author-status="demo-spring"]')
    ?.closest(".author-work-row")?.querySelector(".author-owned")?.getAttribute("aria-label")), "实体");
  assert.ok(await has('.drawer.on .author-works [aria-current="true"]', "冬夜列车"));
  const statusButton = '.drawer.on [data-author-status="demo-spring"]';
  const toggleStatus = () => evaluate((selector) => {
    const button = document.querySelector(selector);
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    button.click();
  }, statusButton);
  await toggleStatus();
  await until("Author status menu did not open in the drawer", () => has(".drawer.on .ctx[role=menu]", "想读"));
  await toggleStatus();
  await until("Clicking the same status did not close the menu", () => evaluate(() => !document.querySelector(".drawer.on .ctx")));
  await click("移除 演示旅行", ".drawer.on");
  assert.ok(await has(".drawer.on .catalog-tag-row.pending", "演示旅行"));
  await click("春日终站", ".drawer.on .author-works");
  await until("Author link did not open its book", () => has(".drawer.on .catalog-summary h3", "春日终站"));
  assert.ok(await evaluate(async () => (await window.api.getBook("demo-winter")).book.categories.includes("演示旅行")));
  await click("返回", ".drawer.on");
  await until("Back did not restore the earlier author list", () => has(".drawer.on .author-works", "春日终站"));
  assert.ok(await has(".drawer.on .catalog-summary h3", "冬夜列车"));
  await click("撤回删除 演示旅行", ".drawer.on");
  assert.equal(await has(".drawer.on .catalog-tag-row.pending", "演示旅行"), false);
  await click("移除 演示旅行", ".drawer.on");
  await click("作者页 →", ".drawer.on .author-works");
  await until("Author profile did not open from the works sidebar", () => has(".author-page:not([hidden]) h1", "林舟"));
  assert.equal(await evaluate(async () => (await window.api.getBook("demo-winter")).book.categories.includes("演示旅行")), false);
  assert.equal(await evaluate(async () => (await window.api.facets()).categories.some(item => item.name === "演示旅行")), false);
  assert.ok(await has(".author-page:not([hidden])", "阅读时间线"));
  await click("春日终站", ".author-page:not([hidden])");
  await until("Author work did not open its detail drawer", () => has(".drawer.on .catalog-summary h3", "春日终站"));
  assert.ok(await has(".author-page:not([hidden]) h1", "林舟"));
  await click("关闭", ".drawer.on");
  await click("← 返回", ".author-page:not([hidden])");
  await until("Author back did not restore the original drawer", () => has(".drawer.on .catalog-summary h3", "冬夜列车"));
  await click("关闭", ".drawer.on");
  phase = "读毕并评价 · 重读追加与定位";
  await evaluate(() => document.querySelector('tr[data-book-id="demo-winter"] .iconcell').click());
  await until("Expected an existing completed book", () => evaluate(() => {
    const action = document.querySelector(".drawer.on .catalog-read-cta");
    return action && action.textContent.trim() === "重读" && !action.disabled;
  }));
  await click("重读", ".drawer.on .catalog-actions");
  await until("A reread did not open", () => has(".drawer.on .catalog-actions", "读毕"));
  await click("读毕", ".drawer.on .catalog-actions");
  await until("Finish menu is missing", () => has(finish, "确认及评价"));
  const completedDay = await evaluate(() => document.querySelector('.finish-reading-dialog input[type="date"]').value);
  await click("确认及评价", finish);
  await until("Review editor did not open at the end of the original review", () => evaluate(day => {
    const area = document.querySelector(".rv-src-ta");
    return area && document.activeElement === area && !area.readOnly &&
      area.value.includes("合成书评") && area.value.endsWith("---\n\n" + day + " 重读\n\n") &&
      area.selectionStart === area.value.length;
  }, completedDay));
  await click("书库", ".topbar");
  await until("Could not return to the library after reviewing", () => has(".topbar .seg .on", "书库"));
  phase = "系列侧栏与批量补全表格";
  assert.ok(await evaluate(() => {
    const tab = [...document.querySelectorAll(".viewtabs .vt-tab")].find((node) => node.querySelector(".vt-name")?.textContent.trim() === "系列小说");
    tab?.click();
    return !!tab;
  }));
  await until("Demo series card did not open", () => evaluate(() => {
    const entry = [...document.querySelectorAll(".sgrid .scard, .sertable tbody tr")]
      .find((node) => node.textContent.includes("北线纪行"));
    entry?.click();
    return !!entry;
  }));
  const seriesDrawer = '.drawer[aria-label="系列"]';
  await until("Series drawer did not render", () => has(seriesDrawer, "补全系列"));
  assert.equal(await has(seriesDrawer, "调整阅读顺序"), false);
  assert.equal(await has(seriesDrawer, "库内已登记"), false);
  const configured = await evaluate(async () => window.bookAi.save({
    baseUrl: "http://127.0.0.1:48290/v1", model: "synthetic-book-model", prompt: "生成合成书目。",
    wiki: true, douban: false, doubanIntervalSeconds: 60, tools: []
  }));
  assert.ok(configured.ok, configured.message);
  await click("补全系列", seriesDrawer);
  const completion = ".aiwb-shell.mode-series";
  await until("The selected series did not appear in the workbench", () => evaluate((scope) =>
    document.querySelector(scope + " .aiwb-clue-field select")?.selectedOptions[0]?.textContent.includes("北线纪行") &&
    !!document.querySelector(scope + " tbody .aiwb-c2 input"), completion));
  const headings = await evaluate((scope) =>
    [...document.querySelectorAll(scope + " thead th")].map((cell) => cell.textContent.trim()), completion);
  for (const field of ["卷号", "书名", "首发日期", "原版 ISBN", "现版 ISBN", "套装", "册数", "豆瓣 Subject"]) {
    assert.ok(headings.includes(field), "Missing workbench column: " + field);
  }
  for (const field of ["想读时间", "备注", "评分", "作者"]) assert.ok(!headings.includes(field));
  const workbenchField = (field) => completion + " tbody tr:first-child td:nth-child(" + (headings.indexOf(field) + 1) + ") input";
  assert.ok(await filled(workbenchField("卷号"), "3"));
  assert.ok(await filled(workbenchField("书名"), "保留手填卷名"));
  await click("补全全部卷", completion);
  await until("AI streaming output was not visible", () => evaluate((scope) =>
    !!document.querySelector(scope + " .aiwb-trace-badge.running") &&
    document.querySelector(scope + " .aiwb-trace-out")?.textContent.includes("合成 AI 补全卷"), completion));
  await until("AI did not fill the publication date on the hand-edited draft row", () => evaluate((selector) =>
    document.querySelector(selector)?.value === "2024-02-01", workbenchField("首发日期")));
  assert.equal(await has(completion + " .aiwb-trace-out", "内部推理不显示"), false);
  assert.equal(await evaluate((selector) => document.querySelector(selector).value, workbenchField("书名")), "保留手填卷名");
  await click("批量入库（1 卷）", completion);
  await until("The series drawer did not show the newly added volume", () => has(seriesDrawer, "保留手填卷名"));
  await click("关闭", seriesDrawer);
  await evaluate(() => [...document.querySelectorAll(".viewtabs .vt-tab")].find((node) =>
    node.querySelector(".vt-name")?.textContent.trim() === "全部")?.click());
  await click("阅读记录", ".topbar");
  phase = "原有 NAS 功能";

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
    assert.equal(await evaluate(() => document.querySelector(".nas-sync-btn")?.getAttribute("data-sync-state")), "offline");
    await evaluate(() => document.querySelector(".nas-sync-btn")?.click());
    await until("Sync popover did not show offline cache", () => has(".nas-sync-popover", "离线缓存"));
    await evaluate(() => document.querySelector(".nas-sync-btn")?.click());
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
    await until("Cached session could not reauthenticate", () => evaluate(() =>
      document.querySelector(".nas-sync-btn")?.getAttribute("data-sync-state") === "synced"));
    const recheck = new URL(cover);
    recheck.searchParams.set("retry", "1");
    assert.ok(await readCover(recheck.href));
    assert.ok(observed.conditional > conditions, "Disk cover did not carry ETag across restart");
    assert.deepEqual(await evaluate(() => window.nasApi.clearCache()), { ok: true, value: true });
    assert.equal(await evaluate(async () => (await window.nasApi.cacheInfo()).value.bytes), 0);
    phase = "原有 NAS 功能";
  }
  await evaluate(() => document.querySelector(".nas-more-trigger")?.click());
  for (const hidden of ["切换书库", "目录与路径"]) assert.equal(await has("#nas-account-panel", hidden), false);
  assert.equal(await has("#nas-account-panel", "自动同步"), false);
  await click("设置…", "#nas-account-panel");
  await click("备份与同步", ".settings-dlg");
  for (const label of ["自动同步", "本地同步到 NAS", "NAS 同步到本地"]) {
    await until("Missing sync option " + label, () => has(".settings-dlg", label));
  }
  await click("关闭", ".settings-dlg");
  await evaluate(() => document.querySelector(".nas-sync-btn").click());
  await until("The sync popover did not provide logout", () => has("#nas-sync-popover", "退出账号"));
  await click("退出账号", "#nas-sync-popover");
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
  await until("Local library did not show the account button", () => evaluate(() => !!document.querySelector(".nas-sync-btn")));
  await click("本地书库与账号", ".topbar");
  await until("The local account popover did not open", () => has("#nas-sync-popover", "连接 NAS 账号"));
  await click("连接 NAS 账号", "#nas-sync-popover");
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
}

try {
  await run();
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
