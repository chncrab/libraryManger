import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { NasActivity, NasConnection, NasProfile, NasStatus } from "../../shared/nas";
import { hasNasDrafts, subscribeNasDrafts } from "./drafts";

export type SyncRingState = "synced" | "syncing" | "pending" | "connecting" | "offline";

export interface SyncDraftSummary {
  key: number;
  title: string;
  busy: boolean;
  conflict: boolean;
  error?: string;
}

const stateCopy: Record<SyncRingState, { label: string; detail: string }> = {
  synced: { label: "同步完成", detail: "本地与服务器数据已保持一致" },
  syncing: { label: "同步中", detail: "正在向服务器同步修改或拉取最新状态…" },
  pending: { label: "待同步", detail: "有未同步的修改，关闭详情侧栏或点击立即同步" },
  connecting: { label: "正在连接", detail: "正在连接 NAS 服务器…" },
  offline: { label: "断线", detail: "连接已中断，当前处于离线缓存 · 只读模式" }
};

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
  } finally {
    bitmap.close();
  }
}

function SyncRings() {
  return (
    <svg className="nas-sync-rings" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="nas-sync-ring nas-sync-track" cx="12" cy="12" r="9" />
      <circle className="nas-sync-ring nas-sync-main" cx="12" cy="12" r="9" />
      <circle className="nas-sync-ring nas-sync-arc" cx="12" cy="12" r="9" />
      <circle className="nas-sync-ripple" cx="12" cy="12" r="9" />
      <circle className="nas-sync-dot" cx="12" cy="12" r="3.6" />
      <circle className="nas-sync-hole" cx="12" cy="12" r="3.2" />
      <path className="nas-sync-slash" d="M5.5 18.5 18.5 5.5" />
    </svg>
  );
}

function UserLineIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5.5 19.5c1.4-3.3 4-4.8 6.5-4.8s5.1 1.5 6.5 4.8" />
    </svg>
  );
}

export default function NasSyncIndicator({
  nas = true,
  status,
  activity,
  account,
  drafts,
  busyCount,
  manualSyncing,
  onSync,
  onOpenDraft,
  connect,
  exit
}: {
  nas?: boolean;
  status: NasStatus;
  activity: NasActivity;
  account: NasConnection | null;
  drafts: SyncDraftSummary[];
  busyCount: number;
  manualSyncing: boolean;
  onSync: () => void | Promise<void>;
  onOpenDraft: (key: number) => void;
  connect?: () => void;
  exit?: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const [page, setPage] = useState<"main" | "profile" | "password">("main");
  const [profile, setProfile] = useState<NasProfile | undefined>(account?.profile);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [hasDirty, setHasDirty] = useState(() => hasNasDrafts());

  useEffect(() => { setProfile(account?.profile); }, [account]);
  useEffect(() => {
    setHasDirty(hasNasDrafts());
    return subscribeNasDrafts(() => setHasDirty(hasNasDrafts()));
  }, []);

  function close() {
    setAnchor(null);
    setPage("main");
    setMessage("");
  }

  useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !popover.current?.contains(event.target) && !trigger.current?.contains(event.target)) {
        close();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        trigger.current?.focus();
      }
    };
    const onResize = () => close();
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor]);

  const state: SyncRingState = !nas
    ? "synced"
    : status === "offline"
      ? "offline"
      : status === "connecting"
        ? "connecting"
        : manualSyncing || status === "syncing" || busyCount > 0 || activity.save === "saving"
          ? "syncing"
          : hasDirty || drafts.length > 0 || activity.save === "pending"
            ? "pending"
            : "synced";

  const copy = stateCopy[state];
  const confirmedAt = activity.confirmedAt ?? account?.confirmedAt;
  const confirmedText = confirmedAt ? new Date(confirmedAt).toLocaleString("zh-CN") : "";
  const displayName = profile?.nickname || account?.username || "本地书库";
  const blocked = status === "syncing" || busy;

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

  const avatarEl = () => profile?.avatar
    ? <img className="nas-sync-avatar-img" src={profile.avatar} alt="" draggable={false} />
    : <UserLineIcon />;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="mini nas-sync-btn"
        data-sync-state={state}
        aria-label={nas ? `同步状态：${copy.label}` : "本地书库与账号"}
        title={nas ? `${copy.label} · 同步与账号` : "本地书库 · 点击连接 NAS 账号"}
        aria-expanded={!!anchor}
        aria-controls={anchor ? "nas-sync-popover" : undefined}
        onClick={(event) => {
          if (anchor) {
            close();
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor({ right: Math.max(8, innerWidth - rect.right), top: rect.bottom + 8 });
          if (nas && account && status !== "offline") {
            void window.nasApi.getProfile().then((result) => {
              if (result.ok) setProfile(result.value);
            }).catch(() => undefined);
          }
        }}
      >
        <SyncRings />
      </button>

      {anchor ? createPortal(
        <div
          id="nas-sync-popover"
          ref={popover}
          className="nas-sync-popover"
          role="dialog"
          aria-label="同步与账号"
          style={{ top: anchor.top, right: anchor.right }}
        >
          {page === "main" ? (
            <>
              <button
                type="button"
                className="nas-sync-id-btn"
                onClick={() => {
                  if (nas && account) { setPage("profile"); setMessage(""); }
                  else if (connect) { close(); connect(); }
                }}
              >
                <span className="nas-sync-avatar">{avatarEl()}</span>
                <span className="nas-sync-id-meta">
                  <strong>{displayName}</strong>
                  <small>{nas && account ? `${account.address} · 管理账号` : "本地模式 · 点击连接 NAS"}</small>
                </span>
                <span className="nas-sync-id-arrow" aria-hidden="true">›</span>
              </button>

              {nas ? (
                <>
                  <div className="nas-sync-card">
                    <div className="nas-sync-head" data-sync-state={state}>
                      <span className="nas-sync-state-line">
                        <span className="nas-sync-dot-pill" data-sync-state={state} aria-hidden="true" />
                        <strong>{copy.label}</strong>
                      </span>
                      {confirmedText ? <span className="nas-sync-meta">{confirmedText}</span> : null}
                    </div>
                    <p className="nas-sync-desc">{copy.detail}</p>
                    {activity.save === "error" && activity.error ? (
                      <div className="nas-sync-error" role="alert">{activity.error}</div>
                    ) : null}

                    {drafts.length ? (
                      <div className="nas-sync-drafts">
                        <div className="nas-sync-drafts-title">待处理修改（{drafts.length}）</div>
                        {drafts.map((item) => (
                          <button
                            key={item.key}
                            type="button"
                            className="nas-menu-row"
                            onClick={() => {
                              close();
                              onOpenDraft(item.key);
                            }}
                          >
                            <span>{item.title}</span>
                            <small>{item.busy ? "同步中" : item.conflict ? "冲突" : "待重试"}</small>
                          </button>
                        ))}
                      </div>
                    ) : hasDirty ? (
                      <div className="nas-sync-meta">当前打开的编辑面板中有尚未同步的修改</div>
                    ) : null}

                    <button
                      type="button"
                      className="mini primary nas-sync-now"
                      disabled={state === "syncing"}
                      onClick={() => void onSync()}
                    >
                      {state === "syncing"
                        ? "同步中…"
                        : state === "offline" || state === "connecting"
                          ? "立即重连并同步"
                          : "立即同步"}
                    </button>
                  </div>

                  {connect || exit ? (
                    <div className="nas-sync-account-foot">
                      {connect ? (
                        <button type="button" className="mini" disabled={blocked} onClick={() => { close(); connect(); }}>
                          切换账号
                        </button>
                      ) : null}
                      {exit ? (
                        <button type="button" className="mini" disabled={blocked} onClick={() => { close(); exit(); }}>
                          退出账号
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="nas-sync-card">
                  <p className="nas-sync-desc">当前使用本机独立书库，所有修改实时保存在本地磁盘。</p>
                  {connect ? (
                    <button type="button" className="mini primary nas-sync-now" onClick={() => { close(); connect(); }}>
                      连接 NAS 账号
                    </button>
                  ) : null}
                </div>
              )}
            </>
          ) : null}

          {page === "profile" && account ? (
            <>
              <div className="nas-menu-header">
                <button type="button" className="nas-menu-back" aria-label="返回" onClick={() => { setPage("main"); setMessage(""); }}>‹</button>
                <strong>管理账号</strong>
              </div>
              <dl>
                <dt>服务地址</dt><dd>{account.address}</dd>
                <dt>登录账号</dt><dd>{account.username}</dd>
              </dl>
              <form className="nas-account-password" onSubmit={(event) => { event.preventDefault(); void saveProfile(event.currentTarget); }}>
                <label>显示昵称<input name="nickname" defaultValue={displayName} required maxLength={48} disabled={blocked} /></label>
                <label>头像<input name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" disabled={blocked} /></label>
                <div className="nas-account-actions">
                  <button type="submit" className="mini primary" disabled={blocked || status === "offline"}>保存资料</button>
                  {profile?.avatar ? (
                    <button type="button" className="mini" disabled={blocked || status === "offline"}
                      onClick={(event) => { if (event.currentTarget.form) void saveProfile(event.currentTarget.form, true); }}>
                      移除头像
                    </button>
                  ) : null}
                </div>
              </form>
              <button type="button" className="nas-menu-row" disabled={blocked || status === "offline"}
                onClick={() => { setPage("password"); setMessage(""); }}>
                <span>修改密码</span><span aria-hidden="true">›</span>
              </button>
            </>
          ) : null}

          {page === "password" ? (
            <>
              <div className="nas-menu-header">
                <button type="button" className="nas-menu-back" aria-label="返回" onClick={() => { setPage("profile"); setMessage(""); }}>‹</button>
                <strong>修改密码</strong>
              </div>
              <form className="nas-account-password" onSubmit={(event) => { void savePassword(event); }}>
                <label>当前密码<input name="current" type="password" autoComplete="current-password" required maxLength={512} disabled={blocked} /></label>
                <label>新密码<input name="next" type="password" autoComplete="new-password" required minLength={12} maxLength={512} disabled={blocked} /></label>
                <label>确认新密码<input name="confirm" type="password" autoComplete="new-password" required maxLength={512} disabled={blocked} /></label>
                <button className="mini primary" type="submit" disabled={blocked || status === "offline"}>保存新密码</button>
              </form>
            </>
          ) : null}

          {message ? <p className="nas-sync-msg" role="status">{message}</p> : null}
        </div>,
        document.body
      ) : null}
    </>
  );
}
