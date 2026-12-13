import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recreateBooklibContainer } from "./recreate-container.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const configRoot = process.env.LOCALAPPDATA;
if (!configRoot) throw new Error("此命令需要在 Windows 上运行");
const config = path.join(configRoot, "booklib", "docker", "local.env");
const version = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const docker = (args, options = {}) => spawnSync("docker", args, { cwd: root, windowsHide: true, ...options });
const personalProject = "booklib-personal";

function hasExistingComposeVolumes(volumeList, project) {
  const volumes = new Set(volumeList.trim().split(/\r?\n/));
  const expected = [`${project}_config`, `${project}_library`];
  const missing = expected.filter((name) => !volumes.has(name));
  if (missing.length === expected.length) return false;
  if (missing.length > 0) throw new Error(`个人书库数据卷缺失：${missing[0]}`);
  return true;
}

const engine = docker(["info", "--format", "{{.OSType}}"], { encoding: "utf8" });
if (engine.status !== 0 || engine.stdout.trim() !== "linux") {
  throw new Error("请先启动 Docker Desktop 的 Linux 引擎");
}
const personalVolumes = docker([
  "volume", "ls", "--filter", `label=com.docker.compose.project=${personalProject}`, "--format", "{{.Name}}"
], { encoding: "utf8" });
if (personalVolumes.status !== 0) throw personalVolumes.error || new Error("无法检查个人书库数据卷");
const hasPersonalLibrary = hasExistingComposeVolumes(personalVolumes.stdout, personalProject);
fs.mkdirSync(path.dirname(config), { recursive: true, mode: 0o700 });
try {
  fs.writeFileSync(config, [
    "BOOKLIB_USERNAME=booklib",
    "BOOKLIB_PASSWORD=" + randomBytes(18).toString("base64url"),
    "BOOKLIB_DEMO=1",
    "BOOKLIB_BIND=127.0.0.1",
    "BOOKLIB_HOST_PORT=18080",
    ""
  ].join("\n"), { flag: "wx", mode: 0o600 });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}

const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("BOOKLIB_")));

function deploy(projectName, overrides = {}) {
  const project = ["compose", "--project-name", projectName, "--file", "server/compose.yaml", "--env-file", config];
  const run = (args) => {
    const result = docker([...project, ...args], { stdio: "inherit", env: { ...env, ...overrides } });
    if (result.error || result.status !== 0) {
      throw result.error || new Error(`本机部署失败（${projectName}）：${args[0]}`);
    }
  };
  recreateBooklibContainer(run);
  run(["exec", "-T", "booklib", "node", "-e", `
    fetch("http://127.0.0.1:8080/api/v1").then(async (response) => {
      if (!response.ok) throw new Error("Version endpoint returned " + response.status);
      const { serverVersion } = await response.json();
      if (serverVersion !== process.argv[1]) throw new Error("Unexpected server version: " + serverVersion);
    });
  `, version]);
  console.log(`本机书库 ${projectName} 已重建，v${version} 健康检查通过。`);
}

deploy("server");
if (hasPersonalLibrary) {
  deploy(personalProject, {
    BOOKLIB_DEMO: "0",
    BOOKLIB_BIND: "127.0.0.1",
    BOOKLIB_HOST_PORT: "18082",
    BOOKLIB_LIBRARY_DIR: "library",
    BOOKLIB_CONFIG_DIR: "config"
  });
}
console.log("初始登录配置保存在 " + config);
