import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const origin = process.env.BOOKLIB_TEST_URL || "http://127.0.0.1:18081";
const owner = process.env.BOOKLIB_USERNAME || "booklib";
const password = process.env.BOOKLIB_PASSWORD;
assert.ok(password, "BOOKLIB_PASSWORD must be the synthetic instance's test secret");
const readerPassword = "Synthetic-reader-82";
const api = "/api/v1";
const id = "demo-winter";
let cookie;

async function request(route, { method = "GET", data, token, status = 200 } = {}) {
  const response = await fetch(origin + route, {
    method, signal: AbortSignal.timeout(8_000),
    headers: { origin, ...(data === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: "Bearer " + token } : {}), ...(cookie ? { cookie } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const value = await response.json();
  assert.equal(response.status, status, `${route}: ${value.error || ""}`);
  return { value, response };
}

const get = async (route, token) => (await request(route, { token })).value;
const send = async (route, data, options = {}) => (await request(route, { method: "POST", data, ...options })).value;
const login = (username, secret = readerPassword) => send(api + "/session", { username, password: secret });
const command = async (token, name, args, status = 200) => {
  const result = await send(api + "/commands", { name, args, key: randomUUID() }, { token, status });
  return result.value;
};

if (process.argv.includes("--after-recreate")) {
  assert.equal((await get("/web/setup")).setup, null);
  const member = await login("reader-a");
  assert.equal(member.profile.nickname, "同名读者");
  assert.match(member.profile.avatar, /^data:image\/png;base64,/);
  assert.equal(member.appearance.buttonStyle, "ghost");
  assert.equal((await get(api + "/books/" + id, member.token)).book.readDate, "2026-02-03");
  assert.equal((await get(api + "/books/" + id, member.token)).book.firstEditionIsbn.isbn, "9784062836630");
  assert.equal((await get(api + "/books/" + id, member.token)).book.currentEditionIsbn.isbn, "9787532153176");
  const history = await command(member.token, "read:history", [id]);
  assert.equal(history.length, 2);
  assert.equal(history[0].note, "仅本账号的重读随记");
  assert.equal((await command(member.token, "authors:works", ["林舟"])).wishes[0].title, "合成想读作品");
  const author = (await command(member.token, "authors:list", [id])).find((row) => row.name === "林舟");
  const authorPage = await command(member.token, "authors:profile", [author.id]);
  assert.equal(authorPage.bio, "合成作者简介");
  assert.equal(authorPage.favorite, true);
  assert.match(authorPage.avatar, /^author-\d+-[a-f0-9]{24}\.png$/);
  assert.equal((await command(member.token, "books:get", ["demo-spring"])).wishDay, "2026-02-07");
  assert.ok((await get(api + "/skins", member.token)).packs.some((pack) => pack.id === "smoke-skin"));
  assert.equal((await login(owner, password)).profile.nickname, "合成管理员");
  assert.deepEqual(await command((await login(owner, password)).token, "backup:getConfig", []), { enabled: false, keep: 15 });
  console.log("共享书库、账号资料、权限与皮肤在容器重建后均保留");
} else {
  const { setup } = await get("/web/setup");
  assert.equal(setup.books, 3);
  await send(api + "/session", { username: owner, password }, { status: 428 });
  await send("/web/setup/preview", { current: password + "-wrong" }, { status: 403 });
  assert.match((await send("/web/setup/preview", { current: password })).cover, /^data:image\/png;base64,/);
  const form = { current: password, username: owner, nickname: "合成管理员", password, library: "共享测试库", layout: "table" };
  await send("/web/setup", { ...form, current: password + "-wrong" }, { status: 403 });
  await send("/web/setup", form);
  await send("/web/setup", form, { status: 409 });
  const web = await request("/web/session", { method: "POST", data: { username: owner, password } });
  cookie = web.response.headers.get("set-cookie").split(";", 1)[0];
  for (const username of ["reader-a", "reader-b", "viewer"]) {
    await send("/web/accounts", { username, nickname: "同名读者", password: readerPassword }, { status: 201 });
  }
  const { accounts } = await get("/web/accounts");
  const viewer = accounts.find(({ username }) => username === "viewer");
  const roles = ({ role, enabled, grants }) => ({ role, enabled, grants });
  const permissions = { ...roles(viewer), grants: { ...viewer.grants, reading: false, addBooks: true, metadata: true } };
  await request("/web/accounts/" + viewer.id, { method: "PATCH", data: { permissions, expected: roles(viewer) } });

  const admin = await login(owner, password);
  const a = await login("reader-a");
  const sameAccount = await login("reader-a");
  const b = await login("reader-b");
  const view = await login("viewer");
  await command(view.token, "settings:set", ["review_front", "0"], 403);
  await command(view.token, "reviews:stripFront", [], 403);
  await command(view.token, "cats:create", ["越权分类", null], 403);
  await command(view.token, "fields:create", [{}], 403);
  await command(view.token, "covers:batchStart", [true], 403);
  await command(view.token, "backup:setConfig", [{ enabled: false }], 403);
  assert.deepEqual(await command(admin.token, "backup:setConfig", [{ enabled: false, keep: 15 }]), { enabled: false, keep: 15 });
  assert.equal(a.library.name, admin.library.name);
  assert.equal(a.library.layout, "table");
  assert.notEqual(a.library.id, b.library.id);
  assert.equal(a.profile.nickname, b.profile.nickname);
  assert.equal((await get(api + "/books/" + id, admin.token)).book.readDate, "2026-01-02");
  assert.equal((await get(api + "/books/" + id, a.token)).book.readDate, "");
  assert.deepEqual(await get(api + "/timeline", b.token), []);
  assert.equal((await get(api + "/books?q=" + encodeURIComponent("林舟"), a.token)).total, 2);
  await command(a.token, "books:update", [id, { isRead: true, readStart: "2026-02-01", readDate: "2026-02-02" }]);
  const eventsA = await get(api + "/events", a.token);
  const eventsTwin = await get(api + "/events", sameAccount.token);
  assert.equal(eventsTwin.instance, a.instance);
  assert.ok(eventsTwin.generation > sameAccount.generation);
  assert.equal(eventsTwin.catalogGeneration, sameAccount.catalogGeneration);
  assert.equal(eventsTwin.generation, eventsA.generation);
  await command(b.token, "books:update", [id, { isRead: true, readDate: "2026-03-05" }]);
  const afterB = await get(api + "/events", a.token);
  assert.equal(afterB.generation, eventsA.generation);
  assert.equal(afterB.catalogGeneration, eventsA.catalogGeneration);
  const current = (await command(sameAccount.token, "books:get", [id])).book;
  const bookVersion = createHash("sha256").update(JSON.stringify(current)).digest("base64url");
  const operation = { name: "books:update", args: [id, { rating: 8.1 }], bookVersion, key: randomUUID() };
  const first = await send(api + "/commands", operation, { token: a.token });
  const replayed = await send(api + "/commands", operation, { token: sameAccount.token });
  assert.deepEqual(replayed.value, first.value);
  assert.equal((await get(api + "/events", a.token)).generation, eventsA.generation + 1);
  await send(api + "/commands", { ...operation, key: randomUUID(), args: [id, { rating: 3 }] }, { token: sameAccount.token, status: 409 });
  assert.equal((await get(api + "/books/" + id, a.token)).book.rating, 8.1);
  assert.notEqual((await get(api + "/books/" + id, b.token)).book.rating, 8.1);
  assert.equal((await get(api + "/timeline", a.token))[0].end, "2026-02-02");
  assert.equal((await get(api + "/timeline", b.token))[0].end, "2026-03-05");
  assert.equal((await get(api + "/timeline", admin.token))[0].end, "2026-01-02");
  await command(a.token, "books:update", [id, { title: "越权编辑", readDate: "2024-01-01" }], 403);
  await command(a.token, "books:delete", [id], 403);
  await command(a.token, "backup:now", [], 403);
  await command(view.token, "books:setRead", [id, true], 403);
  const state = await get(api + "/reading", a.token);
  const compact = await get(api + "/reading?ifStamp=" + state.stamp, a.token);
  assert.deepEqual(compact, { unchanged: true, stamp: state.stamp, generation: state.generation });
  assert.ok(Array.isArray((await get(api + "/reading?ifStamp=" + state.stamp, b.token)).records));
  const aiDraft = { title: "同步目录变更测试", mediaType: "小说", publishDate: "1920-06",
    newCategories: [{ group: "题材", name: "AI 合成题材" }] };
  await command(view.token, "books:createDraft", [aiDraft], 403);
  const changedCatalog = await command(admin.token, "books:createDraft", [aiDraft]);
  assert.ok(changedCatalog.ok);
  assert.equal(changedCatalog.book.publishDate, "1920-06");
  assert.ok(changedCatalog.book.categories.includes("AI 合成题材"));
  assert.ok((await get(api + "/events", sameAccount.token)).catalogGeneration > afterB.catalogGeneration);
  const afterChange = await get(api + "/reading?ifStamp=" + state.stamp, a.token);
  assert.ok(afterChange.bookIds.includes(changedCatalog.book.id));
  assert.notEqual(state.stamp, afterChange.stamp);
  await send(api + "/reading", { expected: state.revision, expectedStamp: state.stamp, records: [] }, { token: a.token, status: 409 });
  await command(admin.token, "books:delete", [changedCatalog.book.id]);
  await command(a.token, "books:trash", [], 403);
  const removed = (await command(admin.token, "books:trash", [])).find(row => row.id === changedCatalog.book.id);
  assert.ok(removed);
  await command(admin.token, "books:replay", [false]);
  assert.ok((await command(admin.token, "books:get", [removed.id])).book);
  await command(admin.token, "books:replay", [true]);
  const discarded = (await command(admin.token, "books:trash", [])).find(row => row.id === removed.id);
  await command(a.token, "books:purge", [discarded.id, discarded.time], 403);
  assert.equal(await command(admin.token, "books:purge", [discarded.id, discarded.time]), true);
  const copies = [];
  for (const number of [1, 2]) {
    const result = await command(admin.token, "books:copyMany", [[id]]);
    assert.equal(result.length, 1);
    assert.equal(result[0].title, current.title + "副本" + number);
    assert.deepEqual(result[0].authors, current.authors);
    assert.deepEqual(result[0].categories, current.categories);
    copies.push(result[0].id);
  }
  for (const copy of copies) {
    await command(admin.token, "books:delete", [copy]);
    const item = (await command(admin.token, "books:trash", [])).find(row => row.id === copy);
    await command(admin.token, "books:purge", [copy, item.time]);
  }
  const changes = await command(a.token, "books:activity", []);
  assert.equal(changes[0].action, "修改评分");
  assert.ok(changes.every(row => row.books.every(book => book.id === id)));
  await command(sameAccount.token, "books:replay", [false,changes[0].seq]);
  assert.equal((await command(a.token, "books:get", [id])).book.rating, null);
  assert.equal((await command(b.token, "books:get", [id])).book.readDate,"2026-03-05");
  await command(a.token, "books:replay", [true]);
  assert.equal((await command(a.token, "books:get", [id])).book.rating, 8.1);
  const firstVolume = await command(admin.token, "books:createDraft", [{
    title: "合成首卷", seriesName: "合成批量系列", seriesIndex: 1
  }]);
  const seriesId = firstVolume.book.seriesId;
  assert.ok(seriesId);
  const batchInput = { mode: "series-complete", seriesId, volumes: [
    { title: "已有首卷译名", seriesIndex: 1 },
    { title: "合成二卷", seriesIndex: 2, publishDate: "1920-06" },
    { title: "合成三卷", seriesIndex: 3 }
  ] };
  await command(a.token, "books:create", [batchInput], 403);
  const batch = await command(view.token, "books:create", [batchInput]);
  assert.equal(batch.ok, true, batch.msg);
  assert.equal(batch.ids.length, 2);
  assert.equal(batch.skipped, 1);
  const sameBatch = await command(view.token, "books:create", [batchInput]);
  assert.deepEqual(sameBatch, { ok: true, ids: [], skipped: 3 });
  const volumes = await command(admin.token, "series:books", [seriesId]);
  assert.deepEqual(volumes.map(({ seriesIndex }) => seriesIndex), [1, 2, 3]);
  assert.equal(volumes[1].publishDate, "1920-06");
  for (const id of [firstVolume.book.id, ...batch.ids]) await command(admin.token, "books:delete", [id]);
  const next = state.records.map((record) => ({ ...record, readDate: "2026-02-03" }));
  await send(api + "/reading", { expected: state.revision, records: next }, { token: a.token });
  await send(api + "/reading", { expected: state.revision, records: [] }, { token: a.token, status: 409 });
  assert.equal((await get(api + "/books/" + id, b.token)).book.readDate, "2026-03-05");

  await command(view.token, "read:startEntry", [id, "2026-02-03"], 403);
  await command(view.token, "read:saveWish", ["demo-spring", "2026-02-07"], 403);
  assert.ok((await command(a.token, "read:saveWish", ["demo-spring", "2026-02-07"])).ok);
  assert.equal((await command(sameAccount.token, "books:get", ["demo-spring"])).wishDay, "2026-02-07");
  assert.equal((await command(b.token, "books:get", ["demo-spring"])).wishDay, null);
  await command(view.token, "books:update", ["demo-spring", { wishDay: "2026-02-08" }], 403);
  assert.equal((await command(a.token, "books:update", ["demo-spring", { wishDay: "2026-02-08" }])).wishDay, "2026-02-08");
  const catalog = await command(sameAccount.token, "books:list", [{ sorts: [{ key: "wishDate", dir: -1 }], limit: 20 }]);
  assert.equal(catalog.rows.find((book) => book.id === "demo-spring").wishDay, "2026-02-08");
  assert.equal((await command(b.token, "books:list", [{ limit: 20 }])).rows.find((book) => book.id === "demo-spring").wishDay, null);
  const wanted = { quickFacets: [{ kind: "read", value: "wish" }] };
  assert.ok((await command(a.token, "books:list", [wanted])).rows.some(book => book.id === "demo-spring"));
  assert.ok(!(await command(b.token, "books:list", [wanted])).rows.some(book => book.id === "demo-spring"));
  assert.equal((await command(a.token, "books:facets", ["", wanted, "book"])).quickCounts["read:wish"], 1);
  assert.equal((await command(b.token, "books:facets", ["", wanted, "book"])).quickCounts["read:wish"], 0);
  await command(a.token, "books:update", ["demo-spring", { wishDay: "2026-02-07" }]);
  assert.equal((await command(a.token, "authors:works", ["林舟"])).books.find((book) => book.id === "demo-spring").wishDay, "2026-02-07");
  await command(view.token, "authors:saveWish", ["林舟", { title: "无权添加", publication: "" }], 403);
  const previousHistory = await command(a.token, "read:history", [id]);
  assert.equal(previousHistory.length, 1);
  const started = await command(a.token, "read:startEntry", [id, "2026-02-03"]);
  assert.ok(started.ok, started.msg);
  const currentRead = started.value[0];
  assert.equal(started.value[1].id, previousHistory[0].id);
  const readingEdit = { ...currentRead, state: "completed", end: "2026-02-03", rating: 9, note: "仅本账号的重读随记" };
  assert.equal((await command(b.token, "read:saveEntry", [id, currentRead.id, readingEdit])).ok, false);
  assert.equal((await command(sameAccount.token, "read:saveEntry", [id, currentRead.id, readingEdit])).ok, true);
  assert.equal((await command(a.token, "read:saveEntry", [id, currentRead.id, readingEdit])).ok, false);
  await command(a.token, "books:update", [id, { rating: 9.5 }]);
  const updatedHistory = await command(a.token, "read:history", [id]);
  assert.deepEqual(updatedHistory.map(({ rating, note }) => [rating, note]), [[9.5, "仅本账号的重读随记"], [8.1, ""]]);
  const temporaryReread = (await command(a.token, "read:startEntry", [id, "2026-02-05"])).value[0];
  await command(view.token, "read:deleteReread", [id, temporaryReread.id, temporaryReread.revision], 403);
  assert.equal((await command(b.token, "read:deleteReread", [id, temporaryReread.id, temporaryReread.revision])).ok, false);
  assert.ok((await command(sameAccount.token, "read:deleteReread", [id, temporaryReread.id, temporaryReread.revision])).ok);
  assert.equal((await command(a.token, "read:history", [id]))[0].id, updatedHistory[0].id);
  const annual = await command(a.token, "read:annual", []);
  assert.equal(annual.readings.filter(({ bookId }) => bookId === id).length, 2);
  assert.equal((await command(b.token, "read:history", [id])).length, 1);
  assert.equal((await command(a.token, "read:timeline", ["", true])).filter((book) => book.id === id).length, 2);
  assert.equal((await command(a.token, "read:timeline", [])).filter((book) => book.id === id).length, 1);
  assert.equal((await command(a.token, "authors:saveWish", ["林舟", { title: "合成想读作品", publication: "2027" }])).ok, true);
  assert.deepEqual((await command(b.token, "authors:works", ["林舟"])).wishes, []);
  const demoSeries = (await command(admin.token, "books:get", [id])).book.seriesId;
  await command(a.token, "series:saveReadingOrder", [demoSeries, ["demo-spring", id], []], 403);
  assert.equal((await command(admin.token, "series:saveReadingOrder", [demoSeries, ["demo-spring", id], []])).ok, true);
  assert.deepEqual((await command(a.token, "series:readingOrder", [demoSeries])).readBookIds, [id]);
  assert.deepEqual((await command(a.token, "read:recommendations", [])).find((book) => book.id === id).readingOrder, 1);

  const isbnEvidence = { title: "合成简体版", language: "zh-Hans", publisher: "合成出版社",
    date: "2015", edition: "1", translator: "", format: "平装", sources: ["https://example.com/books/fixture"] };
  const beforeIsbn = (await command(admin.token, "books:get", [id])).book;
  assert.equal(beforeIsbn.firstEditionIsbn, null);
  await command(a.token, "books:update", [id, { currentEditionIsbn: { isbn: "9787532153176" } }], 403);
  await command(view.token, "books:update", [id, { currentEditionIsbn: { isbn: "9787532153177" } }], 400);
  await command(view.token, "books:update", [id, {
    firstEditionIsbn: { isbn: "4-06-283663-7" }, currentEditionIsbn: { isbn: "978-7-5321-5317-6", evidence: isbnEvidence }
  }]);
  const sharedIsbn = (await command(a.token, "books:get", [id])).book;
  assert.equal(sharedIsbn.firstEditionIsbn.isbn, "9784062836630");
  assert.equal(sharedIsbn.currentEditionIsbn.isbn, "9787532153176");
  assert.deepEqual(sharedIsbn.currentEditionIsbn.evidence, isbnEvidence);
  assert.equal(sharedIsbn.publishDate, beforeIsbn.publishDate);
  assert.equal((await command(a.token, "books:isbnMatches", [["978-7-5321-5317-6"], "demo-spring"]))[0].id, id);
  assert.deepEqual(await command(a.token, "books:isbnMatches", [["9787532153176"], id]), []);
  const staleIsbn = createHash("sha256").update(JSON.stringify(beforeIsbn)).digest("base64url");
  await send(api + "/commands", {
    name: "books:update", args: [id, { currentEditionIsbn: null }], bookVersion: staleIsbn, key: randomUUID()
  }, { token: admin.token, status: 409 });

  const avatar = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8zwAAAgEBAY+e2ioAAAAASUVORK5CYII=";
  await send(api + "/account/profile", { nickname: "同名读者", avatar }, { token: a.token });
  await send(api + "/account/appearance", { theme: "dark", darkPreset: "obsidian", lightPreset: "paper", buttonStyle: "ghost" }, { token: a.token });
  const manifest = { schemaVersion: 1, id: "smoke-skin", name: "合成皮肤", version: "1.0.0", provides: { controls: { tokens: { ctrlR: "8px" } } } };
  const skin = { files: [{ path: "manifest.json", data: Buffer.from(JSON.stringify(manifest)).toString("base64") }] };
  await send(api + "/skins", skin, { token: a.token, status: 403 });
  const installed = await send(api + "/skins", skin, { token: admin.token });
  assert.equal(installed.ok, true, installed.msg);
  await command(a.token, "files:export", ["installation"], 403);
  const backup = await command(admin.token, "files:export", ["installation"]);
  const names = backup.entries.map(({ name }) => name);
  for (const name of ["library/library.db", "config/.accounts/accounts.json", "config/settings/config.json", "config/skins/smoke-skin/manifest.json"]) {
    assert.ok(names.includes(name), "完整备份缺少 " + name);
  }
  await command(admin.token, "files:close", [backup.id]);

  const author = (await command(a.token, "authors:list", [id])).find((row) => row.name === "林舟");
  assert.ok(author);
  await command(a.token, "authors:updateProfile", [author.id, { bio: "无权限" }], 403);
  await command(a.token, "authors:setAvatar", [author.id, avatar], 403);
  assert.equal(await command(admin.token, "authors:updateProfile", [author.id, { bio: "合成作者简介", aliases: ["合成笔名"] }]), true);
  const portrait = await command(admin.token, "authors:setAvatar", [author.id, avatar]);
  assert.match(portrait, /^author-\d+-[a-f0-9]{24}\.png$/);
  const response = await fetch(origin + api + "/assets/" + Buffer.from(portrait).toString("base64url"), {
    headers: { authorization: "Bearer " + a.token }
  });
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.equal(Buffer.from(await response.arrayBuffer()).toString("base64"), avatar.split(",")[1]);
  assert.equal(await command(a.token, "authors:setFavorite", [author.id, true]), true);
  assert.equal(await command(view.token, "authors:setFavorite", [author.id, true]), true);
  const personalAuthor = await command(a.token, "authors:profile", [author.id]);
  const anotherAuthor = await command(b.token, "authors:profile", [author.id]);
  assert.equal(personalAuthor.bio, "合成作者简介");
  assert.equal(personalAuthor.favorite, true);
  assert.equal(anotherAuthor.favorite, false);
  assert.ok(personalAuthor.timeline.some((row) => row.note === "仅本账号的重读随记"));
  assert.ok(anotherAuthor.timeline.every((row) => row.note !== "仅本账号的重读随记"));

  const readerB = accounts.find(({ username }) => username === "reader-b");
  await request("/web/accounts/" + readerB.id, { method: "DELETE" });
  await request(api + "/books/" + id, { token: b.token, status: 401 });
  assert.equal((await get(api + "/books/" + id, a.token)).book.title, "冬夜列车");
  const shippingBook = (await command(admin.token, "books:createDraft", [{ title: "合成发货测试" }])).book;
  const setStock = async (states) => (await command(admin.token, "books:update", [shippingBook.id, { states }])).states.sort();
  assert.deepEqual(await setStock(["无", "预定中", "购物车", "实体", "私印", "发货"]), ["发货", "实体", "私印"]);
  for (const conflict of ["预定中", "购物车", "无"]) {
    assert.deepEqual(await setStock(["发货", "电子书", conflict]), [conflict, "电子书"].sort());
  }
  assert.deepEqual(await setStock(["发货"]), ["发货"]);
  const shippingFilter = { quickFacets: [{ kind: "state", value: "发货" }] };
  const noStockFilter = { quickFacets: [{ kind: "state", value: "无" }] };
  assert.ok((await command(a.token, "books:list", [shippingFilter])).rows.some((book) => book.id === shippingBook.id));
  assert.ok(!(await command(a.token, "books:list", [noStockFilter])).rows.some((book) => book.id === shippingBook.id));
  assert.equal((await command(a.token, "books:facets", ["", shippingFilter, "book"])).quickCounts["state:发货"], 1);
  await command(admin.token, "books:delete", [shippingBook.id]);
  console.log("发货与库存互斥规则、筛选及计数通过");
  console.log("首次设置、共享书库、隔离的阅读记录、权限、头像与皮肤通过");
}
