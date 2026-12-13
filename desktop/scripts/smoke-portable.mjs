import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const desktop = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const [oldDir, newDir] = process.argv.slice(2).map((value) => fs.realpathSync(value));
assert.ok(oldDir && newDir, "Provide two isolated win-unpacked fixtures");
const marker = (directory) => JSON.parse(fs.readFileSync(path.join(directory, "resources/booklib-package.json"), "utf8"));
const old = marker(oldDir);
const newer = marker(newDir);
assert.equal(old.kind, "portable");
assert.equal(newer.kind, "portable");
assert.notEqual(old.version, newer.version);
assert.equal(old.executable, newer.executable);
const workerScript = path.join(desktop, "build", "portable-update.ps1");
const powershell = path.join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
const temp = fs.mkdtempSync(path.join(desktop, ".smoke-portable-"));
let pc = path.join(temp, "program");
let executable = path.join(pc, old.executable);
const profile = path.join(temp, "profile with spaces");
const library = path.join(temp, "library");
const env = { ...process.env, BOOKLIB_ROOT: library };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
const markerPath = path.join(profile, "nas-login.json");
const skin = path.join(profile, "skins", "test-preservation.txt");
fs.mkdirSync(path.dirname(skin), { recursive: true });
fs.mkdirSync(library);
fs.writeFileSync(markerPath, '{"fixture":true}');
fs.writeFileSync(skin, "local skin file");
const maintenance = path.join(library, "keep.txt");
fs.writeFileSync(maintenance, "synthetic library");
const port = 9379;

function run(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: temp, env, encoding: "utf8", windowsHide: true, ...options });
  if (result.error || result.status !== 0) throw result.error || new Error(result.stderr || result.stdout || program);
  return result.stdout;
}

function stopFixture() {
  const testPaths = ["program", "rollback-program", "interrupted-program"].map((folder) =>
    "'" + path.join(temp, folder, old.executable).replaceAll("'", "''") + "'").join(",");
  run(powershell, ["-NoProfile", "-NonInteractive", "-Command",
    `$testPrograms=@(${testPaths}); Get-CimInstance Win32_Process | Where-Object { $testPrograms -contains $_.ExecutablePath } | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }`]);
}

function makeZip(directory, file) {
  run("tar.exe", ["-a", "-cf", file, ...fs.readdirSync(directory)], { cwd: directory });
}

function makeJob(zip, pid = 0) {
  const token = randomUUID();
  const folder = path.join(temp, ".booklib-update-" + token);
  fs.mkdirSync(folder);
  fs.copyFileSync(workerScript, path.join(folder, "portable-update.ps1"));
  const size = zip ? fs.statSync(zip).size : 0;
  const sha256 = zip ? createHash("sha256").update(fs.readFileSync(zip)).digest("hex") : "";
  if (zip) fs.copyFileSync(zip, path.join(folder, "package.zip"));
  fs.writeFileSync(path.join(folder, "job.json"), JSON.stringify({
    token, root: pc, executable: old.executable, userData: profile,
    previousVersion: old.version, version: newer.version, pid, now: Date.now(), size, sha256
  }));
  return folder;
}

const worker = (folder, ...args) => spawn(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
  path.join(folder, "portable-update.ps1"), "-Work", folder, ...args], { cwd: temp, env, stdio: "inherit", windowsHide: true });

function exitOf(child, timeout = 120_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error("Fixture timed out")); }, timeout);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", (code) => { clearTimeout(timer); resolve(code); });
  });
}

async function browserEndpoint() {
  for (let i = 0; i < 80; i++) {
    const result = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) })
      .then((response) => response.json()).catch(() => undefined);
    if (result?.webSocketDebuggerUrl) return result.webSocketDebuggerUrl;
    await delay(200);
  }
  throw new Error("Packaged client did not start");
}

function expectData() {
  assert.equal(fs.readFileSync(markerPath, "utf8"), '{"fixture":true}');
  assert.equal(fs.readFileSync(skin, "utf8"), "local skin file");
  assert.equal(fs.readFileSync(maintenance, "utf8"), "synthetic library");
}

try {
  const zip = path.join(temp, "new.zip");
  makeZip(newDir, zip);
  fs.cpSync(oldDir, pc, { recursive: true });
  const current = spawn(executable, ["--user-data-dir=" + profile, "--remote-debugging-port=" + port, "--disable-gpu"],
    { cwd: temp, env, stdio: "ignore", windowsHide: true });
  const closed = exitOf(current, 30_000);
  const endpoint = await browserEndpoint();
  const update = makeJob(zip, current.pid);
  const swapping = exitOf(worker(update));
  await delay(600);
  assert.equal(marker(pc).version, old.version, "Worker must wait for original program");
  const connection = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    connection.addEventListener("open", resolve, { once: true });
    connection.addEventListener("error", reject, { once: true });
  });
  connection.send(JSON.stringify({ id: 1, method: "Browser.close" }));
  assert.equal(await closed, 0);
  connection.close();
  const completion = await swapping;
  const report = path.join(update, "failure.json");
  assert.equal(completion, 0, fs.existsSync(report) ? fs.readFileSync(report, "utf8") : "Worker failed without a recovery report");
  assert.equal(marker(pc).version, newer.version);
  assert.equal(fs.existsSync(update), false, "Old directory should be removed after startup acknowledgement");
  expectData();
  stopFixture();
  await delay(1000);

  pc = path.join(temp, "rollback-program");
  executable = path.join(pc, old.executable);
  fs.cpSync(oldDir, pc, { recursive: true });
  const changed = path.join(temp, "bad-start");
  fs.cpSync(newDir, changed, { recursive: true });
  fs.copyFileSync(path.join(process.env.SystemRoot, "System32", "where.exe"), path.join(changed, old.executable));
  const brokenZip = path.join(temp, "broken.zip");
  makeZip(changed, brokenZip);
  const failure = makeJob(brokenZip);
  assert.equal(await exitOf(worker(failure)), 1);
  assert.equal(marker(pc).version, old.version);
  assert.match(fs.readFileSync(path.join(failure, "failure.json"), "utf8"), /did not confirm startup/);
  expectData();
  stopFixture();
  await delay(1000);

  pc = path.join(temp, "interrupted-program");
  const interrupted = makeJob();
  fs.cpSync(oldDir, path.join(interrupted, "previous"), { recursive: true });
  assert.equal(await exitOf(worker(interrupted, "-Recover")), 0);
  assert.equal(marker(pc).version, old.version);
  assert.match(fs.readFileSync(path.join(interrupted, "failure.json"), "utf8"), /previous update stopped/);
  expectData();
  console.log("便携更新冒烟通过：等待旧程序退出、真实 ZIP 替换、启动确认、失败回退、中断恢复和用户资料保留");
} finally {
  stopFixture();
  await delay(1000);
  const resolved = fs.realpathSync(temp);
  assert.equal(path.dirname(resolved), desktop);
  assert.match(path.basename(resolved), /^\.smoke-portable-/);
  fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 6, retryDelay: 400 });
}
