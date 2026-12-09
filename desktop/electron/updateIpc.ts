import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import type { UpdateInstallResult, UpdateStatus } from "../shared/updates";
import { downloadVerifiedInstaller, selectClientUpdate, RELEASES_PAGE } from "./releaseUpdates";
import { createUpdateLookup } from "./updateCatalog";
import { readNasServerVersion } from "./nasClient";

export function registerUpdateIpc(
  mainWindow: () => BrowserWindow | null,
  saveBeforeUpdate: () => Promise<{ ok: boolean; msg?: string }>
): void {
  const lookup = createUpdateLookup(path.join(app.getPath("userData"), "update-catalog.json"), fetch);
  let installing = false;

  function verifyWindow(event: IpcMainInvokeEvent): BrowserWindow {
    const window = mainWindow();
    if (!window || event.sender !== window.webContents || event.senderFrame?.parent !== null) {
      throw new Error("窗口无权操作客户端更新");
    }
    return window;
  }

  const supportsInstall = () => app.isPackaged && process.platform === "win32" && process.arch === "x64";

  ipcMain.handle("updates:check", async (event, refresh: unknown): Promise<UpdateStatus> => {
    verifyWindow(event);
    const [result, currentServer] = await Promise.all([lookup(refresh === true), readNasServerVersion()]);
    const currentClient = app.getVersion();
    const { channel, update } = selectClientUpdate(result.versions, currentClient);
    return {
      currentClient, channel, currentServer,
      latestStableClient: result.versions.clients.stable?.version,
      latestDevelopmentClient: result.versions.clients.development?.version,
      latestServer: result.versions.latestServer,
      clientUpdateAvailable: !!update,
      canInstall: !!update?.installer && supportsInstall(),
      checkedAt: result.checkedAt,
      message: result.message
    };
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
      const { update } = selectClientUpdate(result.versions, app.getVersion());
      if (!update?.installer || !supportsInstall()) return { ok: false, message: result.message || "当前没有可直接安装的客户端更新" };
      folder = await fs.mkdtemp(path.join(app.getPath("temp"), "booklib-update-"));
      const destination = path.join(folder, "BookLib-Setup.exe");
      await downloadVerifiedInstaller(update.installer, destination, fetch);
      if (window.isDestroyed()) return { ok: false, message: "更新窗口已关闭" };
      const confirmed = await dialog.showMessageBox(window, {
        type: "question",
        message: `安装藏书库 v${update.version}？`,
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
