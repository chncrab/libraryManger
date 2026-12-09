import { useEffect, useState } from "react";
import api from "../api";
import type { UpdateStatus } from "../../shared/updates";
import { parseReleaseVersion } from "../../shared/version";
import "./VersionPanel.css";

const version = (value?: string) => value ? "v" + value : "未获取";

export default function VersionPanel({ clientVersion, serverVersion }: {
  clientVersion?: string;
  serverVersion?: string | null;
}) {
  const [status, setStatus] = useState<UpdateStatus>();
  const [checking, setChecking] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    void api.checkUpdates().then((result) => {
      if (active) setStatus(result);
    }).catch(() => {
      if (active) setMessage("无法检查更新，请稍后再试");
    }).finally(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, []);

  async function refresh() {
    setChecking(true);
    setMessage("");
    try {
      setStatus(await api.checkUpdates(true));
    } catch {
      setMessage("无法检查更新，请稍后再试");
    } finally {
      setChecking(false);
    }
  }

  async function install() {
    setInstalling(true);
    setMessage("");
    try {
      const result = await api.installUpdate();
      if (!result.ok) setMessage(result.message);
    } catch {
      setMessage("客户端更新未完成，请稍后再试");
    } finally {
      setInstalling(false);
    }
  }

  const currentClient = status?.currentClient || clientVersion;
  const channel = status?.channel ?? (parseReleaseVersion(currentClient)?.development === undefined ? "stable" : "development");
  const latestClient = channel === "stable" ? status?.latestStableClient : status?.latestDevelopmentClient;
  const notice = installing ? "正在下载并校验安装包…"
    : message || (checking ? "正在读取版本清单…" : status?.message)
    || (status?.clientUpdateAvailable && !status.canInstall ? "请从 GitHub Release 手动下载更新包"
      : latestClient && !status?.clientUpdateAvailable ? "当前通道无需更新" : "");
  const server = status?.currentServer;
  const serverText = server?.state === "available" ? version(server.version)
    : server?.state === "unreachable" ? "获取失败"
    : server?.state === "unreported" ? "旧服务端未提供"
    : server?.state === "disconnected" || serverVersion === undefined ? "未连接"
    : serverVersion === null ? "查询中" : version(serverVersion);
  const developmentText = status && !status.message && !status.latestDevelopmentClient ? "暂无开发版" : version(status?.latestDevelopmentClient);

  return (
    <div className="version-panel">
      <dl className="version-rows">
        <dt>客户端</dt>
        <dd>
          当前 {version(currentClient)}（{channel === "stable" ? "稳定版" : "开发版"}）<br />
          GitHub 最新稳定版 {version(status?.latestStableClient)}<br />
          GitHub 最新开发版 {developmentText}
        </dd>
        <dt>服务端</dt>
        <dd>当前 {serverText}<br />GitHub 最新 {version(status?.latestServer)}</dd>
      </dl>
      <div className="version-actions">
        <button type="button" className="mini" disabled={checking || installing} onClick={() => void refresh()}>检查更新</button>
        <button type="button" className="mini primary" disabled={checking || installing || !status?.canInstall}
          onClick={() => void install()}>更新客户端</button>
        <button type="button" className="mini" onClick={() => {
          void api.openUpdateReleases().catch(() => setMessage("无法打开 GitHub Release"));
        }}>GitHub 发布</button>
      </div>
      {notice ? <p className="version-note" role="status">{notice}</p> : null}
      {status ? <p className="version-note dim">{status.checkedAt
        ? "上次成功检查 " + new Date(status.checkedAt).toLocaleString("zh-CN", { hour12: false })
        : "版本来自随客户端附带的发行记录"}</p> : null}
    </div>
  );
}
