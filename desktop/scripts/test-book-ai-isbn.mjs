import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { fillBookAi } = require("../dist-electron/electron/services/bookAiClient.js");
const { parseBookAiReply } = require("../dist-electron/electron/services/bookAiResult.js");
const { stripMangaVolume } = require("../dist-electron/shared/bookAiClues.js");
const { editionReference } = require("../dist-electron/shared/isbn.js");
const { DEFAULT_BOOK_AI_PROMPT } = require("../dist-electron/shared/bookAi.js");
const { openLibraryDb } = require("../dist-electron/electron/db/index.js");
const { createDraftBook, updateBook } = require("../dist-electron/electron/services/editService.js");
const { getBook } = require("../dist-electron/electron/services/bookService.js");

const mangaIsbn = "9787558352263";
const novelIsbn = "9784562034628";
const publisherUrl = "https://www.kadokawa.co.jp/product/322408000810/";
const bibliographyUrl = "https://ashibetaku.kakukaku-sikajika.com/booklist/index.html";
const mangaSource = { url: publisherUrl, title: "氷菓（１６）", text: "漫画 氷菓 第16巻。2024-10-25 KADOKAWA。ISBN 9784041156667。" };
const novelSource = { url: bibliographyUrl, title: "芦辺拓著作リスト",
  text: "グラン・ギニョール城　-森江春策シリーズ(12)-\n原書房。2001-12-04。ISBN 9784562034628。" };
// The manga subject number below belongs to the stub, not to a published Douban record.
const mangaSubject = "900016";
const novelSubject = "37270350";
const novelEditionIsbn = "9787559494733";
const fixtureEndpoint = "http://127.0.0.1:29011/catalog-fixture";
const settings = {
  baseUrl: process.env.OPENAI_BASE_URL || "http://127.0.0.1:25754/v1",
  model: process.env.OPENAI_MODEL || "group/deepseek",
  wiki: false, douban: true, doubanIntervalSeconds: 2, prompt: DEFAULT_BOOK_AI_PROMPT,
  tools: [{ name: "catalog_fixture", url: fixtureEndpoint }]
};
const asSource = (fields, url) => fields.map((field) => ({ field, url }));
const reply = (candidate) => JSON.stringify({ candidates: [candidate] });
const mangaMock = {
  title: "冰菓16", originalTitle: "氷菓（１６）", authors: ["米泽穗信", "TASKOHNA"], mediaType: "漫画",
  seriesName: "冰菓", seriesOriginal: "氷菓", seriesIndex: 16, firstEditionIsbn: "9784041156667",
  sources: asSource(["title", "originalTitle", "authors", "mediaType", "seriesName", "seriesOriginal", "seriesIndex", "firstEditionIsbn"], publisherUrl)
};
const novelMock = {
  title: "大木偶城", originalTitle: "グラン・ギニョール城", authors: ["芦边拓"], mediaType: "小说",
  seriesName: "森江春策系列", seriesIndex: 14, firstEditionIsbn: novelIsbn,
  sources: asSource(["title", "originalTitle", "authors", "mediaType", "seriesName", "seriesIndex", "firstEditionIsbn"], bibliographyUrl)
};
const html = (id, title, isbn, publisher, extra = "") => `<html><head><meta property="og:url" content="https://book.douban.com/subject/${id}/"/><meta property="og:title" content="${title}"/></head><body>
  <div id="info">出版社: ${publisher}<br>ISBN: ${isbn}<br>${extra}</div></body></html>`;

async function runCase(kind, live) {
  const manga = kind === "manga";
  const source = manga ? mangaSource : novelSource;
  const record = manga ? mangaMock : novelMock;
  let editionRequests = 0;
  let final = "";
  const candidates = await fillBookAi(settings, live ? process.env.OPENAI_API_KEY : "", {
    id: kind, title: manga ? "冰菓16" : "大木偶城", author: manga ? "TASKOHNA、米泽穗信" : "芦边拓",
    ...(manga ? { editionIsbn: mangaIsbn } : { firstEditionIsbn: novelIsbn, editionDoubanSubject: novelSubject }),
    categories: []
  }, AbortSignal.timeout(live ? 120_000 : 20_000), async (url, init) => {
    const href = String(url);
    if (href === "https://book.douban.com/isbn/" + mangaIsbn + "/") {
      editionRequests++;
      return new Response(html(mangaSubject, "冰菓（16）", mangaIsbn, "新世纪出版社", "出版年: 2025-12-01<br>册数: 1<br>"));
    }
    if (href === "https://book.douban.com/subject/" + novelSubject + "/") {
      editionRequests++;
      return new Response(html(novelSubject, "大木偶城", novelEditionIsbn, "江苏凤凰文艺出版社", "出版年: 2026-9<br>丛书: 千本樱文库<br>"));
    }
    if (href === fixtureEndpoint) return Response.json([source]);
    assert.equal(href, settings.baseUrl + "/chat/completions");
    const body = JSON.parse(init.body);
    // Replay the reference material through the same fallback used for interfaces without tool calling.
    if (body.tools) return Response.json({}, { status: 400 });
    assert.match(body.messages.at(-1).content, manga ? /氷菓/ : /グラン・ギニョール城/);
    if (live) return fetch(url, init);
    return Response.json({ choices: [{ message: { content: reply(record) } }] });
  }, live ? (event) => { if (event.type === "final") final = event.text; } : undefined).catch((error) => {
    if (live && final) console.error(kind, "model response characters", final.length, "starts with JSON", final.trimStart().startsWith("{"));
    throw error;
  });
  assert.equal(editionRequests, 1);
  return candidates[0];
}

assert.deepEqual(stripMangaVolume("冰菓16", 16), { title: "冰菓", volume: 16 });
assert.deepEqual(stripMangaVolume("氷菓（１６）"), { title: "氷菓", volume: 16 });
assert.equal(stripMangaVolume("1984", 1984).title, "1984");
assert.deepEqual(stripMangaVolume("三体2"), { title: "三体2" });
assert.deepEqual(editionReference("https://book.douban.com/isbn/978-7-5583-5226-3/"), { isbn: mangaIsbn });
assert.deepEqual(editionReference("https://book.douban.com/subject/37270350/"), { doubanSubject: novelSubject });
assert.equal(editionReference("https://book.douban.com.example/subject/37270350/"), undefined);
const noProof = parseBookAiReply(reply(novelMock), new Set([bibliographyUrl]), false,
  new Map([[bibliographyUrl, { ...novelSource, text: "书房丛书编号 14" }]]))[0];
assert.equal(noProof.seriesIndex, undefined);

const live = process.argv.includes("--live-provider");
assert.ok(!live || process.env.OPENAI_API_KEY);
const manga = await runCase("manga", live);
const novel = await runCase("novel", live);
assert.equal(manga.title, "冰菓");
assert.equal(manga.originalTitle, "氷菓");
assert.equal(manga.mediaType, "漫画");
assert.equal(manga.seriesIndex, 16);
assert.equal(manga.edition.isbn, mangaIsbn);
assert.equal(manga.edition.doubanSubject, mangaSubject);
assert.equal(novel.title, "大木偶城");
assert.equal(novel.seriesOriginal, "森江春策シリーズ");
assert.equal(novel.seriesIndex, 12);
assert.equal(novel.edition.doubanSubject, novelSubject);
assert.equal(novel.edition.isbn, novelEditionIsbn);
assert.equal(novel.edition.boxSet, "千本樱文库");

const db = openLibraryDb(":memory:");
try {
  for (const candidate of [manga, novel]) {
    const { title, originalTitle, mediaType, seriesName, seriesOriginal, seriesIndex, edition } = candidate;
    const result = createDraftBook(db, {
      title, originalTitle, mediaType, seriesName, seriesOriginal, seriesIndex,
      editions: [{ ...edition, partCount: 1, isbns: [{ label: "", isbn: edition.isbn }], shelfLocation: "" }]
    });
    assert.ok(result.ok, result.msg);
    const stored = getBook(db, result.book.id);
    assert.equal(stored.seriesIndex, seriesIndex);
    assert.equal(stored.seriesOriginal, seriesOriginal);
    assert.equal(stored.editions[0].doubanSubject, edition.doubanSubject);
  }
  const split = createDraftBook(db, { title: "测试两册套装", editions: [{
    name: "", publisher: "", publishDate: "", boxSet: "两册套装", partCount: 2, shelfLocation: "",
    isbns: [{ label: "", isbn: mangaIsbn }]
  }] });
  assert.ok(split.ok, split.msg);
  assert.equal(split.book.editions[0].partCount, 2);
  assert.deepEqual(split.book.editions[0].isbns, [{ label: "上册", isbn: mangaIsbn }, { label: "下册", isbn: "" }]);
  const changed = updateBook(db, split.book.id, { seriesName: "森林系列", seriesOriginal: "森シリーズ" });
  assert.equal(changed.seriesOriginal, "森シリーズ");
} finally { db.close(); }
console.log((live ? "本机 DeepSeek" : "模型回放") + "验证通过：冰菓 / 16、大木偶城 / 森江春策シリーズ / 12、ISBN 与 Subject 双向识别、分册保存");
