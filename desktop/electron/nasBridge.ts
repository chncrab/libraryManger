import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, dialog, shell, type BrowserWindow } from "electron";
import { callNasCommand, disconnectNas, nasConnection, nasOnline, nasSessionRequest } from "./nasClient";
import { NAS_DEVICE_CHANNELS } from "../shared/nasCommands";
import type { NasConnection } from "../shared/nas";
import type { LibraryOpenResult, ReviewIoSummary } from "../shared/types";
import { watchNasReviews } from "./nasReviewMirror";
import { skinPackageFiles } from "./services/skinService";
import type { SkinInstallResult, SkinListResult } from "../shared/skins";
import { nasLocalLibrary } from "./nasSync";
import { writeSyncJson } from "./services/syncSnapshot";

type Upload = { name: string; data: string };
type Transfer = { id: string; entries: { name: string; size: number }[]; result: ReviewIoSummary | null };
type Context = {
  win: BrowserWindow;
  openLocal: (root: string) => Promise<LibraryOpenResult>;
  runLocal: () => unknown;
};

const images = [{ name: "图片", extensions: ["jpg", "jpeg", "png", "webp", "gif", "bmp"] }];
const markdown = [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }];
const backupFilters = [{ name: "SQLite", extensions: ["db", "sqlite", "bak"] }];
const localCache = () => path.join(app.getPath("userData"), "nas-downloads");

function asUpload(file: string, max: number): Upload {
  const before = fs.lstatSync(file);
  if (!before.isFile() || before.size > max) throw new Error("文件不可用或超出大小限制");
  const data = fs.readFileSync(file);
  if (data.length > max) throw new Error("文件过大");
  return { name: path.basename(file), data: data.toString("base64") };
}

function asBackup(file: string) {
  const content = asUpload(file, 60 * 1024 * 1024);
  const dir = path.dirname(file);
  const marker = path.join(dir, ".complete");
  const reviews = path.join(dir, "reviews");
  if (!fs.existsSync(marker) || !fs.existsSync(reviews) || !fs.lstatSync(reviews).isDirectory()) return content;
  return {
    ...content,
    marker: asUpload(marker, 256),
    reviews: fs.readdirSync(reviews, { withFileTypes: true }).filter((entry) => entry.isFile() && /\.md$/i.test(entry.name))
      .map((entry) => asUpload(path.join(reviews, entry.name), 2 * 1024 * 1024))
  };
}

function inSession(origin: NasConnection): void {
  if (nasConnection() !== origin) throw new Error("NAS 书库已切换");
}

function safeParts(name: string): string[] {
  const parts = name.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || /[\\:*?"<>|\u0000-\u001f]/.test(p) ||
      /[ .]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) {
    throw new Error("NAS 返回了不兼容的文件名");
  }
  return parts;
}

async function download(origin: NasConnection, transfer: Transfer, target: string): Promise<number> {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "booklib-nas-download-"));
  try {
    for (const [index, entry] of transfer.entries.entries()) {
      const local = path.join(stage, ...safeParts(entry.name));
      if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw new Error("NAS 返回的文件大小无效");
      fs.mkdirSync(path.dirname(local), { recursive: true });
      const fd = fs.openSync(local, "wx");
      try {
        for (let offset = 0; offset < entry.size;) {
          inSession(origin);
          const data = await callNasCommand<string>("files:chunk", [transfer.id, index, offset]);
          const bytes = Buffer.from(data, "base64");
          if (!bytes.length || offset + bytes.length > entry.size) throw new Error("NAS 文件传输不完整");
          const written = fs.writeSync(fd, bytes, 0, bytes.length, offset);
          if (written !== bytes.length) throw new Error("文件未完全保存");
          offset += written;
        }
      } finally { fs.closeSync(fd); }
    }
    fs.mkdirSync(target, { recursive: true });
    let count = 0;
    for (const entry of transfer.entries) {
      const parts = safeParts(entry.name);
      const local = path.join(stage, ...parts);
      let dest = target;
      for (const part of parts.slice(0, -1)) {
        dest = path.join(dest, part);
        fs.mkdirSync(dest, { recursive: true });
        if (!fs.lstatSync(dest).isDirectory()) throw new Error("目标目录不可用");
      }
      const name = parts[parts.length - 1];
      const file = path.join(dest, name);
      try {
        fs.copyFileSync(local, file, fs.constants.COPYFILE_EXCL);
        count++;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    return count;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
    if (nasConnection() === origin) void callNasCommand("files:close", [transfer.id]).catch(() => undefined);
  }
}

function chooseFolder(win: BrowserWindow, title: string) {
  return dialog.showOpenDialog(win, { title, properties: ["openDirectory", "createDirectory"] });
}

async function exportTo(origin: NasConnection, kind: "reviews" | "library" | "backup" | "installation", target: string, ref?: string) {
  inSession(origin);
  const transfer = await callNasCommand<Transfer>("files:export", [kind, ref]);
  const files = await download(origin, transfer, target);
  return { files, summary: transfer.result };
}

export async function handleNasChannel(channel: string, args: unknown[], ctx: Context): Promise<unknown> {
  const { win, openLocal, runLocal } = ctx;
  const origin = nasConnection();
  if (channel === "startup:open") return { hasLibrary: !!origin, error: "" };
  if (NAS_DEVICE_CHANNELS.has(channel) || channel === "skins:exportTemplate") {
    const result = await runLocal();
    if (/^library:(choose|open|default)$/.test(channel) && (result as LibraryOpenResult | null)?.ok) {
      await disconnectNas();
    }
    return result;
  }
  if (!origin) throw new Error("请重新登录 NAS");
  if (channel === "books:update") {
    return callNasCommand(channel, args[3] ? [args[0], args[1], args[3]] : args.slice(0, 2), args[2], args[4] === true);
  }

  if (channel.startsWith("skins:")) {
    if (channel === "skins:list") {
      const local = await runLocal() as SkinListResult;
      const cache = path.join(localCache(), "skins-" + path.basename(nasLocalLibrary(origin)) + ".json");
      try {
        const catalog = await nasSessionRequest<SkinListResult>("/skins");
        try { fs.mkdirSync(path.dirname(cache), { recursive: true }); writeSyncJson(cache, catalog); }
        catch { /* The server catalog is still usable. */ }
        return { ...catalog, safeMode: local.safeMode };
      } catch {
        inSession(origin);
        try { return { ...JSON.parse(fs.readFileSync(cache, "utf8")), safeMode: local.safeMode }; }
        catch { return { ...local, packs: [], dir: "/config/skins" }; }
      }
    }
    if (channel === "skins:openDir") return { ok: false, msg: "请在 NAS 上打开 Compose 挂载的配置目录" };
    if (!origin.admin) return { ok: false, msg: "只有管理员可以管理 NAS 皮肤包" };
    if (channel === "skins:uninstall") return nasSessionRequest("/skins/remove", { id: args[0] });
    let source = typeof args[0] === "string" ? args[0] : "";
    if (channel === "skins:installDir" || channel === "skins:installZip") {
      const choice = await dialog.showOpenDialog(win, channel === "skins:installDir" ?
        { title: "选择上传到 NAS 的皮肤目录", properties: ["openDirectory"] } :
        { title: "选择上传到 NAS 的皮肤包", filters: [{ name: "皮肤压缩包", extensions: ["zip"] }], properties: ["openFile"] });
      if (choice.canceled || !choice.filePaths[0]) return { ok: false, canceled: true };
      source = choice.filePaths[0];
    }
    try {
      inSession(origin);
      const files = skinPackageFiles(source);
      let result = await nasSessionRequest<SkinInstallResult>("/skins", { files, overwrite: args[1] === true });
      if (!result.ok && result.conflict) {
        const choice = await dialog.showMessageBox(win, { type: "question", message: `替换 NAS 上的皮肤「${result.existingName}」？`,
          buttons: ["取消", "替换"], defaultId: 0, cancelId: 0, noLink: true });
        if (choice.response !== 1) return { ok: false, canceled: true };
        inSession(origin);
        result = await nasSessionRequest<SkinInstallResult>("/skins", { files, overwrite: true });
      }
      return result;
    } catch (error) { return { ok: false, msg: error instanceof Error ? error.message : "无法上传皮肤包" }; }
  }

  const run = <T>(name: string, ...input: unknown[]) => {
    inSession(origin);
    return callNasCommand<T>(name, input);
  };
  const dirName = (name: string) => path.join(localCache(), Buffer.from(origin.address).toString("base64url"), name);
  const uniqueFolder = (root: string, name: string) => {
    fs.mkdirSync(root, { recursive: true });
    return fs.mkdtempSync(path.join(root, name + "-"));
  };
  const publish = (topic: string) => { if (!win.isDestroyed()) win.webContents.send(topic); };

  switch (channel) {
    case "app:info": {
      const data = await run<{ books: number; reviews: number; orphans: number }>("data:info").catch((error) => {
        inSession(origin);
        if (nasOnline()) throw error;
        return { books: 0, reviews: 0, orphans: 0 };
      });
      return { version: app.getVersion(), hasLibrary: true, libraryRoot: origin.address, dbFile: origin.address,
        reviewDir: origin.address + "/reviews", bookCount: data.books, reviewCount: data.reviews, orphanCount: data.orphans };
    }
    case "data:info": {
      const data = await run<object>(channel);
      return { ...data, dir: origin.address };
    }
    case "review:watch":
      return { ok: true };
    case "reviews:dirInfo": {
      const data = await run<object>(channel);
      return { ...data, dir: origin.address + "/reviews" };
    }
    case "covers:pick":
    case "fields:pickImage": {
      const chosen = await dialog.showOpenDialog(win, {
        title: channel === "covers:pick" ? "选择封面" : "选择图片",
        filters: images, properties: ["openFile"]
      });
      if (chosen.canceled || !chosen.filePaths[0]) return { ok: false, msg: "没有选择图片" };
      const upload = asUpload(chosen.filePaths[0], 12 * 1024 * 1024);
      if (channel === "covers:pick") {
        const [bookId, editionId] = args;
        return run("covers:upload", bookId, upload, ...(editionId ? [editionId] : []));
      }
      return run("fields:uploadImage", ...args, upload);
    }
    case "reviews:importFiles":
    case "reviews:importFolder": {
      const folder = channel === "reviews:importFolder";
      const chosen = await dialog.showOpenDialog(win, {
        title: folder ? "选择放着书评 md 的文件夹" : "选择书评 Markdown 文件",
        properties: folder ? ["openDirectory"] : ["openFile", "multiSelections"],
        filters: markdown
      });
      if (chosen.canceled || !chosen.filePaths[0]) return null;
      const files = folder ? fs.readdirSync(chosen.filePaths[0], { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.(md|markdown|txt)$/i.test(entry.name))
        .map((entry) => path.join(chosen.filePaths[0], entry.name)) : chosen.filePaths;
      const combined: ReviewIoSummary = { added: 0, updated: 0, orphan: 0, skipped: 0, written: 0, msgs: [] };
      for (let at = 0; at < files.length; at += 20) {
        const uploads = files.slice(at, at + 20).map((file) => asUpload(file, 2 * 1024 * 1024));
        const row = await run<ReviewIoSummary>("reviews:importUpload", uploads);
        for (const key of ["added", "updated", "orphan", "skipped", "written"] as const) combined[key] += row[key];
        combined.msgs.push(...row.msgs);
      }
      return combined;
    }
    case "reviews:export": {
      const chosen = await chooseFolder(win, "把书评导出到哪里");
      if (chosen.canceled || !chosen.filePaths[0]) return null;
      const { files, summary } = await exportTo(origin, "reviews", chosen.filePaths[0]);
      return summary && { ...summary, dir: chosen.filePaths[0], written: files };
    }
    case "reviews:openDir":
    case "library:reveal": {
      const scope = channel === "reviews:openDir" ? "reviews" : "library";
      const target = uniqueFolder(dirName(scope), scope === "reviews" ? "书评" : "书库");
      await exportTo(origin, scope, target);
      watchNasReviews(origin, scope === "reviews" ? target : path.join(target, "reviews"));
      return !(await shell.openPath(target));
    }
    case "library:copyTo":
    case "library:migrate": {
      const migrate = channel === "library:migrate";
      const includeConfig = !migrate && args[0] === true;
      const chosen = await chooseFolder(win, migrate ? "选择书库迁移目标目录" : includeConfig ? "选择完整备份保存目录" : "选择书库导出目录");
      if (chosen.canceled || !chosen.filePaths[0]) return null;
      const target = migrate ? chosen.filePaths[0] : uniqueFolder(chosen.filePaths[0], includeConfig ? "书库与配置" : "我的书库");
      if (migrate && fs.readdirSync(target).length) return { ok: false, msg: "请选择空目录迁移书库" };
      const { files } = await exportTo(origin, includeConfig ? "installation" : "library", target);
      if (migrate) {
        const opened = await openLocal(target);
        if (!opened.ok) return opened;
        await disconnectNas();
      }
      return { ok: true, dir: target, files, oldDir: origin.address };
    }
    case "backup:now": {
      const target = await chooseFolder(win, "选择备份保存到哪里");
      if (target.canceled || !target.filePaths[0]) return null;
      const snapshot = await run<{ file: string }>("backup:now");
      const dir = uniqueFolder(target.filePaths[0], "library");
      await exportTo(origin, "backup", dir, snapshot.file);
      return { ok: true, file: path.join(dir, "library.db") };
    }
    case "backup:openDir": {
      const target = dirName("backups");
      const backups = await run<{ file: string }[]>("backup:list");
      fs.mkdirSync(target, { recursive: true });
      for (const backup of backups) {
        const prefix = safeParts(backup.file)[0].replace(/\.db$/i, "");
        const dir = path.join(target, prefix);
        if (!fs.existsSync(path.join(dir, "library.db"))) await exportTo(origin, "backup", dir, backup.file);
      }
      return !(await shell.openPath(target));
    }
    case "backup:restore": {
      let source = typeof args[0] === "string" ? args[0] : "";
      let local = false;
      if (!source) {
        const chosen = await dialog.showOpenDialog(win, { title: "选择要恢复的备份", properties: ["openFile"], filters: backupFilters });
        if (chosen.canceled || !chosen.filePaths[0]) return null;
        source = chosen.filePaths[0];
        local = true;
      }
      const decision = await dialog.showMessageBox(win, {
        type: "warning", defaultId: 0, cancelId: 0, buttons: ["取消", "恢复备份"],
        message: "用这份备份恢复当前 NAS 书库？", detail: "恢复前会在 NAS 保留一份当前书库的备份。"
      });
      if (decision.response !== 1) return { ok: false, msg: "已取消" };
      const result = await run<{ ok: boolean; msg?: string }>(channel, local ? asBackup(source) : source);
      if (result.ok) publish("library:reviews-changed");
      return result;
    }
    case "library:info": {
      const data = await run<{ covers: number; reviews: number; books: number }>("data:info");
      return { ...data, root: origin.address, hasLibrary: true, recent: [] };
    }
    default:
      return run(channel, ...args);
  }
}
