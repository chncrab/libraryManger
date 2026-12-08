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
    <section class="auth card" id="setup" aria-labelledby="setup-title" hidden>
      <h1 id="setup-title">首次设置</h1>
      <form id="setup-form">
        <fieldset id="setup-identity"><legend>管理员账号</legend>
          <label><span id="setup-secret-label">首次设置码</span><input name="current" type="password" required maxlength="512"></label>
          <label>登录账号<input name="username" autocomplete="username" required maxlength="40"></label>
          <label>显示昵称<input name="nickname" required maxlength="48"></label>
          <label><span id="setup-password-label">管理员密码</span><input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="512"></label>
          <button id="setup-forward" type="button">下一步</button>
        </fieldset>
        <fieldset id="setup-library" hidden><legend>共享书库</legend>
          <img class="setup-cover" id="setup-cover" alt="书库封面预览" hidden>
          <p id="setup-preview"></p>
          <label>书库名称<input name="library" required maxlength="100"></label>
          <label>默认展示<select name="layout"><option value="grid">书架</option><option value="table">列表</option></select></label>
          <div class="actions"><button id="setup-back" type="button" class="secondary">返回</button><button type="submit">完成设置</button></div>
        </fieldset>
      </form>
      <p id="setup-message" class="message" role="status" hidden></p>
    </section>
    <section class="auth card" id="auth" aria-labelledby="auth-title" hidden>
      <h1 id="auth-title">书库账号</h1>
      <form id="login-form">
        <label>登录账号<input name="username" autocomplete="username" required maxlength="100"></label>
        <label>密码<input name="password" type="password" autocomplete="current-password" required maxlength="512"></label>
        <button type="submit">登录</button>
      </form>
      <p id="auth-message" class="message" role="status" hidden></p>
    </section>
    <section class="card member" id="member" aria-labelledby="member-title" hidden>
      <h1 id="member-title">已登录</h1>
      <p>在 Windows 客户端输入 <strong id="server-address"></strong>，用当前账号连接书库。</p>
      <p id="member-message" class="message" role="status" hidden></p>
    </section>
    <section class="card" id="profile" aria-labelledby="profile-title" hidden>
      <div class="section-header"><h1 id="profile-title">我的资料</h1><img class="avatar" id="own-avatar" alt="" hidden></div>
      <form id="profile-form">
        <label>显示昵称<input name="nickname" required maxlength="48"></label>
        <label>上传头像<input name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp"></label>
        <div class="actions"><button type="submit">保存资料</button><button type="button" id="remove-avatar" class="secondary" hidden>移除头像</button></div>
      </form>
      <p id="profile-message" class="message" role="status" hidden></p>
    </section>
    <section class="card management" id="management" aria-labelledby="management-title" hidden>
      <div class="section-header"><h1 id="management-title">账号管理</h1><button id="refresh" class="secondary">刷新</button></div>
      <form id="create-form" class="create-form">
        <label>登录账号<input name="username" required maxlength="40" autocomplete="off"></label>
        <label>显示昵称<input name="nickname" required maxlength="48"></label>
        <label>初始密码<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="512"></label>
        <button type="submit">创建读者</button>
      </form>
      <p id="management-message" class="message" role="status" hidden></p>
      <div class="table-wrap" role="region" aria-label="书库账号列表" tabindex="0">
        <table><thead><tr><th scope="col">账号</th><th scope="col">角色</th><th scope="col">登录状态</th><th scope="col">权限</th><th scope="col">操作</th></tr></thead>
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
form { display: grid; gap: .85rem; }
form label { display: grid; gap: .3rem; }
form small { color: var(--muted); margin-top: -.55rem; }
fieldset { display: grid; gap: .8rem; margin: 0; padding: .6rem 0 0; border: 0; }
legend { font-weight: 650; }
#login-form, #setup-form, #profile-form, .create-form { margin-top: 1rem; }
#profile-form { max-width: 30rem; }
.create-form { grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); align-items: end; }
.avatar { width: 2.5rem; height: 2.5rem; object-fit: cover; border-radius: 50%; }
.setup-cover { width: 4.25rem; height: 5.75rem; object-fit: cover; border-radius: .3rem; }
.account-name .avatar { float: left; margin-right: .6rem; }
.grants { display: grid; gap: .2rem; }
.grants label { display: flex; align-items: center; gap: .3rem; white-space: nowrap; }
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
const setupForm = byId('setup-form');
const profileForm = byId('profile-form');
const createForm = byId('create-form');
const refresh = byId('refresh');
const roleNames = { admin: '管理员', member: '读者' };
const grantNames = { reading: '更新个人阅读', metadata: '维护书籍信息', addBooks: '新增书籍', deleteBooks: '删除书籍' };
let account = null;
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

function show(next, updateAddress = false) {
  account = next;
  const admin = account?.role === 'admin';
  byId('auth').hidden = !!account;
  byId('signed-in').hidden = !account;
  byId('member').hidden = !account || admin;
  byId('management').hidden = !admin;
  byId('profile').hidden = !account;
  if (account) {
    byId('current-account').textContent = account.nickname;
    byId('server-address').textContent = location.origin;
    if (updateAddress || admin) history.replaceState(null, '', admin ? '/admin' : '/');
    if (admin) void loadAccounts();
    const active = account;
    request('/web/profile').then((profile) => { if (account === active) setProfile(profile); })
      .catch((error) => { if (account === active) message(byId('profile-message'), error.message, true); });
  } else {
    byId('accounts').replaceChildren();
    profileForm.reset();
    byId('own-avatar').removeAttribute('src');
    if (updateAddress || location.pathname !== '/') history.replaceState(null, '', '/');
  }
}

function unauthenticated(error) {
  if (error.status !== 401) return false;
  show(null, true);
  message(byId('auth-message'), '登录已失效，请重新登录', true);
  return true;
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const { username, password } = Object.fromEntries(new FormData(loginForm));
  const button = loginForm.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  message(byId('auth-message'));
  try {
    const value = await request('/web/session', 'POST', { username: username.trim(), password });
    loginForm.reset();
    show(value.account, true);
  } catch (error) { message(byId('auth-message'), error.message, true); }
  finally { button.disabled = false; }
});

function setupStep(library) {
  byId('setup-identity').hidden = library;
  byId('setup-library').hidden = !library;
  (library ? setupForm.elements.library : setupForm.elements.current).focus();
}

byId('setup-forward').addEventListener('click', async (event) => {
  for (const field of byId('setup-identity').querySelectorAll('input')) if (!field.reportValidity()) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { cover } = await request('/web/setup/preview', 'POST', { current: setupForm.elements.current.value });
    const image = byId('setup-cover');
    if (cover) image.src = cover;
    image.hidden = !cover;
    message(byId('setup-message'));
    setupStep(true);
  } catch (error) { message(byId('setup-message'), error.message, true); }
  finally { button.disabled = false; }
});
byId('setup-back').addEventListener('click', () => setupStep(false));
setupForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (byId('setup-library').hidden) return;
  const data = Object.fromEntries(new FormData(setupForm));
  const button = setupForm.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    await request('/web/setup', 'POST', data);
    setupForm.reset();
    byId('setup').hidden = true;
    show(null, true);
    loginForm.elements.username.value = data.username.trim();
    loginForm.elements.password.focus();
    message(byId('auth-message'), '首次设置完成，请登录');
  } catch (error) { message(byId('setup-message'), error.message, true); }
  finally { button.disabled = false; }
});

function setProfile(profile) {
  byId('current-account').textContent = profile.nickname;
  profileForm.elements.nickname.value = profile.nickname;
  const avatar = byId('own-avatar');
  avatar.hidden = !profile.avatar;
  byId('remove-avatar').hidden = !profile.avatar;
  if (profile.avatar) avatar.src = profile.avatar;
  else avatar.removeAttribute('src');
}

async function editProfile(remove) {
  const status = byId('profile-message');
  const submit = profileForm.querySelector('button[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const patch = { nickname: profileForm.elements.nickname.value };
    const file = profileForm.elements.avatar.files[0];
    if (remove) patch.avatar = null;
    else if (file) {
      if (file.size > 480 * 1024 - 64) throw new Error('请选择小于 480 KB 的图片');
      patch.avatar = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('无法读取图片'));
        reader.readAsDataURL(file);
      });
    }
    const profile = await request('/web/profile', 'PATCH', patch);
    profileForm.elements.avatar.value = '';
    setProfile(profile);
    if (account?.role === 'admin') void loadAccounts();
    message(status, '资料已保存');
  } catch (error) { if (!unauthenticated(error)) message(status, error.message, true); }
  finally { submit.disabled = false; }
}
profileForm.addEventListener('submit', (event) => { event.preventDefault(); void editProfile(false); });
byId('remove-avatar').addEventListener('click', () => { void editProfile(true); });

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = createForm.querySelector('button');
  button.disabled = true;
  try {
    await request('/web/accounts', 'POST', Object.fromEntries(new FormData(createForm)));
    createForm.reset();
    await loadAccounts();
    message(byId('management-message'), '读者账号已创建');
  } catch (error) { if (!unauthenticated(error)) message(byId('management-message'), error.message, true); }
  finally { button.disabled = false; }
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
  const name = node('td', '', 'account-name');
  if (record.hasAvatar) {
    const avatar = node('img', '', 'avatar');
    avatar.alt = '';
    avatar.src = '/web/accounts/' + encodeURIComponent(record.id) + '/avatar';
    name.append(avatar);
  }
  name.append(node('strong', record.nickname), node('small', record.username));
  const roleCell = node('td');
  const enabledCell = node('td');
  const grantCell = node('td');
  const actions = node('td');
  row.append(name, roleCell, enabledCell, grantCell, actions);
  if (record.owner || record.id === account.id) {
    name.append(node('small', record.owner ? '初始管理员' : '当前账号'));
    roleCell.textContent = roleNames[record.role];
    enabledCell.textContent = record.enabled ? '已启用' : '已停用';
    grantCell.textContent = '全部';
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
  const grantList = node('div', '', 'grants');
  const checks = Object.entries(grantNames).map(([key, label]) => {
    const wrapper = node('label');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = record.grants[key];
    wrapper.append(box, node('span', label));
    grantList.append(wrapper);
    return [key, box];
  });
  grantCell.append(grantList);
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
  const changed = () => record.role !== role.value || record.enabled !== enabled.checked ||
    checks.some(([key, box]) => record.grants[key] !== box.checked);
  save.disabled = !changed();
  const dirty = () => {
    enabledLabel.textContent = enabled.checked ? '已启用' : '已停用';
    save.disabled = !changed();
    message(feedback);
  };
  role.addEventListener('change', dirty);
  enabled.addEventListener('change', dirty);
  checks.forEach(([, box]) => box.addEventListener('change', dirty));

  async function act(deleting) {
    if (remove.disabled || (!deleting && !changed())) return;
    if (deleting && !confirm('删除「' + record.nickname + '」及其个人阅读记录？共享书库会保留。')) return;
    pending++;
    refresh.disabled = true;
    role.disabled = enabled.disabled = save.disabled = remove.disabled = true;
    checks.forEach(([, box]) => { box.disabled = true; });
    message(feedback, deleting ? '正在删除…' : '正在保存…');
    const path = '/web/accounts/' + encodeURIComponent(record.id);
    const permissions = { role: role.value, enabled: enabled.checked, grants: Object.fromEntries(checks.map(([key, box]) => [key, box.checked])) };
    try {
      if (deleting) {
        await request(path, 'DELETE');
        row.remove();
        message(byId('management-message'), '已删除账号「' + record.username + '」');
      } else {
        await request(path, 'PATCH', { permissions, expected: { role: record.role, enabled: record.enabled, grants: record.grants } });
        Object.assign(record, permissions);
        message(feedback, '已保存');
      }
    } catch (error) { if (!unauthenticated(error)) message(feedback, error.message, true); }
    finally {
      pending--;
      refresh.disabled = pending > 0 || loading;
      role.disabled = enabled.disabled = remove.disabled = false;
      checks.forEach(([, box]) => { box.disabled = false; });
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
async function start() {
  try {
    const { setup } = await request('/web/setup');
    if (!setup) { show((await request('/web/session')).account); return; }
    byId('setup').hidden = false;
    history.replaceState(null, '', '/setup');
    setupForm.elements.username.value = setup.username;
    setupForm.elements.nickname.value = setup.nickname;
    setupForm.elements.library.value = setup.library;
    setupForm.elements.password.required = !setup.upgrade;
    if (setup.upgrade) {
      byId('setup-secret-label').textContent = '原管理员密码';
      byId('setup-password-label').textContent = '新密码（留空则沿用原密码）';
    }
    byId('setup-preview').textContent = setup.books + ' 本书 · 管理员阅读记录 ' + setup.readings + ' 条';
    setupStep(false);
  } catch (error) { show(null); message(byId('auth-message'), error.message, true); }
}
void start();
`;
