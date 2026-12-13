import { app, dialog, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import type { UpdateInstallResult, UpdateStatus } from "../shared/updates";
import { downloadVerifiedInstaller, selectClientUpdate, RELEASES_PAGE } from "./releaseUpdates";
import { createUpdateLookup } from "./updateCatalog";
import { readNasServerVersion } from "./nasClient";
import { packageType, preparePortableUpdate, type PreparedPortableUpdate } from "./portableUpdate";

export function registerUpdateIpc(
  mainWindow: () => BrowserWindow | null,
  saveBeforeUpdate: () => Promise<{ ok: boolean; msg?: string }>,
  quitForPortableUpdate: (prepared: PreparedPortableUpdate) => void,
  protectedPaths: () => string[],
): void {
  const lookup = createUpdateLookup(path.join(app.getPath("userData"), "update-catalog.json"), fetch);
  let installing = false;
  let downloading: AbortController | undefined;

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
    const kind = packageType();
    return {
      currentClient, channel, currentServer, packageType: kind,
      latestStableClient: result.versions.clients.stable?.version,
      latestDevelopmentClient: result.versions.clients.development?.version,
      latestServer: result.versions.latestServer,
      clientUpdateAvailable: !!update,
      canInstall: !!update?.[kind] && supportsInstall(),
      checkedAt: result.checkedAt,
      message: result.message
    };
  });
  ipcMain.handle("updates:releases", (event) => {
    verifyWindow(event);
    return shell.openExternal(RELEASES_PAGE);
  });
  ipcMain.handle("updates:cancel", (event) => {
    verifyWindow(event);
    downloading?.abort();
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
      const kind = packageType();
      const portable = kind === "portable";
      const asset = update?.[kind];
      if (!asset || !update || !supportsInstall()) return { ok: false, message: result.message || "当前版本没有匹配的更新包" };
      folder = await fs.mkdtemp(path.join(app.getPath("temp"), "booklib-update-"));
      const destination = path.join(folder, portable ? "BookLib.zip" : "BookLib-Setup.exe");
      const controller = downloading = new AbortController();
      let lastProgress = 0;
      const sendProgress = (value: { received: number; total: number } | null) => {
        if (!window.isDestroyed()) window.webContents.send("updates:progress", value);
      };
      sendProgress({ received: 0, total: asset.size });
      try {
        await downloadVerifiedInstaller(asset, destination, fetch, { signal: controller.signal, progress: (received) => {
          if (Date.now() - lastProgress < 120 && received !== asset.size) return;
          lastProgress = Date.now();
          sendProgress({ received, total: asset.size });
        } });
      } catch (error) {
        if (controller.signal.aborted) return { ok: false, message: "已取消下载" };
        throw error;
      } finally {
        downloading = undefined;
        sendProgress(null);
      }
      if (window.isDestroyed()) return { ok: false, message: "更新窗口已关闭" };
      const confirmed = await dialog.showMessageBox(window, {
        type: "question",
        message: `安装藏书库 v${update.version}？`,
        detail: portable
          ? "ZIP 已通过 SHA-256 校验。继续将关闭客户端、替换便携程序并重新打开。"
          : "安装包已通过 SHA-256 校验。继续将保存修改、关闭藏书库并打开安装向导。",
        buttons: ["取消", "安装更新"],
        defaultId: 0,
        cancelId: 0
      });
      if (confirmed.response !== 1) return { ok: false, message: "已取消安装" };
      const saved = await saveBeforeUpdate();
      if (!saved.ok) return { ok: false, message: saved.msg || "请先保存修改，再安装更新" };
      if (portable) {
        quitForPortableUpdate(preparePortableUpdate(destination, update.version, asset, protectedPaths()));
        return { ok: true };
      }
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
