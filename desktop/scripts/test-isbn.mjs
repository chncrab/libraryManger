import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { openLibraryDb } = require("../dist-electron/electron/db/index.js");
const { getBook, listBooks } = require("../dist-electron/electron/services/bookService.js");
const { copyBook, updateBook } = require("../dist-electron/electron/services/editService.js");
const { isbnMatches } = require("../dist-electron/electron/services/isbnStorage.js");
const { lookupIsbn } = require("../dist-electron/electron/services/isbnLookup.js");
const { normalizeIsbn, classifyIsbnLanguage } = require("../dist-electron/shared/isbnCore.js");
const { normalizeDoubanSubject } = require("../dist-electron/shared/isbn.js");

for (const [input, expected] of [
  ["ISBN-10: 0-8044-2957-X", "9780804429573"],
  ["ＩＳＢＮ：９７８－７－５３２１－５３１７－６", "9787532153176"],
  ["9787532153177", null], ["ISBN:", null], ["1234567890128", null], ["  ", ""]
]) assert.equal(normalizeIsbn(input), expected, input);
assert.equal(classifyIsbnLanguage("zh-Hant-TW"), "traditional");
assert.equal(classifyIsbnLanguage("zh-Hans-CN"), "simplified");
assert.equal(classifyIsbnLanguage("chi"), "unknown");

const db = openLibraryDb(":memory:");
try {
  db.exec(`INSERT INTO books (id,title,publish_date,created_at,updated_at)
    VALUES ('a','合成书甲','2008-05-07','now','now'), ('b','合成书乙','','now','now')`);
  const existing = getBook(db, "a");
  assert.equal(existing.firstEditionIsbn, null);
  assert.equal(existing.currentEditionIsbn, null);
  const evidence = { language: "zh-Hans", publisher: "合成出版", title: "合成书甲", edition: "初版",
    date: "2015", translator: "", format: "平装", sources: ["https://example.com/edition"] };
  const first = { isbn: "4062836637" };
  const current = { isbn: "9787532153176", evidence };
  const saved = updateBook(db, "a", { firstEditionIsbn: first, currentEditionIsbn: current });
  assert.equal(saved.firstEditionIsbn.isbn, "9784062836630");
  assert.equal(saved.publishDate, existing.publishDate);
  assert.deepEqual(listBooks(db, {}).rows.find(row => row.id === "a").currentEditionIsbn, current);
  assert.throws(() => updateBook(db, "a", { firstEditionIsbn: null, currentEditionIsbn: { isbn: "9787532153177" } }), /ISBN/);
  assert.equal(getBook(db, "a").firstEditionIsbn.isbn, "9784062836630");
  assert.equal(isbnMatches(db, ["978-7-5321-5317-6"], "b")[0].id, "a");
  assert.deepEqual(isbnMatches(db, ["9787532153176"], "a"), []);
  assert.deepEqual(copyBook(db, "a").currentEditionIsbn, current);
  assert.equal(updateBook(db, "a", { currentEditionIsbn: null }).currentEditionIsbn, null);
  assert.equal(getBook(db, "a").firstEditionIsbn.isbn, "9784062836630");

  assert.equal(normalizeDoubanSubject("37154973"), "37154973");
  assert.equal(normalizeDoubanSubject("https://book.douban.com/subject/37154973/"), "37154973");
  assert.equal(normalizeDoubanSubject("invalid-subject"), null);

  // Migration v24/v25: firstEditionPublisher + book_editions multi-copy & douban_subject & A1 single-edition cover bind
  db.prepare("UPDATE books SET cover_file = '作者-合成书乙.jpg' WHERE id = 'b'").run();
  const singleCoverBound = updateBook(db, "b", {
    editions: [{
      name: "简体版",
      publishDate: "2024-01",
      publisher: "新星出版社",
      partCount: 1,
      isbns: [{ label: "", isbn: "9787513306775" }],
      boxSet: "",
      shelfLocation: "",
      doubanSubject: "https://book.douban.com/subject/36999999/"
    }]
  });
  assert.equal(singleCoverBound.editions[0].cover, "作者-合成书乙.jpg");
  assert.equal(singleCoverBound.editions[0].doubanSubject, "36999999");
  assert.equal(singleCoverBound.defaultEditionId, singleCoverBound.editions[0].id);
  const singleReSaved = updateBook(db, "b", {
    editions: [{
      ...singleCoverBound.editions[0],
      cover: "spoofed-should-be-ignored.jpg"
    }]
  });
  assert.equal(singleReSaved.editions[0].cover, "作者-合成书乙.jpg");
  assert.throws(() => updateBook(db, "b", {
    editions: [{ ...singleCoverBound.editions[0], doubanSubject: "not-a-subject" }]
  }), /Subject/);

  const edSingle = {
    name: "",
    publishDate: "2012-05-01",
    publisher: "新星出版社",
    partCount: 1,
    isbns: [{ label: "", isbn: "978-7-5133-0677-5" }],
    boxSet: "",
    shelfLocation: "",
    doubanSubject: "1234567"
  };
  const edMulti = {
    name: "珍藏版",
    publishDate: "2022-08",
    publisher: "新星出版社",
    partCount: 2,
    isbns: [
      { label: "上册", isbn: "9787513348379" },
      { label: "下册", isbn: "9787559670557" }
    ],
    boxSet: "测试套装",
    shelfLocation: "",
    doubanSubject: "1234567"
  };
  const edNoIsbn = {
    name: "",
    publishDate: "1987",
    publisher: "林白出版社",
    partCount: 1,
    isbns: [{ label: "", isbn: "" }],
    boxSet: "",
    shelfLocation: "",
    doubanSubject: "1234567"
  };
  const withEditions = updateBook(db, "a", {
    firstEditionPublisher: "講談社",
    editions: [edSingle, edMulti, edNoIsbn]
  });
  assert.equal(withEditions.firstEditionPublisher, "講談社");
  assert.equal(withEditions.editions.length, 3);
  assert.equal(withEditions.editions[0].isbns[0].isbn, "9787513306775");
  assert.equal(withEditions.editions[1].name, "珍藏版");
  assert.equal(withEditions.editions[1].partCount, 2);
  assert.deepEqual(withEditions.editions[1].isbns, [
    { label: "上册", isbn: "9787513348379" },
    { label: "下册", isbn: "9787559670557" }
  ]);
  assert.equal(withEditions.editions[1].boxSet, "测试套装");
  assert.equal(withEditions.editions[2].isbns[0].isbn, "");
  assert.equal(withEditions.currentEditionIsbn?.isbn, "9787513306775");
  assert.equal(listBooks(db, {}).rows.find(row => row.id === "a").editions.length, 3);
  assert.equal(isbnMatches(db, ["9787559670557"], "b")[0].id, "a");
  assert.deepEqual(isbnMatches(db, ["9787559670557"], "a"), []);
  const copied = copyBook(db, "a");
  assert.equal(copied.firstEditionPublisher, "講談社");
  assert.equal(copied.editions.length, 3);
  assert.equal(copied.editions[1].doubanSubject, "1234567");
  assert.notEqual(copied.editions[0].id, withEditions.editions[0].id);
  assert.throws(() => updateBook(db, "a", {
    editions: [{ ...edSingle, isbns: [{ label: "", isbn: "9787513306770" }] }]
  }), /ISBN/);
} finally {
  db.close();
}

const calls = [];
const entries = new Map();
const cache = {
  read: (_scope, key) => entries.get(key),
  write: (_scope, key, value) => entries.set(key, value)
};
const query = { title: "Test work", originalTitle: "テスト", authors: ["Test author"], volume: null, country: "日本" };
const options = new AbortController();
const fetcher = async url => {
  calls.push(url.hostname);
  if (url.pathname === "/search.json") {
    return Response.json({ docs: [{ key: "/works/OL123W", title: query.title }] });
  }
  if (url.pathname === "/works/OL123W/editions.json") {
    return Response.json({ entries: [
      { key: "/books/OL123M", title: "Test work", isbn_13: ["9787532153176"], languages: [{ key: "/languages/zh-Hans" }] }
    ] });
  }
  if (url.hostname === "ndlsearch.ndl.go.jp") {
    assert.equal(url.searchParams.get("title"), query.originalTitle);
    assert.equal(url.searchParams.has("mediatype"), false);
    assert.equal(url.searchParams.has("creator"), false);
    return new Response("<rss />");
  }
  throw new Error("Unexpected lookup host");
};
const result = await lookupIsbn(query, cache, options.signal, undefined, fetcher);
assert.equal(result.editions[0].isbn, "9787532153176");
assert.equal(result.ndlXml, "<rss />");
assert.deepEqual(calls, ["openlibrary.org", "openlibrary.org", "ndlsearch.ndl.go.jp"]);
assert.deepEqual(await lookupIsbn(query, cache, options.signal, undefined, fetcher), result);
assert.equal(calls.length, 3);
const throttled = await lookupIsbn({ title: "Another book" }, cache, options.signal, undefined,
  async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } }));
assert.match(throttled.notices.join(""), /限制查询/);
const paused = await lookupIsbn({ title: "Another book" }, cache, options.signal, undefined, () => {
  throw new Error("A paused provider must not be contacted");
});
assert.match(paused.notices.join(""), /限制查询/);
options.abort();
await assert.rejects(lookupIsbn(query, cache, options.signal, undefined, fetcher), { name: "AbortError" });
console.log("ISBN 校验、两个字段独立保存、跨书目核对、复制、缓存及限流通过");
