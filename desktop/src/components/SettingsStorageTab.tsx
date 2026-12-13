import { useEffect, useState } from "react";
import api from "../api";
import type { LibraryBrief } from "../../shared/types";

interface Props {
  nas: boolean;
  canManageLibrary: boolean;
  libraryPath: string;
  stats: { books: number; covers: number; reviews: number } | null;
  onSay: (msg: string) => void;
  onOpenCats: () => void;
  onOpenFields: () => void;
}

function libraryNameOf(root: string): string {
  return root.split(/[\\/]/).filter(Boolean).pop() || root;
}

export default function SettingsStorageTab({
  nas,
  canManageLibrary,
  libraryPath,
  stats,
  onSay,
  onOpenCats,
  onOpenFields
}: Props) {
  const [recent, setRecent] = useState<LibraryBrief[]>([]);
  const [defaultPath, setDefaultPath] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [cached, setCached] = useState<{ bytes: number; limit: number }>();
  const sizeText = (bytes: number) => bytes === 0 ? "0 MB" : `${Math.max(0.1, bytes / 1024 ** 2).toFixed(1)} MB`;

  const refresh = () => {
    if (nas) {
      void window.nasApi.cacheInfo().then((result) => { if (result.ok) setCached(result.value); }).catch(() => undefined);
      return;
    }
    void api.libraryRecent().then(setRecent);
    void api.defaultLibraryPath().then(setDefaultPath);
  };

  useEffect(refresh, [libraryPath, nas]);

  async function clearCache(): Promise<void> {
    setBusy("清理中…");
    setNotice("");
    try {
      const result = await window.nasApi.clearCache();
      setNotice(result.ok ? "已清理当前账号的浏览缓存。" : result.message);
      refresh();
    } catch {
      setNotice("无法清理缓存，请稍后重试。");
    } finally {
      setBusy("");
    }
  }

  const copyPath = async () => {
    if (!libraryPath) return;
    await navigator.clipboard.writeText(libraryPath).catch(() => undefined);
    setNotice("已复制当前书库路径。");
    onSay("已复制书库路径");
  };

  const switchTo = async (target?: string) => {
    setBusy("切换中…");
    setNotice("");
    try {
      const r = target ? await api.openLibrary(target) : await api.chooseLibrary();
      if (r?.ok) {
        window.location.reload();
        return;
      }
      if (r?.msg) setNotice(r.msg);
    } finally {
      setBusy("");
    }
  };

  const exportCopy = async () => {
    setBusy("导出中…");
    setNotice("");
    try {
      const r = await api.copyLibraryTo();
      if (!r) return;
      if (r.ok) {
        const msg = "已导出完整副本至 " + (r.dir || "") + "（" + (r.files || 0) + " 个文件）";
        setNotice(msg);
        onSay(msg);
      } else {
        setNotice(r.msg || "导出未完成");
      }
    } finally {
      setBusy("");
    }
  };

  const migrateTo = async () => {
    setBusy("迁移中…");
    setNotice("");
    try {
      const r = await api.migrateLibrary();
      if (!r) return;
      if (r.ok) {
        window.location.reload();
        return;
      }
      setNotice(r.msg || "迁移未完成");
    } finally {
      setBusy("");
    }
  };

  const forget = async (root: string) => {
    const next = await api.forgetRecentLibrary(root);
    setRecent(next);
  };

  return (
    <>
      <section className="settings-sec">
        <div className="settings-sec-h">
          <b>{nas ? "NAS 共享书库" : "当前书库位置"}</b>
          <span className="dim">{nas ? "共享数据和服务端设置保存在 NAS" : "书目数据库、封面、书评与自动备份均保存在此目录中"}</span>
        </div>
        <div className="settings-card">
          <div className="settings-path">{libraryPath || "未加载"}</div>
          {stats ? (
            <div className="settings-meta">
              <span>{stats.books} 本书目</span>
              <span>{stats.covers} 张封面</span>
              <span>{stats.reviews} 篇书评</span>
            </div>
          ) : null}
          {!nas ? <><div className="settings-actions">
            <button type="button" className="mini" disabled={!libraryPath || !!busy} onClick={() => void api.revealLibrary()}>
              打开书库目录
            </button>
            <button type="button" className="mini" disabled={!libraryPath || !!busy} onClick={() => void copyPath()}>
              复制路径
            </button>
            <button type="button" className="mini" disabled={!!busy} onClick={() => void switchTo()}>
              切换或新建书库…
            </button>
            <button type="button" className="mini" disabled={!libraryPath || !!busy} onClick={() => void exportCopy()}>
              导出完整书库…
            </button>
            <button type="button" className="mini primary" disabled={!libraryPath || !!busy} onClick={() => void migrateTo()}>
              {busy || "迁移书库目录…"}
            </button>
          </div>
          {notice ? <div className="settings-inline-msg">{notice}</div> : null}
          <div className="dim settings-hint">
            「迁移书库目录」会将当前库完整复制并校验后自动切换至新路径，原目录会保留作备份，确认无误后再手动清理即可。
          </div></> : null}
        </div>
      </section>

      {nas ? <section className="settings-sec">
        <div className="settings-sec-h">
          <b>NAS 浏览缓存</b>
          <span className="dim">已浏览的书目、封面和书评可离线查看</span>
        </div>
        <div className="settings-actions">
          {cached ? <span>{sizeText(cached.bytes)} · 本机总上限 {sizeText(cached.limit)}</span> : null}
          <button type="button" className="mini" disabled={!!busy || cached?.bytes === 0} onClick={() => void clearCache()}>
            {busy || "清理当前账号缓存"}
          </button>
        </div>
        {notice ? <div className="settings-inline-msg" role="status">{notice}</div> : null}
      </section> : null}

      {!nas ? <><section className="settings-sec">
        <div className="settings-sec-h">
          <b>默认新建位置</b>
        </div>
        <div className="settings-note">{defaultPath || "文档/我的书库"}</div>
      </section>

      <section className="settings-sec">
        <div className="settings-sec-h">
          <b>最近打开的书库</b>
          <span className="dim">可直接切换或移除历史记录（仅移除记录，不删除文件）</span>
        </div>
        {recent.length ? (
          <div className="settings-list">
            {recent.map((r) => {
              const isCurrent = libraryPath && r.root.toLowerCase() === libraryPath.toLowerCase();
              return (
                <div key={r.root} className={"settings-list-row" + (isCurrent ? " on" : "")}>
                  <div className="settings-list-main">
                    <div className="settings-list-title">
                      <b>{libraryNameOf(r.root)}</b>
                      {isCurrent ? <span className="skin-badge">使用中</span> : null}
                    </div>
                    <div className="settings-list-sub">{r.root}</div>
                  </div>
                  <div className="settings-list-meta">
                    {r.reviews} 篇书评 · {r.covers} 张封面
                  </div>
                  <div className="settings-list-ops">
                    {!isCurrent ? (
                      <>
                        <button type="button" className="mini xs" disabled={!!busy} onClick={() => void switchTo(r.root)}>
                          切换
                        </button>
                        <button type="button" className="mini xs" disabled={!!busy} onClick={() => void forget(r.root)}>
                          移出
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="settings-note">暂无最近记录</div>
        )}
      </section></> : null}

      {canManageLibrary ? <section className="settings-sec">
        <div className="settings-sec-h">
          <b>数据结构管理</b>
          <span className="dim">管理当前书库的分类体系与自定义字段</span>
        </div>
        <div className="settings-actions">
          <button type="button" className="mini" onClick={onOpenCats}>分类管理…</button>
          <button type="button" className="mini" onClick={onOpenFields}>字段管理…</button>
        </div>
      </section> : null}
    </>
  );
}
