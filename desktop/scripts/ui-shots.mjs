/*
 * 界面批量截图脚本：生成独立的合成书库并启动 Electron 生产包，按深浅主题与标准/窄窗口截取各主要界面。
 * 临时书库建在系统临时目录，避开 OneDrive 同步锁。
 * 用法（先在 desktop/ 下跑 npm run build）：
 *   node scripts/ui-shots.mjs <label>
 * 输出目录：<仓库根>/plan/_shots/<label>/
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const seedFlag = "--seed-fixture";

if (process.argv[2] === seedFlag) {
  seed(process.argv[3]);
} else {
  await main();
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tb = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tb, data])), 0);
  return Buffer.concat([len, tb, data, crc]);
}

function makeGradientPng(w, h, topRgb, botRgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const stride = 1 + w * 3;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const t = h > 1 ? y / (h - 1) : 0;
    const r = Math.round(topRgb[0] + (botRgb[0] - topRgb[0]) * t);
    const g = Math.round(topRgb[1] + (botRgb[1] - topRgb[1]) * t);
    const b = Math.round(topRgb[2] + (botRgb[2] - topRgb[2]) * t);
    const row = y * stride;
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function seed(library) {
  const { ensureStructure } = require("../dist-electron/electron/services/libraryService.js");
  const { openDb, closeDb } = require("../dist-electron/electron/db/index.js");
  const { exportAll } = require("../dist-electron/electron/services/reviewIo.js");
  const { readViews, saveViews } = require("../dist-electron/electron/services/viewService.js");
  const { rebuildAllFts } = require("../dist-electron/electron/db/fts.js");

  const p = ensureStructure(library);
  const db = openDb(p.dbFile);
  const STAMP = "2026-10-01T00:00:00Z";

  const PALETTE = [
    [[138, 72, 52], [68, 34, 24]],   // 赭红
    [[46, 74, 108], [22, 36, 56]],   // 靛蓝
    [[54, 92, 68], [24, 44, 32]],    // 墨绿
    [[122, 46, 52], [58, 20, 24]],   // 绛红
    [[188, 168, 128], [132, 114, 82]], // 米黄
    [[86, 66, 98], [40, 30, 48]],    // 紫檀
    [[118, 92, 54], [58, 44, 24]],   // 褐金
    [[64, 88, 92], [30, 44, 46]]     // 青灰
  ];

  const TITLES = [
    "某书甲", "某某长篇小说之某书乙 上卷", "某书丙：旧日手记", "某书丁",
    "某某短篇集·某书戊", "某书己（修订本）", "某书庚", "某某系列外传·某书辛",
    "某书壬", "某书癸", "某某纪事录·某书子", "某书丑",
    "某书寅", "某书卯", "某某随笔集之某书辰", "某书巳",
    "某书午", "某书未", "某某长篇·某书申 下卷", "某书酉",
    "某书戌", "某书亥", "某书一", "某某文集·某书二",
    "某书三", "某书四", "某书五", "某某札记·某书六",
    "某书七", "某书八",
    "某漫画甲", "某某画集之某漫画乙", "某漫画丙", "某漫画丁",
    "某漫画戊", "某漫画己", "某漫画庚", "某漫画辛",
    "某漫画壬", "某漫画癸"
  ];

  const AUTHORS = [
    "某作者一", "某作者二", "某作者三", "某作者四",
    "某作者五", "某作者六", "某作者七", "某作者八"
  ];

  const READ_DATES = [
    ["2025-01-05", "2025-01-12"], ["2025-02-02", "2025-02-14"], ["2025-03-08", "2025-03-19"],
    ["2025-04-10", "2025-04-21"], ["2025-05-03", "2025-05-15"], ["2025-06-11", "2025-06-24"],
    ["2025-07-04", "2025-07-18"], ["2025-08-09", "2025-08-22"], ["2025-09-01", "2025-09-14"],
    ["2025-10-06", "2025-10-19"], ["2025-11-12", "2025-11-25"], ["2025-12-03", "2025-12-16"],
    ["2026-01-07", "2026-01-18"], ["2026-02-04", "2026-02-15"], ["2026-03-09", "2026-03-20"],
    ["2026-04-02", "2026-04-13"], ["2026-05-11", "2026-05-23"], ["2026-06-05", "2026-06-17"],
    ["2026-07-08", "2026-07-20"], ["2026-08-03", "2026-08-14"], ["2026-09-06", "2026-09-18"],
    ["2026-10-01", "2026-10-12"], ["2026-11-02", "2026-11-14"], ["2026-11-16", "2026-11-26"],
    ["2026-06-20", "2026-06-28"], ["2025-10-22", "2025-10-30"], ["2026-03-22", "2026-03-29"]
  ];

  const coverMap = new Map();

  db.transaction(() => {
    const topic = db.prepare("SELECT id FROM categories WHERE name = ?").get("题材").id;
    const addCat = db.prepare("INSERT INTO categories (name, tier, ord, parent_id) VALUES (?, 1, ?, ?)");
    const catIds = [
      addCat.run("推理", 0, topic).lastInsertRowid,
      addCat.run("科幻", 1, topic).lastInsertRowid,
      addCat.run("文学", 2, topic).lastInsertRowid
    ];

    const addAuthor = db.prepare("INSERT INTO authors (name, name_norm) VALUES (?, ?)");
    const authorIds = AUTHORS.map((a) => addAuthor.run(a, a).lastInsertRowid);

    const addSeries = db.prepare("INSERT INTO series (media_type, name, zh_name) VALUES (?, ?, ?)");
    const novelSeries = [
      addSeries.run("小说", "Series Alpha", "某系列甲").lastInsertRowid,
      addSeries.run("小说", "某系列乙", "").lastInsertRowid,
      addSeries.run("小说", "Series Gamma", "某系列丙").lastInsertRowid
    ];
    const mangaSeries = addSeries.run("漫画", "Manga Series", "某漫画系列").lastInsertRowid;

    const addTag = db.prepare("INSERT INTO tags (name) VALUES (?)");
    const tagIds = ["精选", "重读", "长篇", "随笔"].map((t) => addTag.run(t).lastInsertRowid);

    const addBook = db.prepare(
      `INSERT INTO books
        (id, title, original_title, media_type, series_id, series_index, country, publish_year,
         is_read, read_start, read_date, rating, note, cover_file, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const linkAuthor = db.prepare("INSERT INTO book_authors (book_id, author_id, role, ord) VALUES (?, ?, '著', 0)");
    const linkCat = db.prepare("INSERT INTO book_categories (book_id, category_id) VALUES (?, ?)");
    const linkTag = db.prepare("INSERT INTO book_tags (book_id, tag_id) VALUES (?, ?)");
    const linkState = db.prepare("INSERT INTO book_states (book_id, state) VALUES (?, ?)");

    const countries = ["中国", "日本", "英国", "法国", "美国"];
    const states = ["实体", "电子书", "私印"];

    for (let i = 0; i < 40; i++) {
      const id = "b" + String(i + 1).padStart(2, "0");
      const media = i < 30 ? "小说" : "漫画";
      let sid = null;
      let sidx = null;
      if (i < 3) { sid = novelSeries[0]; sidx = i + 1; }
      else if (i >= 3 && i < 6) { sid = novelSeries[1]; sidx = i - 2; }
      else if (i >= 6 && i < 8) { sid = novelSeries[2]; sidx = i - 5; }
      else if (i >= 30 && i < 33) { sid = mangaSeries; sidx = i - 29; }

      const isRead = i < 27 ? 1 : 0;
      const [rs, rd] = isRead ? READ_DATES[i] : ["", ""];
      const rating = isRead && i % 5 !== 4 ? (i % 10) + 1 : null;
      const hasCover = i % 3 !== 2;
      const coverFile = hasCover ? `${id}.png` : "";
      if (hasCover) coverMap.set(coverFile, PALETTE[i % PALETTE.length]);

      addBook.run(
        id,
        TITLES[i],
        i % 4 === 0 ? `Original ${i + 1}` : "",
        media,
        sid,
        sidx,
        countries[i % countries.length],
        2015 + (i % 11),
        isRead,
        rs,
        rd,
        rating,
        i % 3 === 0 ? "合成测试备注：第" + (i + 1) + "册" : "",
        coverFile,
        STAMP,
        STAMP
      );
      linkAuthor.run(id, authorIds[i % authorIds.length]);
      linkCat.run(id, catIds[i % catIds.length]);
      if (i % 2 === 0) linkTag.run(id, tagIds[i % tagIds.length]);
      if (i % 3 === 0) linkState.run(id, states[i % states.length]);
    }

    const addRev = db.prepare(
      `INSERT INTO reviews (book_id, series_id, md, name, grade, happened_at, file_name, origin, created_at, updated_at)
       VALUES (?, NULL, ?, '', 'normal', ?, '', 'ui', ?, ?)`
    );
    for (let i = 0; i < 6; i++) {
      const id = "b" + String(i + 1).padStart(2, "0");
      const md = [
        `## ${TITLES[i]} 随记`,
        "",
        `这是第 ${i + 1} 本合成书目的书评正文第一段，用来检验排版行距、段距与首行视觉重心。内容不涉及任何真实作品，仅做版式对照。`,
        "",
        `> 引文片段：纸页翻动之间，时间与叙事在书页边缘留下温和的痕迹。`,
        "",
        `正文第二段进一步模拟长短句混排与标点对齐，确保深色与浅色主题下对比度清晰自然。`,
        "",
        `- 要点一：结构清晰、节奏稳健`,
        `- 要点二：人物群像层次分明`,
        `- 要点三：适合二次重读`
      ].join("\n");
      addRev.run(id, md, READ_DATES[i][1], STAMP, STAMP);
    }
  })();

  for (const [file, [top, bot]] of coverMap.entries()) {
    fs.writeFileSync(path.join(p.coverDir, file), makeGradientPng(120, 168, top, bot));
  }

  exportAll(db, p.reviewDir);
  const existingViews = readViews(db);
  const saved = saveViews(db, [
    ...existingViews.views,
    {
      id: "shots-table",
      name: "表格",
      unit: "book",
      layout: "table",
      filter: { media: "", keywords: [], categories: [], read: "all" }
    }
  ]);
  assert(saved.ok, saved.msg || "保存表格视图失败");
  rebuildAllFts(db);
  closeDb();
}

async function main() {
  const label = process.argv[2] || "before";
  const outDir = path.resolve(root, "..", "plan", "_shots", label);
  fs.mkdirSync(outDir, { recursive: true });

  const port = Number(process.env.CDP_PORT || 9351);
  const address = "http://127.0.0.1:" + port;
  const electron = require("electron");

  let inUse = false;
  try {
    inUse = (await fetch(address + "/json/version", { signal: AbortSignal.timeout(1200) })).ok;
  } catch {}
  assert(!inUse, "调试端口已被占用 " + port);

  const tmpRoot = fs.realpathSync(os.tmpdir());
  const work = fs.mkdtempSync(path.join(tmpRoot, "booklib-ui-shots-"));
  const library = path.join(work, "library");
  const env = { ...process.env, BOOKLIB_ROOT: library };
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;

  let child;
  let socket;
  let logs = "";
  const warns = [];

  try {
    const seedRes = spawnSync(electron, [fileURLToPath(import.meta.url), seedFlag, library], {
      cwd: root,
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      encoding: "utf8",
      windowsHide: true
    });
    assert(
      seedRes.status === 0 && fs.existsSync(path.join(library, "library.db")),
      seedRes.stderr || seedRes.error?.message || "合成库生成失败"
    );

    child = spawn(
      electron,
      [
        ".",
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
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("data", (chunk) => {
        logs = (logs + chunk).slice(-6000);
      });
    }

    const until = async (desc, read, timeout = 12000) => {
      const limit = Date.now() + timeout;
      while (Date.now() < limit) {
        let res = null;
        try { res = await read(); } catch {}
        if (res) return res;
        if (child.exitCode != null) throw new Error("Electron 提前退出 " + child.exitCode + "\n" + logs);
        await wait(80);
      }
      throw new Error("等待超时 " + desc + "\n" + logs);
    };

    const page = await until("Electron 就绪", async () => {
      const res = await fetch(address + "/json/list", { signal: AbortSignal.timeout(1200) });
      return (await res.json()).find((e) => e.type === "page");
    }, 20000);

    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    });

    let id = 0;
    const pending = new Map();
    const exceptions = [];
    socket.addEventListener("message", ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params.exceptionDetails);
      pending.get(msg.id)?.(msg);
    });

    const call = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const req = ++id;
        const timer = setTimeout(() => {
          pending.delete(req);
          reject(new Error("调试命令超时 " + method));
        }, 8000);
        pending.set(req, (msg) => {
          clearTimeout(timer);
          pending.delete(req);
          if (msg.error) reject(new Error(msg.error.message));
          else resolve(msg.result);
        });
        socket.send(JSON.stringify({ id: req, method, params }));
      });

    const js = async (expression) => {
      const out = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
      return out.result?.value;
    };
    const run = (fn, ...args) => js("(" + fn.toString() + ")(..." + JSON.stringify(args) + ")");

    await call("Runtime.enable");
    await call("Page.enable");
    await call("Emulation.setFocusEmulationEnabled", { enabled: true });
    try { await call("Page.setWebLifecycleState", { state: "active" }); } catch {}

    const waitData = () => until("首屏渲染", () =>
      run(() => document.querySelectorAll(".card").length + document.querySelectorAll(".table tbody tr").length > 0), 10000);
    await waitData();

    const resetOverlays = async () => {
      await run(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        const m = document.querySelector(".mask.on");
        if (m) m.click();
        const tp = document.querySelector(".tp-mask");
        if (tp) tp.click();
        const x = document.querySelector(".dlg .xbtn, .drawer.on .xbtn");
        if (x) x.click();
      });
      await wait(220);
    };

    const clickTab = async (name, scene) => {
      const ok = await run((n) => {
        const tab = [...document.querySelectorAll(".viewtabs .vt-tab")].find(
          (t) => (t.querySelector(".vt-name") || t).textContent.trim() === n
        );
        if (!tab) return false;
        tab.click();
        return true;
      }, name);
      if (!ok) warns.push(`WARN ${scene}: 找不到标签「${name}」`);
      return ok;
    };

    const clickSeg = async (text, scene) => {
      const ok = await run((t) => {
        const btn = [...document.querySelectorAll(".seg button")].find((b) => b.textContent.trim() === t);
        if (!btn) return false;
        btn.click();
        return true;
      }, text);
      if (!ok) warns.push(`WARN ${scene}: 找不到分段按钮「${text}」`);
      return ok;
    };

    let count = 0;
    const snap = async (theme, w, scene, fn) => {
      const name = `${theme}-${w}-${scene}.png`;
      await resetOverlays();
      await fn(name);
      await wait(900);
      const shot = await call("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(outDir, name), Buffer.from(shot.data, "base64"));
      count++;
    };

    for (const theme of ["dark", "light"]) {
      await run((t) => {
        localStorage.setItem("booklib.theme", t);
        location.reload();
      }, theme);
      await wait(600);
      await waitData();

      await call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await wait(300);

      await snap(theme, 1440, "01-shelf", async (s) => { await clickTab("小说", s); });
      await snap(theme, 1440, "02-table", async (s) => { await clickTab("表格", s); });
      await snap(theme, 1440, "03-series", async (s) => { await clickTab("系列小说", s); });
      await snap(theme, 1440, "04-detail", async (s) => {
        await clickTab("小说", s);
        await wait(500);
        const ok = await run(() => { const c = document.querySelector(".card"); if (!c) return false; c.click(); return true; });
        if (!ok) warns.push(`WARN ${s}: 找不到 .card`);
      });
      await snap(theme, 1440, "05-ctx", async (s) => {
        await clickTab("小说", s);
        await wait(400);
        const ok = await run(() => {
          const c = document.querySelector(".card");
          if (!c) return false;
          c.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 300, clientY: 320 }));
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到 .card`);
      });
      await snap(theme, 1440, "13-hover", async (s) => {
        await clickTab("小说", s);
        await wait(450);
        const pt = await run(() => {
          const c = document.querySelectorAll(".card")[1];
          if (!c) return null;
          const r = c.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        });
        if (!pt) {
          warns.push(`WARN ${s}: 找不到第 2 张 .card`);
        } else {
          await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
        }
      });
      await snap(theme, 1440, "14-table-sel", async (s) => {
        await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 880 });
        await clickTab("表格", s);
        await wait(450);
        const ok = await run(() => {
          const sc = document.querySelector(".scroll");
          if (sc) sc.scrollTop = 48;
          const td = document.querySelectorAll(".table tbody tr")[2]?.querySelector("td.iconcell");
          if (!td) return false;
          td.click();
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到第 3 行表格选中格`);
      });
      await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 880 });
      await snap(theme, 1440, "06-more", async (s) => {
        const ok = await run(() => {
          const b = [...document.querySelectorAll(".topbar .mini")].find((x) => x.textContent.includes("更多"));
          if (!b) return false;
          b.click();
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到「更多」按钮`);
      });
      await snap(theme, 1440, "07-adv", async (s) => {
        const ok = await run(() => {
          const b = [...document.querySelectorAll(".toolbar .mini")].find((x) => x.textContent.trim().startsWith("高级筛选"));
          if (!b) return false;
          b.click();
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到「高级筛选」按钮`);
      });
      await snap(theme, 1440, "08-newbook", async (s) => {
        const ok = await run(() => {
          const b = [...document.querySelectorAll(".toolbar .mini")].find((x) => x.textContent.trim() === "新增书目");
          if (!b) return false;
          b.click();
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到「新增书目」按钮`);
      });
      await snap(theme, 1440, "09-review", async (s) => {
        await clickSeg("书评", s);
        await wait(600);
        const ok = await run(() => { const r = document.querySelector(".rvi"); if (!r) return false; r.click(); return true; });
        if (!ok) warns.push(`WARN ${s}: 找不到 .rvi 书评列表项`);
      });
      await snap(theme, 1440, "15-review-edit", async (s) => {
        const ok = await run(() => {
          const b = [...document.querySelectorAll(".rvm-h .mini")].find((x) => x.textContent.trim() === "编辑");
          if (!b) return false;
          b.click();
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到书评「编辑」按钮`);
        else await wait(700);
      });
      await snap(theme, 1440, "10-read-cal", async (s) => {
        await clickSeg("阅读记录", s);
        await wait(600);
        await run(() => {
          const b = [...document.querySelectorAll(".rd-mode button")].find((x) => x.textContent.trim() === "日历");
          if (b) b.click();
        });
        await wait(300);
        await run(() => {
          const prev = [...document.querySelectorAll(".rd-cal-yearbar button")].find(
            (x) => x.textContent.includes("上月") && !x.disabled
          );
          if (prev) prev.click();
        });
      });
      await snap(theme, 1440, "11-read-h", async (s) => {
        await run(() => {
          const m = [...document.querySelectorAll(".rd-mode button")].find((x) => x.textContent.trim() === "时间线");
          if (m) m.click();
        });
        await wait(300);
        const ok = await run(() => {
          const sw = [...document.querySelectorAll(".rd-switch button")].find((x) => x.textContent.trim() === "横排");
          if (!sw) return false;
          sw.click();
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到「横排」按钮`);
      });
      await snap(theme, 1440, "12-read-v", async (s) => {
        const ok = await run(() => {
          const sw = [...document.querySelectorAll(".rd-switch button")].find((x) => x.textContent.trim() === "竖排");
          if (!sw) return false;
          sw.click();
          return true;
        });
        if (!ok) warns.push(`WARN ${s}: 找不到「竖排」按钮`);
        else {
          await wait(300);
          await run(() => {
            const btn = [...document.querySelectorAll(".rd-vcontrols button, .rd-vempty button")].find((x) =>
              x.textContent.includes("最近有记录")
            );
            if (btn) btn.click();
          });
        }
      });

      await call("Emulation.setDeviceMetricsOverride", { width: 1040, height: 700, deviceScaleFactor: 1, mobile: false });
      await wait(300);

      await snap(theme, 1040, "01-shelf", async (s) => { await clickTab("小说", s); });
      await snap(theme, 1040, "04-detail", async (s) => {
        const ok = await run(() => { const c = document.querySelector(".card"); if (!c) return false; c.click(); return true; });
        if (!ok) warns.push(`WARN ${s}: 找不到 .card`);
      });
      await snap(theme, 1040, "09-review", async (s) => {
        await clickSeg("书评", s);
        await wait(600);
        const ok = await run(() => { const r = document.querySelector(".rvi"); if (!r) return false; r.click(); return true; });
        if (!ok) warns.push(`WARN ${s}: 找不到 .rvi 书评列表项`);
      });
    }

    for (const w of warns) console.warn(w);
    if (exceptions.length) {
      console.warn(`WARN 渲染进程异常 ${exceptions.length} 条:`, exceptions.map((e) => e.text).join(" | "));
    }
    console.log(`截图完成：${outDir}（共 ${count} 张）`);
  } catch (err) {
    if (logs) console.error(logs);
    throw err;
  } finally {
    try { socket?.close(); } catch {}
    if (child?.pid && child.exitCode == null) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      } else {
        child.kill();
      }
      await Promise.race([new Promise((r) => child.once("exit", r)), wait(5000)]);
    }
    try {
      const cleanup = fs.realpathSync(work);
      if (path.dirname(cleanup) === tmpRoot && path.basename(cleanup).startsWith("booklib-ui-shots-")) {
        fs.rmSync(cleanup, { recursive: true, maxRetries: 5, retryDelay: 200 });
      }
    } catch (e) {
      console.warn("WARN 清理临时目录失败:", e.message);
    }
  }
}
