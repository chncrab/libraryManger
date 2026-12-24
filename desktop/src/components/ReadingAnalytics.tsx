import { useEffect, useMemo, useRef, useState } from "react";
import api, { coverUrl } from "../api";
import { localReadingDay } from "../../shared/readingFeatures";
import type {
  AnalyticsDetailPage,
  AnalyticsFilter,
  AnalyticsGroupKey,
  AnalyticsOptions,
  AnalyticsPeriod,
  AnalyticsSummary
} from "../../shared/readingAnalytics";
import "./readingAnalytics.css";

interface Props {
  ver: number;
  detailOpen?: boolean;
  presetMonth?: string | null;
  onPresetConsumed?: () => void;
  onPickBook: (bookId: string) => void;
}

const GROUP_LABELS: Record<AnalyticsGroupKey, string> = {
  category: "分类",
  country: "地区",
  decade: "出版年代"
};

function scoreText(value: number | null | undefined): string {
  return value == null ? "—" : value.toFixed(1);
}

export default function ReadingAnalytics({ ver, detailOpen, presetMonth, onPresetConsumed, onPickBook }: Props) {
  const today = useMemo(localReadingDay, []);
  const [period, setPeriod] = useState<AnalyticsPeriod>("year");
  const [year, setYear] = useState(today.slice(0, 4));
  const [month, setMonth] = useState(today.slice(0, 7));
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [medium, setMedium] = useState("");
  const [category, setCategory] = useState("");
  const [author, setAuthor] = useState("");
  const [group, setGroup] = useState<AnalyticsGroupKey>("category");
  const [authorMin, setAuthorMin] = useState(1);

  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [options, setOptions] = useState<AnalyticsOptions>({ years: [today.slice(0, 4)], mediaTypes: [], categories: [], authors: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [methodOpen, setMethodOpen] = useState(false);

  const [detail, setDetail] = useState<AnalyticsDetailPage | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const methodDialog = useRef<HTMLDialogElement>(null);
  const methodBackdropPress = useRef(false);

  const isOutsideDialog = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return false;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };

  useEffect(() => {
    if (!presetMonth || !/^\d{4}-\d{2}$/.test(presetMonth)) return;
    setPeriod("month");
    setMonth(presetMonth);
    setMedium("");
    setCategory("");
    setAuthor("");
    onPresetConsumed?.();
  }, [presetMonth, onPresetConsumed]);

  const filter: AnalyticsFilter = useMemo(() => ({
    period,
    year,
    month,
    from,
    to,
    medium: medium || undefined,
    category: category || undefined,
    author: author || undefined,
    group,
    authorMin,
    today
  }), [period, year, month, from, to, medium, category, author, group, authorMin, today]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api.readingAnalytics(filter)
      .then((res) => {
        if (!alive) return;
        setSummary(res.summary);
        setOptions(res.options);
      })
      .catch((err) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "读取统计数据失败");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [filter, ver]);

  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || detailOpen) return;
      if (document.querySelector(".drawer.catalog-detail.on, dialog[open]")) return;
      e.preventDefault();
      setDetail(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, detailOpen]);

  useEffect(() => {
    const node = methodDialog.current;
    if (methodOpen && !node?.open) node?.showModal();
    else if (!methodOpen && node?.open) node.close();
  }, [methodOpen]);

  const openDetail = async (detailKey: string, append = false) => {
    if (detailLoading) return;
    setDetailLoading(true);
    try {
      const offset = append && detail?.key === detailKey ? detail.items.length : 0;
      const page = await api.readingAnalyticsDetails(filter, detailKey, offset, 50);
      setDetail((prev) => append && prev && prev.key === detailKey
        ? { ...page, items: [...prev.items, ...page.items] }
        : page);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载明细失败");
    } finally {
      setDetailLoading(false);
    }
  };

  const resetFilters = () => {
    setPeriod("year");
    setYear(today.slice(0, 4));
    setMonth(today.slice(0, 7));
    setFrom(`${today.slice(0, 4)}-01-01`);
    setTo(today);
    setMedium("");
    setCategory("");
    setAuthor("");
  };

  const rangeCaption = period === "year"
    ? `${year} 年`
    : period === "month"
      ? `${month.slice(0, 4)} 年 ${Number(month.slice(5, 7))} 月`
      : `${from || "开始日期"} 至 ${to || "结束日期"}`;

  const maxTrend = Math.max(1, ...(summary?.trend.map((b) => b.total) ?? [1]));
  const maxGroup = Math.max(1, ...(summary?.groups.map((g) => g.count) ?? [1]));
  const maxBand = Math.max(1, summary?.scoredWorksCount ?? 1);

  return (
    <div className="ra-scroll">
      <div className="ra-page">
        <header className="ra-head">
          <div>
            <h1>阅读统计</h1>
            <p className="ra-sub">{rangeCaption}</p>
          </div>
          <button type="button" className="mini" onClick={() => setMethodOpen(true)}>
            查看怎么算
          </button>
        </header>

        <div className="ra-toolbar">
          <label className="ra-field">
            <span>时间范围</span>
            <select className="mini" value={period} onChange={(e) => setPeriod(e.target.value as AnalyticsPeriod)}>
              <option value="year">按年</option>
              <option value="month">按月</option>
              <option value="custom">自定义</option>
            </select>
          </label>
          {period === "year" ? (
            <label className="ra-field">
              <span>年份</span>
              <select className="mini" value={year} onChange={(e) => setYear(e.target.value)}>
                {options.years.map((y) => <option key={y} value={y}>{y} 年</option>)}
              </select>
            </label>
          ) : period === "month" ? (
            <label className="ra-field">
              <span>月份</span>
              <input className="mini" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </label>
          ) : (
            <>
              <label className="ra-field">
                <span>开始</span>
                <input className="mini" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="ra-field">
                <span>结束</span>
                <input className="mini" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </>
          )}
          <label className="ra-field">
            <span>媒介</span>
            <select className="mini" value={medium} onChange={(e) => setMedium(e.target.value)}>
              <option value="">全部媒介</option>
              {options.mediaTypes.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="ra-field">
            <span>分类</span>
            <select className="mini" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">全部分类</option>
              {options.categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="ra-field">
            <span>作者</span>
            <select className="mini" value={author} onChange={(e) => setAuthor(e.target.value)}>
              <option value="">全部作者</option>
              {options.authors.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <button type="button" className="mini" onClick={resetFilters}>重置筛选</button>
        </div>

        {error ? <div className="ra-banner is-error" role="alert">{error}</div> : null}

        {loading && !summary ? (
          <p className="ra-empty">正在计算统计…</p>
        ) : summary ? (
          <>
            <div className="ra-kpis">
              <button type="button" className="ra-kpi" onClick={() => void openDetail("works")}>
                <strong>{summary.worksCount}</strong>
                <small>读完作品</small>
              </button>
              <button type="button" className="ra-kpi" onClick={() => void openDetail("reads")}>
                <strong>{summary.readsCount}</strong>
                <small>读完次数</small>
              </button>
              <button type="button" className="ra-kpi" onClick={() => void openDetail("repeat")}>
                <strong>{summary.rereadCount}</strong>
                <small>重读次数</small>
              </button>
              <button type="button" className="ra-kpi" onClick={() => void openDetail("scored")}>
                <strong>{scoreText(summary.avgWorkScore)}</strong>
                <small>作品均分（{summary.scoredWorksCount} 本已评）</small>
              </button>
            </div>

            <div className="ra-grid">
              <section className="ra-card">
                <div className="ra-card-head">
                  <h2>阅读趋势与重读</h2>
                  <small>按读完日期归属</small>
                </div>
                {summary.trend.length ? (
                  <>
                    <div className="ra-chart" style={{ gridTemplateColumns: `repeat(${summary.trend.length}, minmax(0, 1fr))` }}>
                      {summary.trend.map((b) => (
                        <button
                          key={b.key}
                          type="button"
                          className="ra-bar-btn"
                          disabled={!b.total}
                          aria-label={`${b.label} 读完 ${b.total} 次`}
                          onClick={() => void openDetail(`time:${b.key}`)}
                        >
                          <span className="ra-bar-num">{b.total || ""}</span>
                          <span className="ra-bar-track">
                            <span className="ra-bar-first" style={{ height: `${(b.firstCount * 100) / maxTrend}%` }} />
                            <span className="ra-bar-repeat" style={{ height: `${(b.repeatCount * 100) / maxTrend}%` }} />
                          </span>
                          <span className="ra-bar-label">{b.label}</span>
                        </button>
                      ))}
                    </div>
                    <div className="ra-legend">
                      <span><i className="is-first" />首次读完</span>
                      <span><i className="is-repeat" />重读</span>
                    </div>
                  </>
                ) : (
                  <p className="ra-empty">当前筛选条件下暂无读完记录</p>
                )}
              </section>

              <section className="ra-card">
                <div className="ra-card-head">
                  <h2>阅读分布</h2>
                  <small>按作品去重</small>
                </div>
                <div className="ra-subtabs">
                  {(Object.keys(GROUP_LABELS) as AnalyticsGroupKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={"mini xs" + (group === key ? " on" : "")}
                      onClick={() => setGroup(key)}
                    >
                      {GROUP_LABELS[key]}
                    </button>
                  ))}
                </div>
                {summary.groups.length ? (
                  <div className="ra-ranks">
                    {summary.groups.slice(0, 14).map((item) => (
                      <button key={item.key} type="button" className="ra-rank" onClick={() => void openDetail(item.key)}>
                        <span className="ra-rank-name">{item.label}</span>
                        <span className="ra-rank-bar"><i style={{ width: `${(item.count * 100) / maxGroup}%` }} /></span>
                        <strong className="ra-rank-val">{item.count}</strong>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="ra-empty">当前筛选条件下暂无作品分布</p>
                )}
                {summary.multiTagRepeat ? (
                  <p className="ra-caption">多分类作品会在各自标签下分别计入。</p>
                ) : null}
              </section>

              <section className="ra-card">
                <div className="ra-card-head">
                  <h2>作者排行</h2>
                  <label className="ra-inline">
                    最低样本数
                    <select className="mini" value={authorMin} onChange={(e) => setAuthorMin(Number(e.target.value))}>
                      {[1, 2, 3, 5].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                </div>
                {summary.authors.length ? (
                  <div className="ra-ranks">
                    {summary.authors.slice(0, 12).map((item) => (
                      <button key={item.key} type="button" className="ra-rank is-author" onClick={() => void openDetail(item.key)}>
                        <span className="ra-rank-name">{item.author}</span>
                        <span className="ra-rank-bar"><i style={{ width: `${((item.avgScore ?? 0) * 10)}%` }} /></span>
                        <strong className="ra-rank-val">{item.readWorks} 本 · {item.ratedCount} 评 · ★ {scoreText(item.avgScore)}</strong>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="ra-empty">没有达到最低评分样本数的作者</p>
                )}
              </section>

              <section className="ra-card">
                <div className="ra-card-head">
                  <h2>评分与题材偏好</h2>
                  <small>{summary.scoredWorksCount} 个有效评分 · {summary.unratedWorksCount} 本未评</small>
                </div>
                {summary.scoreBands.length ? (
                  <div className="ra-ranks">
                    {summary.scoreBands.map((band) => (
                      <button key={band.key} type="button" className="ra-rank" onClick={() => void openDetail(band.key)}>
                        <span className="ra-rank-name">{band.band}</span>
                        <span className="ra-rank-bar"><i style={{ width: `${(band.count * 100) / maxBand}%` }} /></span>
                        <strong className="ra-rank-val">{band.count} 本</strong>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="ra-empty">当前时段暂无有效评分</p>
                )}
                {summary.categoryTaste.length ? (
                  <div className="ra-taste">
                    {summary.categoryTaste.slice(0, 12).map((item) => (
                      <button key={item.key} type="button" className="ra-tag-btn" onClick={() => void openDetail(item.key)}>
                        {item.category} ★ {item.avgScore.toFixed(1)}
                      </button>
                    ))}
                  </div>
                ) : null}
                <p className="ra-caption">未评分作品不参与均分计算。</p>
              </section>
            </div>
          </>
        ) : null}
      </div>

      <dialog
        ref={methodDialog}
        className="ra-dialog"
        onPointerDown={(e) => { methodBackdropPress.current = isOutsideDialog(e); }}
        onClick={(e) => {
          const startedOutside = methodBackdropPress.current;
          methodBackdropPress.current = false;
          if (startedOutside && isOutsideDialog(e)) setMethodOpen(false);
        }}
        onCancel={(e) => { e.preventDefault(); setMethodOpen(false); }}
      >
        <header className="ra-dialog-head">
          <h3>统计口径说明</h3>
          <button type="button" className="xbtn" onClick={() => setMethodOpen(false)} aria-label="关闭">×</button>
        </header>
        <div className="ra-dialog-body ra-method">
          <p><b>读完作品</b>　同一作品在所选时段内只计一次。</p>
          <p><b>读完次数</b>　按结束日期归属，每次重读单独计数。</p>
          <p><b>重读判定</b>　按全历史最早一次有效读完记录判定；其余读完记录计为重读，与年度回顾口径完全一致。</p>
          <p><b>作品均分</b>　按作品取时段内最近一次有效评分后求平均；按阅读次数查看明细时保留该次评分；未评分作品不参与均分。</p>
          <p><b>分布与合著</b>　多分类书目会在各个分类下分别计入；合著书目分别计入每位作者；缺失地区或年代归入「未知」。</p>
        </div>
      </dialog>

      <div className={"mask drawer-mask ra-drawer-mask" + (detail ? " on" : "")} onClick={() => setDetail(null)} />
      <aside
        className={"drawer ra-drawer" + (detail ? " on" : "")}
        aria-hidden={!detail}
        aria-label={detail?.title || "阅读明细"}
      >
        <header className="ra-dialog-head">
          <h3>{detail?.title || "阅读明细"}（{detail?.total ?? 0}）</h3>
          <button
            type="button"
            className="xbtn"
            tabIndex={detail ? undefined : -1}
            onClick={() => setDetail(null)}
            aria-label="关闭"
          >
            ×
          </button>
        </header>
        <div className="ra-dialog-body">
          {detail?.items.length ? (
            <div className="ra-detail-list">
              {detail.items.map((item, idx) => (
                <button
                  key={`${item.bookId}:${item.readingId ?? idx}`}
                  type="button"
                  className="ra-detail-row"
                  onClick={() => onPickBook(item.bookId)}
                >
                  {item.cover ? (
                    <img className="ra-detail-cover" src={coverUrl(item.cover, item.coverV)} alt="" loading="lazy" />
                  ) : (
                    <span className="ra-detail-cover is-empty" aria-hidden="true">{item.title.slice(0, 1)}</span>
                  )}
                  <span className="ra-detail-copy">
                    <b>{item.title}</b>
                    <small>{item.authors.join("、") || "未知作者"} · {item.subtitle}</small>
                  </span>
                  <span className="ra-detail-arrow">›</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="ra-empty">暂无符合条件的记录</p>
          )}
          {detail?.hasMore ? (
            <div className="ra-more">
              <button type="button" className="mini" disabled={detailLoading} onClick={() => void openDetail(detail.key, true)}>
                {detailLoading ? "加载中…" : `加载更多（剩余 ${detail.total - detail.items.length} 条）`}
              </button>
            </div>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
