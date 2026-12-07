export const accountPage = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>藏书库 · 账号</title>
  <link rel="stylesheet" href="/account.css">
  <script src="/account.js" defer></script>
</head>
<body>
  <main class="shell">
    <header class="site-header">
      <a class="wordmark" href="/">藏书库</a>
      <div id="signed-in" class="signed-in" hidden><span id="current-account"></span><button id="logout" class="secondary">退出登录</button></div>
    </header>
    <section class="auth card" id="auth" aria-labelledby="auth-title">
      <h1 id="auth-title">书库账号</h1>
      <nav class="auth-links" aria-label="账号入口">
        <a id="login-tab" href="/" aria-current="page">登录</a>
        <a id="register-tab" href="/register">注册</a>
      </nav>
      <form id="login-form">
        <label>账号<input name="username" autocomplete="username" required maxlength="100"></label>
        <label>密码<input name="password" type="password" autocomplete="current-password" required maxlength="512"></label>
        <button type="submit">登录</button>
      </form>
      <form id="register-form" hidden>
        <label>账号<input name="username" autocomplete="username" required maxlength="40"></label>
        <label>密码<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="512" aria-describedby="password-rule"></label>
        <small id="password-rule">密码至少 12 个字符</small>
        <label>确认密码<input name="confirm" type="password" autocomplete="new-password" required maxlength="512"></label>
        <button type="submit">注册</button>
      </form>
      <p id="auth-message" class="message" role="status" hidden></p>
    </section>
    <section class="card member" id="member" aria-labelledby="member-title" hidden>
      <h1 id="member-title">已登录</h1>
      <p>在 Windows 客户端输入 <strong id="server-address"></strong>，用当前账号连接书库。</p>
      <p id="member-message" class="message" role="status" hidden></p>
    </section>
    <section class="card management" id="management" aria-labelledby="management-title" hidden>
      <div class="section-header"><h1 id="management-title">账号管理</h1><button id="refresh" class="secondary">刷新</button></div>
      <p id="management-message" class="message" role="status" hidden></p>
      <div class="table-wrap" role="region" aria-label="书库账号列表" tabindex="0">
        <table><thead><tr><th scope="col">账号</th><th scope="col">角色</th><th scope="col">登录状态</th><th scope="col">操作</th></tr></thead>
          <tbody id="accounts"></tbody></table>
      </div>
    </section>
  </main>
</body>
</html>`;

export const accountStyles = `
:root { color-scheme: light dark; font: 16px/1.55 system-ui, sans-serif;
  --bg: #f4f2ec; --paper: #fffdf8; --ink: #252c27; --muted: #516157; --line: #d4ddd5;
  --accent: #255742; --on-accent: #fff; --tint: #e9f1e9; --danger: #952c35; }
@media (prefers-color-scheme: dark) { :root {
  --bg: #18221e; --paper: #222f29; --ink: #f3f5ef; --muted: #bdcfc2; --line: #4c6356;
  --accent: #a6d9b9; --on-accent: #132820; --tint: #2d4135; --danger: #ffadb5; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--bg); color: var(--ink); }
.shell { width: min(100% - 2rem, 64rem); margin: 0 auto; }
.site-header, .section-header, .signed-in { display: flex; align-items: center; justify-content: space-between; gap: .8rem; }
.site-header { min-height: 4.5rem; border-bottom: 1px solid var(--line); }
.wordmark { color: var(--accent); font-weight: 750; font-size: 1.15rem; text-decoration: none; }
.signed-in { justify-content: end; min-width: 0; color: var(--muted); }
.signed-in span { overflow-wrap: anywhere; }
.card { margin: clamp(1.4rem, 5vw, 3.6rem) auto; padding: clamp(1.15rem, 4vw, 2rem); background: var(--paper);
  border: 1px solid var(--line); border-radius: 1rem; box-shadow: 0 12px 26px #1024190b; }
.auth, .member { max-width: 28rem; }
h1 { margin: 0; font-size: clamp(1.35rem, 3vw, 1.75rem); letter-spacing: -.025em; }
.auth-links { display: flex; gap: .25rem; margin: 1.2rem 0; padding: .25rem; background: var(--tint); border-radius: .6rem; }
.auth-links a { flex: 1; padding: .45rem; color: var(--muted); text-decoration: none; text-align: center; }
.auth-links a[aria-current] { color: var(--accent); background: var(--paper); font-weight: 700; border-radius: .4rem; }
form { display: grid; gap: .85rem; }
form label { display: grid; gap: .3rem; }
form small { color: var(--muted); margin-top: -.55rem; }
input, select, button { font: inherit; color: inherit; }
input:not([type=checkbox]), select { width: 100%; min-width: 0; border: 1px solid var(--line); border-radius: .4rem; padding: .46rem .65rem; background: var(--paper); }
input[type=checkbox] { accent-color: var(--accent); }
button { cursor: pointer; color: var(--on-accent); background: var(--accent); border: 1px solid var(--accent);
  border-radius: .4rem; padding: .42rem .7rem; white-space: nowrap; }
form button { margin-top: .35rem; padding: .55rem; }
button.secondary { color: var(--accent); background: transparent; border-color: var(--line); }
button.danger { color: var(--danger); background: transparent; border-color: var(--line); }
button:disabled { cursor: default; opacity: .55; }
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, .table-wrap:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.message { color: var(--muted); margin: .85rem 0 0; }
.message.error { color: var(--danger); }
.table-wrap { margin-top: 1rem; overflow-x: auto; }
table { width: 100%; min-width: 34rem; border-collapse: collapse; }
thead { background: var(--tint); color: var(--muted); }
th, td { padding: .65rem .65rem; text-align: left; vertical-align: middle; }
td { border-bottom: 1px solid var(--line); }
th { font-weight: 600; }
.account-name { width: 36%; max-width: 18rem; overflow-wrap: anywhere; }
.account-name small { display: block; color: var(--muted); }
.enabled, .actions { display: flex; align-items: center; gap: .42rem; white-space: nowrap; }
.row-message { display: block; white-space: normal; color: var(--muted); }
.row-message.error { color: var(--danger); }
.member strong { overflow-wrap: anywhere; }
`;

export const accountScript = `
const byId = (id) => document.getElementById(id);
const loginForm = byId('login-form');
const registerForm = byId('register-form');
const refresh = byId('refresh');
const roleNames = { admin: '管理员', member: '普通成员' };
let account = null;
let registrationOpen = true;
let loading = false;
let pending = 0;

function message(node, text = '', error = false) {
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle('error', error);
}

async function request(path, method = 'GET', data) {
  const response = await fetch(path, {
    method, credentials: 'same-origin',
    headers: data === undefined ? undefined : { 'content-type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const value = await response.json();
  if (!response.ok) {
    const error = new Error(value.error || '请求失败，请重试');
    error.status = response.status;
    throw error;
  }
  return value;
}

function tab(register, updateAddress) {
  loginForm.hidden = register;
  registerForm.hidden = !register || !registrationOpen;
  byId(register ? 'register-tab' : 'login-tab').setAttribute('aria-current', 'page');
  byId(register ? 'login-tab' : 'register-tab').removeAttribute('aria-current');
  if (updateAddress) history.replaceState(null, '', register ? '/register' : '/');
  message(byId('auth-message'), register && !registrationOpen ? '当前服务未开放注册' : '');
}

function show(next, updateAddress = false) {
  account = next;
  const admin = account?.role === 'admin';
  byId('auth').hidden = !!account;
  byId('signed-in').hidden = !account;
  byId('member').hidden = !account || admin;
  byId('management').hidden = !admin;
  if (account) {
    byId('current-account').textContent = account.username;
    byId('server-address').textContent = location.origin;
    if (updateAddress || admin) history.replaceState(null, '', admin ? '/admin' : '/');
    if (admin) void loadAccounts();
  } else {
    byId('accounts').replaceChildren();
    if (updateAddress || location.pathname === '/admin') history.replaceState(null, '', '/');
    tab(location.pathname === '/register', false);
  }
}

function unauthenticated(error) {
  if (error.status !== 401) return false;
  show(null, true);
  message(byId('auth-message'), '登录已失效，请重新登录', true);
  return true;
}

for (const register of [true, false]) {
  byId(register ? 'register-tab' : 'login-tab').addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    tab(register, true);
  });
}

for (const form of [loginForm, registerForm]) form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const registering = form === registerForm;
  const { username, password, confirm } = Object.fromEntries(new FormData(form));
  const button = form.querySelector('button');
  if (button.disabled) return;
  if (registering && password !== confirm) {
    message(byId('auth-message'), '两次输入的密码不同', true);
    return;
  }
  for (const item of [loginForm, registerForm]) item.querySelector('button').disabled = true;
  message(byId('auth-message'));
  try {
    const value = await request(registering ? '/register' : '/web/session', 'POST', { username: username.trim(), password });
    form.reset();
    if (registering) {
      tab(false, true);
      loginForm.elements.username.value = username.trim();
      loginForm.elements.password.focus();
      message(byId('auth-message'), '注册成功，请登录');
    } else show(value.account, true);
  } catch (error) { message(byId('auth-message'), error.message, true); }
  finally { for (const item of [loginForm, registerForm]) item.querySelector('button').disabled = false; }
});

byId('logout').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try { await request('/web/session', 'DELETE'); show(null, true); }
  catch (error) { message(byId(account?.role === 'admin' ? 'management-message' : 'member-message'), error.message, true); }
  finally { button.disabled = false; }
});

function node(tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

function accountRow(record) {
  const row = node('tr');
  const name = node('td', record.username, 'account-name');
  const roleCell = node('td');
  const enabledCell = node('td');
  const actions = node('td');
  row.append(name, roleCell, enabledCell, actions);
  if (record.owner || record.id === account.id) {
    name.append(node('small', record.owner ? '初始管理员' : '当前账号'));
    roleCell.textContent = roleNames[record.role];
    enabledCell.textContent = record.enabled ? '已启用' : '已停用';
    actions.textContent = '—';
    return row;
  }
  const role = node('select');
  role.setAttribute('aria-label', record.username + ' 的角色');
  for (const [value, label] of Object.entries(roleNames)) {
    const option = node('option', label);
    option.value = value;
    role.append(option);
  }
  role.value = record.role;
  roleCell.append(role);
  const enabled = node('input');
  enabled.type = 'checkbox';
  enabled.checked = record.enabled;
  enabled.setAttribute('aria-label', '允许 ' + record.username + ' 登录');
  const enabledLabel = node('span', enabled.checked ? '已启用' : '已停用');
  const label = node('label', '', 'enabled');
  label.append(enabled, enabledLabel);
  enabledCell.append(label);
  const buttons = node('div', '', 'actions');
  const save = node('button', '保存', 'secondary');
  const remove = node('button', '删除', 'danger');
  save.type = remove.type = 'button';
  save.setAttribute('aria-label', '保存 ' + record.username + ' 的权限');
  remove.setAttribute('aria-label', '删除 ' + record.username);
  const feedback = node('small', '', 'row-message');
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  buttons.append(save, remove);
  actions.append(buttons, feedback);
  const changed = () => record.role !== role.value || record.enabled !== enabled.checked;
  save.disabled = !changed();
  const dirty = () => {
    enabledLabel.textContent = enabled.checked ? '已启用' : '已停用';
    save.disabled = !changed();
    message(feedback);
  };
  role.addEventListener('change', dirty);
  enabled.addEventListener('change', dirty);

  async function act(deleting) {
    if (remove.disabled || (!deleting && !changed())) return;
    if (deleting && !confirm('删除账号「' + record.username + '」？账号和登录会话将失效，书库文件会保留。')) return;
    pending++;
    refresh.disabled = true;
    role.disabled = enabled.disabled = save.disabled = remove.disabled = true;
    message(feedback, deleting ? '正在删除…' : '正在保存…');
    const path = '/web/accounts/' + encodeURIComponent(record.id);
    const permissions = { role: role.value, enabled: enabled.checked };
    try {
      if (deleting) {
        await request(path, 'DELETE');
        row.remove();
        message(byId('management-message'), '已删除账号「' + record.username + '」');
      } else {
        await request(path, 'PATCH', { permissions, expected: { role: record.role, enabled: record.enabled } });
        Object.assign(record, permissions);
        message(feedback, '已保存');
      }
    } catch (error) { if (!unauthenticated(error)) message(feedback, error.message, true); }
    finally {
      pending--;
      refresh.disabled = pending > 0 || loading;
      role.disabled = enabled.disabled = remove.disabled = false;
      save.disabled = !changed();
    }
  }
  save.addEventListener('click', () => { void act(false); });
  remove.addEventListener('click', () => { void act(true); });
  return row;
}

async function loadAccounts() {
  if (loading || pending || account?.role !== 'admin') return;
  const actor = account;
  loading = refresh.disabled = true;
  message(byId('management-message'));
  try {
    const value = await request('/web/accounts');
    if (account === actor) byId('accounts').replaceChildren(...value.accounts.map(accountRow));
  } catch (error) {
    if (account === actor && !unauthenticated(error)) message(byId('management-message'), error.message, true);
  } finally { loading = refresh.disabled = false; }
}

refresh.addEventListener('click', () => { void loadAccounts(); });
tab(location.pathname === '/register', false);
request('/web/session').then((value) => {
  registrationOpen = value.registrationOpen;
  if (!account) show(value.account);
}).catch((error) => { message(byId('auth-message'), error.message, true); });
`;
