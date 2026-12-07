import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Script } from "node:vm";

const origin = new URL(process.env.BOOKLIB_TEST_URL).origin;
const ownerName = process.env.BOOKLIB_USERNAME;
const ownerPassword = process.env.BOOKLIB_PASSWORD;
const managerName = "sync-owner";
const managerPassword = "synthetic-rotated-pass";
const observerName = "sync-observer";
const memberPassword = "synthetic-private-pass";
const removed = "web-delete-me";

async function http(path, { method = "GET", cookie, token, data, status = 200, source = origin } = {}) {
  const response = await fetch(origin + path, {
    method, redirect: "error", signal: AbortSignal.timeout(8000),
    headers: {
      ...(method !== "GET" && source ? { origin: source } : {}),
      ...(cookie ? { cookie } : {}), ...(token ? { authorization: "Bearer " + token } : {}),
      ...(data === undefined ? {} : { "content-type": "application/json" })
    }, body: data === undefined ? undefined : JSON.stringify(data)
  });
  const type = response.headers.get("content-type") || "";
  const body = type.startsWith("application/json") ? await response.json() : await response.text();
  assert.equal(response.status, status, method + " " + path + " " + (body.error ?? ""));
  return { body, headers: response.headers };
}

async function webLogin(username, password, status = 200, cookie) {
  const result = await http("/web/session", { method: "POST", data: { username, password }, status, cookie });
  if (status !== 200) return;
  const setCookie = result.headers.get("set-cookie");
  assert.match(setCookie, /^booklib_web_[\da-f]{12}=[A-Za-z0-9_-]{43}; Path=\/web; HttpOnly; SameSite=Strict;/);
  assert.equal(Object.hasOwn(result.body, "token"), false);
  return { account: result.body.account, cookie: setCookie.split(";")[0] };
}

const desktopLogin = async (username, password, status = 200) => (await http("/api/v1/session", {
  method: "POST", data: { username, password }, status
})).body;
const accounts = async (cookie) => (await http("/web/accounts", { cookie })).body.accounts;
const register = async (username) => http("/register", {
  method: "POST", status: 201, data: { username, password: memberPassword, role: "admin" }
});
const listPath = (id) => "/web/accounts/" + id;
const edit = (cookie, target, role, enabled, status = 200, source = origin) => http(listPath(target.id), {
  method: "PATCH", cookie, status, source,
  data: { permissions: { role, enabled }, expected: { role: target.role, enabled: target.enabled } }
});

if (process.argv.includes("--after-recreate")) {
  const owner = await webLogin(ownerName, ownerPassword);
  const manager = await webLogin(managerName, managerPassword);
  assert.ok(owner.account.owner && owner.account.role === "admin");
  assert.equal(manager.account.role, "admin");
  await webLogin(removed, memberPassword, 401);
  assert.ok(!(await accounts(manager.cookie)).some((account) => account.username === removed));
  await register(removed);
  const replacement = await desktopLogin(removed, memberPassword);
  assert.equal((await http("/api/v1/books", { token: replacement.token })).body.total, 0);
  console.log("网页管理持久化通过：管理员角色和账号删除在重建后保留，同名注册从空书库开始");
  process.exit(0);
}

const home = await http("/");
assert.match(home.body, /id="login-form"/);
assert.match(home.body, /id="register-form"/);
assert.match(home.headers.get("content-security-policy"), /frame-ancestors 'none'/);
assert.match((await http("/register")).body, /id="register-form"/);
assert.match((await http("/admin")).body, /id="management"/);
new Script((await http("/account.js")).body);
assert.match((await http("/account.css")).body, /table-wrap/);
assert.equal((await http("/web/session")).body.account, null);
await http("/web/accounts", { status: 401 });
await http("/web/session", { method: "POST", source: "https://other.invalid", data: { username: ownerName, password: ownerPassword }, status: 403 });
await webLogin(ownerName, ownerPassword + "-bad", 401);
const owner = await webLogin(ownerName, ownerPassword);
assert.ok(owner.account.owner && owner.account.role === "admin");
assert.equal((await http("/web/session", { cookie: owner.cookie })).body.account.id, owner.account.id);
await http("/api/v1/books", { cookie: owner.cookie, status: 401 });
const initial = await accounts(owner.cookie);
assert.ok(initial.every((account) => Object.keys(account).sort().join() === "enabled,id,owner,role,username"));
const member = initial.find((account) => account.username === managerName);
const observer = initial.find((account) => account.username === observerName);
assert.equal(member.role, "member");
const before = await webLogin(managerName, managerPassword);
await http("/web/accounts", { cookie: before.cookie, status: 403 });
await edit(before.cookie, observer, "admin", true, 403);
await edit(owner.cookie, member, "admin", true, 403, "http://other.invalid");
await edit(owner.cookie, member, "admin", true);
await edit(owner.cookie, member, "member", false, 409);
await http("/web/accounts", { cookie: before.cookie, status: 401 });
const manager = await webLogin(managerName, managerPassword);
assert.equal(manager.account.role, "admin");
assert.ok((await accounts(manager.cookie)).length >= 3);
for (const target of [owner.account, manager.account]) {
  await edit(manager.cookie, target, "member", false, 403);
  await http(listPath(target.id), { method: "DELETE", cookie: manager.cookie, status: 403 });
}

const previousObserverWeb = await webLogin(observerName, memberPassword);
const observerDesktop = await desktopLogin(observerName, memberPassword);
await edit(manager.cookie, observer, "member", false);
assert.equal((await http("/web/session", { cookie: previousObserverWeb.cookie })).body.account, null);
await http("/api/v1/books", { token: observerDesktop.token, status: 401 });
await webLogin(observerName, memberPassword, 401);
await desktopLogin(observerName, memberPassword, 401);
await edit(manager.cookie, { ...observer, enabled: false }, "member", true);
await webLogin(observerName, memberPassword);

await register(removed);
const doomed = await webLogin(removed, memberPassword);
assert.equal(doomed.account.role, "member");
const doomedDesktop = await desktopLogin(removed, memberPassword);
const created = await http("/api/v1/commands", { method: "POST", token: doomedDesktop.token, data: {
  name: "books:createDraft", key: randomUUID(), args: [{ title: "账号删除保留合成书库文件" }]
} });
assert.equal(created.body.value.ok, true);
await http(listPath(doomed.account.id), { method: "DELETE", cookie: manager.cookie, source: null, status: 403 });
await http(listPath(doomed.account.id), { method: "DELETE", cookie: manager.cookie });
assert.equal((await http("/web/session", { cookie: doomed.cookie })).body.account, null);
await http("/api/v1/books", { token: doomedDesktop.token, status: 401 });
await desktopLogin(removed, memberPassword, 401);
await http("/web/session", { method: "DELETE", cookie: owner.cookie });
await http("/web/accounts", { cookie: owner.cookie, status: 401 });
console.log("网页账号管理通过：首页、登录、角色权限、停用、删除、会话撤销与跨站请求校验");
