import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";

const origin = process.env.BOOKLIB_TEST_URL || "http://127.0.0.1:18080";
const username = process.env.BOOKLIB_USERNAME || "booklib";
const password = process.env.BOOKLIB_PASSWORD;
assert.ok(password, "Set the synthetic library password as BOOKLIB_PASSWORD");

const path = "/api/v1";
const request = (route, options = {}) => fetch(new URL(route, origin), {
  ...options, redirect: "error", signal: AbortSignal.timeout(8000)
});
const headers = (token) => ({ authorization: "Bearer " + token });

async function get(route, status = 200, token) {
  const response = await request(route, { headers: token ? headers(token) : undefined });
  assert.equal(response.status, status, route);
  return response.json();
}

async function login(candidate, status) {
  const response = await request(path + "/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: candidate })
  });
  assert.equal(response.status, status, "login");
  return response.json();
}

assert.deepEqual(await get("/healthz"), { status: "ok" });
const { version: serverVersion } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
assert.deepEqual(await get(path), { version: 1, serverVersion });
await get(path + "/books", 401);
await get(path + "/reviews", 401);
await login(password + "-incorrect", 401);
const { token, library } = await login(password, 200);
const second = await login(password, 200);
assert.notEqual(second.token, token);
assert.equal(library.readOnly, false);
const catalog = await get(path + "/books?limit=1", 200, token);
assert.equal(catalog.total, 3);
assert.equal(catalog.rows.length, 1);
await get(path + "/books?limit=121", 400, token);
const match = await get(path + "/books?media=" + encodeURIComponent("小说") + "&q=" + encodeURIComponent("林舟"), 200, token);
assert.equal(match.total, 2);
const detail = await get(path + "/books/demo-winter", 200, token);
assert.equal(detail.book.title, "冬夜列车");
assert.match(detail.review.md, /跨年读完的合成书评/);
assert.ok(detail.review.fileName.endsWith(".MD"));
assert.equal((await get(path + "/books/demo-spring", 200, token)).book.cover, "");
assert.equal((await get(path + "/books/demo-winter", 200, second.token)).book.title, detail.book.title);

const metadata = await get(path + "/metadata", 200, token);
assert.ok(metadata.categories.some((category) => category.name === "演示旅行"));
assert.ok(metadata.fields.some((field) => field.label === "附图"));
assert.ok(Array.isArray(metadata.views.views));

const series = await get(path + "/series?q=" + encodeURIComponent("北线纪行"), 200, token);
assert.equal(series.total, 1);
assert.equal((await get(path + "/series/" + series.rows[0].id, 200, token)).books.length, 2);
const reviews = await get(path + "/reviews?q=" + encodeURIComponent("跨年读完"), 200, token);
assert.equal(reviews.length, 1);
await get(path + "/reviews/" + reviews[0].kind + "/" + reviews[0].id, 401);
const review = await get(path + "/reviews/" + reviews[0].kind + "/" + reviews[0].id, 200, token);
assert.equal(review.md, detail.review.md);
const timeline = await get(path + "/timeline", 200, token);
assert.ok(timeline.some((entry) => entry.start === "2025-12-30" && entry.end === "2026-01-02"));
assert.equal((await get(path + "/stats", 200, token)).total, 1);

const asset = path + "/assets/" + detail.book.cover;
assert.equal((await request(asset)).status, 401);
const cover = await request(asset, { headers: headers(token) });
assert.equal(cover.status, 200);
assert.equal(cover.headers.get("content-type"), "image/png");
const coverTag = cover.headers.get("etag");
assert.ok(coverTag);
const revalidated = await request(asset, { headers: { ...headers(token), "if-none-match": coverTag } });
assert.equal(revalidated.status, 304);
assert.equal((await revalidated.arrayBuffer()).byteLength, 0);
assert.equal((await request(asset, { headers: { "if-none-match": coverTag } })).status, 401);
assert.deepEqual(Buffer.from(await cover.arrayBuffer()).subarray(0, 8), Buffer.from("89504e470d0a1a0a", "hex"));
const fieldImage = await request(path + "/assets/" + detail.book.custom["demo-image"][0], { headers: headers(token) });
assert.equal(fieldImage.status, 200);
await fieldImage.arrayBuffer();
const write = await request(path + "/books", { method: "POST", headers: headers(token) });
assert.equal(write.status, 405);

async function command(client, name, args, { key = randomUUID(), bookVersion, status = 200 } = {}) {
  const response = await request(path + "/commands", {
    method: "POST",
    headers: { ...headers(client), "content-type": "application/json" },
    body: JSON.stringify({ name, args, key, bookVersion })
  });
  const result = await response.json();
  assert.equal(response.status, status, name + " " + (result.error || ""));
  return status === 200 ? result.value : result.error;
}

const newKey = randomUUID();
await command("".padEnd(43, "x"), "books:createDraft", [{ title: "新建合成测试书" }], { status: 401 });
const created = await command(token, "books:createDraft", [{ title: "新建合成测试书", mediaType: "小说" }], { key: newKey });
assert.equal(created.ok, true);
const id = created.book.id;
const replay = await command(token, "books:createDraft", [{ title: "新建合成测试书", mediaType: "小说" }], { key: newKey });
assert.equal(replay.book.id, id);
const before = await command(second.token, "books:get", [id]);
const beforeVersion = createHash("sha256").update(JSON.stringify(before.book)).digest("base64url");
const edit = await command(token, "books:update", [id, { title: "修改后的合成测试书", readStart: "2025-12-30", rating: 9 }],
  { bookVersion: beforeVersion });
assert.equal(edit.title, "修改后的合成测试书");
const conflict = await command(second.token, "books:update", [id, { title: "旧版本覆盖" }], { bookVersion: beforeVersion, status: 409 });
assert.match(conflict, /其他设备/);

const coverBytes = Buffer.from(await (await request(asset, { headers: headers(token) })).arrayBuffer());
const uploaded = await command(token, "covers:upload", [id, { name: "测试.png", data: coverBytes.toString("base64") }]);
assert.ok(uploaded.ok && uploaded.cover);
const uploadedBook = await get(path + "/books/" + id, 200, second.token);
const image = await request(path + "/assets/" + uploadedBook.book.cover, { headers: headers(second.token) });
assert.equal(image.status, 200);
assert.deepEqual(Buffer.from(await image.arrayBuffer()), coverBytes);
const previousTag = image.headers.get("etag");
const metadataOnly = await command(token, "books:update", [id, { subtitle: "合成副标题" }]);
assert.equal(metadataOnly.coverV, uploadedBook.book.coverV);
const replacement = await command(token, "covers:upload", [id, {
  name: "替换.png", data: Buffer.concat([coverBytes, Buffer.from("replacement")]).toString("base64")
}]);
assert.ok(replacement.ok);
const latest = await get(path + "/books/" + id, 200, token);
assert.equal(latest.book.cover, uploadedBook.book.cover);
assert.notEqual(latest.book.coverV, uploadedBook.book.coverV);
const latestImage = await request(path + "/assets/" + latest.book.cover,
  { headers: { ...headers(second.token), "if-none-match": previousTag } });
assert.equal(latestImage.status, 200);
assert.notEqual(latestImage.headers.get("etag"), previousTag);
await latestImage.arrayBuffer();

const reviewCreated = await command(token, "reviews:create", [{ bookId: id, md: "版本一", grade: "normal" }]);
assert.equal(reviewCreated.ok, true);
const oldReview = await command(second.token, "reviews:read", ["book", reviewCreated.id]);
const writeReview = await command(token, "reviews:stage", ["book", reviewCreated.id, {
  md: "NAS 书评保存成功", expectedVersion: oldReview.version, expectedFileName: oldReview.fileName, editRevision: 1
}, true]);
assert.equal(writeReview.ok, true);
assert.match((await command(second.token, "reviews:read", ["book", reviewCreated.id])).md, /NAS 书评保存成功/);
const rejected = await command(second.token, "reviews:stage", ["book", reviewCreated.id, {
  md: "旧内容覆盖", expectedVersion: oldReview.version, expectedFileName: oldReview.fileName, editRevision: 1
}, true]);
assert.equal(rejected.ok, false);
assert.match((await command(token, "reviews:read", ["book", reviewCreated.id])).md, /NAS 书评保存成功/);

const dirCopy = await command(token, "files:export", ["reviews"]);
const fileIndex = dirCopy.entries.findIndex((entry) => entry.name === oldReview.fileName);
assert.ok(fileIndex >= 0);
const raw = Buffer.from(await command(token, "files:chunk", [dirCopy.id, fileIndex, 0]), "base64");
assert.match(raw.toString("utf8"), /NAS 书评保存成功/);
await command(token, "files:close", [dirCopy.id]);
await command(token, "reviews:mirrorSync", [[{
  name: oldReview.fileName,
  expected: createHash("sha256").update(raw).digest("hex"),
  data: Buffer.from(raw.toString("utf8").replace("NAS 书评保存成功", "外部编辑回写成功")).toString("base64")
}]]);
assert.match((await command(second.token, "reviews:read", ["book", reviewCreated.id])).md, /外部编辑回写成功/);
assert.equal((await command(token, "reviews:delete", ["book", reviewCreated.id])).ok, true);
assert.equal(await command(token, "books:delete", [id]), true);
assert.equal((await command(token, "books:list", [{ q: "修改后的合成测试书" }])).rows.some((book) => book.id === id), false);
assert.equal(await command(token, "books:restore", [id]), true);
assert.equal(await command(token, "books:delete", [id]), true);

const snapshot = await command(token, "backup:now", []);
assert.equal(snapshot.ok, true);
assert.ok((await command(token, "backup:list", [])).some((item) => item.file === snapshot.file));
const restoreProbe = await command(token, "books:createDraft", [{ title: "恢复备份前的临时测试书" }]);
assert.equal(restoreProbe.ok, true);
assert.equal((await command(token, "backup:restore", [snapshot.file])).ok, true);
assert.equal(await command(second.token, "books:get", [restoreProbe.book.id]), null);

for (const current of [token, second.token]) {
  assert.equal((await request(path + "/session", { method: "DELETE", headers: headers(current) })).status, 204);
  await get(path + "/books", 401, current);
}
console.log("书库 HTTP 冒烟通过：双会话、读写回收、去重、冲突、图片、书评、目录同步、备份恢复与退出");
