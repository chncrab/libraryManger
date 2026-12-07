import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

const prefix = "/api/v1";
const origin = process.env.BOOKLIB_TEST_URL;
const username = process.env.BOOKLIB_USERNAME;
const password = process.env.BOOKLIB_PASSWORD;
const privateName = "sync-owner";
const secret = "synthetic-private-pass";
const newSecret = "synthetic-rotated-pass";
const observerName = "sync-observer";
const chunkSize = 1024 * 1024;
assert.ok(origin && username && password);

async function invoke(route, { token, data, status = 200 } = {}) {
  const response = await fetch(new URL(route, origin), {
    method: data === undefined ? "GET" : "POST", signal: AbortSignal.timeout(30_000),
    headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(data === undefined ? {} : { "content-type": "application/json" }) },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const binary = (response.headers.get("content-type") || "").startsWith("image/");
  const text = binary ? Buffer.from(await response.arrayBuffer()) : await response.text();
  assert.equal(response.status, status, route + " " + (binary ? "" : text.slice(0, 170)));
  return !binary && response.headers.get("content-type")?.startsWith("application/json") ? JSON.parse(text) : text;
}

const login = (username, password, status = 200) => invoke(prefix + "/session", { data: { username, password }, status });
const books = (token) => invoke(prefix + "/books", { token });
const sync = (token, action, data = {}, status = 200) => invoke(prefix + "/sync/" + action, { token, data, status });
const command = (token, name, args, status) => invoke(prefix + "/commands", { token, data: { name, args, key: randomUUID() }, status });

if (process.argv.includes("--after-recreate")) {
  const owner = await login(username, password);
  const next = await login(privateName, newSecret);
  await login(privateName, secret, 401);
  const observer = await login(observerName, secret);
  assert.equal((await books(next.token)).total, (await books(owner.token)).total);
  assert.equal((await books(observer.token)).total, 0);
  assert.match((await invoke(prefix + "/books/demo-winter", { token: next.token })).review.md, /跨年读完/);
  console.log("容器重建验证通过：注册账号、修改后的密码和各账户书库都留在原测试数据卷");
  process.exit(0);
}

assert.match(await invoke("/"), /id="login-form"/);
assert.match(await invoke("/account.js"), /'\/register'/);
await invoke("/register", { data: { username: privateName, password: "short" }, status: 400 });
for (const name of [privateName, observerName]) await invoke("/register", { data: { username: name, password: secret }, status: 201 });
await invoke("/register", { data: { username: privateName, password: newSecret }, status: 409 });

const owner = await login(username, password);
const primary = await login(privateName, secret);
const parallel = await login(privateName, secret);
const other = await login(observerName, secret);
assert.notEqual(primary.library.id, owner.library.id);
assert.notEqual(primary.library.id, other.library.id);
assert.equal((await books(primary.token)).total, 0);
assert.equal((await books(other.token)).total, 0);
assert.equal((await books(owner.token)).total, 3);
await invoke(prefix + "/books/demo-winter", { token: primary.token, status: 404 });
await command(primary.token, "backup:restore", [{ name: "library.db", data: "" }], 403);
await invoke(prefix + "/account/password", { token: primary.token, data: { current: newSecret, next: newSecret }, status: 403 });
await invoke(prefix + "/account/password", { token: primary.token, data: { current: secret, next: newSecret } });
await invoke(prefix + "/books", { token: parallel.token, status: 401 });
await login(privateName, secret, 401);
await login(privateName, newSecret);
assert.equal((await books(other.token)).total, 0);

const source = await sync(owner.token, "snapshot");
const before = await sync(primary.token, "snapshot");
assert.ok(before.pristine);
assert.notEqual(source.revision.hash, before.revision.hash);
await sync(primary.token, "download", { id: source.id, offset: 0 }, 404);
await sync(other.token, "download", { id: before.id, offset: 0 }, 404);
await sync(primary.token, "close", { id: before.id });
const chunks = [];
for (let offset = 0; offset < source.revision.size; offset += chunkSize) {
  const { data } = await sync(owner.token, "download", { id: source.id, offset });
  chunks.push(Buffer.from(data, "base64"));
}
assert.equal(createHash("sha256").update(Buffer.concat(chunks)).digest("hex"), source.revision.hash);
await sync(owner.token, "close", { id: source.id });

async function upload(expected, status) {
  const { id } = await sync(primary.token, "upload", { expected, revision: source.revision });
  await sync(other.token, "chunk", { id, offset: 0, data: chunks[0].toString("base64") }, 404);
  let offset = 0;
  for (const buffer of chunks) {
    const ack = await sync(primary.token, "chunk", { id, offset, data: buffer.toString("base64") });
    offset += buffer.length;
    assert.equal(ack.offset, offset);
  }
  return sync(primary.token, "apply", { id }, status);
}

const draft = (await command(primary.token, "books:createDraft", [{ title: "同步过程中目标有新改动" }])).value.book;
assert.match((await upload(before.revision.hash, 409)).error, /目标书库.*变化/);
assert.equal((await books(primary.token)).rows[0].id, draft.id);
const updated = await sync(primary.token, "revision");
assert.ok(updated.time > before.revision.time);
await upload(updated.hash, 200);
const current = await sync(primary.token, "revision");
assert.equal(current.hash, source.revision.hash);
assert.equal((await books(other.token)).total, 0);
const book = await invoke(prefix + "/books/demo-winter", { token: primary.token });
assert.match(book.review.md, /跨年读完/);
const cover = prefix + "/assets/" + book.book.cover;
await invoke(cover, { token: other.token, status: 404 });
const firstImage = await invoke(cover, { token: owner.token });
assert.deepEqual(await invoke(cover, { token: primary.token }), firstImage);
console.log("HTTP 多账号及同步通过：注册、密码更换、权限隔离、封面与书评、并发写入保护");
