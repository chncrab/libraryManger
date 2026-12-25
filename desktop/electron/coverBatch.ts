import { net } from "electron";
import type { DB } from "./db";
import type { CoverBatchState } from "../shared/types";
import { BlockedError, type Http } from "./services/coverFetch";
import { createCoverBatchRunner, createPacedHttp, type CoverBatchRunner } from "./services/coverBatchRunner";

/** 正式的网络实现。走 Chromium 的网络栈，系统代理与证书都跟着走 */
export function netHttp(): Http {
  return {
    async text(url, headers) {
      const r = await net.fetch(url, { headers, redirect: "follow" });
      return { status: r.status, url: r.url || url, text: await r.text() };
    },
    async bytes(url, headers) {
      const r = await net.fetch(url, { headers, redirect: "follow" });
      const buf = new Uint8Array(await r.arrayBuffer());
      return { status: r.status, url: r.url || url, bytes: buf, contentType: r.headers.get("content-type") || "" };
    }
  };
}

/* 一张 2:3 的小封面，深边加浅底。后面补零撑到 1KB 以上好过体积校验，
   解码器读到 IEND 就停，补的零不碍事。冒烟与截图用它，不联网也能走通落盘 */
const FAKE_PNG = (() => {
  const b64 =
    "iVBORw0KGgoAAAANSUhEUgAAADwAAABaCAIAAABrM6JiAAAAdElEQVR42u3bOQ0AIAAAMcQQJnQgBxGIYEYqAphYeJImJ6AGLsSUvytAH0eX2h4PGhoaGhoaGhp6H937eDxoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaGhoaOibaDcz9NIEd3irul9Vf0MAAAAASUVORK5CYII=";
  const head = Buffer.from(b64, "base64");
  const pad = Buffer.alloc(1200 - head.length);
  return new Uint8Array(Buffer.concat([head, pad]));
})();

/**
 * 假数据。BOOKLIB_FAKE_COVER=1 时启用，只在测试里用。
 * 搜索按查询词现造一条同名候选，另加一条带括号后缀的与一条作者条目，
 * 后者是 type 为 a 的，用来确认过滤没漏；详情页与图片也现造。
 * 每五次里有一次只返回弱匹配（书名只剩头两个字），好让待确认队列也能跑到。
 */
export function fakeHttp(): Http {
  let hits = 0;
  const subjectHtml = (id: string, title: string) => `<!doctype html><html><head>
<meta property="og:title" content="${title}" />
<meta property="og:image" content="https://img3.doubanio.com/view/subject/l/public/${id}.jpg" />
<meta property="og:url" content="https://book.douban.com/subject/${id}/" />
</head><body><h1 class="title"><span property="v:itemreviewed">${title}</span></h1>
<div id="info">
<span class="pl"> 作者</span>: 某作者<br/>
<span class="pl">出版社:</span> 某出版社<br/>
<span class="pl">出版年:</span> 2019-5-1<br/>
<span class="pl">ISBN:</span> 9787000000001<br/>
<span class="pl">页数:</span> 320<br/>
<span class="pl">装帧:</span> 平装<br/>
<span class="pl">定价:</span> 45.00元<br/>
</div></body></html>`;

  const suggest = (q: string) =>
    JSON.stringify([
      { title: q, url: "https://book.douban.com/subject/9001/", pic: "https://img3.doubanio.com/view/subject/s/public/9001.jpg", author_name: "某作者", year: "2019", type: "b", id: "9001" },
      { title: q + "（新版）", url: "https://book.douban.com/subject/9002/", pic: "https://img3.doubanio.com/view/subject/s/public/9002.jpg", author_name: "另一个人", year: "2021", type: "b", id: "9002" },
      { title: q, url: "https://book.douban.com/author/1/", pic: "https://img3.doubanio.com/view/celebrity/m/public/p1.jpg", type: "a", id: "1" }
    ]);

  const siteHtml = (q: string) => {
    const items = [
      {
        abstract: "某作者 / 某出版社 / 2018-10-18 / NTD450",
        cover_url: "https://img3.doubanio.com/view/subject/m/public/9101.jpg",
        id: 9101,
        title: q,
        url: "https://book.douban.com/subject/9101/"
      },
      {
        abstract: "另一个人 / 另一家出版社 / 2016-1-14 / JPY 1296",
        cover_url: "https://img3.doubanio.com/view/subject/m/public/9102.jpg",
        id: 9102,
        title: q + " : 副标题",
        url: "https://book.douban.com/subject/9102/"
      }
    ];
    return `<html><body><script>window.__DATA__ = ${JSON.stringify({ count: items.length, items })};</script></body></html>`;
  };

  return {
    async text(url) {
      if (url.includes("/j/subject_suggest")) {
        const q = decodeURIComponent((url.split("q=")[1] || "").split("&")[0]);
        hits++;
        if (q.startsWith("台版")) return { status: 200, url, text: "[]" };
        if (hits % 5 === 0) {
          return {
            status: 200,
            url,
            text: JSON.stringify([
              {
                title: q.slice(0, 2),
                url: "https://book.douban.com/subject/9003/",
                pic: "https://img3.doubanio.com/view/subject/s/public/9003.jpg",
                author_name: "不像的人",
                year: "1999",
                type: "b",
                id: "9003"
              }
            ])
          };
        }
        return { status: 200, url, text: suggest(q) };
      }
      if (url.includes("/subject_search")) {
        const q = decodeURIComponent((url.split("search_text=")[1] || "").split("&")[0]);
        return { status: 200, url, text: siteHtml(q) };
      }
      if (url.includes("/isbn/")) {
        return { status: 200, url: "https://book.douban.com/subject/9001/", text: subjectHtml("9001", "按ISBN找到的书") };
      }
      const m = url.match(/subject\/(\d+)/);
      return { status: 200, url, text: m ? subjectHtml(m[1], "假书名") : "" };
    },
    async bytes(url) {
      if (url.includes("broken")) return { status: 200, url, bytes: new Uint8Array(10), contentType: "image/png" };
      if (url.includes("notimage")) return { status: 200, url, bytes: FAKE_PNG, contentType: "text/html" };
      return { status: 200, url, bytes: FAKE_PNG, contentType: "image/png" };
    }
  };
}

/** 撞上豆瓣拦截时给界面与批量用的一句话 */
export function blockMsg(e: BlockedError): string {
  if (e.soft) return "豆瓣限制了搜索频率（" + e.detail + "），过一会儿再试，或者直接把 ISBN 粘进来";
  return "豆瓣拦了一下（" + e.code + "），过一会儿再试";
}

export interface DesktopCoverController {
  rawHttp: () => Http;
  pacedHttp: () => Http;
  batch: CoverBatchRunner;
}

export function createDesktopCoverController(deps: {
  getDb: () => DB;
  getCoverDir: () => string;
  emitProgress: (state: CoverBatchState) => void;
}): DesktopCoverController {
  let fakeInstance: Http | null = null;
  const rawHttp = (): Http => {
    if (process.env.BOOKLIB_FAKE_COVER === "1") {
      if (!fakeInstance) fakeInstance = fakeHttp();
      return fakeInstance;
    }
    return netHttp();
  };
  let pacedInstance: Http | null = null;
  let pacedFakeMode: boolean | null = null;
  const pacedHttp = (): Http => {
    const isFake = process.env.BOOKLIB_FAKE_COVER === "1";
    if (!pacedInstance || pacedFakeMode !== isFake) {
      pacedFakeMode = isFake;
      pacedInstance = createPacedHttp(rawHttp());
    }
    return pacedInstance;
  };
  const batch = createCoverBatchRunner({
    getDb: deps.getDb,
    getCoverDir: deps.getCoverDir,
    getHttp: pacedHttp,
    formatBlocked: blockMsg,
    onProgress: deps.emitProgress
  });
  return { rawHttp, pacedHttp, batch };
}
