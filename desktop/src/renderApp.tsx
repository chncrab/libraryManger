import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Confirm from "./components/Confirm";
import NasWorkspace from "./nas/NasWorkspace";
import type { NasConnection, NasStatus } from "../shared/nas";
import { hasNasDrafts } from "./nas/drafts";
import "./styles.css";

interface MountOptions {
  startupError: string;
  startupNasError: string;
  onStartupReady: () => void;
}

function AppMode(props: MountOptions) {
  const [connecting, setConnecting] = useState(!!props.startupNasError);
  const [nas, setNas] = useState<NasConnection | null>(null);
  const [status, setStatus] = useState<NasStatus>("local");
  const [ready, setReady] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState(props.startupNasError);
  const [switchConfirm, setSwitchConfirm] = useState<((ok: boolean) => void) | null>(null);
  useEffect(() => {
    let active = true;
    let sessionChanged = false;
    void (window.nasApi?.current() ?? Promise.resolve(null))
      .then((current) => {
        if (!active || sessionChanged) return;
        setNas(current);
        setStatus(current ? current.offline ? "offline" : "connected" : "local");
      })
      .catch(() => undefined)
      .finally(() => { if (active) setReady(true); });
    const unsubscribe = window.nasApi?.onExpired(() => {
      sessionChanged = true;
      setNas(null);
      setStatus("local");
      setNotice("NAS 登录已失效，请重新登录");
      setConnecting(true);
    });
    const unsubscribeConnection = window.nasApi?.onConnection((account) => {
      sessionChanged = true;
      setNas(account);
    });
    const unsubscribeStatus = window.nasApi?.onStatus(setStatus);
    return () => { active = false; unsubscribe?.(); unsubscribeStatus?.(); unsubscribeConnection?.(); };
  }, []);
  useEffect(() => {
    if (ready && connecting) props.onStartupReady();
  }, [ready, connecting, props.onStartupReady]);
  async function backToLocal(): Promise<void> {
    await window.nasApi.logout();
    window.location.reload();
  }
  if (!ready || switching) return null;
  const workspace = connecting ? <NasWorkspace notice={notice}
      switchingAccount={!!nas}
      onBack={async () => { if (nas) setConnecting(false); else await backToLocal(); }}
      beforeLogin={(address, username) => {
        if (!nas || !hasNasDrafts() || (nas.address === address && nas.username === username)) return true;
        return new Promise<boolean>((resolve) => setSwitchConfirm(() => resolve));
      }}
      onConnect={(connection) => { setNas(connection); setStatus("connected"); setNotice(""); setConnecting(false); }} /> : null;
  const confirmDialog = switchConfirm ? (
    <Confirm
      text="切换到其他账号会清除当前窗口未保存的草稿。确定继续？"
      okText="切换账号"
      onOk={() => {
        const resolve = switchConfirm;
        setSwitchConfirm(null);
        resolve(true);
      }}
      onCancel={() => {
        const resolve = switchConfirm;
        setSwitchConfirm(null);
        resolve(false);
      }}
    />
  ) : null;
  if (connecting && !nas) return <>{workspace}{confirmDialog}</>;
  return <>{workspace}{confirmDialog}<div style={{ display: connecting ? "none" : "contents" }}>
    <App key={nas ? nas.address + "\n" + (nas.id || nas.username) : "local"} {...props} nas={!!nas} nasNotice={nas?.notice}
    nasAccount={nas} nasStatus={status}
    onConnectNas={() => setConnecting(true)}
    onUseOfflineNas={async () => {
      const result = await window.nasApi.openOffline();
      if (!result.ok) return result.message;
      setNas(null);
      setStatus("local");
      return "";
    }}
    onExitNas={async () => {
      setSwitching(true);
      try { await backToLocal(); }
      finally { setSwitching(false); }
    }} /></div></>;
}

/** 延迟加载的界面入口：主样式与 App 只在这一层引入。 */
export function mountApp(props: MountOptions): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("启动失败：找不到应用根节点");
  createRoot(root).render(
    <React.StrictMode>
      <AppMode {...props} />
    </React.StrictMode>
  );
}
