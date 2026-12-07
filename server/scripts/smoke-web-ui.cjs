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
  const visible = (id) => evaluate((name) => !document.getElementById(name).hidden, id);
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
  function submit(id, login, secret, registration) {
    return evaluate((id, login, secret, registration) => {
      const form = document.getElementById(id);
      form.elements.username.value = login;
      form.elements.password.value = secret;
      if (registration) form.elements.confirm.value = secret;
      form.requestSubmit();
    }, id, login, secret, registration);
  }

  await window.loadURL(origin);
  assert.equal(await visible("login-form"), true);
  await click("register-tab");
  await wait("浏览器未显示注册表单", () => visible("register-form"));
  await submit("register-form", member, memberPassword, true);
  await wait("浏览器注册未成功", async () => (await text("auth-message")).includes("注册成功"));
  await submit("login-form", member, memberPassword, false);
  await wait("成员未进入个人账号页", () => visible("member"));
  assert.equal(await visible("management"), false);
  await click("logout");
  await wait("浏览器未退出账号", () => visible("login-form"));

  await submit("login-form", username, password, false);
  await wait("管理员未进入账号管理页", () => visible("management"));
  await wait("账号列表缺少刚注册的成员", async () => (await text("accounts")).includes(member));
  assert.match(await text("accounts"), /初始管理员/);
  await evaluate((name) => {
    const row = Array.from(document.querySelectorAll("#accounts tr")).find((item) => item.firstElementChild.textContent === name);
    const role = row.querySelector("select");
    role.value = "admin";
    role.dispatchEvent(new Event("change"));
    row.querySelector("button.secondary").click();
  }, member);
  await wait("浏览器未保存角色变更", async () => (await text("accounts")).includes("已保存"));
  await evaluate((name) => {
    const row = Array.from(document.querySelectorAll("#accounts tr")).find((item) => item.firstElementChild.textContent === name);
    window.confirm = () => false;
    row.querySelector("button.danger").click();
  }, member);
  assert.match(await text("accounts"), new RegExp(member));
  await evaluate((name) => {
    const row = Array.from(document.querySelectorAll("#accounts tr")).find((item) => item.firstElementChild.textContent === name);
    window.confirm = () => true;
    row.querySelector("button.danger").click();
  }, member);
  await wait("浏览器未删除账号", async () => !(await text("accounts")).includes(member));
  console.log("网页浏览器验收通过：注册、登录、角色编辑和删除确认");
}

void test().then(() => app.exit(0), (error) => { console.error(error.message); app.exit(1); });
