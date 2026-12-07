import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { recreateBooklibContainer } from "./recreate-container.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const project = "booklib-test-" + randomBytes(5).toString("hex");
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("BOOKLIB_"))),
  BOOKLIB_USERNAME: "booklib",
  BOOKLIB_PASSWORD: randomBytes(18).toString("base64url"),
  BOOKLIB_HOST_PORT: process.env.BOOKLIB_TEST_PORT || "18081",
  BOOKLIB_BIND: "127.0.0.1",
  BOOKLIB_DEMO: "1",
  BOOKLIB_REGISTRATION: "1"
};
env.BOOKLIB_TEST_URL = "http://127.0.0.1:" + env.BOOKLIB_HOST_PORT;

const base = ["--context", "desktop-linux", "compose", "--project-name", project, "--file", "server/compose.yaml"];
function run(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: root, env, windowsHide: true, stdio: "inherit", ...options });
  if (result.error || result.status !== 0) throw result.error || new Error(program + " 运行失败，退出码 " + result.status);
  return result.stdout;
}
const compose = (args, options) => run("docker", [...base, ...args], options);
const id = () => compose(["ps", "-q", "booklib"], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).trim();
const node = (file, ...args) => run(process.execPath, [file, ...args]);

function webUi() {
  const require = createRequire(import.meta.url);
  const electron = require(path.join(root, "desktop", "node_modules", "electron"));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-web-test-"));
  try { run(electron, ["server/scripts/smoke-web-ui.cjs", "--user-data-dir=" + profile], { timeout: 60_000 }); }
  finally {
    assert.equal(path.dirname(profile), path.resolve(os.tmpdir()));
    assert.match(path.basename(profile), /^booklib-web-test-/);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

try {
  recreateBooklibContainer(compose);
  const original = id();
  assert.ok(original);
  node("server/scripts/smoke.mjs");
  node("server/scripts/smoke-sync.mjs");
  node("server/scripts/smoke-web.mjs");
  if (!process.argv.includes("--server-only")) node(path.join("desktop", "scripts", "smoke-nas.mjs"));
  compose(["rm", "--stop", "--force", "booklib"]);
  assert.equal(id(), "");
  compose(["up", "-d", "--wait", "--wait-timeout", "60", "booklib"]);
  assert.ok(id() && id() !== original);
  node("server/scripts/smoke-sync.mjs", "--after-recreate");
  node("server/scripts/smoke-web.mjs", "--after-recreate");
  if (!process.argv.includes("--server-only") || process.argv.includes("--web-ui")) webUi();
} catch (error) {
  try { compose(["logs", "--tail", "35", "booklib"]); } catch { /* 容器尚未创建 */ }
  throw error;
} finally {
  // The randomized project and volume are created by this run and contain only synthetic data.
  compose(["down", "--volumes", "--rmi", "local"]);
}
