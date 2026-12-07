import { useEffect, useState } from "react";
import api from "../api";

interface Props {
  onSay: (msg: string) => void;
  onChanged: () => void;
}

const KEEP_OPTIONS = [3, 5, 8, 15, 30];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function formatStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function snapshotName(file: string): string {
  const parts = file.split(/[\\/]/).filter(Boolean);
  const name = parts[parts.length - 1] || file;
  if (name.toLowerCase() === "library.db" && parts.length >= 2) {
    return parts[parts.length - 2] + "（库+书评快照）";
  }
  return name;
}

export default function SettingsBackupTab({ onSay, onChanged }: Props) {
  const [autoCfg, setAutoCfg] = useState<{ enabled: boolean; keep: number }>({ enabled: true, keep: 8 });
  const [backups, setBackups] = useState<{ file: string; size: number; at: string }[]>([]);
  const [dirInfo, setDirInfo] = useState<{ dir: string; exist: boolean; files: number } | null>(null);
  const [frontAuto, setFrontAuto] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  const loadAll = () => {
    void api.getAutoBackupConfig().then(setAutoCfg);
    void api.autoBackups().then(setBackups);
    void api.reviewDirInfo().then(setDirInfo);
    void api.getSetting("review_front").then((v) => setFrontAuto(v !== "0"));
  };

  useEffect(loadAll, []);

  const updateAuto = async (patch: { enabled?: boolean; keep?: number }) => {
    const next = await api.setAutoBackupConfig(patch);
    setAutoCfg(next);
  };

  const runBackupNow = async () => {
    setBusy("backup");
    setNotice("");
    try {
      const r = await api.backupDb();
      if (!r) return;
      if (r.ok) {
        const msg = "已创建备份：" + (r.file || "");
        setNotice(msg);
        onSay(msg);
        void api.autoBackups().then(setBackups);
      } else {
        setNotice(r.msg || "备份未完成");
      }
    } finally {
      setBusy("");
    }
  };

  const runRestore = async (file?: string) => {
    setBusy("restore");
    setNotice("");
    try {
      const r = await api.restoreDb(file);
      if (r && !r.ok) setNotice(r.msg || "已取消");
    } finally {
      setBusy("");
    }
  };

  const toggleFrontAuto = async (enabled: boolean) => {
    setFrontAuto(enabled);
    await api.setSetting("review_front", enabled ? "1" : "0");
    setNotice(enabled ? "已开启自动写入书评前置元数据" : "已关闭自动写入，不会主动改写书评顶部标签");
  };

  const syncReviews = async () => {
    setBusy("sync");
    setNotice("");
    try {
      const r = await api.syncReviewDir();
      if (!r) {
        setNotice("书评目录同步未完成");
        return;
      }
      const msg = `同步完成：新增 ${r.added}、更新 ${r.updated}、待关联 ${r.orphan}`;
      setNotice(msg);
      onSay(msg);
      onChanged();
      void api.reviewDirInfo().then(setDirInfo);
    } finally {
      setBusy("");
    }
  };

  return (
    <>
      <section className="settings-sec">
        <div className="settings-sec-h">
          <b>启动自动备份</b>
          <span className="dim">打开书库时自动在 backups 目录保留完整库与书评快照</span>
        </div>
        <div className="settings-row">
          <div className="seg">
            <button type="button" className={autoCfg.enabled ? "on" : ""} onClick={() => void updateAuto({ enabled: true })}>
              开启自动备份
            </button>
            <button type="button" className={!autoCfg.enabled ? "on" : ""} onClick={() => void updateAuto({ enabled: false })}>
              关闭
            </button>
          </div>
          {autoCfg.enabled ? (
            <div className="settings-keep">
              <span className="dim">保留份数：</span>
              <div className="seg">
                {KEEP_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={autoCfg.keep === n ? "on" : ""}
                    onClick={() => void updateAuto({ keep: n })}
                  >
                    {n} 份
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="settings-sec">
        <div className="settings-sec-h">
          <b>备份与快照恢复</b>
          <span className="dim">每次恢复前均会自动备份当前书库状态</span>
        </div>
        <div className="settings-actions">
          <button type="button" className="mini primary" disabled={!!busy} onClick={() => void runBackupNow()}>
            {busy === "backup" ? "备份中…" : "立即备份…"}
          </button>
          <button type="button" className="mini" disabled={!!busy} onClick={() => void api.openBackupDir()}>
            打开备份目录
          </button>
          <button type="button" className="mini" disabled={!!busy} onClick={() => void runRestore()}>
            从文件恢复…
          </button>
        </div>
        {notice ? <div className="settings-inline-msg">{notice}</div> : null}

        {backups.length ? (
          <div className="settings-list">
            {backups.slice(0, 10).map((b) => (
              <div key={b.file} className="settings-list-row">
                <div className="settings-list-main">
                  <div className="settings-list-title">
                    <b>{snapshotName(b.file)}</b>
                  </div>
                  <div className="settings-list-sub">{b.file}</div>
                </div>
                <div className="settings-list-meta">
                  {formatStamp(b.at)} · {formatBytes(b.size)}
                </div>
                <div className="settings-list-ops">
                  <button type="button" className="mini xs" disabled={!!busy} onClick={() => void runRestore(b.file)}>
                    恢复
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="settings-note">backups 目录暂无快照记录</div>
        )}
      </section>

      <section className="settings-sec">
        <div className="settings-sec-h">
          <b>书评 Markdown 同步</b>
          <span className="dim">与书库 reviews 目录中的本地 Markdown 文件双向同步</span>
        </div>
        <div className="settings-card">
          <div className="settings-path">{dirInfo?.dir || "未定位书评目录"}</div>
          <div className="settings-meta">
            <span>目录状态：{dirInfo?.exist ? "正常" : "不可用"}</span>
            <span>Markdown 文件：{dirInfo?.files ?? 0} 个</span>
          </div>
          <div className="settings-actions">
            <button type="button" className="mini" disabled={!dirInfo?.exist || !!busy} onClick={() => void api.openReviewDir()}>
              打开书评目录
            </button>
            <button type="button" className="mini" disabled={!dirInfo?.exist || !!busy} onClick={() => void syncReviews()}>
              {busy === "sync" ? "同步中…" : "重新扫描目录"}
            </button>
          </div>
        </div>

        <div className="settings-sec-h" style={{ marginTop: 4 }}>
          <b>自动维护前置元数据</b>
          <span className="dim">保存或同步时在文件顶部写入阅读时间、评分与分类标签</span>
        </div>
        <div className="seg">
          <button type="button" className={frontAuto ? "on" : ""} onClick={() => void toggleFrontAuto(true)}>
            自动写入
          </button>
          <button type="button" className={!frontAuto ? "on" : ""} onClick={() => void toggleFrontAuto(false)}>
            仅保留正文
          </button>
        </div>
      </section>
    </>
  );
}
