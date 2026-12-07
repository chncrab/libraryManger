import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { NasConnection, NasStatus } from "../../shared/nas";
import "./nas.css";

const logo = new URL("../../build/icon.png", import.meta.url).href;

const labels: Record<NasStatus, string> = {
  local: "本地书库", connected: "已连接 NAS", offline: "NAS 断线", syncing: "同步中", synced: "已同步"
};

export default function NasAccount({ account, status, connect, exit }: {
  account: NasConnection | null;
  status: NasStatus;
  connect: () => void;
  exit: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const blocked = status === "syncing" || busy;
  function close() { setAnchor(null); setEditing(false); setMessage(""); }

  useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { close(); trigger.current?.focus(); }
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", close);
    };
  }, [anchor]);

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const current = String(values.get("current") || "");
    const next = String(values.get("next") || "");
    if (next !== values.get("confirm")) { setMessage("两次输入的新密码不同"); return; }
    setBusy(true);
    setMessage("");
    try {
      const result = await window.nasApi.changePassword(current, next);
      if (result.ok) {
        form.reset();
        setEditing(false);
        setMessage(result.value.notice || "密码已更新");
      } else setMessage(result.message);
    } catch { setMessage("无法修改密码，请检查连接后重试"); }
    finally { setBusy(false); }
  }

  return <>
    <button className="nas-account-trigger" type="button" data-status={status} ref={trigger}
      aria-label={"账号 · " + labels[status]} aria-expanded={!!anchor} aria-controls={anchor ? "nas-account-panel" : undefined}
      title={"账号 · " + labels[status]} onClick={(event) => {
        if (anchor) { close(); return; }
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor({ right: Math.max(8, innerWidth - rect.right), top: rect.bottom + 8 });
      }}><img src={logo} alt="" draggable={false} /></button>
    {anchor ? createPortal(<div className="nas-account-panel" id="nas-account-panel" ref={panel} role="region"
      aria-label="账号" style={anchor}>
      <strong>{labels[status]}</strong>
      {account ? <>
        <dl><dt>服务地址</dt><dd>{account.address}</dd><dt>账号</dt><dd>{account.username}</dd></dl>
        <div className="nas-account-actions">
          <button className="mini" type="button" disabled={blocked || status === "offline"} onClick={() => { setEditing(!editing); setMessage(""); }}>修改密码</button>
          <button className="mini" type="button" disabled={blocked} onClick={() => { close(); connect(); }}>切换账号</button>
          <button className="mini" type="button" disabled={blocked} onClick={() => { close(); exit(); }}>退出账号</button>
        </div>
        {editing ? <form className="nas-account-password" onSubmit={(event) => { void savePassword(event); }}>
          <label>当前密码<input name="current" type="password" autoComplete="current-password" required maxLength={512} disabled={blocked} /></label>
          <label>新密码<input name="next" type="password" autoComplete="new-password" required minLength={12} maxLength={512} disabled={blocked} /></label>
          <label>确认新密码<input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={512} disabled={blocked} /></label>
          <button className="mini primary" type="submit" disabled={blocked || status === "offline"}>保存新密码</button>
        </form> : null}
      </> : <button className="mini primary" type="button" onClick={() => { close(); connect(); }}>连接账号</button>}
      {message ? <p role="status">{message}</p> : null}
    </div>, document.body) : null}
  </>;
}
