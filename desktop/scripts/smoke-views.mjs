/*
 * 自定义书库视图冒烟。先 npm run build，再 node scripts/smoke-views.mjs（或 npm run smoke:views）。
 * 自己生成一份小合成书库，起独立 Electron 实例，跑完连同 profile 一起删掉，不碰真实书库。
 * 覆盖：默认标签与「全部」、四个预设范围、新增表格/书架、系列名与成员筛选、
 * 预设与临时关键词 AND、临时条件隔离、编辑/拖动/确认删除与取消、顺序与删除持久化、
 * 列宽和书架/表格缩放落盘、删空只剩「全部」、以及两个书库的配置互不影响。
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const seedFlag = "--seed-fixture";
const STAMP = "2025-01-01T00:00:00Z";

if (process.argv[2] === seedFlag) {
  seed(process.argv[3]);
} else {
  await smoke();
}

/* 合成库的规模是固定的，断言里直接写数字：
   小说 8 本（银河英雄传说 2 本、星海纪行 2 本、无读系列 2 本、单本 2 本），
   漫画 3 本（苍蓝钢铁 2 本、单本 1 本），共 11 本；小说系列 3 个，漫画系列 1 个。 */
function seed(work) {
  const { openDb, closeDb } = require("../dist-electron/electron/db/index.js");
  const library = path.join(work, "library");
  const empty = path.join(work, "empty-library");
  const cover = "fixture-cover.png";
  fs.mkdirSync(path.join(library, "covers"), { recursive: true });
  fs.writeFileSync(path.join(library, "covers", cover), Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAMCAIAAADQ/GvKAAAAEklEQVR4nGOwK1yLFTGMSqAjAFMAgoFVSFfHAAAAAElFTkSuQmCC", "base64"));

  const db = openDb(path.join(library, "library.db"));
  const addSeries = db.prepare("INSERT INTO series (media_type, name, zh_name) VALUES (?, ?, ?)");
  const addBook = db.prepare(
    `INSERT INTO books
       (id, title, media_type, series_id, series_index, is_read, read_start, read_date, rating, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const addCat = db.prepare("INSERT INTO categories (name, tier, ord, parent_id) VALUES (?, ?, ?, ?)");
  const link = db.prepare("INSERT INTO book_categories (book_id, category_id) VALUES (?, ?)");

  db.transaction(() => {
    const topic = db.prepare("SELECT id FROM categories WHERE name = ?").get("题材").id;
    const mystery = addCat.run("推理", 1, 0, topic).lastInsertRowid;
    const scifi = addCat.run("科幻", 1, 1, topic).lastInsertRowid;

    const ginga = addSeries.run("小说", "Ginga Eiyuu Densetsu", "银河英雄传说").lastInsertRowid;
    const hoshi = addSeries.run("小说", "星海纪行", "").lastInsertRowid;
    const nothing = addSeries.run("小说", "无读系列", "").lastInsertRowid;
    const aoki = addSeries.run("漫画", "Aoki Hagane", "苍蓝钢铁").lastInsertRowid;

    const add = (id, title, media, seriesId, index, read, rating, cats) => {
      addBook.run(
        id,
        title,
        media,
        seriesId,
        index,
        read ? 1 : 0,
        read ? "2025-01-01" : "",
        read ? "2025-01-05" : "",
        rating,
        STAMP,
        STAMP
      );
      for (const c of cats) link.run(id, c);
    };

    add("n1", "银河英雄传说 1 黎明篇", "小说", ginga, 1, true, 9, [scifi]);
    add("n2", "银河英雄传说 2 野望篇", "小说", ginga, 2, false, null, [scifi]);
    add("n3", "星海孤舟", "小说", null, null, true, 8, [mystery]);
    add("n4", "星海回响", "小说", null, null, false, null, [mystery]);
    add("n5", "星海纪行 前篇", "小说", hoshi, 1, true, 6, [mystery]);
    add("n6", "星海纪行 后篇", "小说", hoshi, 2, false, null, [scifi]);
    add("n7", "无读系列 一", "小说", nothing, 1, false, null, []);
    add("n8", "无读系列 二", "小说", nothing, 2, false, null, []);
    add("m1", "苍蓝钢铁 1", "漫画", aoki, 1, true, 7, [scifi]);
    add("m2", "苍蓝钢铁 2", "漫画", aoki, 2, false, null, []);
    add("m3", "星海漫画短篇", "漫画", null, null, false, null, [mystery]);
    const travel = addCat.run("旅行", 1, 2, topic).lastInsertRowid;
    link.run("n1", travel);
    const author = db.prepare("INSERT INTO authors (name) VALUES (?)");
    const authorLink = db.prepare("INSERT INTO book_authors (book_id, author_id) VALUES (?, ?)");
    authorLink.run("n1", author.run("甲作者").lastInsertRowid);
    const coauthor = author.run("乙作者").lastInsertRowid;
    authorLink.run("n1", coauthor);
    authorLink.run("n3", coauthor);
    db.prepare("UPDATE books SET country = '日本', cover_file = ? WHERE id = 'n1'").run(cover);
    const imprint = db.prepare("INSERT INTO fields (key, label, type, ord, filterable) VALUES ('test-imprint', '版本', 'text', 100, 1)").run().lastInsertRowid;
    db.prepare("INSERT INTO book_field_values (book_id, field_id, val) VALUES ('n1', ?, '初版')").run(imprint);
  })();
  closeDb();

  /* 第二个库只建库不铺书，用来验空库也有五个标签、配置各存各的 */
  const other = openDb(path.join(empty, "library.db"));
  closeDb();
  assert(!!other || fs.existsSync(path.join(empty, "library.db")), "空书库没建出来");
}

async function smoke() {
  const port = Number(process.env.CDP_PORT || 9341);
  const address = "http://127.0.0.1:" + port;
  const electron = require("electron");

  let inUse = false;
  try {
    inUse = (await fetch(address + "/json/version", { signal: AbortSignal.timeout(1200) })).ok;
  } catch {}
  assert(!inUse, "调试端口已被占用 " + port);

  const dataDir = fs.realpathSync(root);
  const work = fs.mkdtempSync(path.join(dataDir, ".smoke-views-"));
  const library = path.join(work, "library");
  const empty = path.join(work, "empty-library");
  const testApp = path.join(work, "app");
  const closeRequest = path.join(work, "close-request");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  fs.mkdirSync(testApp);
  fs.writeFileSync(path.join(testApp, "package.json"), JSON.stringify({ name: manifest.name, version: manifest.version, main: "smoke-main.cjs" }));
  fs.writeFileSync(path.join(testApp, "smoke-main.cjs"), `
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
app.setAppPath(${JSON.stringify(root)});
require(${JSON.stringify(path.join(root, manifest.main))});
const closeRequest = ${JSON.stringify(closeRequest)};
fs.watchFile(closeRequest, { interval: 100, persistent: false }, (stat) => {
  if (!stat.size) return;
  fs.unwatchFile(closeRequest);
  BrowserWindow.getAllWindows()[0]?.close();
});
`);
  const env = { ...process.env, BOOKLIB_ROOT: library };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;

  let app = null;

  const launch = async () => {
    const child = spawn(
      electron,
      [
        testApp,
        "--user-data-dir=" + path.join(work, "profile"),
        "--remote-debugging-port=" + port,
        "--disable-gpu",
        "--in-process-gpu",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-background-timer-throttling"
      ],
      { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }
    );
    let logs = "";
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        logs = (logs + chunk).slice(-6000);
      });
    }

    const until = async (label, read, timeout = 8000) => {
      const limit = Date.now() + timeout;
      while (Date.now() < limit) {
        let result;
        try {
          result = await read();
        } catch {
          /* 页面重载或上下文切换时读一次失败，继续等 */
          result = null;
        }
        if (result) return result;
        if (child.exitCode != null) throw new Error("Electron 提前退出 " + child.exitCode + "\n" + logs);
        await wait(80);
      }
      throw new Error("等待超时 " + label + "\n" + logs);
    };

    const page = await until(
      "Electron 就绪",
      async () => {
        const response = await fetch(address + "/json/list", { signal: AbortSignal.timeout(1200) });
        return (await response.json()).find((entry) => entry.type === "page");
      },
      20000
    );

    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });

    let id = 0;
    const pending = new Map();
    const exceptions = [];
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails);
      pending.get(message.id)?.(message);
    });
    const call = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const request = ++id;
        const timer = setTimeout(() => {
          pending.delete(request);
          reject(new Error("调试命令超时 " + method));
        }, 8000);
        pending.set(request, (message) => {
          clearTimeout(timer);
          pending.delete(request);
          if (message.error) reject(new Error(message.error.message));
          else resolve(message.result);
        });
        socket.send(JSON.stringify({ id: request, method, params }));
      });
    const js = async (expression) => {
      const out = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
      return out.result.value;
    };
    const run = (fn, ...values) => js("(" + fn.toString() + ")(..." + JSON.stringify(values) + ")");

    const close = async () => {
      try {
        socket.close();
      } catch {}
      if (child.pid && child.exitCode == null) {
        if (process.platform === "win32") {
          spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        } else {
          child.kill();
        }
        await Promise.race([new Promise((resolve) => child.once("exit", resolve)), wait(8000)]);
      }
      for (let i = 0; i < 80; i++) {
        try {
          const response = await fetch(address + "/json/version", { signal: AbortSignal.timeout(500) });
          if (!response.ok) return;
        } catch {
          return;
        }
        await wait(100);
      }
    };

    await call("Runtime.enable");
    await call("Emulation.setFocusEmulationEnabled", { enabled: true });
    await call("Emulation.setDeviceMetricsOverride", { width: 1360, height: 860, deviceScaleFactor: 1, mobile: false });

    return { child, socket, call, js, run, until, exceptions, close, logs: () => logs };
  };

  const js = (expression) => app.js(expression);
  const run = (fn, ...values) => app.run(fn, ...values);
  const until = (label, read, timeout) => app.until(label, read, timeout);
  const query = (selector) => run((sel) => Boolean(document.querySelector(sel)), selector);
  const count = (selector) => run((sel) => document.querySelectorAll(sel).length, selector);
  const rightClick = (selector) => run((sel) => document.querySelector(sel).dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 160 })
  ), selector);
  const contextOptions = () => run(() => [...document.querySelectorAll('.ctx [role="menuitem"]')].map((item) => item.textContent.trim()));
  const closeContext = () => run(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  const openSettings = () => run(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: true, bubbles: true })));
  const closeSettings = () => run(() => document.querySelector(".settings-dlg .xbtn").click());
  const setContextPreference = (mode, choice) => run((label, value) => {
    const row = [...document.querySelectorAll(".settings-dlg label.settings-row")].find((item) => item.firstChild?.textContent === label);
    const select = row.querySelector("select");
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, mode, choice);
  const profileConfig = path.join(work, "profile", "config.json");
  const readConfig = () => JSON.parse(fs.readFileSync(profileConfig, "utf8"));
  const bookTitleHandle = '.table:not(.sertable) th[data-col="title"] .col-resize';
  const readTitleWidth = () => run((sel) => Number(document.querySelector(sel)?.getAttribute("aria-valuenow")), bookTitleHandle);
  const readZoom = (selector, property) => run((sel, name) => document.querySelector(sel)?.style.getPropertyValue(name), selector, property);
  const zoomIn = (selector) => run((sel) => document.querySelector(sel).dispatchEvent(
    new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120 })
  ), selector);

  const check = (label, value, extra = "") => {
    assert(value, "断言失败：" + label + (extra ? "（" + extra + "）" : ""));
    console.log("PASS " + label + (extra ? "  " + extra : ""));
  };
  const checkNoExceptions = () => check("渲染进程无异常", app.exceptions.length === 0);

  const BOOK_ROWS = ".table:not(.sertable) tbody tr";
  const SERIES_ROWS = ".sertable tbody tr";

  const tabNames = () => run(() => [...document.querySelectorAll(".viewtabs .vt-tab .vt-name")].map((e) => e.textContent.trim()));
  const viewsApi = () => run(async () => await window.api.views());
  const activeTab = () => run(() => document.querySelector(".viewtabs .vt-tab.on .vt-name")?.textContent?.trim() || "");
  const cardTitles = () => run(() => [...document.querySelectorAll(".card .t")].map((e) => e.textContent.trim()));
  const scardTitles = () => run(() => [...document.querySelectorAll(".scard .st")].map((e) => e.textContent.trim()));
  const totalText = () => run(() => (document.querySelector(".toolbar") || {}).textContent || "");

  const clickTab = async (name) => {
    const found = await run((n) => {
      const tab = [...document.querySelectorAll(".viewtabs .vt-tab")].find((t) => (t.querySelector(".vt-name") || {}).textContent?.trim() === n);
      if (!tab) return false;
      tab.click();
      return true;
    }, name);
    assert(found, "标签栏里没有「" + name + "」");
    await until("切到标签「" + name + "」", async () => (await activeTab()) === name);
  };

  const tabGesture = (name, event, button) =>
    run((n, type, whichButton) => {
      const tab = [...document.querySelectorAll(".viewtabs .vt-tab")].find((t) => t.querySelector(".vt-name")?.textContent?.trim() === n);
      if (!tab) return false;
      tab.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: whichButton }));
      return true;
    }, name, event, button);

  const requestTabDelete = async (name, button = 0) => {
    assert(await tabGesture(name, button === 1 ? "auxclick" : "dblclick", button), "找不到标签「" + name + "」");
    await until("删除确认框", () => query(".cfm"));
  };

  const confirmDialog = (okay) =>
    run((yes) => {
      const box = document.querySelector(".cfm");
      if (!box) return false;
      const button = [...box.querySelectorAll(".cfm-b .mini")].find((b) =>
        yes ? b.classList.contains("danger") : b.textContent.trim() === "取消"
      );
      if (!button) return false;
      button.click();
      return true;
    }, okay);

  const openTabMenu = async (name) => {
    const found = await run((n) => {
      const tab = [...document.querySelectorAll(".viewtabs .vt-tab.custom")].find((t) => (t.querySelector(".vt-name") || {}).textContent?.trim() === n);
      if (!tab) return false;
      const rect = tab.getBoundingClientRect();
      tab.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: rect.left + 8, clientY: rect.top + 8 })
      );
      return true;
    }, name);
    assert(found, "找不到标签「" + name + "」");
    await until("视图右键菜单", () => query(".ctx-i"));
  };

  const menuItem = (text) =>
    run((label) => {
      const item = [...document.querySelectorAll(".ctx-i")].find((e) => e.textContent.trim() === label);
      if (!item) return false;
      item.click();
      return true;
    }, text);

  const setSearch = async (text) => {
    const ok = await run((value) => {
      const input = document.querySelector(".search");
      if (!input) return false;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }, text);
    assert(ok, "顶栏没有搜索框");
    await wait(500);
  };
  const searchValue = () => run(() => document.querySelector(".search")?.value ?? null);

  const clickRowButton = async (label, text) => {
    const ok = await run((rowLabel, rowText) => {
      const rows = [...document.querySelectorAll(".cadmin.vp .vp-row")];
      const row = rows.find((r) => (r.querySelector(".vp-l") || {}).textContent?.trim() === rowLabel);
      const button = row && [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === rowText);
      if (!button) return false;
      button.click();
      return true;
    }, label, text);
    assert(ok, "视图弹窗找不到「" + label + " / " + text + "」");
    await wait(120);
  };
  const setRowInput = async (label, value) => {
    const ok = await run((rowLabel, rowValue) => {
      const rows = [...document.querySelectorAll(".cadmin.vp .vp-row")];
      const row = rows.find((r) => (r.querySelector(".vp-l") || {}).textContent?.trim() === rowLabel);
      const input = row && row.querySelector("input");
      if (!input) return false;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      set.call(input, rowValue);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }, label, value);
    assert(ok, "视图弹窗找不到输入框「" + label + "」");
    await wait(100);
  };
  const rowInputValue = (label) =>
    run((rowLabel) => {
      const rows = [...document.querySelectorAll(".cadmin.vp .vp-row")];
      const row = rows.find((r) => (r.querySelector(".vp-l") || {}).textContent?.trim() === rowLabel);
      return row?.querySelector("input")?.value ?? "";
    }, label);
  const setRowSelect = async (label, value) => {
    const ok = await run((rowLabel, rowValue) => {
      const rows = [...document.querySelectorAll(".cadmin.vp .vp-row")];
      const row = rows.find((r) => (r.querySelector(".vp-l") || {}).textContent?.trim() === rowLabel);
      const select = row && row.querySelector("select");
      if (!select) return false;
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
      set.call(select, rowValue);
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, label, value);
    assert(ok, "视图弹窗找不到下拉「" + label + "」");
    await wait(100);
  };

  const createView = async ({ preset, name, unit, layout, keywords, read }) => {
    await until("新建视图按钮可用", () =>
      run(() => {
        const button = document.querySelector(".vt-plus");
        return !!button && !button.disabled;
      })
    );
    await run(() => document.querySelector(".vt-plus").click());
    await until("新建视图弹窗", () => query(".cadmin.vp"));
    if (preset) await clickRowButton("预设", preset);
    if (unit) await clickRowButton("对象", unit);
    if (layout) await clickRowButton("布局", layout);
    await setRowInput("名称", name);
    if (keywords !== undefined) await setRowInput("预设关键词", keywords);
    if (read) await setRowSelect("阅读状态", read);
    const saved = await run(() => {
      const button = [...document.querySelectorAll(".cadmin.vp .vp-foot .mini")].find((b) => b.textContent.trim() === "保存");
      if (!button) return false;
      button.click();
      return true;
    });
    assert(saved, "视图弹窗没有保存按钮");
    await until(
      "视图保存并选中「" + name + "」",
      async () => (await tabNames()).includes(name) && (await activeTab()) === name,
      10000
    );
    const error = await run(() => (document.querySelector(".cadmin.vp .vp-err") || {}).textContent || "");
    check("视图「" + name + "」保存成功", error === "", error);
  };

  const dragTab = async (from, to) => {
    const started = await run((fromName) => {
      const tab = [...document.querySelectorAll(".viewtabs .vt-tab.custom")].find((t) => (t.querySelector(".vt-name") || {}).textContent?.trim() === fromName);
      if (!tab) return false;
      window.__viewDrag = new DataTransfer();
      tab.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: window.__viewDrag }));
      return true;
    }, from);
    assert(started, "拖动起点「" + from + "」不存在");
    await wait(150);
    await run((toName) => {
      const tab = [...document.querySelectorAll(".viewtabs .vt-tab.custom")].find((t) => (t.querySelector(".vt-name") || {}).textContent?.trim() === toName);
      if (!tab) return false;
      tab.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: window.__viewDrag }));
      return true;
    }, to);
    await wait(150);
    await run((toName) => {
      const tab = [...document.querySelectorAll(".viewtabs .vt-tab.custom")].find((t) => (t.querySelector(".vt-name") || {}).textContent?.trim() === toName);
      if (!tab) return false;
      tab.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: window.__viewDrag }));
      return true;
    }, to);
  };

  const reload = async () => {
    await js("setTimeout(() => location.reload(), 0)");
    await wait(600);
    await until("页面重新载入", async () => (await run(() => document.readyState)) === "complete", 15000);
    await until("标签栏重新出现", () => query(".viewtabs"), 15000);
  };

  const waitForApp = async () => {
    await until("标签栏出现", () => query(".viewtabs"), 15000);
    await until("视图配置载入", () => query(".vt-plus:not(:disabled)"), 10000);
  };

  try {
    const seedRun = spawnSync(electron, [fileURLToPath(import.meta.url), seedFlag, work], {
      cwd: root,
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      encoding: "utf8",
      windowsHide: true
    });
    assert(
      seedRun.status === 0 && fs.existsSync(path.join(library, "library.db")) && fs.existsSync(path.join(empty, "library.db")),
      seedRun.stderr || seedRun.error?.message || "合成库生成失败"
    );

    app = await launch();
    await waitForApp();

    if (process.argv.includes("--ai-isbn-only")) {
      await until("左侧发货筛选出现", () => query('.side button.facet[title^="发货 ·"]'));
      check("左侧发货、购物车和预定中共用同一标签样式", await run(() => {
        const names = ["发货", "购物车", "预定中"];
        const labels = names.map(name =>
          document.querySelector(`.side button.facet[title^="${name} ·"]`)?.firstElementChild);
        if (!labels.every((label, index) => label?.matches("span") &&
          !label.attributes.length && !label.childElementCount &&
          label.textContent === names[index])) return false;
        const expected = getComputedStyle(labels[0]);
        return labels.slice(1).every(label => {
          const actual = getComputedStyle(label);
          return ["font", "padding", "background-color", "border-top-color"].every(property =>
            actual.getPropertyValue(property) === expected.getPropertyValue(property));
        });
      }));
      const icon = 'tr[data-book-id="n1"] .iconcell';
      await until("测试书目出现", () => query(icon));
      await run((selector) => document.querySelector(selector).click(), icon);
      await until("详情库存栏出现", () => query(".drawer.on .catalog-inventory"));
      const shipping = '.drawer.on .catalog-inventory button[aria-label="发货"]';
      await run((selector) => document.querySelector(selector).click(), shipping);
      check("右侧发货图标选中时有边框", await run((selector) => {
        const button = document.querySelector(selector);
        return button.getAttribute("aria-pressed") === "true" &&
          getComputedStyle(button).borderTopColor !== "rgba(0, 0, 0, 0)";
      }, shipping));
      await run((selector) => document.querySelector(selector).click(), shipping);
      await run(() => document.querySelector('.drawer.on button[title="AI 补缺此书缺失字段"]').click());
      await until("AI 补缺打开", () => query('.aiwb-shell[aria-label="AI 补缺"]'));
      const setInput = (label, value) => run((name, value) => {
        const input = document.querySelector(`.aiwb-shell input[aria-label="${name}"]`);
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.blur();
      }, label, value);
      const readInput = (label) => run((name) => document.querySelector(`.aiwb-shell input[aria-label="${name}"]`).value, label);
      await setInput("藏本 ISBN", "https://book.douban.com/subject/37270350/");
      check("在藏本 ISBN 线索识别豆瓣条目链接", await readInput("豆瓣 Subject") === "37270350" && await readInput("现版 ISBN") === "");
      await setInput("藏本 ISBN", "https://book.douban.com/isbn/978-7-5583-5226-3/");
      check("在藏本 ISBN 线索识别豆瓣 ISBN 链接", await readInput("现版 ISBN") === "9787558352263");
      await setInput("豆瓣 Subject", "https://book.douban.com/subject/37270350/");
      await setInput("套装名", "合成两册套装");
      await setInput("册数", "2");
      await setInput("系列原名", "合成シリーズ");
      await run(() => [...document.querySelectorAll(".aiwb-shell button")].find(button => button.textContent.trim() === "填入草稿").click());
      await until("AI 补缺退出", async () => !(await query(".aiwb-shell")));
      await run(() => document.querySelector('.drawer.on button[aria-label="关闭"]').click());
      await until("AI 补缺的藏本和系列原名落盘", () => run(async () => {
        const { book } = await window.api.getBook("n1");
        const edition = book.editions?.[0];
        return book.seriesOriginal === "合成シリーズ" && edition?.boxSet === "合成两册套装" &&
          edition?.partCount === 2 && edition?.isbns[0]?.isbn === "9787558352263" &&
          edition?.doubanSubject === "37270350";
      }));
      checkNoExceptions();
      return;
    }

    if (process.argv.includes("--shipping-only")) {
      const stateCell = 'tr[data-book-id="n1"] td[data-col="states"]';
      await until("测试书目的拥有列出现", () => query(stateCell));
      await run((selector) => document.querySelector(selector).click(), stateCell);
      await until("打开拥有下拉", () => query(".active-cell .mp-pop"));
      const choose = (state) => run((name) =>
        document.querySelector(`.active-cell .mp-i[data-pick-name="${name}"]`).click(), state);
      for (const state of ["购物车", "发货", "实体", "私印"]) {
        await choose(state);
        await until("保存拥有状态 " + state, () => run(async (name) =>
          (await window.api.getBook("n1")).book.states.includes(name), state));
      }
      const saved = await run(async () => (await window.api.getBook("n1")).book.states.sort());
      assert.deepEqual(saved, ["发货", "实体", "私印"]);
      await choose("无");
      await until("表格选无清除发货", () => run(async () => {
        const { states } = (await window.api.getBook("n1")).book;
        return states.includes("无") && !states.includes("发货");
      }));
      await run(() => document.querySelector(".table thead th").click());
      await run(() => [...document.querySelectorAll(".toolbar button")].find(button =>
        button.textContent.trim() === "新增书目" || button.getAttribute("aria-label") === "新增书目").click());
      const rail = ".new-book-drawer .catalog-inventory";
      await until("打开新增书目库存栏", () => query(rail));
      check("发货货车图标紧跟购物车", await run((selector) => {
        const cart = document.querySelector(selector + ' button[aria-label="购物车"]');
        return cart?.nextElementSibling?.getAttribute("aria-label") === "发货" &&
          !!cart.nextElementSibling.querySelector("svg path");
      }, rail));
      const railButton = (state, action) => run((selector, title, operation) => {
        const button = document.querySelector(selector + ' button[aria-label="' + title + '"]');
        if (operation === "click") button.click();
        else return button.getAttribute("aria-pressed") === "true";
      }, rail, state, action);
      const pressed = (state) => railButton(state, "pressed");
      await railButton("预定中", "click");
      await railButton("发货", "click");
      check("侧栏发货清除预定与无", await pressed("发货") && !(await pressed("预定中")) && !(await pressed("无")));
      await railButton("实体书", "click");
      await railButton("私印", "click");
      check("侧栏发货可同时保留实体和私印", await pressed("发货") && await pressed("实体书") && await pressed("私印"));
      await railButton("无", "click");
      check("侧栏点无清除发货并保留私印", !(await pressed("发货")) && await pressed("无") && await pressed("私印"));
      checkNoExceptions();
      return;
    }

    /* ---- 一、默认清单与「全部」 ---- */
    const defaults = await tabNames();
    check(
      "新库初始化五个标签",
      defaults.join("|") === "全部|小说|漫画|系列小说|系列漫画",
      defaults.join(" / ")
    );
    check("标签上没有删除叉号", !(await query(".vt-x")));
    const chrome = await run(() => {
      const rect = (sel) => document.querySelector(sel).getBoundingClientRect();
      const tab = rect(".vt-all .vt-tab");
      const last = rect(".vt-scroll .vt-tab:last-child");
      const plus = rect(".vt-plus");
      const row = rect(".viewtabs");
      const search = rect(".topbar .search");
      const safe = navigator.windowControlsOverlay?.getTitlebarAreaRect();
      return {
        aligned: Math.abs(tab.height - plus.height) < 1 && Math.abs(tab.top - plus.top) < 1,
        nextToTabs: plus.left >= last.right && plus.left - last.right <= 10,
        searchBelow: search.top >= row.bottom && search.left < 30,
        overlay: !!navigator.windowControlsOverlay?.visible && !!safe && plus.right < safe.right && safe.right < innerWidth
      };
    });
    check("加号与标签等高并紧跟最后一个标签", chrome.aligned && chrome.nextToTabs);
    check("搜索在第二行左侧", chrome.searchBelow);
    if (process.platform === "win32") check("标签避开 Windows 原生窗口按钮", chrome.overlay);
    await until("全部默认表格", async () => (await count(BOOK_ROWS)) === 11, 10000);
    check("书库内容切换时不重播整页淡入", await run(() =>
      getComputedStyle(document.querySelector(".catalog-page .table")).animationName === "none"));
    const allTitles = await run(() => [...document.querySelectorAll(".table:not(.sertable) tbody td.title")].map((e) => e.textContent.trim()));
    check("「全部」表格含所有媒介", allTitles.includes("银河英雄传说 1 黎明篇") && allTitles.includes("苍蓝钢铁 1"));
    check("「全部」工具栏计数一致", (await totalText()).includes("共 11 本"), await totalText());

    await run(() => document.querySelector('.table td[data-col="title"]').click());
    await until("点击可编辑书名", () => query('.active-cell[data-col="title"] input'));
    await run(() => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    await until("Tab 进入下一可编辑列", () => query('.active-cell[data-col="subtitle"] input'));
    await run(() => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await until("Esc 取消单元格编辑", async () => !(await query(".table .active-cell")));
    const pasteSheet = (key, text) => run((field, tsv) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", tsv);
      document.querySelector('.table td[data-col="' + field + '"]').dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, key, text);
    await pasteSheet("publishDate", "2026-02-30\r\n2026-02-28");
    await until("粘贴预览标出错误日期", () => query('.sheet-preview [aria-invalid="true"]'));
    await run(() => document.querySelector(".sheet-preview footer button").click());
    await pasteSheet("title", Array.from({ length: 50 }, (_, i) =>
      "测试标题" + i + '\t"带有""引号""\n换行"\t').join("\r\n"));
    await until("五十行 Excel 预览保留空白、引号与单元格内换行", () => run(() => {
      const rows = document.querySelectorAll(".sheet-preview tbody tr");
      if (rows.length !== 50) return false;
      const values = [...rows[49].querySelectorAll("textarea")].map(el => el.value);
      return values.length === 3 && values[1] === '带有"引号"\n换行' && values[2] === "";
    }));
    await run(() => document.querySelector(".sheet-preview footer button").click());
    await pasteSheet("originalSubtitle", "草稿甲\r\n草稿乙");
    await until("批量预览两行", async () => (await count(".sheet-preview tbody tr")) === 2);
    await run(() => document.querySelector(".sheet-preview .primary").click());
    await until("合并两行修改", () => run(() => document.querySelector(".sheet-preview footer button")?.textContent === "完成"));
    await run(() => document.querySelector(".sheet-preview footer button").click());
    await until("仅修改目标字段", () => run(() => [...document.querySelectorAll('.table td[data-col="originalSubtitle"]')]
      .filter(el => /^草稿[甲乙]$/.test(el.textContent)).length === 2));
    const openActivity = async label => {
      await run(() => document.querySelector(".nas-more-trigger").click());
      await until("打开更多菜单", () => query(".nas-account-panel"));
      await run(name => [...document.querySelectorAll(".nas-account-panel button")]
        .find(button => button.textContent.startsWith(name)).click(), label);
      await until(label, () => query(".activity-panel"));
    };
    await openActivity("操作历史");
    await until("两条变更合为同一批次", () => run(() => document.querySelector(".activity-panel main")?.textContent.includes("批量编辑 · 2 本")));
    const replayBatch = async (action, expected) => {
      await run(name => [...document.querySelectorAll(".activity-panel main button")].find(button => button.textContent === name).click(), action);
      await until(action + "整批", () => run(n => [...document.querySelectorAll('.table td[data-col="originalSubtitle"]')]
        .filter(el => /^草稿[甲乙]$/.test(el.textContent)).length === n &&
        !!document.querySelector(".activity-panel main button:enabled"), expected));
    };
    await replayBatch("撤销", 0);
    await replayBatch("重做", 2);
    await run(() => document.querySelector(".activity-panel header button").click());
    await openActivity("最近访问");
    await run(() => document.querySelector(".activity-panel nav button:nth-child(2)").click());
    await until("批量保存进入最近修改", async () => (await count(".activity-panel .activity-link")) === 2);
    await run(() => document.querySelector(".activity-panel header button").click());

    const moreOperation = async label => {
      await run(() => document.querySelector(".nas-more-trigger").click());
      await until("打开更多操作入口", () => run(() => {
        const button = [...document.querySelectorAll(".nas-account-panel button")].find(item => item.textContent.includes("更多操作"));
        button?.click();
        return !!button;
      }));
      await until(label, () => run(name => {
        const button = [...document.querySelectorAll(".nas-account-panel button")].find(item => item.textContent.trim() === name);
        button?.click();
        return !!button;
      }, label));
    };
    const selectBook = title => run(name => {
      const option = [...document.querySelectorAll(".table .sheet-gutter input")]
        .find(item => item.getAttribute("aria-label") === "选择 " + name);
      option?.click();
      return !!option;
    }, title);
    const toolbarAction = label => run(name => {
      const button = [...document.querySelectorAll(".toolbar-actions button")].find(item => item.textContent.trim() === name);
      button?.click();
    }, label);
    check("普通表格隐藏选择列", !(await query(".table th.sheet-gutter")));
    await moreOperation("批量编辑");
    await until("开启后显示选择列和三项操作", () => run(() =>
      !!document.querySelector(".table th.sheet-gutter") &&
      ["批量拷贝", "批量删除", "关闭批量选择"].every(label => document.querySelector(".toolbar-actions").textContent.includes(label))));
    const original = "银河英雄传说 1 黎明篇";
    for (const number of [1, 2]) {
      check("勾选源书 " + number, await selectBook(original));
      check("勾选时详情侧栏不打开", !(await query(".drawer.on")));
      check("选择列只有复选框", !(await query(".table .sheet-gutter button")));
      await toolbarAction("批量拷贝");
      await until("拷贝生成副本 " + number, () => run(title =>
        [...document.querySelectorAll(".table tbody td.title")].some(item => item.textContent.trim() === title),
      original + "副本" + number));
    }
    for (const number of [1, 2]) check("勾选副本 " + number, await selectBook(original + "副本" + number));
    await toolbarAction("批量删除");
    await until("批量删除确认", () => query(".cfm"));
    await run(() => document.querySelector(".cfm .danger").click());
    await until("移除两个副本", async () => (await count(BOOK_ROWS)) === 11);
    await toolbarAction("关闭批量选择");
    await until("关闭后隐藏选择和工具栏控件", async () =>
      !(await query(".table th.sheet-gutter")) && !(await totalText()).includes("批量拷贝"));
    await run(() => document.querySelector(".table tbody td.title").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 160 })));
    await until("右键批量编辑入口", () => run(() => {
      const item = [...document.querySelectorAll(".ctx .ctx-i")].find(node => node.textContent.trim() === "批量编辑");
      item?.click();
      return !!item;
    }));
    await until("右键开启选择列", () => query(".table th.sheet-gutter"));
    await toolbarAction("关闭批量选择");
    await moreOperation("切换为书柜");
    await until("通过菜单切换到书柜", () => query(".catalog-shelf .card"));
    check("书柜展示预设已移出工具栏", !(await query(".toolbar select[aria-label='书柜展示预设']")));
    await moreOperation("切换为表格");
    await until("通过菜单切回表格", async () => (await count(BOOK_ROWS)) === 11);

    const statesCell = '.active-cell[data-col="states"]';
    await run(() => {
      const row = [...document.querySelectorAll(".table tbody tr")].find((tr) => tr.querySelector("td.title")?.textContent.includes("银河英雄传说 1"));
      row.querySelector('td[data-col="states"]').click();
    });
    await until("直接展开拥有下拉", () => query(statesCell + " .mp-pop"));
    check("表格拥有下拉隐藏小三角", await run((sel) => {
      const arrow = document.querySelector(sel + " .mp-arrow");
      return !arrow || getComputedStyle(arrow).display === "none";
    }, statesCell));
    check("拥有下拉无保存按钮", !(await query(statesCell + " .mp-pop button")));
    await run((sel) => document.querySelector(sel + ' .mp-i[data-pick-name="实体"]').click(), statesCell);
    await until("拥有选项当次保存", async () => (await run(() => window.api.getBook("n1"))).book.states.includes("实体"));
    check("表格多选选中一项后菜单保持打开", !!(await query(statesCell + " .mp-pop")));
    await run((sel) => document.querySelector(sel + ' .mp-i[data-pick-name="电子书"]')?.click() || document.querySelector(sel + ' .mp-i[data-pick-name="无"]')?.click(), statesCell);
    await until("表格多选连续勾选第二项也保存", async () => {
      const st = (await run(() => window.api.getBook("n1"))).book.states;
      return st.includes("实体") && st.length >= 2;
    });
    check("表格多选连续勾选后菜单仍保持打开", !!(await query(statesCell + " .mp-pop")));
    await run(() => document.querySelector(".table thead th").click());
    await until("点击表格多选外部后收起菜单", async () => !(await query(statesCell + " .mp-pop")));

    const catsCell = '.active-cell[data-col="categories"]';
    await run(() => {
      const row = [...document.querySelectorAll(".table tbody tr")].find((tr) => tr.querySelector("td.title")?.textContent.includes("银河英雄传说 1"));
      row.querySelector('td[data-col="categories"]')?.click();
    });
    if (await query(catsCell)) {
      await until("展开分类多选下拉", () => query(catsCell + " .mp-pop"));
      await run((sel) => document.querySelector(sel + ' .mp-i[data-pick-name="推理"]')?.click(), catsCell);
      await until("表格分类勾选一项后保存", async () => (await run(() => window.api.getBook("n1"))).book.categories.includes("推理"));
      check("表格分类勾选一项后菜单保持打开", !!(await query(catsCell + " .mp-pop")));
      await run((sel) => document.querySelector(sel + ' .mp-i[data-pick-name="推理"]')?.click(), catsCell);
      await until("表格分类取消勾选也能保持连续保存", async () => !(await run(() => window.api.getBook("n1"))).book.categories.includes("推理"));
      check("表格分类取消后菜单仍保持打开", !!(await query(catsCell + " .mp-pop")));
      await run(() => document.querySelector(".table thead th").click());
      await until("点击分类多选外部后收起菜单", async () => !(await query(catsCell + " .mp-pop")));
    }

    // 模拟旧版升级，书库路径和旧的浏览器偏好都已存在。
    await run(() => {
      localStorage.setItem("booklib.bookColumnWidths", JSON.stringify({ title: 284 }));
      localStorage.setItem("booklib.tableZoomSize", "14");
      localStorage.setItem("booklib.sorts", JSON.stringify("title"));
    });
    const legacyConfig = readConfig();
    delete legacyConfig.viewPreferences;
    fs.writeFileSync(profileConfig, JSON.stringify(legacyConfig), "utf8");
    await reload();
    await until("原列宽和表格缩放迁移到配置", async () =>
      (await readTitleWidth()) === 284 && (await readZoom(".table-zoom", "--table-zoom-size")) === "14px");
    check("迁移保留原书库路径", readConfig().root === library);
    check("旧列宽从 localStorage 落入 JSON", readConfig().viewPreferences.bookColumnWidths.title === 284);
    await until("旧单项排序键继续可用", async () => readConfig().viewPreferences.sorts?.[0]?.key === "title");
    const existingPreferences = readConfig();
    delete existingPreferences.desktopPreferencesMigrated;
    for (const key of ["theme", "tagScheme", "confirmBookDelete", "nasAddress"]) delete existingPreferences.viewPreferences[key];
    fs.writeFileSync(profileConfig, JSON.stringify(existingPreferences), "utf8");
    await run(() => {
      localStorage.setItem("booklib.theme", "dark");
      localStorage.setItem("booklib.tagScheme", "dot");
      localStorage.setItem("booklib.confirmBookDelete", "0");
      localStorage.setItem("booklib.nasAddress", "https://fixture.example.org");
      localStorage.setItem("booklib.bookColumnWidths", JSON.stringify({ title: 330 }));
    });
    await reload();
    await until("已有配置补充旧设备设置", () => {
      const cfg = readConfig();
      const prefs = cfg.viewPreferences;
      return cfg.desktopPreferencesMigrated && prefs.theme === "dark" && prefs.tagScheme === "dot" &&
        prefs.confirmBookDelete === "0" && prefs.nasAddress === "https://fixture.example.org";
    });
    check("已有列宽优先于旧浏览器值", readConfig().viewPreferences.bookColumnWidths.title === 284);
    await run(() => localStorage.setItem("booklib.tagScheme", "soft"));
    await reload();
    await until("读取磁盘配置恢复标签样式", () => run(() => document.documentElement.dataset.tagScheme === "dot"));

    const handle = await run((sel) => {
      const rect = document.querySelector(sel).getBoundingClientRect();
      return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
    }, bookTitleHandle);
    await app.call("Input.dispatchMouseEvent", { type: "mousePressed", ...handle, button: "left", buttons: 1, clickCount: 1 });
    const dragEnd = { x: handle.x + 56, y: handle.y };
    await app.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...dragEnd, button: "left", buttons: 1 });
    await app.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...dragEnd, button: "left", buttons: 0, clickCount: 1 });
    await until("拖拽列宽后立即写入配置", async () => readConfig().viewPreferences.bookColumnWidths.title === 340);
    check("拖拽改变实际表格列宽", (await readTitleWidth()) === 340);
    await zoomIn(".table-zoom");
    await until("新表格缩放写入配置", async () => readConfig().viewPreferences.tableZoomSize === 15);

    await run(() =>
      document.querySelector(".vt-all .vt-tab").dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 90 })
      )
    );
    await wait(250);
    check("「全部」不弹视图菜单", (await query(".ctx-i")) === false);
    await tabGesture("全部", "dblclick", 0);
    await tabGesture("全部", "auxclick", 1);
    check("「全部」对双击和中键都不弹删除确认", !(await query(".cfm")));

    const fixedRejected = await run(async () => {
      const r = await window.api.saveViews([
        { id: "all", name: "全部", unit: "book", layout: "table", filter: { media: "", keywords: [], categories: [], read: "all" }, ord: 0 }
      ]);
      return r.ok;
    });
    check("固定 ID 不能写进配置", fixedRejected === false);
    check("失败的写入没有动原配置", (await viewsApi()).views.length === 4);

    const firstBook = 'tr[data-book-id="n1"]';
    await rightClick(firstBook + ' td[data-col="authors"]');
    await until("作者单元格右键列出实际作者", async () => {
      const choices = await contextOptions();
      return choices.includes("按作者筛选「甲作者」") && choices.includes("按作者筛选「乙作者」") && choices.filter((label) => label.includes("筛选")).length === 2;
    });
    await run(() => [...document.querySelectorAll('.ctx [role="menuitem"]')]
      .find((item) => item.textContent.trim() === "按作者筛选「乙作者」").click());
    await until("作者右键筛选只显示命中的书", async () => (await count(BOOK_ROWS)) === 2 && (await query(".adv-chip")));
    await rightClick(".adv-chip");
    await until("移除右键筛选标签后恢复列表", async () => (await count(BOOK_ROWS)) === 11);
    await rightClick(firstBook + ' td[data-col="country"]');
    check("自动筛选按国籍列的值生成菜单", (await contextOptions()).includes("按国籍筛选「日本」"));
    await rightClick(firstBook + ' td[data-col="test-imprint"]');
    check("右键按自定义字段筛选", (await contextOptions()).includes("按版本筛选「初版」"));
    await run(() => [...document.querySelectorAll('.ctx [role="menuitem"]')]
      .find((item) => item.textContent.trim() === "按版本筛选「初版」").click());
    await until("自定义字段值筛选命中唯一书目", async () => (await count(BOOK_ROWS)) === 1 && (await query(firstBook)));
    await rightClick(".adv-chip");
    await until("清除自定义字段筛选", async () => (await count(BOOK_ROWS)) === 11);
    await rightClick(firstBook + ' td[data-col="categories"] [data-filter-value="旅行"]');
    const categoryMenu = await contextOptions();
    check("只按实际点到的分类标签筛选", categoryMenu.includes("按分类筛选「旅行」") && !categoryMenu.includes("按分类筛选「科幻」"));
    await rightClick(firstBook + ' td[data-col="subtitle"]');
    check("空单元格保留书本操作", (await contextOptions()).includes("查看详情") && !(await contextOptions()).some((label) => label.includes("筛选")));
    await closeContext();
    await openSettings();
    await until("打开右键筛选设置", () => query(".settings-dlg"));
    await setContextPreference("表格模式", "off");
    await closeSettings();
    await rightClick(firstBook + ' td[data-col="authors"]');
    check("关闭表格右键筛选后保留复制操作", (await contextOptions()).includes("复制书名和作者") && !(await contextOptions()).some((label) => label.includes("筛选")));
    await closeContext();

    /* ---- 二、四个预设范围 ---- */
    await clickTab("小说");
    await until("小说书架 8 张卡", async () => (await count(".card")) === 8, 10000);
    const novelCard = '.card[title="银河英雄传说 1 黎明篇"]';
    await rightClick(novelCard);
    check("书柜默认关闭右键筛选", (await contextOptions()).includes("查看详情") && !(await contextOptions()).some((label) => label.includes("筛选")));
    await closeContext();
    await openSettings();
    await until("打开书柜右键筛选设置", () => query(".settings-dlg"));
    await setContextPreference("表格模式", "field:series");
    await setContextPreference("书柜模式", "field:categories");
    await until("两种右键筛选偏好写入配置", () => {
      const prefs = readConfig().viewPreferences;
      return prefs.tableContextFilter === "field:series" && prefs.shelfContextFilter === "field:categories";
    });
    await closeSettings();
    await zoomIn(".grid.shelf-zoom");
    await until("书架封面尺寸写入配置", async () => readConfig().viewPreferences["shelfZoom.book"] > 1);
    const shelfTrack = await readZoom(".grid.shelf-zoom", "--shelf-track");
    const novels = await cardTitles();
    check("小说预设含系列里的单册", novels.includes("银河英雄传说 1 黎明篇"));
    check("小说预设不含漫画", !novels.some((t) => t.includes("苍蓝")));

    await clickTab("漫画");
    await until("漫画书架 3 张卡", async () => (await count(".card")) === 3, 10000);
    check("漫画预设只出漫画", (await totalText()).includes("共 3 本"), await totalText());

    await clickTab("系列小说");
    await until("系列小说 3 个系列", async () => (await count(".scard")) === 3, 10000);
    const novelSeries = await scardTitles();
    check("系列小说按系列聚合", novelSeries.includes("银河英雄传说") && novelSeries.includes("星海纪行") && novelSeries.includes("无读"));
    check("系列小说不含漫画系列", !novelSeries.some((t) => t.includes("苍蓝")));

    await clickTab("系列漫画");
    await until("系列漫画 1 个系列", async () => (await count(".scard")) === 1, 10000);
    check("系列漫画只出漫画系列", (await scardTitles()).includes("苍蓝钢铁"));

    await clickTab("全部");
    await until("回到全部表格", async () => (await count(BOOK_ROWS)) === 11, 10000);

    /* ---- 三、新增单册表格与系列表格 ---- */
    await createView({ preset: "小说", name: "甲单册表格", layout: "表格" });
    await until("甲表格 8 行", async () => (await count(BOOK_ROWS)) === 8, 10000);
    check("新增单册表格沿用列与范围", (await totalText()).includes("共 8 本"), await totalText());

    await createView({ preset: "系列小说", name: "乙系列表格", layout: "表格" });
    await until("乙表格 3 行", async () => (await count(SERIES_ROWS)) === 3, 10000);
    const heads = await run(() => [...document.querySelectorAll(".sertable thead th")].map((e) => e.textContent.trim()));
    check("系列表格列出约定的五列", heads.join("|") === "系列名|原名|册数|已读|均分", heads.join("|"));
    const firstCells = await run(() => [...document.querySelectorAll(".sertable tbody tr:first-child td")].map((e) => e.textContent.trim()));
    check("系列表格一行五格，册数与已读是数字", firstCells.length === 5 && /^\d+$/.test(firstCells[2]) && /^\d+$/.test(firstCells[3]), firstCells.join(" / "));
    await run(() => document.querySelector(".sertable tbody tr").click());
    await until("点行打开系列详情", () => query(".drawer.on"), 8000);
    check("系列详情标题非空", (await run(() => (document.querySelector(".drawer.on .dh h2") || {}).textContent || "")).length > 0);
    await run(() => document.querySelector(".drawer.on .xbtn").click());
    await until("关闭系列详情", async () => (await query(".drawer.on")) === false);

    /* ---- 四、预设关键词与临时关键词 AND ---- */
    await createView({ preset: "小说", name: "丙星海", keywords: "星海" });
    await until("丙预设关键词命中 4 本", async () => (await count(".card")) === 4, 10000);
    const presetChips = await run(() => [...document.querySelectorAll(".chip.preset")].map((e) => e.textContent.trim()));
    check("预设关键词进入视图后仍是条件", presetChips.some((t) => t.includes("预设关键词 星海")), presetChips.join("|"));

    await setSearch("回响");
    await until("预设与临时关键词同时命中 1 本", async () => (await count(".card")) === 1, 10000);
    check("AND 结果只剩星海回响", (await cardTitles()).join("") === "星海回响", (await cardTitles()).join("/"));

    await setSearch("银河");
    await until("两组关键词不相交时为空", async () => (await count(".card")) === 0, 10000);
    check("空结果给出提示", await run(() => document.body.textContent.includes("没有符合条件的书")));
    await setSearch("钢铁");
    await until("媒介外的关键词仍为空", async () => (await count(".card")) === 0, 10000);
    await setSearch("");
    await until("清空临时词回到预设 4 本", async () => (await count(".card")) === 4, 10000);

    /* ---- 五、临时条件按标签隔离 ---- */
    await setSearch("回响");
    await until("丙临时词生效", async () => (await count(".card")) === 1, 10000);
    await clickTab("全部");
    await until("全部标签没有继承临时词", async () => (await searchValue()) === "" && (await count(BOOK_ROWS)) === 11, 10000);
    await clickTab("小说");
    await until("小说标签也没有继承", async () => (await searchValue()) === "" && (await count(".card")) === 8, 10000);
    await clickTab("丙星海");
    await until("切回丙时临时词还在", async () => (await searchValue()) === "回响" && (await count(".card")) === 1, 10000);
    check("临时条件没有写回视图配置", (await viewsApi()).views.find((v) => v.name === "丙星海").filter.keywords.join(" ") === "星海");
    await setSearch("");
    await until("清空丙的临时词", async () => (await count(".card")) === 4, 10000);

    /* ---- 六、系列名与成员筛选 ---- */
    await createView({ preset: "系列小说", name: "丁已读系列", read: "read" });
    await until("已读系列只剩 2 个", async () => (await count(".scard")) === 2, 10000);
    const readSeries = await scardTitles();
    check("成员筛选保留有已读册的系列", readSeries.includes("银河英雄传说") && readSeries.includes("星海纪行"), readSeries.join("/"));
    check("成员筛选去掉全未读的系列", !readSeries.includes("无读"));

    await openTabMenu("丁已读系列");
    const menuTexts = await run(() => [...document.querySelectorAll(".ctx-i")].map((e) => e.textContent.trim()));
    check("标签右键菜单只提供编辑", menuTexts.join("|") === "编辑视图", menuTexts.join("|"));
    assert(await menuItem("编辑视图"), "点不到「编辑视图」");
    await until("编辑视图弹窗", () => query(".cadmin.vp"));
    check("编辑弹窗带回原名称", (await rowInputValue("名称")) === "丁已读系列", await rowInputValue("名称"));
    await setRowInput("名称", "丁已读系列改");
    await setRowInput("预设关键词", "星海");
    await run(() => [...document.querySelectorAll(".cadmin.vp .vp-foot .mini")].find((b) => b.textContent.trim() === "保存").click());
    await until("编辑后标签改名", async () => (await activeTab()) === "丁已读系列改", 10000);
    await until("编辑后的规则生效", async () => (await count(".scard")) === 1, 10000);
    check("系列预设关键词与成员条件同时生效", (await scardTitles()).join("") === "星海纪行", (await scardTitles()).join("/"));

    await setSearch("银河");
    await until("系列预设与临时词不相交", async () => (await count(".scard")) === 0, 10000);
    await setSearch("纪行");
    await until("系列预设与临时词相交", async () => (await count(".scard")) === 1, 10000);
    await setSearch("");
    await until("清空系列临时词", async () => (await count(".scard")) === 1, 10000);
    await clickTab("系列小说");
    await setSearch("苍蓝");
    await until("非系列预设里搜不到漫画系列", async () => (await count(".scard")) === 0, 10000);
    await setSearch("");
    await until("系列小说恢复 3 个", async () => (await count(".scard")) === 3, 10000);

    await clickTab("系列漫画");
    await setSearch("银河");
    await until("系列漫画不受小说系列关键词影响", async () => (await count(".scard")) === 0, 10000);
    await setSearch("Aoki");
    await until("系列原名能搜到", async () => (await count(".scard")) === 1, 10000);
    await setSearch("苍蓝");
    await until("系列译名能搜到", async () => (await count(".scard")) === 1, 10000);
    await setSearch("");
    await until("清空系列关键词", async () => (await count(".scard")) === 1, 10000);

    /* ---- 七、拖动、取消删除、确认删除 ---- */
    await dragTab("丙星海", "甲单册表格");
    await until(
      "拖动后顺序",
      async () =>
        (await tabNames()).join("|") === "全部|小说|漫画|系列小说|系列漫画|丙星海|甲单册表格|乙系列表格|丁已读系列改",
      10000
    );
    check("拖动没有动四个预设", (await tabNames()).slice(0, 5).join("|") === "全部|小说|漫画|系列小说|系列漫画");

    await clickTab("丙星海");
    await until("丙星海仍能打开", async () => (await count(".card")) === 4, 10000);
    const beforeDelete = (await viewsApi()).views.length;
    await requestTabDelete("丙星海");
    check("删除弹窗写着视图名", (await run(() => (document.querySelector(".cfm") || {}).textContent || "")).includes("丙星海"));
    assert(await confirmDialog(false), "点不到取消");
    await until("取消后弹窗收起", async () => (await query(".cfm")) === false);
    check("取消删除保留标签", (await tabNames()).includes("丙星海") && (await viewsApi()).views.length === beforeDelete);

    await requestTabDelete("丙星海", 1);
    assert(await confirmDialog(true), "点不到确认删除");
    await until("确认后标签消失", async () => !(await tabNames()).includes("丙星海"), 10000);
    await until("删除当前标签后选中右侧", async () => (await activeTab()) === "甲单册表格", 10000);
    check("确认删除只少一条配置", (await viewsApi()).views.length === beforeDelete - 1);
    check("删视图不动书", (await run(async () => (await window.api.listBooks({ limit: 1 })).total)) === 11);

    await clickTab("丁已读系列改");
    await requestTabDelete("丁已读系列改");
    assert(await confirmDialog(true), "点不到确认删除");
    await until("删除末位后选中左侧", async () => (await activeTab()) === "乙系列表格", 10000);
    check(
      "删除末位标签后顺序正确",
      (await tabNames()).join("|") === "全部|小说|漫画|系列小说|系列漫画|甲单册表格|乙系列表格",
      (await tabNames()).join(" / ")
    );
    await requestTabDelete("甲单册表格", 1);
    assert(await confirmDialog(true), "点不到确认删除");
    await until("后台标签被删除", async () => !(await tabNames()).includes("甲单册表格"), 10000);
    check("中键删除后台标签保留当前页", (await activeTab()) === "乙系列表格");

    /* ---- 八、顺序与删除落到配置 ---- */
    const namesBefore = await tabNames();
    const orderBefore = (await viewsApi()).views.map((v) => v.name);
    await until("当前视图写入配置", async () =>
      readConfig().viewPreferences.lastViewId === (await viewsApi()).views.find((v) => v.name === "乙系列表格").id);
    await run(() => {
      for (const key of ["bookColumnWidths", "tableZoomSize", "shelfZoom.book", "lastViewId", "startupView", "tableContextFilter", "shelfContextFilter"]) {
        localStorage.removeItem("booklib." + key);
      }
    });
    checkNoExceptions();
    await app.close();
    app = await launch();
    await waitForApp();
    await until("重启后恢复上次的系列表格", async () => (await count(SERIES_ROWS)) === 3, 15000);
    check("重启后标签顺序不变", (await tabNames()).join("|") === namesBefore.join("|"), (await tabNames()).join(" / "));
    check("重启后配置顺序不变", (await viewsApi()).views.map((v) => v.name).join("|") === orderBefore.join("|"));
    check("重启默认打开上次的视图", (await activeTab()) === "乙系列表格");
    await clickTab("全部");
    await until("重启后恢复拖动后的列宽和表格缩放", async () =>
      (await readTitleWidth()) === 340 && (await readZoom(".table-zoom", "--table-zoom-size")) === "15px");
    await rightClick(firstBook + ' td[data-col="authors"]');
    check("表格重启后按指定的系列生成菜单", (await contextOptions()).includes("按系列筛选「银河英雄传说」"));
    await closeContext();
    await clickTab("小说");
    await until("重启后恢复书架封面尺寸", async () =>
      (await readZoom(".grid.shelf-zoom", "--shelf-track")) === shelfTrack);
    await rightClick(novelCard);
    check("书柜重启后保留指定字段及所有可选的分类值", (await contextOptions()).filter((label) => label.startsWith("按分类筛选")).length === 2);
    await closeContext();
    await run(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", ctrlKey: true, bubbles: true })));
    await until("打开布局设置", () => query(".settings-dlg"));
    await run(() => {
      const resetLabels = ["重置各视图缩放比例", "重置列宽与侧栏宽度"];
      for (const button of document.querySelectorAll(".settings-dlg button")) {
        if (resetLabels.includes(button.textContent.trim())) button.click();
      }
    });
    await until("重置删除配置里的自定义值", async () => {
      const prefs = readConfig().viewPreferences;
      return !Object.hasOwn(prefs, "bookColumnWidths") && !Object.hasOwn(prefs, "tableZoomSize")
        && !Object.hasOwn(prefs, "shelfZoom.book");
    });
    await run(() => document.querySelector(".settings-dlg .xbtn").click());

    /* ---- 九、两个书库的配置互不影响 ---- */
    const switched = await run(async (rootPath) => JSON.stringify(await window.api.openLibrary(rootPath)), empty);
    check("切到空书库", JSON.parse(switched).ok === true, switched);
    await reload();
    await waitForApp();
    check("空库同样初始化五个标签", (await tabNames()).join("|") === "全部|小说|漫画|系列小说|系列漫画");
    check("空库没有任何书", (await run(async () => (await window.api.listBooks({ limit: 1 })).total)) === 0);
    check("空库显示空库引导", await query(".emptyguide"));
    check("空库视图配置是首次初始化", (await viewsApi()).views.length === 4);
    await createView({ preset: "漫画", name: "乙库视图" });
    check("空库里能建独立视图", (await tabNames()).includes("乙库视图"));

    const back = await run(async (rootPath) => JSON.stringify(await window.api.openLibrary(rootPath)), library);
    check("切回原书库", JSON.parse(back).ok === true, back);
    await reload();
    await waitForApp();
    await until("原书库表格回来", async () => (await count(BOOK_ROWS)) === 11, 15000);
    check("另一个书库的标签没有跟过来", !(await tabNames()).includes("乙库视图"), (await tabNames()).join(" / "));
    check("原书库的已保存视图与后台删除都保留", !(await tabNames()).includes("甲单册表格") && (await tabNames()).includes("乙系列表格"));

    /* ---- 十、删空自定义视图，重启仍只见「全部」 ---- */
    const cleared = await run(async () => (await window.api.saveViews([])).ok);
    check("能整排清空视图", cleared === true);
    await reload();
    await waitForApp();
    await until("只剩全部", async () => (await tabNames()).join("") === "全部", 10000);
    check("删空后配置状态是 empty", (await viewsApi()).status === "empty");
    await until("删空后全部仍显示所有书", async () => (await count(BOOK_ROWS)) === 11, 10000);

    await app.close();
    app = await launch();
    await waitForApp();
    await until("重开后只剩全部", async () => (await count(BOOK_ROWS)) === 11, 15000);
    check("删空后重开不补预设", (await tabNames()).join("|") === "全部", (await tabNames()).join(" / "));
    check("删空后重开配置仍为空", (await viewsApi()).status === "empty");

    /* ---- 十一、书库和书评共用搜索位置，各自搜索 ---- */
    const created = await run(async () => Promise.all([
      window.api.createReview({ bookId: "n1", md: "窗口测试唯一正文" }),
      window.api.createReview({ bookId: "m1", md: "另一篇合成书评" })
    ]));
    check("创建合成书评", created.every((r) => r.ok));
    await setSearch("星海");
    await until("书库关键词生效", async () => (await count(BOOK_ROWS)) === 5, 10000);
    const openPage = (label) => run((name) => {
      const button = [...document.querySelectorAll(".topbar .seg button")].find((b) => b.textContent.trim() === name);
      if (!button) return false;
      button.click();
      return true;
    }, label);
    assert(await openPage("书评"), "找不到书评入口");
    await until("书评列表加载", async () => (await count(".rvi")) === 2, 10000);
    check("书评仅保留第二行搜索框", (await count(".topbar .search[aria-label='搜索书评']")) === 1 && !(await query(".rvs-q")));
    await setSearch("测试唯一正文");
    await until("书评正文关键词生效", async () => (await count(".rvi")) === 1, 10000);
    check("按正文过滤出对应书评", (await run(() => document.querySelector(".rvi-t").textContent)).includes("银河英雄传说"));
    assert(await openPage("阅读记录"), "找不到阅读记录入口");
    await until("阅读页无通用搜索框", async () => !(await query(".topbar .search")));
    await clickTab("全部");
    await until("切回书库时临时搜索保留", async () => (await count(BOOK_ROWS)) === 5 && (await searchValue()) === "星海", 10000);

    const namedButton = (scope, title) => run((selector, name) => {
      const button = [...document.querySelectorAll(selector + " button")]
        .find((item) => item.textContent.trim() === name || item.getAttribute("aria-label") === name);
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }, scope, title);
    await setSearch("");
    await until("验证新增前书目加载", async () => (await count(BOOK_ROWS)) === 11);
    assert(await namedButton(".toolbar", "新增书目"));
    await until("新增书目打开统一抽屉", () => query(".new-book-drawer.catalog-detail .book-ai-draft"));
    check("新增书目使用统一详情侧栏区块与库存栏", await run(() => {
      const root = document.querySelector(".new-book-drawer.catalog-detail");
      if (!root) return false;
      const sections = [...root.querySelectorAll(".catalog-section")].map((s) => s.getAttribute("data-section"));
      return !!root.querySelector(".dtop .catalog-inventory") &&
        ["basic", "publication", "inventory", "tags", "history"].every((id) => sections.includes(id));
    }));
    assert(await namedButton(".new-book-drawer", "AI 补全"));
    await until("点击 AI 补全弹出详情框", () => query(".book-ai-dialog"));
    check("AI 补全弹窗展示我的输入、Skill 与实时输出", await run(() => {
      const dlg = document.querySelector(".book-ai-dialog");
      const mask = document.querySelector(".book-ai-mask");
      if (!dlg || !mask) return false;
      const rect = dlg.getBoundingClientRect();
      const centerHit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const text = dlg.textContent || "";
      return Number(getComputedStyle(dlg).zIndex) > Number(getComputedStyle(mask).zIndex) &&
        !!centerHit && dlg.contains(centerHit) &&
        !!dlg.querySelector('[data-ai-section="input"]') &&
        !!dlg.querySelector('input[aria-label="原版 ISBN"]') &&
        !!dlg.querySelector('input[aria-label="藏书 ISBN"]') &&
        !!dlg.querySelector('[data-ai-section="skill"]') &&
        !!dlg.querySelector('[data-ai-section="output"]') &&
        text.includes("我的输入") && text.includes("Skill") && text.includes("AI 实时输出");
    }));
    check("检索工具默认开启维基、关闭豆瓣，填入藏书 ISBN 后自动开启并支持手动切换", await run(() => {
      const dlg = document.querySelector(".book-ai-dialog");
      if (!dlg) return false;
      const buttons = [...dlg.querySelectorAll(".book-ai-tool-toggle")];
      const wikiBtn = buttons.find((b) => b.textContent?.includes("维基检索"));
      const doubanBtn = buttons.find((b) => b.textContent?.includes("豆瓣 ISBN 检索"));
      const editionInput = dlg.querySelector('input[aria-label="藏书 ISBN"]');
      if (!wikiBtn || !doubanBtn || !editionInput) return false;
      if (wikiBtn.getAttribute("aria-pressed") !== "true" || doubanBtn.getAttribute("aria-pressed") !== "false") return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(editionInput, "9787513358347");
      editionInput.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }));
    await until("填写藏书 ISBN 自动打开豆瓣 ISBN 检索", () => run(() => {
      const btn = [...document.querySelectorAll(".book-ai-dialog .book-ai-tool-toggle")]
        .find((b) => b.textContent?.includes("豆瓣 ISBN 检索"));
      return btn?.getAttribute("aria-pressed") === "true";
    }));
    assert(await run(() => {
      const buttons = [...document.querySelectorAll(".book-ai-dialog .book-ai-tool-toggle")];
      const wikiBtn = buttons.find((b) => b.textContent?.includes("维基检索"));
      const doubanBtn = buttons.find((b) => b.textContent?.includes("豆瓣 ISBN 检索"));
      if (!wikiBtn || !doubanBtn) return false;
      wikiBtn.click();
      doubanBtn.click();
      return true;
    }));
    await until("可手动点击关闭/打开维基和豆瓣检索工具", () => run(() => {
      const buttons = [...document.querySelectorAll(".book-ai-dialog .book-ai-tool-toggle")];
      const wikiBtn = buttons.find((b) => b.textContent?.includes("维基检索"));
      const doubanBtn = buttons.find((b) => b.textContent?.includes("豆瓣 ISBN 检索"));
      return wikiBtn?.getAttribute("aria-pressed") === "false" && doubanBtn?.getAttribute("aria-pressed") === "false";
    }));
    assert(await namedButton(".book-ai-dialog", "关闭"));
    await until("关闭 AI 补全弹窗后保留新增抽屉", async () => !(await query(".book-ai-dialog")) && !!(await query(".new-book-drawer")));
    assert(await namedButton(".new-book-drawer", "取消"));
    check("取消新增书目不插表格行", (await count(BOOK_ROWS)) === 11);
    assert(await namedButton(".toolbar", "新增行"));
    await until("新增行直接写入表格", async () => (await count(BOOK_ROWS)) === 12);
    check("新增行不打开录入抽屉", !(await query(".new-book-drawer")));
    await run(() => document.querySelector(".nas-more-trigger").click());
    assert(await namedButton(".nas-account-panel", "批量补全系列…"));
    await until("批量补全打开独立窗口", () => query(".series-completion"));
    assert(await run(() => {
      const select = document.querySelector(".series-completion select");
      const option = [...select.options].find((item) => item.textContent.includes("星海纪行"));
      if (!option) return false;
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }));
    await until("系列卷目载入", () => query('.series-completion tbody input[aria-label="书名"]'));
    check("批量补全系列隐藏阅读/书评列并展示原版与现版 ISBN 列", await run(() => {
      const headers = [...document.querySelectorAll(".series-completion thead th")].map((th) => th.textContent?.trim() || "");
      return ["原版 ISBN", "现版 ISBN", "初版出版社", "现版出版社"].every((name) => headers.includes(name)) &&
        ["书评", "备注", "评分", "阅读开始", "阅读结束", "想读时间", "已读"].every((name) => !headers.includes(name));
    }));
    await until("批量补全入场动画结束", () => run(() => {
      const el = document.querySelector(".series-completion");
      return !!el && el.getAnimations().every((anim) => anim.playState !== "running");
    }));
    const beforeDropH = await run(() => document.querySelector(".series-completion").getBoundingClientRect().height);
    assert(await run(() => {
      const show = document.querySelector(".series-completion tbody tr .mp-show");
      if (!show) return false;
      show.click();
      return true;
    }));
    await until("批量补全下拉菜单以浮动弹层打开", () => query("body > .mp-pop.mp-pop-portal"));
    const afterDropH = await run(() => document.querySelector(".series-completion").getBoundingClientRect().height);
    check(`点击拥有/分类下拉时批量补全窗口高度不跳动 (${beforeDropH} -> ${afterDropH})`, Math.abs(afterDropH - beforeDropH) <= 1);
    await run(() => document.querySelector(".series-completion .cad-h").dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    await until("点击空白处收起浮动下拉", async () => !(await query("body > .mp-pop.mp-pop-portal")));

    assert(await namedButton(".series-completion", "输入现版 ISBN"));
    await until("展开现版 ISBN 批量输入框", () => query('.series-completion textarea[aria-label="批量现版书 ISBN"]'));
    await run(() => {
      const area = document.querySelector('.series-completion textarea[aria-label="批量现版书 ISBN"]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(area, "9787513358347\n2: 9787559670557");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert(await namedButton(".series-completion", "填入各卷"));
    await until("批量现版 ISBN 填入各卷表格", () => run(() => {
      const inputs = [...document.querySelectorAll('.series-completion input[aria-label="现版 ISBN"]')];
      return inputs.length === 2 && inputs[0].value === "9787513358347" && inputs[1].value === "9787559670557";
    }));
    assert(await run(() => {
      const rmButtons = [...document.querySelectorAll(".series-completion tbody button")].filter((b) => b.textContent?.trim() === "移除");
      if (rmButtons.length < 2) return false;
      rmButtons[1].click();
      return true;
    }));
    await until("移除多余演示行保留首行现版 ISBN", () => run(() =>
      document.querySelectorAll(".series-completion tbody tr").length === 1));

    assert(await namedButton(".series-completion", "AI 补全"));
    await until("批量补全点击 AI 补全弹出统一详情框", () => query(".book-ai-dialog"));
    check("批量补全系列 AI 弹窗与新增书目对齐（前台、多行现版 ISBN 同步与自动开启豆瓣）", await run(() => {
      const dlg = document.querySelector(".book-ai-dialog");
      const mask = document.querySelector(".book-ai-mask");
      if (!dlg || !mask) return false;
      const rect = dlg.getBoundingClientRect();
      const centerHit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const buttons = [...dlg.querySelectorAll(".book-ai-tool-toggle")];
      const wikiBtn = buttons.find((b) => b.textContent?.includes("维基检索"));
      const doubanBtn = buttons.find((b) => b.textContent?.includes("豆瓣 ISBN 检索"));
      const editionArea = dlg.querySelector('textarea[aria-label="藏书 ISBN"]');
      const firstInput = dlg.querySelector('input[aria-label="原版 ISBN"]');
      const text = dlg.textContent || "";
      if (!(Number(getComputedStyle(dlg).zIndex) > Number(getComputedStyle(mask).zIndex) &&
          !!centerHit && dlg.contains(centerHit) &&
          !!firstInput && !!editionArea && !!wikiBtn && !!doubanBtn &&
          editionArea.value.includes("9787513358347") &&
          wikiBtn.getAttribute("aria-pressed") === "true" &&
          doubanBtn.getAttribute("aria-pressed") === "true" &&
          text.includes("我的输入") && text.includes("系列：星海纪行") &&
          text.includes("Skill") && text.includes("AI 实时输出"))) return false;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(editionArea, "");
      editionArea.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }));
    await until("清空系列 AI 弹窗现版 ISBN 后自动关闭豆瓣 ISBN 检索", () => run(() => {
      const btn = [...document.querySelectorAll(".book-ai-dialog .book-ai-tool-toggle")]
        .find((b) => b.textContent?.includes("豆瓣 ISBN 检索"));
      return btn?.getAttribute("aria-pressed") === "false";
    }));
    assert(await namedButton(".book-ai-dialog", "关闭"));
    await until("关闭系列 AI 弹窗后保留批量补全窗口", async () => !(await query(".book-ai-dialog")) && !!(await query(".series-completion")));
    await run(() => {
      const write = (selector, value) => {
        const input = document.querySelector(selector);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      write('.series-completion input[aria-label="现版 ISBN"]', "");
      write('.series-completion input[aria-label="书名"]', "星海纪行合成补卷");
      write('.series-completion input[aria-label="卷号"]', "3");
    });
    check("确认前补卷未入库", (await count(BOOK_ROWS)) === 12);
    assert(await namedButton(".series-completion", "确定添加 1 卷"));
    await until("确认后补卷入库并关闭窗口", async () => !await query(".series-completion") && (await count(BOOK_ROWS)) === 13);

    const aiConfig = path.join(work, "profile", "book-ai.json");
    const { BOOK_AI_PUBLICATION_DATE_RULE, DEFAULT_BOOK_AI_PROMPT } = require("../dist-electron/shared/bookAi.js");
    fs.writeFileSync(aiConfig, JSON.stringify({
      settings: { baseUrl: "http://127.0.0.1:25754/v1", model: "synthetic", wiki: true, douban: true, tools: [],
        prompt: DEFAULT_BOOK_AI_PROMPT.replace(BOOK_AI_PUBLICATION_DATE_RULE, "只有年份或年月时保持日期精度。") }
    }));
    async function openAiSettings() {
      await openSettings();
      await until("设置窗口出现", () => query(".settings-dlg"));
      assert(await namedButton(".settings-dlg", "AI 书目补全"));
      await until("豆瓣间隔设置显示", () => query('.book-ai-settings input[type="number"]'));
    }
    const getInterval = () => run(() => document.querySelector('.book-ai-settings input[type="number"]').value);
    const setIntervalValue = (value) => run((seconds) => {
      const input = document.querySelector('.book-ai-settings input[type="number"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, seconds);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
    await openAiSettings();
    check("旧配置的豆瓣间隔默认 3 秒", await getInterval() === "3");
    check("旧默认提示词升级到出版日补齐规则", (await run(() => document.querySelector(".book-ai-settings textarea").value))
      .includes(BOOK_AI_PUBLICATION_DATE_RULE));
    await setIntervalValue("95");
    assert(await namedButton(".book-ai-settings", "保存设置"));
    await until("豆瓣间隔保存到客户端配置", async () => readConfig().bookAi?.settings.doubanIntervalSeconds === 95);
    check("旧 AI 设置迁移时保留本机界面偏好", readConfig().viewPreferences.tagScheme === "dot");
    await closeSettings();
    await openAiSettings();
    check("重新打开设置读取保存的豆瓣间隔", await getInterval() === "95");
    assert(await namedButton(".settings-dlg", "皮肤"));
    await until("外观设置已打开", () => query(".catalog-appearance-preview"));
    for (const [label, value] of [["详情跟随封面取色", "full"], ["界面密度", "compact"], ["自动占位封面", "cloth"]]) {
      await run((name, next) => {
        const select = document.querySelector(`.catalog-appearance-settings select[aria-label="${name}"]`);
        select.value = next;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }, label, value);
    }
    await until("界面外观落盘", () => {
      const saved = readConfig().viewPreferences.catalogAppearance;
      return saved?.tint === "full" && saved.density === "compact" && saved.placeholder === "cloth";
    });
    await closeSettings();
    await run(() => document.querySelector('tr[data-book-id="n1"] .iconcell').click());
    await until("书目侧栏载入", () => query(".drawer.on .catalog-summary"));
    await until("读毕用绿底白勾，重读按钮用蓝色", () => run(() => {
      const drawer = document.querySelector(".drawer.on");
      const badge = drawer.querySelector('.dcwrap .catalog-state-icon[data-state="read"]');
      const action = drawer.querySelector(".catalog-read-cta");
      return !!badge?.querySelector("path") && !badge.querySelector("circle") &&
        getComputedStyle(badge).color === "rgb(255, 255, 255)" &&
        getComputedStyle(badge).backgroundColor === "rgb(65, 150, 64)" &&
        getComputedStyle(action).backgroundColor === "rgb(50, 101, 170)" &&
        ![...drawer.querySelectorAll(".catalog-summary-info p")].some(row => row.textContent.includes("已读"));
    }));
    const coverSample = await run(async () => {
      const image = document.querySelector(".drawer.on img.dc");
      if (!image) return { file: (await window.api.getBook("n1")).book.cover, details: document.querySelector(".drawer.on .dcwrap")?.innerText };
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0, 1, 1);
      try { return [...context.getImageData(0, 0, 1, 1).data]; }
      catch (error) { return { error: error.name }; }
    });
    assert.deepEqual(coverSample, [62, 113, 173, 255]);
    const detailGeometry = await run(async () => {
      const root = document.documentElement;
      const key = "--catalog-detail-width";
      const previous = root.style.getPropertyValue(key);
      const sample = async width => {
        root.style.setProperty(key, width + "px");
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const summary = document.querySelector(".catalog-detail .catalog-summary");
        const heading = summary.querySelector("h3");
        const cover = document.querySelector(".catalog-detail img.dc");
        const coverBox = cover.getBoundingClientRect();
        const actions = summary.querySelector(".catalog-actions").getBoundingClientRect();
        const style = getComputedStyle(heading);
        return {
          size: parseFloat(style.fontSize),
          lines: Math.round(heading.getBoundingClientRect().height / parseFloat(style.lineHeight)),
          cover: coverBox.width,
          border: parseFloat(getComputedStyle(cover).borderWidth),
          bottomGap: Math.abs(actions.bottom - coverBox.bottom)
        };
      };
      try { return [await sample(360), await sample(580)]; }
      finally { root.style.setProperty(key, previous); }
    });
    const [narrow, wide] = detailGeometry;
    check("详情封面加宽且无外框", narrow.cover > 125 && narrow.border === 0, JSON.stringify(narrow));
    check("阅读按钮底边和封面对齐", narrow.bottomGap < 1 && wide.bottomGap < 1);
    check("加宽侧栏后标题自动放大并保持单行", wide.size > narrow.size && wide.lines === 1, JSON.stringify(wide));
    assert(await namedButton(".drawer.on", "出版与系列"));
    await until("出版与系列展示初版出版社与初版 ISBN 且无右侧操作按钮", () => run(() =>
      document.querySelectorAll(".isbn-field-row").length === 2 &&
      !document.querySelector('.isbn-fields button[aria-label="复制初版 ISBN"]') &&
      ![...document.querySelectorAll(".isbn-fields button")].some(b => b.textContent.includes("查找 ISBN"))));
    const setFieldValue = (selector, value) => run((sel, val) => {
      const input = document.querySelector(sel);
      if (!input) return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, val);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    }, selector, value);
    assert(await namedButton(".isbn-fields", "编辑初版出版社"));
    assert(await setFieldValue('.isbn-fields input[aria-label="初版出版社"]', "東京創元社"));
    await run(() => {
      const input = document.querySelector('.isbn-fields input[aria-label="初版出版社"]');
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await until("初版出版社进入详情草稿", () => run(() =>
      document.querySelector('.isbn-fields button[aria-label="编辑初版出版社"]')?.textContent.includes("東京創元社")));
    assert(await namedButton(".isbn-fields", "编辑初版 ISBN"));
    assert(await setFieldValue('.isbn-fields input[aria-label="初版 ISBN"]', "9784062836631"));
    await run(() => {
      const input = document.querySelector('.isbn-fields input[aria-label="初版 ISBN"]');
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await until("不接受无效 ISBN", () => run(() => document.querySelector(".isbn-fields [role=status]")?.textContent.includes("校验失败")));
    assert(await setFieldValue('.isbn-fields input[aria-label="初版 ISBN"]', "ISBN-10: 4-06-283663-7"));
    await run(() => {
      const input = document.querySelector('.isbn-fields input[aria-label="初版 ISBN"]');
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await until("ISBN-10 规范化且进入详情草稿", () => run(() =>
      document.querySelector(".isbn-fields .isbn-number")?.textContent === "9784062836630"));
    assert(await namedButton('.catalog-section[data-section="inventory"]', "＋ 添加藏本版本"));
    await until("展开库存藏本编辑器", () => run(() => !!document.querySelector('.edition-editor')));
    assert(await setFieldValue('.edition-editor input[name="publishDate"]', "2014-06"));
    assert(await setFieldValue('.edition-editor input[name="publisher"]', "上海文艺出版社"));
    assert(await setFieldValue('.edition-editor input[name="partCount"]', "2"));
    await until("分册设为 2 后生成上册与下册输入框", () => run(() =>
      document.querySelectorAll('.edition-editor .edition-isbn-editor-row').length === 2));
    assert(await setFieldValue('.edition-editor input[aria-label="上册 ISBN"]', "9787532153176"));
    assert(await setFieldValue('.edition-editor input[aria-label="下册 ISBN"]', "9787513306775"));
    assert(await namedButton('.edition-editor', "保存版本"));
    await until("单藏本隐藏序号、隐藏空套装书架位置且编辑删除默认悬停显示", () => run(() => {
      const card = document.querySelector('.edition-card:not(.edition-editor)');
      const heading = card?.querySelector("h4")?.textContent;
      const tags = [...(card?.querySelectorAll(".edition-isbn-tag") || [])].map(n => n.textContent);
      const labels = [...(card?.querySelectorAll(".edition-fields dt") || [])].map(n => n.textContent);
      const actionsOpacity = card ? getComputedStyle(card.querySelector(".edition-card-actions")).opacity : "";
      return heading === "藏本" && tags.join("|") === "上册：|下册：" &&
        !labels.includes("分册") && !labels.includes("套装") && !labels.includes("书架位置") &&
        actionsOpacity === "0";
    }));
    assert(await run(() => {
      const btn = document.querySelector('.catalog-section[data-section="inventory"] .catalog-empty-toggle');
      if (!btn) return false;
      btn.click();
      return true;
    }));
    await until("点击显示空字段后展现空缺的套装与书架位置", () => run(() => {
      const labels = [...document.querySelectorAll('.edition-card:not(.edition-editor) .edition-fields dt')].map(n => n.textContent);
      return labels.includes("套装") && labels.includes("书架位置");
    }));
    assert(await namedButton('.catalog-section[data-section="inventory"]', "＋ 添加藏本版本"));
    await until("添加第 2 个藏本版本", () => run(() => !!document.querySelector('.edition-editor')));
    assert(await setFieldValue('.edition-editor input[name="publishDate"]', "2020-01"));
    assert(await setFieldValue('.edition-editor input[name="publisher"]', "新星出版社"));
    assert(await setFieldValue('.edition-editor input[name="doubanSubject"]', "https://book.douban.com/subject/37154973/"));
    assert(await setFieldValue('.edition-editor input[name="partCount"]', "2"));
    await until("第 2 个藏本分册设为 2", () => run(() =>
      document.querySelectorAll('.edition-editor .edition-isbn-editor-row').length === 2));
    assert(await setFieldValue('.edition-editor input[aria-label="上册 ISBN"]', "9787513348379"));
    assert(await setFieldValue('.edition-editor input[aria-label="下册 ISBN"]', "9787513348379"));
    assert(await namedButton('.edition-editor', "保存版本"));
    await until("两个藏本按序号展示且同号分册折叠显示", () => run(() => {
      const cards = [...document.querySelectorAll('.edition-card:not(.edition-editor)')];
      if (cards.length !== 2) return false;
      const titles = cards.map(c => c.querySelector("h4")?.textContent).join(",");
      const labels2 = [...cards[1].querySelectorAll(".edition-fields dt")].map(n => n.textContent);
      const values2 = [...cards[1].querySelectorAll(".edition-fields dd")].map(n => n.textContent);
      const doubanTag = cards[1].querySelector(".edition-douban-tag")?.textContent?.trim();
      const hidesRawId = !(cards[1].textContent || "").includes("37154973");
      return titles === "藏本 1,藏本 2" && labels2.includes("分册") && values2.includes("上册、下册") &&
        doubanTag === "豆瓣" && hidesRawId;
    }));
    await until("真实封面取色覆盖侧栏", () => run(() => {
      const drawer = document.querySelector('.drawer.catalog-detail.on[data-cover-tint="full"]');
      if (!drawer?.querySelector("img.dc")?.naturalWidth) return false;
      const styles = [drawer, drawer.querySelector(".dh"), drawer.querySelector(".catalog-detail-footer")];
      return styles.every(node => getComputedStyle(node).getPropertyValue("--cover-tone").trim() === "#3e71ad");
    }));
    assert(await namedButton(".drawer.on", "固定"));
    await until("固定侧栏让出书库区域", () => run(() => document.querySelector(".drawer.on.pinned") &&
      parseFloat(getComputedStyle(document.querySelector(".app > .body")).marginRight) > 300));
    assert(await run(() => {
      const button = document.querySelector('.drawer.on button[aria-label="下一本"]');
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }));
    await until("按当前书目排序切到下一本", () => run(() => {
      const title = document.querySelector(".drawer.on .catalog-summary h3");
      return title && !title.textContent.includes("银河英雄传说 1 黎明篇");
    }));
    await until("切换书目后初版资料与库存藏本已落库", () => run(async () => {
      const record = await window.api.getBook("n1");
      return record?.book.firstEditionPublisher === "東京創元社" &&
        record.book.firstEditionIsbn?.isbn === "9784062836630" &&
        record.book.currentEditionIsbn?.isbn === "9787532153176" &&
        record.book.editions?.length === 2 &&
        record.book.editions[0].isbns?.length === 2 &&
        record.book.editions[1].isbns?.[0]?.isbn === "9787513348379";
    }));
    await run(() => document.querySelector('tr[data-book-id="n2"] .iconcell').click());
    await until("未读书不加封面角标，阅读用橙色", () => run(() => {
      const drawer = document.querySelector(".drawer.on");
      const action = drawer?.querySelector(".catalog-read-cta");
      return drawer?.querySelector(".catalog-summary h3")?.textContent.includes("银河英雄传说 2 野望篇") &&
        action?.textContent.trim() === "阅读" &&
        getComputedStyle(action).backgroundColor === "rgb(224, 90, 51)" &&
        !drawer.querySelector(".dcwrap .catalog-state-icon") &&
        ![...drawer.querySelectorAll(".catalog-summary-info p")].some(row => row.textContent.includes("未读"));
    }));
    await run(() => document.querySelector(".drawer.on .catalog-wish-cta").click());
    await until("想读选中后显示待读和琥珀底白星", () => run(() => {
      const badge = document.querySelector('.drawer.on .dcwrap .catalog-state-icon[data-state="wish"]');
      return document.querySelector('.drawer.on .catalog-wish-cta[aria-pressed="true"]')?.textContent === "待读" &&
        !!badge?.querySelector("path") && getComputedStyle(badge).color === "rgb(255, 255, 255)" &&
        getComputedStyle(badge).backgroundColor === "rgb(168, 106, 18)";
    }));
    const wishPalette = await run(() => {
      const button = document.querySelector('.drawer.on .catalog-wish-cta[aria-pressed="true"]');
      const root = document.documentElement;
      const original = root.getAttribute("data-theme");
      const transition = button.style.transition;
      try {
        button.style.transition = "none";
        root.setAttribute("data-theme", "light");
        const light = getComputedStyle(button).backgroundColor;
        root.setAttribute("data-theme", "dark");
        const dark = getComputedStyle(button).backgroundColor;
        return { light, dark };
      } finally {
        if (original == null) root.removeAttribute("data-theme");
        else root.setAttribute("data-theme", original);
        button.style.transition = transition;
      }
    });
    check("待读按钮适配浅色和深色", ["rgb(250, 231, 182)", "rgb(245, 221, 161)"].includes(wishPalette.light) &&
      ["rgb(75, 55, 27)", "rgb(92, 69, 32)"].includes(wishPalette.dark), JSON.stringify(wishPalette));
    await run(() => document.querySelector(".drawer.on .catalog-wish-cta").click());
    await until("取消待读后恢复想读", () => run(() =>
      document.querySelector('.drawer.on .catalog-wish-cta[aria-pressed="false"]')?.textContent === "想读" &&
      !document.querySelector(".drawer.on .dcwrap .catalog-state-icon")));
    await until("可以开始阅读", () => run(() => {
      const button = document.querySelector(".drawer.on .catalog-read-cta");
      if (!button || button.disabled) return false;
      button.click();
      return true;
    }));
    await until("在读用蓝底白色同心圆", () => run(() => {
      const badge = document.querySelector('.drawer.on .dcwrap .catalog-state-icon[data-state="reading"]');
      return badge?.querySelectorAll("circle").length === 2 &&
        getComputedStyle(badge).color === "rgb(255, 255, 255)" &&
        getComputedStyle(badge).backgroundColor === "rgb(52, 116, 199)";
    }));
    await run(() => document.querySelector(".drawer.on .catalog-abandon-btn").click());
    await run(() => document.querySelector('tr[data-book-id="n1"] .iconcell').click());
    await until("切回带真实封面的书目", () => run(() => document.querySelector(".drawer.on .catalog-summary h3")?.textContent.includes("银河英雄传说 1 黎明篇")));
    await run(() => {
      const cover = document.querySelector(".drawer.on .dc");
      const rect = cover.getBoundingClientRect();
      cover.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left, clientY: rect.top }));
    });
    await until("打开封面右键菜单", () => query(".ctx .ctx-i"));
    assert(await run(() => {
      const item = [...document.querySelectorAll(".ctx .ctx-i")].find((node) => node.textContent?.trim() === "换封面");
      item?.click();
      return !!item;
    }));
    await until("换封面打开含藏本待选栏的弹窗", () => run(() =>
      document.querySelectorAll(".cover-picker .cover-edition-card").length === 2));
    assert(await run(() => {
      document.querySelector('.cover-picker button[aria-label="关闭"]')?.click();
      return true;
    }));
    await until("关闭换封面弹窗", async () => !(await query(".cover-picker")));
    await run(() => document.querySelector('.drawer.on [data-section="basic"] .catalog-empty-toggle').click());
    assert(await run(() => {
      const button = document.querySelector('.drawer.on [data-field-key="subtitle"] .catalog-field-display');
      button?.click();
      return !!button;
    }));
    await run(() => {
      const input = document.querySelector('.drawer.on [data-field-key="subtitle"] input');
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "关闭窗口时保存");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    checkNoExceptions();
    if (process.platform === "win32") {
      fs.writeFileSync(closeRequest, "close\n");
      for (let attempt = 0; app.child.exitCode == null && attempt < 100; attempt++) await wait(100);
      assert.equal(app.child.exitCode, 0, "保存成功后窗口应该关闭");
      const { DatabaseSync } = await import("node:sqlite");
      const persisted = new DatabaseSync(path.join(library, "library.db"), { readOnly: true });
      try { check("关闭窗口时保存仍获焦的字段", persisted.prepare("SELECT subtitle FROM books WHERE id = 'n1'").get().subtitle === "关闭窗口时保存"); }
      finally { persisted.close(); }
    }

    console.log("\n视图冒烟通过");
  } catch (error) {
    console.error(error);
    if (app?.logs()) console.error(app.logs());
    throw error;
  } finally {
    await app?.close();
    await wait(300);
    const cleanup = fs.realpathSync(work);
    if (path.dirname(cleanup) === dataDir && path.basename(cleanup).startsWith(".smoke-views-")) {
      try {
        fs.rmSync(cleanup, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch (e) {
        console.warn("Cleanup warning:", e.message);
      }
    }
  }
}
