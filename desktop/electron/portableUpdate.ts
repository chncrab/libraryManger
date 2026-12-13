import { app, dialog } from "electron";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { UpdatePackage } from "../shared/updates";

const MARKER = "resources/booklib-package.json";
const JOB_PREFIX = ".booklib-update-";
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;

function inside(value: string, parent: string): boolean {
  const relative = path.relative(parent, value);
  return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}

function readObject<T>(file: string, maxBytes: number): T {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > maxBytes) throw new Error("更新记录无法读取");
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export function packageType(): UpdatePackage {
  try {
    const marker = readObject<{ kind?: string }>(path.join(path.dirname(process.execPath), MARKER), 512 * 1024);
    if (app.isPackaged && marker.kind === "portable") return "portable";
  } catch { /* Older installed applications have no marker. */ }
  return "installer";
}

type UpdateJob = {
  token: string; root: string; executable: string; previousVersion: string; version: string;
  userData: string; pid: number; now: number; sha256: string; size: number;
};
export type PreparedPortableUpdate = { start: () => Promise<void>; cancel: () => void };

const rootPath = () => path.dirname(process.execPath);
const workPath = (root: string, id: string) => path.join(path.dirname(root), JOB_PREFIX + id);
const workerSource = () => path.join(process.resourcesPath, "portable-update.ps1");

function startWorker(work: string, worker: string, recover = false): Promise<void> {
  const windows = process.env.SystemRoot || "C:\\Windows";
  const child = spawn(path.join(windows, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", worker,
      "-Work", work, ...(recover ? ["-Recover", "-WaitForPid", String(process.pid)] : [])],
    { cwd: path.dirname(work), detached: true, stdio: "ignore", windowsHide: true });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

function relativeFiles(root: string): string[] {
  const files: string[] = [];
  function visit(directory: string, prefix: string): void {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      if (entry.isFile()) files.push(relative);
      else if (entry.isDirectory()) visit(path.join(directory, entry.name), relative + "/");
      else throw new Error("程序目录中有链接。请选择新目录手动解压更新。");
    }
  }
  visit(root, "");
  return files;
}

export function preparePortableUpdate(archive: string, version: string, asset: { sha256: string; size: number },
  protectedPaths: string[]): PreparedPortableUpdate {
  const root = rootPath();
  if (root === path.parse(root).root || fs.realpathSync.native(root).toLowerCase() !== root.toLowerCase()) {
    throw new Error("程序应放在独立的本地目录中。请手动解压新版。");
  }
  for (const location of [app.getPath("userData"), ...protectedPaths]) {
    if (!location) continue;
    let actual = path.resolve(location);
    try { actual = fs.realpathSync.native(actual); } catch { /* A remembered data path may be offline. */ }
    if (inside(actual, root) || inside(path.resolve(location), root)) {
      throw new Error("书库或客户端配置位于程序目录内。请手动解压新版到其他目录。");
    }
  }
  const executable = path.basename(process.execPath);
  const marker = readObject<{ kind: string; arch: string; version: string; executable: string; files?: string[] }>(
    path.join(root, MARKER), 512 * 1024);
  if (marker.kind !== "portable" || marker.arch !== "x64" || marker.version !== app.getVersion() ||
      marker.executable !== executable || !Array.isArray(marker.files)) throw new Error("便携版程序标记无效，请手动更新");
  const expected = new Set(marker.files);
  if (relativeFiles(root).some((file) => !expected.has(file))) {
    throw new Error("程序目录中有额外文件。请手动解压新版到其他目录，原文件会保留。");
  }

  const token = randomUUID();
  const work = workPath(root, token);
  fs.mkdirSync(work);
  const cancel = () => fs.rmSync(work, { recursive: true, force: true });
  try {
    const worker = path.join(work, "portable-update.ps1");
    fs.copyFileSync(workerSource(), worker, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(archive, path.join(work, "package.zip"), fs.constants.COPYFILE_EXCL);
    const job: UpdateJob = { root, executable, token, previousVersion: app.getVersion(), version, userData: app.getPath("userData"),
      pid: process.pid, now: Date.now(), ...asset };
    fs.writeFileSync(path.join(work, "job.json"), JSON.stringify(job), { flag: "wx" });
    fs.writeFileSync(path.join(work, "恢复旧版.cmd"), [
      "@echo off",
      '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0portable-update.ps1" -Work "%~dp0." -Recover',
      "if errorlevel 1 pause"
    ].join("\r\n"), { flag: "wx" });
    return { start: () => startWorker(work, worker), cancel };
  } catch (error) {
    cancel();
    throw error;
  }
}

function findJob(work: string, id: string): UpdateJob | undefined {
  try {
    if (!fs.lstatSync(work).isDirectory()) return;
    const job = readObject<UpdateJob>(path.join(work, "job.json"), 8192);
    if (job.token === id && job.executable === path.basename(process.execPath) &&
        path.resolve(job.root) === job.root && workPath(job.root, id).toLowerCase() === work.toLowerCase()) return job;
  } catch { /* Missing or invalid record. */ }
}

function updateArgument(name: string): string | undefined {
  const prefix = "--booklib-update-" + name + "=";
  const value = process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  return value && UUID.test(value) ? value : undefined;
}

export function acknowledgePortableStartup(): void {
  if (!app.isPackaged || process.platform !== "win32") return;
  const id = updateArgument("ack");
  if (!id) return;
  const root = rootPath();
  const work = workPath(root, id);
  const job = findJob(work, id);
  if (job?.root === root && job.version === app.getVersion() && fs.existsSync(path.join(work, "previous"))) {
    try { fs.writeFileSync(path.join(work, "ready"), id, { flag: "wx" }); }
    catch { /* A second window need not acknowledge again. */ }
  }
}

export async function recoverPortableOnStartup(): Promise<boolean> {
  if (!app.isPackaged || process.platform !== "win32" || packageType() !== "portable") return false;
  const root = rootPath();
  const failed = updateArgument("failed");
  if (failed) {
    try {
      const work = workPath(root, failed);
      const job = findJob(work, failed);
      if (job?.root === root) {
        const record = readObject<{ reason: string }>(path.join(work, "failure.json"), 8192);
        dialog.showErrorBox("便携版更新未完成", "旧版已恢复。\n\n" + record.reason);
      }
    } catch { /* Old client can still open. */ }
    return false;
  }
  if (updateArgument("ack")) return false;
  const parent = path.dirname(root);
  const entries = path.basename(root) === "previous" && path.basename(parent).startsWith(JOB_PREFIX)
    ? [parent] : fs.readdirSync(parent).filter((name) => name.startsWith(JOB_PREFIX)).map((name) => path.join(parent, name));
  for (const work of entries) {
    const id = path.basename(work).slice(JOB_PREFIX.length);
    if (!UUID.test(id)) continue;
    const job = findJob(work, id);
    const previous = path.join(work, "previous");
    if (!job || (job.root !== root && previous !== root) || !fs.existsSync(previous)) continue;
    // Acknowledged replacements are already safe to run. The worker may still be cleaning up.
    if (root === job.root && fs.existsSync(path.join(work, "ready"))) continue;
    await startWorker(work, workerSource(), true);
    return true;
  }
  return false;
}
