import { useEffect, useMemo, useState } from "react";
import api, { coverUrl } from "../api";
import { loadJson, saveJson } from "../store";
import { localReadingDay } from "../../shared/readingFeatures";
import {
  DEFAULT_HOME_MODULES,
  HOME_MODULE_LABELS,
  normalizeHomeModules,
  type HomeBookItem,
  type HomeModuleConfig,
  type HomeModuleId,
  type ReadingHomeData
} from "../../shared/readingHome";
import "./readingHome.css";

interface Props {
  scope: string;
  ver: number;
  nas: boolean;
  nasStatus: string;
  nasConfirmedAt?: number | null;
  canRead: boolean;
  canAdd: boolean;
  onPickBook: (bookId: string) => void;
  onOpenStatsMonth: (month: string) => void;
  onOpenCatalogAdded: () => void;
  onOpenNext: () => void;
  onAddBook: () => void;
  onConnectNas: () => void;
  onSaved: () => void;
  onSay: (msg: string) => void;
}

const HOME_MODULES_KEY = "homeModules";

function readSavedModules(): HomeModuleConfig[] {
  const saved = loadJson<unknown>(HOME_MODULES_KEY, null);
  const raw = saved && typeof saved === "object" && !Array.isArray(saved)
    ? (saved as { modules?: unknown }).modules
    : saved;
  return normalizeHomeModules(raw);
}

function writeSavedModules(modules: HomeModuleConfig[]) {
  saveJson(HOME_MODULES_KEY, { modules });
}

function dateLabel(day: string): string {
  if (!day || day.length < 10) return "日期未知";
  return `${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日`;
}

function weekdayLabel(day: string): string {
  const date = new Date(day + "T00:00:00");
  if (!Number.isFinite(date.getTime())) return "";
  return ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][date.getDay()];
}

function HomeCover({ item, large = false }: { item: Pick<HomeBookItem, "title" | "cover" | "coverV">; large?: boolean }) {
  if (item.cover) {
    return <img className={"rh-cover" + (large ? " is-lg" : "")} src={coverUrl(item.cover, item.coverV)} alt="" loading="lazy" />;
  }
  return (
    <span className={"rh-cover rh-cover-empty" + (large ? " is-lg" : "")} aria-hidden="true">
      {item.title.slice(0, large ? 4 : 1)}
    </span>
  );
}

export default function ReadingHome({
  ver,
  nas,
  nasStatus,
  nasConfirmedAt,
  canRead,
  canAdd,
  onPickBook,
  onOpenStatsMonth,
  onOpenCatalogAdded,
  onOpenNext,
  onAddBook,
  onConnectNas,
  onSaved,
  onSay
}: Props) {
  const today = useMemo(localReadingDay, [ver]);
  const [data, setData] = useState<ReadingHomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [dragId, setDragId] = useState<HomeModuleId | null>(null);
  const [busyBook, setBusyBook] = useState<string>("");
  const [modules, setModules] = useState<HomeModuleConfig[]>(readSavedModules);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api.readingHome(today)
      .then((res) => {
        if (!alive) return;
        setData(res);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "暂时无法读取阅读首页");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [today, ver, nasStatus]);

  const updateModules = (next: HomeModuleConfig[]) => {
    setModules(next);
    writeSavedModules(next);
  };

  const moveModule = (id: HomeModuleId, delta: number) => {
    const idx = modules.findIndex((item) => item.id === id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= modules.length) return;
    const next = [...modules];
    const [picked] = next.splice(idx, 1);
    next.splice(target, 0, picked);
    updateModules(next);
  };

  const startWish = async (book: HomeBookItem) => {
    if (!canRead || busyBook) return;
    setBusyBook(book.id);
    try {
      const result = await api.startReadingEntry(book.id, localReadingDay());
      if (!result.ok) {
        onSay(result.msg || "未能开始阅读");
        return;
      }
      onSay(`已开始阅读《${book.title}》`);
      onSaved();
    } catch (err) {
      onSay(err instanceof Error ? err.message : "未能开始阅读");
    } finally {
      setBusyBook("");
    }
  };

  const offlineText = nas && nasStatus === "offline"
    ? nasConfirmedAt
      ? `离线浏览 · 缓存确认于 ${new Date(nasConfirmedAt).toLocaleString("zh-CN", { hour12: false })}（展示已缓存的书目与阅读摘要）`
      : "离线浏览 · 展示最近一次已缓存的内容，联网后自动更新"
    : "";

  const renderModuleBody = (cfg: HomeModuleConfig) => {
    if (!data) return <p className="rh-empty">加载中…</p>;
    switch (cfg.id) {
      case "current": {
        const items = data.inProgress.slice(0, cfg.limit);
        if (!items.length) return <p className="rh-empty">手边还没有在读书目</p>;
        return (
          <div className="rh-current-grid">
            {items.map((item) => (
              <button key={item.id} type="button" className="rh-current-card" onClick={() => onPickBook(item.id)}>
                <HomeCover item={item} large />
                <span className="rh-current-meta">
                  <span className="rh-tag">在读</span>
                  <strong>{item.title}</strong>
                  <small>{item.authors.join("、") || "未知作者"} · {item.mediaType}</small>
                  <span className="rh-linktext">{item.day ? `${dateLabel(item.day)}开始` : "开始日期未填"} ›</span>
                </span>
              </button>
            ))}
          </div>
        );
      }
      case "month": {
        const ms = data.monthSummary;
        return (
          <div className="rh-metrics">
            <button type="button" className="rh-metric" onClick={() => onOpenStatsMonth(ms.month)}>
              <strong>{ms.worksCount}</strong>
              <small>读完作品</small>
            </button>
            <button type="button" className="rh-metric" onClick={() => onOpenStatsMonth(ms.month)}>
              <strong>{ms.readsCount}</strong>
              <small>读完次数</small>
            </button>
            <button type="button" className="rh-metric" onClick={() => onOpenStatsMonth(ms.month)}>
              <strong>{ms.activeCount}</strong>
              <small>在读</small>
            </button>
            <button type="button" className="rh-metric" onClick={() => onOpenStatsMonth(ms.month)}>
              <strong>{ms.avgWorkScore == null ? "—" : ms.avgWorkScore.toFixed(1)}</strong>
              <small>作品均分</small>
            </button>
          </div>
        );
      }
      case "wishes": {
        const items = data.recentWishes.slice(0, cfg.limit);
        if (!items.length) return <p className="rh-empty">待阅读清单为空</p>;
        return (
          <div className="rh-list">
            {items.map((item) => (
              <div key={item.id} className="rh-row-wrap">
                <button type="button" className="rh-row" onClick={() => onPickBook(item.id)}>
                  <HomeCover item={item} />
                  <span className="rh-row-label">
                    <b>{item.title}</b>
                    <small>{item.day ? `想读 · ${dateLabel(item.day)}` : "想读 · 日期未填"}</small>
                  </span>
                </button>
                {canRead ? (
                  <button
                    type="button"
                    className="mini xs rh-row-act"
                    disabled={busyBook === item.id}
                    onClick={() => void startWish(item)}
                  >
                    开读
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        );
      }
      case "added": {
        const items = data.recentAdded.slice(0, cfg.limit);
        if (!items.length) return <p className="rh-empty">书库里还没有书目</p>;
        return (
          <div className="rh-list">
            {items.map((item) => (
              <button key={item.id} type="button" className="rh-row" onClick={() => onPickBook(item.id)}>
                <HomeCover item={item} />
                <span className="rh-row-label">
                  <b>{item.title}</b>
                  <small>{item.day ? `${dateLabel(item.day)}入藏` : "入藏日期未知"} · {item.mediaType}</small>
                </span>
                <span className="rh-arrow">›</span>
              </button>
            ))}
          </div>
        );
      }
      case "anniversary": {
        const items = data.onThisDay.slice(0, cfg.limit);
        if (!items.length) return <p className="rh-empty">往年今日暂无读完记录</p>;
        return (
          <div className="rh-list">
            {items.map((item) => (
              <button key={`${item.id}:${item.readingId ?? item.day}`} type="button" className="rh-row" onClick={() => onPickBook(item.id)}>
                <HomeCover item={item} />
                <span className="rh-row-label">
                  <b>{item.title}</b>
                  <small>
                    {item.year} 年读完{item.rating != null ? ` · ★ ${item.rating.toFixed(1)}` : ""}
                    {item.note ? ` · ${item.note.slice(0, 24)}` : ""}
                  </small>
                </span>
                <span className="rh-arrow">›</span>
              </button>
            ))}
          </div>
        );
      }
    }
  };

  return (
    <div className="rh-scroll">
      <div className="rh-page">
        <header className="rh-head">
          <div>
            <h1>阅读首页</h1>
            <p className="rh-sub">
              {dateLabel(today)}{weekdayLabel(today) ? ` · ${weekdayLabel(today)}` : ""}
            </p>
          </div>
          <div className="rh-head-actions">
            {editing ? (
              <>
                <button type="button" className="mini" onClick={() => updateModules(DEFAULT_HOME_MODULES.map((m) => ({ ...m })))}>
                  重置
                </button>
                <button type="button" className="mini primary" onClick={() => setEditing(false)}>
                  完成
                </button>
              </>
            ) : (
              <>
                <button type="button" className="mini" onClick={onOpenNext}>
                  下一本
                </button>
                <button type="button" className="mini" onClick={() => setEditing(true)}>
                  编辑首页
                </button>
              </>
            )}
          </div>
        </header>

        {offlineText ? <div className="rh-banner" role="status">{offlineText}</div> : null}
        {error ? <div className="rh-banner is-error" role="alert">{error}</div> : null}

        {!loading && data?.emptyLibrary ? (
          <section className="rh-card rh-empty-lib">
            <h2>书库还是空的</h2>
            <p>可以先新增第一本书目，或连接到已有的 NAS 书库。</p>
            <div className="rh-head-actions">
              {canAdd ? <button type="button" className="mini primary" onClick={onAddBook}>新增书目</button> : null}
              {!nas ? <button type="button" className="mini" onClick={onConnectNas}>连接 NAS</button> : null}
            </div>
          </section>
        ) : (
          <div className="rh-grid">
            {modules.map((cfg, index) => {
              if (!cfg.visible && !editing) return null;
              const isMonth = cfg.id === "month";
              const headAction = cfg.id === "month" && data ? (
                <button type="button" className="rh-link" onClick={() => onOpenStatsMonth(data.monthSummary.month)}>
                  查看统计 ↗
                </button>
              ) : cfg.id === "added" ? (
                <button type="button" className="rh-link" onClick={onOpenCatalogAdded}>
                  查看全部
                </button>
              ) : null;
              return (
                <section
                  key={cfg.id}
                  className={
                    `rh-card rh-mod-${cfg.id}` +
                    (isMonth ? " is-month" : "") +
                    (editing ? " is-editing" : "") +
                    (!cfg.visible ? " is-hidden" : "")
                  }
                  onDragOver={(event) => { if (editing) event.preventDefault(); }}
                  onDrop={() => {
                    if (!editing || !dragId || dragId === cfg.id) return;
                    const from = modules.findIndex((item) => item.id === dragId);
                    if (from >= 0) moveModule(dragId, index - from);
                    setDragId(null);
                  }}
                >
                  <div className="rh-card-head">
                    <h2>{HOME_MODULE_LABELS[cfg.id]}</h2>
                    {headAction}
                  </div>
                  {cfg.visible ? renderModuleBody(cfg) : <p className="rh-empty">模块已隐藏</p>}
                  {editing ? (
                    <div className="rh-editline">
                      <button
                        type="button"
                        className="mini xs rh-drag"
                        draggable
                        onDragStart={() => setDragId(cfg.id)}
                        onDragEnd={() => setDragId(null)}
                        title="拖动调整顺序"
                      >
                        ⠿ 拖动
                      </button>
                      {index > 0 ? (
                        <button type="button" className="mini xs" onClick={() => moveModule(cfg.id, -1)}>前移</button>
                      ) : null}
                      {index < modules.length - 1 ? (
                        <button type="button" className="mini xs" onClick={() => moveModule(cfg.id, 1)}>后移</button>
                      ) : null}
                      {cfg.id !== "month" ? (
                        <label className="rh-limit">
                          显示
                          <select
                            className="mini"
                            value={cfg.limit}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              updateModules(modules.map((m) => (m.id === cfg.id ? { ...m, limit: val } : m)));
                            }}
                          >
                            {[1, 2, 3, 4, 5, 6].map((n) => (
                              <option key={n} value={n}>{n} 条</option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      <button
                        type="button"
                        className="mini xs"
                        onClick={() => updateModules(modules.map((m) => (m.id === cfg.id ? { ...m, visible: !m.visible } : m)))}
                      >
                        {cfg.visible ? "隐藏" : "显示"}
                      </button>
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
