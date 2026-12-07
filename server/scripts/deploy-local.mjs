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
const project = ["compose", "--project-name", "server", "--file", "server/compose.yaml"];
const docker = (args, options = {}) => spawnSync("docker", args, { cwd: root, windowsHide: true, ...options });

const engine = docker(["info", "--format", "{{.OSType}}"], { encoding: "utf8" });
if (engine.status !== 0 || engine.stdout.trim() !== "linux") {
  throw new Error("请先启动 Docker Desktop 的 Linux 引擎");
}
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
recreateBooklibContainer((args) => {
  const result = docker([...project, "--env-file", config, ...args], { stdio: "inherit", env });
  if (result.error || result.status !== 0) throw result.error || new Error("本机部署失败：" + args[0]);
});
console.log("本机书库容器已重建并通过健康检查。初始登录配置保存在 " + config);
