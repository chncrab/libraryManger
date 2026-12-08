import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { NasConnection, NasProfile, NasStatus, NasSyncDirection } from "../../shared/nas";
import type { CtxItem } from "../components/CtxMenu";
import VersionPanel from "../components/VersionPanel";
import "./nas.css";

const logo = new URL("../../build/icon.png", import.meta.url).href;
const labels: Record<NasStatus, string> = {
  local: "本地书库", connected: "已连接 NAS", offline: "断线，可使用本地副本", syncing: "同步中", synced: "已同步"
};
const syncItems: { key: NasSyncDirection; label: string }[] = [
  { key: "auto", label: "自动同步（根据上次同步后的改动）" },
  { key: "push", label: "本地同步到 NAS" },
  { key: "pull", label: "NAS 同步到本地" }
];

async function avatarOf(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|gif|webp|bmp)$/.test(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error("请选择不超过 12 MB 的常用格式图片");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法处理头像图片");
    const size = Math.min(bitmap.width, bitmap.height);
    context.drawImage(bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, 256, 256);
    return canvas.toDataURL("image/webp", 0.84);
  } finally { bitmap.close(); }
}

export default function NasAccount({ account, status, items, onPick, connect, exit, useOffline, syncedAt, clientVersion }: {
  account: NasConnection | null;
  status: NasStatus;
  items: CtxItem[];
  onPick: (key: string) => void;
  connect: () => void;
  exit: () => void;
  useOffline: () => Promise<string>;
  syncedAt?: number;
  clientVersion?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const [page, setPage] = useState("main");
  const [profile, setProfile] = useState<NasProfile | undefined>(account?.profile);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const blocked = status === "syncing" || busy;
  function close() { setAnchor(null); setPage("main"); setMessage(""); }
  function go(next: string) { setPage(next); setMessage(""); }
  function pick(key: string) { close(); onPick(key); }

  useEffect(() => { setProfile(account?.profile); }, [account]);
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
  useEffect(() => { if (anchor) panel.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, [anchor, page]);

  const displayName = profile?.nickname || account?.username || "连接账号";
  const avatar = () => <img className="nas-menu-avatar" src={profile?.avatar || logo} alt="" draggable={false} />;
  const menuButton = (label: string, action: () => void, options?: { disabled?: boolean; arrow?: boolean; hint?: string }) =>
    <button className="nas-menu-row" type="button" onClick={action} disabled={options?.disabled}
      aria-label={options?.arrow || options?.hint ? label : undefined}>
      <span>{label}</span>{options?.arrow ? <span aria-hidden="true">›</span> : options?.hint ? <small>{options.hint}</small> : null}
    </button>;

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const next = String(values.get("next") || "");
    if (next !== values.get("confirm")) { setMessage("两次输入的新密码不同"); return; }
    setBusy(true);
    try {
      const result = await window.nasApi.changePassword(String(values.get("current") || ""), next);
      if (result.ok) form.reset();
      setMessage(result.ok ? result.value.notice || "密码已更新" : result.message);
    } catch { setMessage("无法修改密码，请检查连接后重试"); }
    finally { setBusy(false); }
  }

  async function saveProfile(form: HTMLFormElement, remove = false) {
    const values = new FormData(form);
    const file = values.get("avatar");
    setBusy(true);
    try {
      const picture = remove ? null : file instanceof File && file.size ? await avatarOf(file) : undefined;
      const result = await window.nasApi.updateProfile({ nickname: String(values.get("nickname")), avatar: picture });
      if (result.ok) {
        setProfile(result.value);
        const input = form.elements.namedItem("avatar");
        if (input instanceof HTMLInputElement) input.value = "";
      }
      setMessage(result.ok ? "资料已保存" : result.message);
    } catch (error) { setMessage(error instanceof Error ? error.message : "资料无法保存"); }
    finally { setBusy(false); }
  }

  const section = items.find(({ key }) => key === page);
  const title = { account: "账号", profile: "管理账号", password: "修改密码", sync: "同步", versions: "版本与更新" }[page] || section?.label;
  const lastSync = syncedAt || account?.lastSyncedAt;
  return <>
    <button className="mini nas-more-trigger" type="button" ref={trigger} title="更多" aria-label="更多"
      aria-expanded={!!anchor} aria-controls={anchor ? "nas-account-panel" : undefined} onClick={(event) => {
        if (anchor) { close(); return; }
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor({ right: Math.max(8, innerWidth - rect.right), top: rect.bottom + 6 });
        if (account && status !== "offline") void window.nasApi.getProfile().then((result) => {
          if (result.ok) setProfile(result.value);
        }).catch(() => undefined);
      }}><span className="nas-menu-bars" aria-hidden="true" /></button>
    {anchor ? createPortal(<div className="nas-account-panel" id="nas-account-panel" ref={panel} role="region"
      aria-label={title || "更多菜单"} style={anchor}>
      {page !== "main" ? <div className="nas-menu-header">
        <button type="button" className="nas-menu-back" aria-label="返回" onClick={() => go(page === "account" || page === "versions" || section ? "main" : page === "password" ? "profile" : "account")}>‹</button>
        <strong>{title}</strong>
      </div> : null}
      {page === "main" ? <>
        <button type="button" className="nas-menu-row nas-menu-identity" aria-label={displayName} onClick={() => {
          if (account) go("account");
          else { close(); connect(); }
        }}>
          {avatar()}<strong>{displayName}</strong><span aria-hidden="true">›</span>
        </button>
        <hr />
        {items.map((item) => item.sep && !item.label ? <hr key={item.key} /> : <div key={item.key}>
          {menuButton(item.label, () => item.children ? go(item.key) : pick(item.key),
            { disabled: item.disabled, arrow: !!item.children?.length, hint: item.shortcut })}
        </div>)}
        {menuButton("版本与更新", () => go("versions"), { arrow: true })}
      </> : null}
      {page === "versions" ? <VersionPanel clientVersion={clientVersion}
        serverVersion={account ? account.serverVersion ?? null : undefined} /> : null}
      {section?.children ? section.children.map((item) => <div key={item.key}>
        {item.sep ? <hr /> : null}{menuButton(item.label, () => pick(item.key), { disabled: item.disabled, hint: item.shortcut })}
      </div>) : null}
      {page === "account" && account ? <>
        <button type="button" className="nas-menu-row nas-menu-identity" aria-label="管理账号" onClick={() => go("profile")}>
          {avatar()}<span><strong>{displayName}</strong><small>管理账号</small></span><span aria-hidden="true">›</span>
        </button>
        <hr />
        <button type="button" className="nas-menu-row nas-menu-identity" title="同步" onClick={() => go("sync")}>
          <span className="nas-sync-indicator" data-status={status} aria-hidden="true" />
          <span><strong>{labels[status]}</strong><small>{lastSync ? "上次同步 " + new Date(lastSync).toLocaleString() : "尚无成功同步记录"}</small></span>
          <span aria-hidden="true">›</span>
        </button>
        <hr />
        {status === "offline" ? menuButton("打开本地副本", () => { void useOffline().then((error) => error ? setMessage(error) : close()); }) : null}
        {menuButton("切换账号", () => { close(); connect(); }, { disabled: blocked })}
        {menuButton("退出账号", () => { close(); exit(); }, { disabled: blocked })}
      </> : null}
      {page === "sync" ? syncItems.map((item) => <div key={item.key}>
        {menuButton(item.label, () => pick(item.key), { disabled: blocked || status === "offline" || account?.grants?.reading === false })}
      </div>) : null}
      {page === "profile" && account ? <>
        <dl><dt>服务地址</dt><dd>{account.address}</dd><dt>登录账号</dt><dd>{account.username}</dd></dl>
        <form className="nas-account-password" onSubmit={(event) => { event.preventDefault(); void saveProfile(event.currentTarget); }}>
          <label>显示昵称<input name="nickname" defaultValue={displayName} required maxLength={48} disabled={blocked} /></label>
          <label>头像<input name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" disabled={blocked} /></label>
          <div className="nas-account-actions">
            <button type="submit" className="mini primary" disabled={blocked || status === "offline"}>保存资料</button>
            {profile?.avatar ? <button type="button" className="mini" disabled={blocked || status === "offline"}
              onClick={(event) => { if (event.currentTarget.form) void saveProfile(event.currentTarget.form, true); }}>移除头像</button> : null}
          </div>
        </form>
        {menuButton("修改密码", () => go("password"), { disabled: blocked || status === "offline", arrow: true })}
      </> : null}
      {page === "password" ? <form className="nas-account-password" onSubmit={(event) => { void savePassword(event); }}>
        <label>当前密码<input name="current" type="password" autoComplete="current-password" required maxLength={512} disabled={blocked} /></label>
        <label>新密码<input name="next" type="password" autoComplete="new-password" required minLength={12} maxLength={512} disabled={blocked} /></label>
        <label>确认新密码<input name="confirm" type="password" autoComplete="new-password" required maxLength={512} disabled={blocked} /></label>
        <button className="mini primary" type="submit" disabled={blocked || status === "offline"}>保存新密码</button>
      </form> : null}
      {message ? <p role="status">{message}</p> : null}
    </div>, document.body) : null}
  </>;
}
