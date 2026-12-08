const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { app, BrowserWindow } = require("electron");

const origin = process.env.BOOKLIB_TEST_URL;
const username = process.env.BOOKLIB_USERNAME;
const password = process.env.BOOKLIB_PASSWORD;
const member = "browser-" + randomUUID().slice(0, 8);
const memberPassword = "synthetic-browser-password";
app.disableHardwareAcceleration();

async function test() {
  await app.whenReady();
  const window = new BrowserWindow({ show: false, width: 1080, height: 760,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true } });
  const evaluate = (fn, ...args) => window.webContents.executeJavaScript(
    "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")", true
  );
  const visible = (id) => evaluate((name) => !document.getElementById(name)?.closest("[hidden]"), id);
  const text = (id) => evaluate((name) => document.getElementById(name).textContent, id);
  const click = (id) => evaluate((name) => document.getElementById(name).click(), id);
  async function wait(label, predicate) {
    const end = Date.now() + 10_000;
    while (Date.now() < end) {
      if (await predicate()) return;
      await delay(100);
    }
    throw new Error(label);
  }
  function submit(id, login, secret, nickname) {
    return evaluate((id, login, secret, nickname) => {
      const form = document.getElementById(id);
      form.elements.username.value = login;
      form.elements.password.value = secret;
      if (nickname) form.elements.nickname.value = nickname;
      form.requestSubmit();
    }, id, login, secret, nickname);
  }

  await window.loadURL(origin);
  await wait("浏览器未显示登录表单", () => visible("login-form"));
  await submit("login-form", username, password);
  await wait("管理员未进入账号管理页", () => visible("management"));
  await submit("create-form", member, memberPassword, "浏览器读者");
  await wait("管理员未创建读者", async () => (await text("accounts")).includes(member));
  await click("logout");
  await wait("浏览器未退出管理员", () => visible("login-form"));
  await submit("login-form", member, memberPassword);
  await wait("成员未进入个人账号页", () => visible("member"));
  assert.equal(await visible("management"), false);
  assert.equal(await text("current-account"), "浏览器读者");
  await click("logout");
  await wait("浏览器未退出账号", () => visible("login-form"));

  await submit("login-form", username, password);
  await wait("管理员未进入账号管理页", () => visible("management"));
  await wait("账号列表缺少刚注册的成员", async () => (await text("accounts")).includes(member));
  assert.match(await text("accounts"), /初始管理员/);
  await evaluate((name) => {
    const row = Array.from(document.querySelectorAll("#accounts tr")).find((item) => item.firstElementChild.textContent.includes(name));
    const role = row.querySelector("select");
    role.value = "admin";
    role.dispatchEvent(new Event("change"));
    row.querySelector("button.secondary").click();
  }, member);
  await wait("浏览器未保存角色变更", async () => (await text("accounts")).includes("已保存"));
  await evaluate((name) => {
    const row = Array.from(document.querySelectorAll("#accounts tr")).find((item) => item.firstElementChild.textContent.includes(name));
    window.confirm = () => false;
    row.querySelector("button.danger").click();
  }, member);
  assert.match(await text("accounts"), new RegExp(member));
  await evaluate((name) => {
    const row = Array.from(document.querySelectorAll("#accounts tr")).find((item) => item.firstElementChild.textContent.includes(name));
    window.confirm = () => true;
    row.querySelector("button.danger").click();
  }, member);
  await wait("浏览器未删除账号", async () => !(await text("accounts")).includes(member));
  console.log("网页浏览器验收通过：管理员建号、昵称显示、登录、角色编辑和删除确认");
}

void test().then(() => app.exit(0), (error) => { console.error(error.message); app.exit(1); });
