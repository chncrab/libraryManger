import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { checkBookAi, fillBookAi, suggestAuthorAi } = require("../dist-electron/electron/services/bookAiClient.js");
const { lookupTools, BOOK_AI_DOUBAN_GAP } = require("../dist-electron/electron/services/bookAiTools.js");
const { createRequestGate } = require("../dist-electron/electron/services/requestGate.js");
const { parseBookAiReply } = require("../dist-electron/electron/services/bookAiResult.js");
const { openLibraryDb } = require("../dist-electron/electron/db/index.js");
const { getBook } = require("../dist-electron/electron/services/bookService.js");
const { createDraftBook, createBooks } = require("../dist-electron/electron/services/editService.js");
const { DEFAULT_BOOK_AI_PROMPT } = require("../dist-electron/shared/bookAi.js");
const { parseIntervalSeconds } = require("../dist-electron/shared/intervalSeconds.js");

const signal = AbortSignal.timeout(45_000);
const settings = {
  baseUrl: "http://127.0.0.1:25754/v1", model: "group/deepseek", wiki: true, douban: false, doubanIntervalSeconds: 3, tools: [],
  prompt: DEFAULT_BOOK_AI_PROMPT
};
const fixtureUrl = "https://ja.wikipedia.org/wiki/Synthetic_fixture";
const fields = ["authors", "seriesName", "seriesIndex", "publishDate", "categories"];
const result = {
  title: "测试卷", authors: ["测试作者"], seriesName: "测试系列", seriesIndex: 2, inferredVolume: true,
  publishDate: "1901-04", subtitle: "无来源副标题", categories: [
    { group: "地区", name: "日本" }, { group: "地区", name: "中国" }
  ],
  sources: [...fields.map((field) => ({ field, url: fixtureUrl })), { field: "subtitle", url: "https://example.org/fabricated" }]
};
const answer = (content) => Response.json({ choices: [{ message: { role: "assistant", content } }] });
const fixture = () => Response.json({ query: { pages: [{ pageid: 12, fullurl: fixtureUrl, title: "测试卷", extract: "测试作者，1901年4月出版，第二卷" }] } });
const request = { id: "fixture", title: "测试卷", author: "", categories: [] };
let requests = 0;
const network = async (url, init) => {
  if (String(url).includes("wikipedia.org")) return fixture();
  assert.equal(String(url), settings.baseUrl + "/chat/completions");
  const body = JSON.parse(init.body);
  assert.equal(body.model, settings.model);
  requests++;
  if (requests === 1) return Response.json({ choices: [{ message: {
    role: "assistant", content: null, reasoning_content: "synthetic",
    tool_calls: [{ id: "call_test", type: "function", function: { name: "wiki_search", arguments: '{"query":"测试卷","lang":"ja"}' } }]
  } }] });
  assert.equal(body.messages.at(-2).reasoning_content, "synthetic");
  assert.equal(body.messages.at(-1).tool_call_id, "call_test");
  assert.match(body.messages.at(-1).content, /1901/);
  return answer(JSON.stringify({ candidates: [result] }));
};
const traceEvents = [];
const [candidate] = await fillBookAi(settings, "fixture-key", request, signal, network, (event) => traceEvents.push(event));
const metaEvent = traceEvents.find((item) => item.type === "meta");
assert.ok(metaEvent);
assert.equal(metaEvent.model, settings.model);
assert.equal(metaEvent.prompt, settings.prompt);
assert.match(metaEvent.systemMessage, /candidates/);
assert.match(metaEvent.userMessage, /测试卷/);
assert.ok(metaEvent.tools.some((tool) => tool.name === "wiki_search"));
assert.ok(traceEvents.some((item) => item.type === "tool" && item.phase === "call" && item.name === "wiki_search"));
assert.ok(traceEvents.some((item) => item.type === "tool" && item.phase === "result" && item.name === "wiki_search"));
assert.ok(traceEvents.some((item) => item.type === "final"));
assert.equal(candidate.publishDate, "1901-04-01");
assert.equal(candidate.seriesIndex, 2);
assert.equal(candidate.inferredVolume, true);
assert.equal(candidate.subtitle, undefined);
assert.deepEqual(candidate.categories, [{ group: "地区", name: "日本" }]);

const author = { name: "测试作者", originalName: "テスト作家", country: "日本", sampleTitles: ["测试卷"] };
const authorProfile = { originalName: "テスト作家", bio: "用于核验来源的合成作者简介。" };
const authorAnswer = { ...authorProfile, sources: [fixtureUrl, "https://example.org/unverified"] };
const authorResult = await suggestAuthorAi(settings, "fixture-key", author, signal, async (url, init) => {
  if (String(url).includes("wikipedia.org")) return fixture();
  assert.equal(String(url), settings.baseUrl + "/chat/completions");
  const body = JSON.parse(init.body);
  assert.deepEqual(JSON.parse(body.messages[1].content), author);
  assert.deepEqual(body.tools.map((item) => item.function.name), ["wiki_search", "wiki_read"]);
  if (body.messages.at(-1).role === "tool") return answer(JSON.stringify(authorAnswer));
  return Response.json({ choices: [{ message: {
    role: "assistant", content: null,
    tool_calls: [{ id: "author_source", type: "function", function: { name: "wiki_search", arguments: '{"query":"テスト作家","lang":"ja"}' } }]
  } }] });
});
assert.deepEqual(authorResult, { profile: authorProfile, sources: [fixtureUrl] });
await assert.rejects(() => suggestAuthorAi(settings, "fixture-key", author, signal,
  async () => answer(JSON.stringify(authorAnswer))), /没有提供可核对的作者来源/);

const richReply = parseBookAiReply(JSON.stringify({
  candidates: [{
    title: "藏本测试书",
    authors: ["测试作者"],
    mediaType: "小说",
    firstEditionPublisher: "講談社",
    firstEditionIsbn: "978-4-06-275637-2",
    edition: {
      name: "精装版",
      publisher: "新星出版社",
      publishDate: "2024-05",
      isbn: "978-7-5133-5834-7",
      boxSet: "午夜文库"
    },
    categories: [
      { group: "地区", name: "日本" },
      { group: "标签", name: "校园" },
      { group: "标签", name: "青春" }
    ],
    sources: [
      { field: "mediaType", url: fixtureUrl },
      { field: "firstEditionPublisher", url: fixtureUrl },
      { field: "firstEditionIsbn", url: fixtureUrl },
      { field: "edition", url: fixtureUrl },
      { field: "categories", url: fixtureUrl }
    ]
  }]
}), new Set([fixtureUrl]))[0];
assert.equal(richReply.mediaType, "小说");
assert.equal(richReply.firstEditionPublisher, "講談社");
assert.equal(richReply.firstEditionIsbn, "9784062756372");
assert.deepEqual(richReply.edition, {
  name: "精装版",
  publisher: "新星出版社",
  publishDate: "2024-05-01",
  isbn: "9787513358347",
  boxSet: "午夜文库"
});
assert.deepEqual(richReply.categories, [
  { group: "地区", name: "日本" },
  { group: "标签", name: "校园" },
  { group: "标签", name: "青春" }
]);
assert.deepEqual(parseBookAiReply('{"candidates":[{"title":"独立作品"}]}', new Set())[0].authors, []);
assert.throws(() => parseBookAiReply("malformed", new Set()), /格式无效/);
assert.equal(parseBookAiReply(JSON.stringify({ candidates: [{ ...result, publishDate: "1901-02-30" }] }),
  new Set([fixtureUrl]))[0].publishDate, undefined);
assert.equal(parseBookAiReply(JSON.stringify({ candidates: [{ ...result, publishDate: "1901" }] }),
  new Set([fixtureUrl]))[0].publishDate, "1901-01-01");
assert.equal(parseBookAiReply(JSON.stringify({ candidates: [{ ...result, publishDate: "2000-02-29" }] }),
  new Set([fixtureUrl]))[0].publishDate, "2000-02-29");

let fallbackQueries = 0;
const fallback = await fillBookAi(settings, "", request, signal, async (url, init) => {
  if (String(url).includes("wikipedia.org")) { fallbackQueries++; return fixture(); }
  const body = JSON.parse(init.body);
  if (body.tools) return Response.json({}, { status: 400 });
  assert.match(body.messages.at(-1).content, /searchEvidence/);
  return answer(JSON.stringify({ candidates: [result] }));
});
assert.equal(fallbackQueries, 3);
assert.equal(fallback[0].publishDate, "1901-04-01");
await assert.rejects(fillBookAi(settings, "", request, AbortSignal.abort(), async () => assert.fail("canceled fetch")));

let doubanCalls = 0;
let now = Date.now();
const doubanTimes = [];
const gate = createRequestGate({ gapMs: BOOK_AI_DOUBAN_GAP, now: () => now, wait: async (ms) => { now += ms; } });
const doubanHtml = (id, title, isbn = "9787513358347") => `<!doctype html><html><head><meta property="og:url" content="https://book.douban.com/subject/${id}/" /><meta property="og:title" content="${title}" /></head><body><div id="info"><span class="pl">作者</span>: 测试作者<br/><span class="pl">出版社:</span> 新星出版社<br/><span class="pl">出版年:</span> 2024-5<br/><span class="pl">丛书:</span> 午夜文库<br/><span class="pl">ISBN:</span> ${isbn}<br/></div><div id="db-tags-section"><a class="tag" href="/tag/推理">推理</a><a class="tag" href="/tag/校园">校园</a></div></body></html>`;
const simulatedDouban = async (url) => {
  const href = String(url);
  if (href.startsWith("https://book.douban.com/isbn/")) {
    doubanCalls++;
    doubanTimes.push(now);
    if (href.includes("9787513358347")) {
      return new Response("", { status: 302, headers: { location: "https://book.douban.com/subject/123456/" } });
    }
    if (href.includes("9784062756372")) {
      return new Response(doubanHtml("654321", "日文原版书", "9784062756372"), { status: 200 });
    }
    if (href.includes("9780000000002")) {
      return new Response("", { status: 302, headers: { location: "https://sec.douban.com/challenge" } });
    }
    if (href.includes("9780306406157")) {
      return new Response(doubanHtml("777777", "第三本 ISBN"), { status: 200 });
    }
    return new Response("", { status: 429, headers: { "retry-after": "120" } });
  }
  assert.equal(href, "https://book.douban.com/subject/123456/");
  return new Response(doubanHtml("123456", "豆瓣 ISBN 测试书"), { status: 200 });
};
const sharedDouban = (seconds = 3, maxDoubanCalls = 4) => lookupTools({
  wiki: false, douban: true, doubanIntervalSeconds: seconds, tools: []
}, simulatedDouban, { gate, maxDoubanCalls }).tools[0];
assert.equal(parseIntervalSeconds(undefined), 3);
assert.equal(parseIntervalSeconds(2), 2);
assert.equal(parseIntervalSeconds(" 95 "), 95);
assert.equal(parseIntervalSeconds(3600), 3600);
for (const invalid of [1, 3601, "", "1e2", null, true, 90.5, Infinity]) assert.equal(parseIntervalSeconds(invalid), undefined);
const douban = sharedDouban(3, 4);
const hit1 = await douban.run({ isbn: "978-7-5133-5834-7" }, signal);
assert.equal(hit1.length, 1);
assert.equal(hit1[0].url, "https://book.douban.com/subject/123456/");
assert.match(hit1[0].text, /新星出版社/);
assert.match(hit1[0].text, /午夜文库/);
assert.match(hit1[0].text, /推理/);
assert.equal(JSON.parse(hit1[0].text).doubanSubject, "123456");
const hit1Cached = await douban.run({ isbn: "9787513358347" }, signal);
assert.equal(hit1Cached.length, 1);
assert.equal(doubanCalls, 1);
const hit2 = await sharedDouban(5, 4).run({ isbn: "9784062756372" }, signal);
assert.equal(hit2[0].url, "https://book.douban.com/subject/654321/");
assert.match((await sharedDouban(3, 4).run({ isbn: "9780000000002" }, signal)).error, /限制访问/);
assert.match((await douban.run({ isbn: "9780306406157" }, signal)).error, /冷却/);
assert.equal(doubanCalls, 3);
assert.equal(doubanTimes[1] - doubanTimes[0], 5_000);
assert.equal(doubanTimes[2] - doubanTimes[1], 3_000);

const isolatedGate = createRequestGate({ gapMs: 0 });
const [multiDouban] = lookupTools({ wiki: false, douban: true, doubanIntervalSeconds: 2, tools: [] }, async (url) =>
  new Response(doubanHtml(String(url).includes("111") ? "90" : String(url).includes("222") ? "91" : "92", "多次查询测试",
    new URL(url).pathname.split("/")[2]), { status: 200 }),
  { gate: isolatedGate, maxDoubanCalls: 2 }).tools;
assert.equal((await multiDouban.run({ isbn: "9787111111115" }, signal)).length, 1);
assert.equal((await multiDouban.run({ isbn: "9787222222229" }, signal)).length, 1);
assert.match((await multiDouban.run({ isbn: "9787559670557" }, signal)).error, /次数/);

const existing = { title: "测试卷一", seriesIndex: 1 };
const resultWithTitle = (title, seriesIndex) => ({ ...result, title, seriesIndex,
  sources: [...result.sources, { field: "title", url: fixtureUrl }] });
const seriesRequest = { ...request, series: { originalName: "合成系列", members: [existing] } };
const seriesFill = await fillBookAi(settings, "", seriesRequest, signal, async (url, init) => {
  if (String(url).includes("wikipedia.org")) return fixture();
  const body = JSON.parse(init.body);
  if (body.tools) return answer('{"candidates":[]}');
  return answer(JSON.stringify({ candidates: [resultWithTitle("已有卷另一译名", 1), resultWithTitle("缺卷", 2),
    resultWithTitle("重复缺卷", 2), { ...result, title: "无题名依据", seriesIndex: 10 }] }));
});
assert.deepEqual(seriesFill.map(({ title, seriesIndex }) => [title, seriesIndex]), [["缺卷", 2]]);

const multiSeriesEvents = [];
const multiIsbnA = "9784041026120";
const multiIsbnB = "9784041026137";
let multiStep = 0;
const multiSeriesFill = await fillBookAi(
  { ...settings, wiki: false, douban: true, doubanIntervalSeconds: 2 },
  "",
  { ...seriesRequest, editionIsbns: [multiIsbnA, multiIsbnB] },
  signal,
  async (url, init) => {
    const href = String(url);
    if (href.includes("book.douban.com/isbn/")) {
      const id = href.includes(multiIsbnA) ? "88001" : "88002";
      const title = href.includes(multiIsbnA) ? "译名二卷" : "译名三卷";
      return new Response(doubanHtml(id, title, href.includes(multiIsbnA) ? multiIsbnA : multiIsbnB), { status: 200 });
    }
    const body = JSON.parse(init.body);
    multiStep++;
    if (multiStep === 1) {
      assert.deepEqual(JSON.parse(body.messages.at(-1).content).editionIsbns, [multiIsbnA, multiIsbnB]);
      return Response.json({ choices: [{ message: { role: "assistant", tool_calls: [
        { id: "db-1", type: "function", function: { name: "douban_isbn_lookup", arguments: JSON.stringify({ isbn: multiIsbnA }) } },
        { id: "db-2", type: "function", function: { name: "douban_isbn_lookup", arguments: JSON.stringify({ isbn: multiIsbnB }) } }
      ] } }] });
    }
    return answer(JSON.stringify({ candidates: [
      { title: "译名二卷", authors: ["测试作者"], seriesIndex: 2, edition: { isbn: multiIsbnA, publisher: "新星出版社" },
        sources: [{ field: "title", url: "https://book.douban.com/subject/88001/" }, { field: "edition", url: "https://book.douban.com/subject/88001/" }] },
      { title: "译名三卷", authors: ["测试作者"], seriesIndex: 3, edition: { isbn: multiIsbnB, publisher: "新星出版社" },
        sources: [{ field: "title", url: "https://book.douban.com/subject/88002/" }, { field: "edition", url: "https://book.douban.com/subject/88002/" }] }
    ] }));
  },
  (event) => multiSeriesEvents.push(event)
);
assert.deepEqual(multiSeriesFill.map((item) => [item.title, item.edition?.isbn]), [["译名二卷", multiIsbnA], ["译名三卷", multiIsbnB]]);
assert.equal(multiSeriesEvents.some((e) => e.type === "tool" && e.error && e.error.includes("次数")), false);

let boundedSearchCalls = 0;
const bounded = await fillBookAi(settings, "", seriesRequest, signal, async (url, init) => {
  if (String(url).includes("wikipedia.org")) { boundedSearchCalls++; return fixture(); }
  const body = JSON.parse(init.body);
  if (!body.tools) {
    assert.match(body.messages.at(-1).content, /Synthetic_fixture/);
    return answer(JSON.stringify({ candidates: [resultWithTitle("预算结束后的缺卷", 3)] }));
  }
  const calls = body.messages.some(({ role }) => role === "tool") ? 12 : 1;
  return Response.json({ choices: [{ message: { role: "assistant", tool_calls: Array.from({ length: calls }, (_, index) => ({
    id: "budget-" + index, type: "function", function: { name: "wiki_search", arguments: '{"query":"测试卷","lang":"ja"}' }
  })) } }] });
});
assert.equal(boundedSearchCalls, 1);
assert.equal(bounded[0].seriesIndex, 3);

let formatted = false;
const repaired = await fillBookAi(settings, "", seriesRequest, signal, async (url, init) => {
  if (String(url).includes("wikipedia.org")) return fixture();
  const body = JSON.parse(init.body);
  if (body.tools) return answer('{"candidates":[]}');
  const instruction = JSON.parse(body.messages.at(-1).content);
  if (!instruction.previousReply) return answer('{"candidates":[}');
  formatted = true;
  assert.match(instruction.searchEvidence[0].url, /Synthetic_fixture/);
  return answer(JSON.stringify({ candidates: [resultWithTitle("修正格式后的缺卷", 4)] }));
});
assert.ok(formatted);
assert.equal(repaired[0].seriesIndex, 4);

const output = [];
const streamText = '{"candidates":[{"title":"流式书目"}]}';
const encoder = new TextEncoder();
const event = (delta) => "data: " + JSON.stringify({ choices: [{ index: 0, delta }] }) + "\r\n\r\n";
const streamBytes = encoder.encode(event({ reasoning_content: "不可显示" }) +
  event({ content: streamText.slice(0, -5) }) + event({ content: streamText.slice(-5) }) + "data: [DONE]\n\n");
const streamed = await fillBookAi({ ...settings, wiki: false }, "", request, signal, async (_url, init) => {
  assert.equal(JSON.parse(init.body).stream, true);
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < streamBytes.length; i += 7) controller.enqueue(streamBytes.subarray(i, i + 7));
      controller.close();
    }
  }), { headers: { "content-type": "text/event-stream" } });
}, (change) => output.push(change));
assert.equal(streamed[0].title, "流式书目");
assert.equal(output.filter(({ type }) => type === "text").map(({ text }) => text).join(""), streamText);
assert.deepEqual(output.at(-1), { type: "final", text: streamText });

const db = openLibraryDb(":memory:");
try {
  const created = createDraftBook(db, {
    title: "合成书目", publishDate: "1901-04", newCategories: [{ group: "题材", name: "合成题材" }]
  });
  assert.equal(created.ok, true, created.msg);
  assert.equal(created.book.publishDate, "1901-04");
  const parent = db.prepare("SELECT parent_id FROM categories WHERE name = ?").get("合成题材");
  assert.equal(parent.parent_id, db.prepare("SELECT id FROM categories WHERE name = ?").get("题材").id);
  const failed = createDraftBook(db, { title: "失败事务", newCategories: [
    { group: "题材", name: "必须回退" }, { group: "无效", name: "无效" }
  ] });
  assert.equal(failed.ok, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM categories WHERE name = '必须回退'").get().n, 0);
  const seriesId = Number(db.prepare("INSERT INTO series (name, media_type) VALUES (?, ?)").run("合成系列", "漫画").lastInsertRowid);
  assert.ok(createDraftBook(db, { seriesId, title: "原有首卷", seriesIndex: 1, authors: ["原有作者"] }).ok);
  const batch = { mode: "series-complete", seriesId, volumes: [
    { title: "原有首卷译名", seriesIndex: 1 }, {
      title: "合成二卷", seriesIndex: 2, publishDate: "1932-08",
      firstEditionPublisher: "講談社",
      firstEditionIsbn: { isbn: "9784062755511" },
      editions: [{
        name: "中文版", publishDate: "2024-05-01", publisher: "新星出版社",
        partCount: 1, isbns: [{ label: "", isbn: "9787513358347" }], boxSet: "系列套装", shelfLocation: ""
      }]
    },
    { title: "合成二卷重复", seriesIndex: 2 }
  ] };
  const completed = createBooks(db, batch);
  assert.ok(completed.ok, completed.msg);
  assert.equal(completed.skipped, 2);
  assert.equal(completed.ids.length, 1);
  assert.deepEqual(createBooks(db, batch), { ok: true, ids: [], skipped: 3 });
  assert.deepEqual(db.prepare("SELECT title, media_type, publish_date FROM books WHERE series_id = ? AND series_index = 2").get(seriesId),
    { title: "合成二卷", media_type: "漫画", publish_date: "1932-08" });
  const createdSeriesBook = getBook(db, completed.ids[0]);
  assert.equal(createdSeriesBook?.firstEditionPublisher, "講談社");
  assert.equal(createdSeriesBook?.firstEditionIsbn?.isbn, "9784062755511");
  assert.equal(createdSeriesBook?.editions?.[0]?.publisher, "新星出版社");
  assert.equal(createdSeriesBook?.editions?.[0]?.boxSet, "系列套装");
  assert.equal(createdSeriesBook?.editions?.[0]?.isbns?.[0]?.isbn, "9787513358347");
  assert.equal(createBooks(db, { mode: "series-complete", seriesId,
    volumes: [{ title: "先写后回滚", seriesIndex: 4 }, { title: "" }] }).ok, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM books WHERE title = '先写后回滚'").get().n, 0);
} finally { db.close(); }
console.log("AI metadata and series: sources, fallback, cancellation, one-minute throttling, single series lookup, duplicate detection and transactions passed");

if (process.argv.includes("--live-provider")) {
  assert.ok(process.env.OPENAI_BASE_URL && process.env.OPENAI_API_KEY);
  const live = { ...settings, baseUrl: process.env.OPENAI_BASE_URL, model: process.env.OPENAI_MODEL || settings.model };
  const result = await checkBookAi(live, process.env.OPENAI_API_KEY, AbortSignal.timeout(90_000));
  assert.equal(result.tools, true);
  console.log("Local DeepSeek: completion and structured tool-calling round trip passed");
}
