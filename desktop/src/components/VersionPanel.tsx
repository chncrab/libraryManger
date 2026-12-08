import { useEffect, useState } from "react";
import api from "../api";
import type { UpdateStatus } from "../../shared/updates";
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

  const notice = installing ? "正在下载并校验安装包…"
    : message || (checking ? "正在查询 GitHub Release…" : status?.message)
    || (status?.clientUpdateAvailable && !status.canInstall ? "请从 GitHub Release 手动下载安装包"
      : status?.latestClient && !status.clientUpdateAvailable ? "当前客户端无需更新" : "");
  const serverText = serverVersion === undefined ? "未连接" : serverVersion === null ? "旧服务端未提供" : version(serverVersion);

  return (
    <div className="version-panel">
      <dl className="version-rows">
        <dt>客户端</dt>
        <dd>当前 {version(status?.currentClient || clientVersion)}<br />GitHub 最新 {version(status?.latestClient)}</dd>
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
      <p className="version-note dim">服务端更新暂未开放</p>
    </div>
  );
}
