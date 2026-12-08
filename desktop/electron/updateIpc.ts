import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import type { UpdateInstallResult, UpdateStatus } from "../shared/updates";
import { downloadVerifiedInstaller, fetchPublishedVersions, newerVersion, RELEASES_PAGE, type PublishedVersions } from "./releaseUpdates";

type Lookup = { versions: PublishedVersions; message?: string; checkedAt: number };

export function registerUpdateIpc(
  mainWindow: () => BrowserWindow | null,
  saveBeforeUpdate: () => Promise<{ ok: boolean; msg?: string }>
): void {
  let cached: Lookup | undefined;
  let checking: Promise<Lookup> | undefined;
  let installing = false;

  function lookup(refresh = false): Promise<Lookup> {
    if (checking) return checking;
    const maxAge = refresh || cached?.message ? 15_000 : 5 * 60_000;
    if (cached && Date.now() - cached.checkedAt < maxAge) return Promise.resolve(cached);
    checking = fetchPublishedVersions(fetch)
      .then((versions) => ({ versions, checkedAt: Date.now() }))
      .catch((error: unknown) => ({
        versions: {},
        message: error instanceof Error && error.message.startsWith("GitHub")
          ? error.message
          : "无法查询 GitHub，请检查网络后重试",
        checkedAt: Date.now()
      }))
      .then((result) => { cached = result; return result; })
      .finally(() => { checking = undefined; });
    return checking;
  }

  function verifyWindow(event: IpcMainInvokeEvent): BrowserWindow {
    const window = mainWindow();
    if (!window || event.sender !== window.webContents || event.senderFrame?.parent !== null) {
      throw new Error("窗口无权操作客户端更新");
    }
    return window;
  }

  function status(result: Lookup): UpdateStatus {
    const currentClient = app.getVersion();
    const { latestClient, latestServer, installer } = result.versions;
    const clientUpdateAvailable = newerVersion(latestClient, currentClient);
    return {
      currentClient, latestClient, latestServer, clientUpdateAvailable,
      canInstall: clientUpdateAvailable && !!installer && app.isPackaged && process.platform === "win32" && process.arch === "x64",
      message: result.message
    };
  }

  ipcMain.handle("updates:check", async (event, refresh: unknown): Promise<UpdateStatus> => {
    verifyWindow(event);
    return status(await lookup(refresh === true));
  });
  ipcMain.handle("updates:releases", (event) => {
    verifyWindow(event);
    return shell.openExternal(RELEASES_PAGE);
  });
  ipcMain.handle("updates:install", async (event): Promise<UpdateInstallResult> => {
    const window = verifyWindow(event);
    if (installing) return { ok: false, message: "已有客户端更新正在处理" };
    installing = true;
    let folder: string | undefined;
    let launched = false;
    try {
      const result = await lookup();
      const { installer, latestClient } = result.versions;
      if (!status(result).canInstall || !installer) return { ok: false, message: result.message || "当前没有可直接安装的客户端更新" };
      folder = await fs.mkdtemp(path.join(app.getPath("temp"), "booklib-update-"));
      const destination = path.join(folder, "BookLib-Setup.exe");
      await downloadVerifiedInstaller(installer, destination, fetch);
      if (window.isDestroyed()) return { ok: false, message: "更新窗口已关闭" };
      const confirmed = await dialog.showMessageBox(window, {
        type: "question",
        message: `安装藏书库 v${latestClient}？`,
        detail: "安装包已通过 SHA-256 校验。继续将保存修改、关闭藏书库并打开安装向导。",
        buttons: ["取消", "安装更新"],
        defaultId: 1,
        cancelId: 0
      });
      if (confirmed.response !== 1) return { ok: false, message: "已取消安装" };
      const saved = await saveBeforeUpdate();
      if (!saved.ok) return { ok: false, message: saved.msg || "请先保存修改，再安装更新" };
      const openError = await shell.openPath(destination);
      if (openError) throw new Error(openError);
      launched = true;
      app.quit();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "客户端更新失败，请稍后重试" };
    } finally {
      if (folder && !launched) await fs.rm(folder, { force: true, recursive: true }).catch(() => undefined);
      installing = false;
    }
  });
}
