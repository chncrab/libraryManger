import { useEffect, useRef, useState } from "react";
import type { NasActivity, NasConnection, NasStatus } from "../../shared/nas";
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

export default function NasSyncIndicator({
  status,
  activity,
  account,
  drafts,
  busyCount,
  manualSyncing,
  onSync,
  onOpenDraft
}: {
  status: NasStatus;
  activity: NasActivity;
  account: NasConnection | null;
  drafts: SyncDraftSummary[];
  busyCount: number;
  manualSyncing: boolean;
  onSync: () => void | Promise<void>;
  onOpenDraft: (key: number) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ right: number; top: number } | null>(null);
  const [hasDirty, setHasDirty] = useState(() => hasNasDrafts());

  useEffect(() => {
    setHasDirty(hasNasDrafts());
    return subscribeNasDrafts(() => setHasDirty(hasNasDrafts()));
  }, []);

  useEffect(() => {
    if (!anchor) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !popover.current?.contains(event.target) && !trigger.current?.contains(event.target)) {
        setAnchor(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAnchor(null);
        trigger.current?.focus();
      }
    };
    const onResize = () => setAnchor(null);
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor]);

  const state: SyncRingState =
    status === "offline"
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

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="mini nas-sync-btn"
        data-sync-state={state}
        aria-label={`同步状态：${copy.label}`}
        title={`${copy.label} · 点击查看详情或手动同步`}
        aria-expanded={!!anchor}
        aria-controls={anchor ? "nas-sync-popover" : undefined}
        onClick={(event) => {
          if (anchor) {
            setAnchor(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setAnchor({ right: Math.max(8, innerWidth - rect.right), top: rect.bottom + 6 });
        }}
      >
        <SyncRings />
      </button>

      {anchor ? (
        <div
          id="nas-sync-popover"
          ref={popover}
          className="nas-sync-popover"
          role="dialog"
          aria-label="同步状态"
          style={{ top: anchor.top, right: anchor.right }}
        >
          <div className="nas-sync-head" data-sync-state={state}>
            <div>
              <strong>{copy.label}</strong>
              <p className="nas-sync-desc">{copy.detail}</p>
            </div>
          </div>

          {confirmedText ? <div className="nas-sync-meta">最近确认：{confirmedText}</div> : null}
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
                    setAnchor(null);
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

          <div className="nas-sync-actions">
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
        </div>
      ) : null}
    </>
  );
}
