import { useEffect, useMemo, useState } from "react";
import type { AuthorDetails, AuthorPageBook, AuthorProfile } from "../../shared/authors";
import { authorRatingStats, authorRatingTier } from "../../shared/authorStatistics";
import api, { coverUrl } from "../api";
import { loadStr, saveStr } from "../store";
import AuthorFollowButton from "./AuthorFollowButton";
import AuthorOwnershipSlots from "./AuthorOwnershipSlots";
import { groupAuthorWorks } from "./authorWorksGroups";
import { RATING_TIER_LABEL, ratingTierOf, reviewGradeOf } from "./ratingTiers";
import AuthorProfileDialog from "./AuthorProfileDialog";
import "./authorPage.css";

const tabs = ["全部作品", "系列", "阅读时间线", "我的书评"] as const;
const layouts = ["按系列分组", "按出版时间", "书架卡片"] as const;
type Tab = typeof tabs[number];
type Layout = typeof layouts[number];
type Sort = "publication" | "readDay" | "rating" | "title";
type Preferences = { tab: Tab; media: string; reading: string; stock: string; sort: Sort; descending: boolean; layout: Layout };
const defaults: Preferences = {
  tab: "全部作品", media: "", reading: "", stock: "", sort: "publication", descending: false, layout: "按系列分组"
};
const authorRatingLabels = { low: "避雷", middle: "稳健", high: "挚爱" } as const;
const stabilityLabels = { concentrated: "评分集中", varied: "评分有分布", split: "评分差异较大" } as const;
const indexSorts = { lastRead: "按最后阅读", alphabet: "按字母", rating: "按评分" } as const;
type IndexSort = keyof typeof indexSorts;
const authorAlphabet = new Intl.Collator("zh-CN-u-co-pinyin", { sensitivity: "base", numeric: true });

function indexSortOf(value: string): IndexSort {
  return Object.hasOwn(indexSorts, value) ? value as IndexSort : "alphabet";
}

function compareAuthors(a: AuthorDetails, b: AuthorDetails, sort: IndexSort): number {
  const order = sort === "lastRead"
    ? (b.lastReadDate || "").localeCompare(a.lastReadDate || "")
    : sort === "rating" ? (b.averageRating ?? -1) - (a.averageRating ?? -1) : 0;
  return order || authorAlphabet.compare(a.name, b.name) || a.id - b.id;
}

export function authorReadingState(book: AuthorPageBook) {
  return book.reading ? "在读" : book.wishDay ? "待读" : book.read ? "已读" : "未读";
}

function compare(a: AuthorPageBook, b: AuthorPageBook, sort: Sort, descending: boolean) {
  const left = a[sort];
  const right = b[sort];
  const unknown = (value: typeof left) => value == null || value === "";
  if (unknown(left) !== unknown(right)) return unknown(left) ? 1 : -1;
  const order = typeof left === "number" && typeof right === "number"
    ? left - right
    : String(left ?? "").localeCompare(String(right ?? ""), "zh-CN", { numeric: true });
  return (descending ? -order : order) || a.title.localeCompare(b.title, "zh-CN") || a.id.localeCompare(b.id);
}

function Avatar({ author }: { author: Pick<AuthorDetails, "avatar" | "avatarRevision" | "name"> }) {
  const [failed, setFailed] = useState("");
  const source = coverUrl(author.avatar, author.avatarRevision);
  return <span className="author-page-avatar">
    {source && failed !== source ? <img src={source} alt="" loading="lazy" onError={() => setFailed(source)} />
      : <span aria-hidden="true">{[...author.name][0] || "·"}</span>}
  </span>;
}

function RatingRing({ mean }: { mean: number | null }) {
  return <span className="author-page-rating-face" aria-hidden="true">
    <svg viewBox="0 0 50 50" fill="none">
      <circle cx="25" cy="25" r="22" stroke="var(--line)" strokeWidth="3" />
      {mean != null && <circle cx="25" cy="25" r="22" stroke="currentColor" strokeWidth="3"
        pathLength="100" strokeDasharray={`${mean * 10} 100`} transform="rotate(-90 25 25)" />}
    </svg>
    <span>{mean == null ? "—" : mean.toFixed(1)}</span>
  </span>;
}

function Rating({ scores }: { scores: readonly (number | null)[] }) {
  const stats = authorRatingStats(scores);
  const peak = Math.max(1, ...stats.distribution);
  return <div className={`author-page-rating ${stats.tier || ""}`}>
    {stats.mean == null ? <span>暂无评分</span> : <>
      <button type="button" className="author-page-ring" aria-label={`均分 ${stats.mean.toFixed(1)}，查看评分分布`}>
        <RatingRing mean={stats.mean} />
      </button>
      <small>{stats.tier && authorRatingLabels[stats.tier]}</small>
      <div className="author-page-histogram">
        <div className="author-page-bars" aria-label="评分分布">
          {stats.distribution.map((count, index) => <div key={index} title={`${index + 1} 分 · ${count} 册`}>
            <span className={count ? "" : "is-zero"} style={{ height: count / peak * 43 }} />
            <small>{index + 1}</small>
          </div>)}
        </div>
        <div>均值 {stats.mean.toFixed(2)} · 标准差 {stats.deviation?.toFixed(2)}</div>
        {stats.stability && <small>{stabilityLabels[stats.stability]}</small>}
      </div>
    </>}
  </div>;
}

export default function AuthorPage({ id, active, revision, canMaintain, canWrite, scrollRef, onOpen, onBack, onBook,
  onSeries, onReview, onChanged, onMerge }: {
  id: number | null; active: boolean; revision: number; canMaintain: boolean; canWrite: boolean;
  scrollRef: React.RefObject<HTMLElement>;
  onOpen: (id: number) => void; onBack: () => void; onBook: (id: string) => void; onSeries: (id: number) => void;
  onReview: (review: AuthorProfile["reviews"][number]) => void; onChanged: () => void; onMerge: (id: number) => void;
}) {
  const [catalog, setCatalog] = useState<AuthorDetails[]>();
  const [profiles, setProfiles] = useState<Record<number, AuthorProfile>>({});
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState(false);
  const [indexSort, setIndexSort] = useState(() => indexSortOf(loadStr("authorIndexSort", "alphabet")));
  const [prefs, setPrefs] = useState<Record<number, Preferences>>({});
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [edit, setEdit] = useState<"profile" | "merge" | "ai">();
  const shown = id !== null ? profiles[id] ?? null : null;
  const pref = id === null ? defaults : prefs[id] ?? defaults;
  const set = (patch: Partial<Preferences>) => {
    if (id !== null) setPrefs((old) => ({ ...old, [id]: { ...pref, ...patch } }));
  };
  useEffect(() => {
    if (!active) return;
    let live = true;
    setError("");
    if (id === null) {
      api.listAuthors().then((data) => { if (live) setCatalog(data); }, (reason: Error) => {
        if (live) setError(reason.message || "暂时无法读取作者");
      });
    } else {
      api.authorProfile(id).then((data) => {
        if (live) {
          if (data) setProfiles((old) => ({ ...old, [id]: data }));
          else {
            setProfiles((old) => {
              const next = { ...old };
              delete next[id];
              return next;
            });
            setError("该作者已被合并或移除");
          }
        }
      }, (reason: Error) => { if (live) setError(reason.message || "暂时无法读取作者资料"); });
    }
    return () => { live = false; };
  }, [active, id, revision]);
  useEffect(() => { setEdit(undefined); }, [id, active]);

  const works = useMemo(() => (shown?.books || []).filter((book) =>
    (!pref.media || book.mediaType === pref.media) && (!pref.reading || authorReadingState(book) === pref.reading) &&
    (!pref.stock || (pref.stock === "无" ? !book.owned : book.states?.includes(pref.stock)))
  ).sort((a, b) => compare(a, b, pref.sort, pref.descending)), [shown, pref]);
  const groupRows = useMemo(() => groupAuthorWorks(works), [works]);
  const groupsById = useMemo(() => new Map(works.map((book) => [book.id, book])), [works]);
  const series = useMemo(() => groupAuthorWorks(shown?.books ?? []).filter((group) => group.seriesId != null), [shown]);
  const ownership = useMemo(() => [...new Set((shown?.books ?? []).flatMap((book) => book.states ?? []).filter((s) => s !== "无"))], [shown]);
  const lookup = query.trim().normalize("NFKC").toLowerCase();
  const candidates = useMemo(() => catalog?.filter((item) => (!favorites || item.favorite) &&
    (!lookup || [item.name, item.originalName, item.country, ...item.aliases].some((value) => value.normalize("NFKC").toLowerCase().includes(lookup))))
    .sort((a, b) => compareAuthors(a, b, indexSort)), [catalog, favorites, lookup, indexSort]);
  const pick = (next: number) => { setError(""); onOpen(next); };
  function followChanged(authorId: number, favorite: boolean) {
    setCatalog((old) => old?.map((author) => author.id === authorId ? { ...author, favorite } : author));
    setProfiles((old) => old[authorId] ? { ...old, [authorId]: { ...old[authorId], favorite } } : old);
    onChanged();
  }

  function workRow(book: AuthorPageBook, label: string, shelf = false) {
    return <article className={`author-page-work ${shelf ? "shelf" : ""}`} key={book.id}>
      {shelf && (book.cover ? <button type="button" className="author-page-cover" onClick={() => onBook(book.id)}>
        <img alt={book.title} src={coverUrl(book.cover, book.coverVersion)} loading="lazy" />
      </button> : <button type="button" className="author-page-cover blank" onClick={() => onBook(book.id)}>{book.title}</button>)}
      <span className="author-page-volume" aria-hidden="true">{book.seriesIndex ?? ""}</span>
      <div className="author-page-work-title">
        <button type="button" className="author-page-link" onClick={() => onBook(book.id)} title={book.title}>{label}</button>
        {!!book.coauthors.length && <span className="author-page-coauthors">{book.coauthors.map((author) =>
          <button key={author.id} type="button" className="author-page-link" onClick={() => pick(author.id)}>{author.name}</button>)}</span>}
      </div>
      <span className="author-page-work-date">{book.publication || "—"}</span>
      <span className="author-page-work-state">{authorReadingState(book)}</span>
      <AuthorOwnershipSlots states={book.states} owned={book.owned} />
    </article>;
  }
  return <main className="author-page" ref={scrollRef} hidden={!active}>
    <div className="author-page-inner">
      {id === null ? <>
        <div className="author-page-toolbar">
          <h1>作者</h1>
          <input type="search" aria-label="搜索作者" placeholder="搜索姓名、原名或别名" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select aria-label="作者排序" value={indexSort} onChange={(e) => {
            const next = indexSortOf(e.target.value);
            setIndexSort(next);
            saveStr("authorIndexSort", next);
          }}>
            {Object.entries(indexSorts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <label><input type="checkbox" checked={favorites} onChange={(e) => setFavorites(e.target.checked)} /> 只看关注</label>
        </div>
        {error && <p className="author-page-error" role="alert">{error}</p>}
        {!candidates ? !error && <p>正在读取作者…</p> : candidates.length ? <div className="author-page-index">
          {candidates.map((author) => {
            const mean = author.averageRating ?? null;
            const original = author.originalName !== author.name ? author.originalName : "";
            const summary = `${author.country || "—"} · ${author.bookCount} 册`;
            const scoreLabel = mean == null ? "暂无评分" : `作者均分 ${mean.toFixed(1)}`;
            return <article key={author.id} className="author-page-index-card">
              <button type="button" className="author-page-index-open" onClick={() => pick(author.id)}
                title={author.name} aria-label={`查看作者 ${author.name}`} />
              <Avatar author={author} />
              <span className="author-page-index-copy">
                <span className="author-page-index-name">
                  <b title={author.name}>{author.name}</b>
                  <AuthorFollowButton author={author} canWrite={canWrite}
                    onChanged={(favorite) => followChanged(author.id, favorite)} onError={setError} />
                </span>
                <small title={summary}>{summary}</small>
                <small title={original || undefined}>{original}</small>
              </span>
              <span className={`author-page-index-score ${mean == null ? "" : authorRatingTier(mean)}`} title={scoreLabel} aria-label={scoreLabel}>
                <RatingRing mean={mean} />
              </span>
            </article>;
          })}
        </div> : <p>没有匹配的作者</p>}
      </> : <>
        <div className="author-page-toolbar">
          <button type="button" onClick={onBack}>← 返回</button>
          <span className="author-page-toolbar-space" />
          {shown && <>
            <AuthorFollowButton key={shown.id} author={shown} labeled canWrite={canWrite}
              onChanged={(favorite) => followChanged(shown.id, favorite)} onError={setError} />
            {canMaintain && <>
              <button type="button" onClick={() => setEdit("profile")}>编辑资料</button>
              <button type="button" onClick={() => setEdit("ai")}>AI 补全</button>
              <button type="button" onClick={() => setEdit("merge")}>合并别名</button>
            </>}
          </>}
        </div>
        {error && <p className="author-page-error" role="alert">{error}</p>}
        {!shown ? !error && <p>正在读取作者…</p> : <>
          <section className="author-page-hero" aria-label="作者资料">
            <div className="author-page-hero-row">
              <Avatar author={shown} />
              <div className="author-page-identity">
                <h1>{shown.name}</h1>
                <div>
                  {shown.originalName && (shown.country !== "中国" || shown.originalName !== shown.name) &&
                    <span className="author-page-original">{shown.originalName}</span>}
                  {shown.country && <span className="author-page-pill">{shown.country}</span>}
                </div>
                {!!shown.aliases.length && <div className="author-page-aliases">{shown.aliases.map((alias) =>
                  <span className="author-page-pill" key={alias}>{alias}</span>)}</div>}
              </div>
              <dl className="author-page-stats">
                <div><dt>已收录</dt><dd>{shown.books.length} 册 · {series.length} 系列</dd></div>
                <div><dt>已读进度</dt><dd>{shown.books.filter((b) => b.read).length} / {shown.books.length}</dd>
                  <progress max={shown.books.length || 1} value={shown.books.filter((b) => b.read).length} /></div>
                <div><dt>在读</dt><dd>{shown.books.filter((b) => b.reading).length}</dd></div>
                <div><dt>待读</dt><dd>{shown.books.filter((b) => b.wishDay).length}</dd></div>
              </dl>
              <Rating scores={shown.books.map((b) => b.rating)} />
            </div>
            {shown.bio && <div className="author-page-bio">
              <p className={expanded[shown.id] ? "expanded" : ""}>{shown.bio}</p>
              <button type="button" className="author-page-link" aria-expanded={Boolean(expanded[shown.id])}
                onClick={() => setExpanded((old) => ({ ...old, [shown.id]: !old[shown.id] }))}>
                {expanded[shown.id] ? "收起简介" : "展开简介"}
              </button>
            </div>}
          </section>
          <nav className="author-page-tabs" aria-label="作者页内容">{tabs.map((tab) =>
            <button type="button" key={tab} aria-pressed={pref.tab === tab} onClick={() => set({ tab })}>{tab}</button>)}</nav>
          {pref.tab === "全部作品" && <>
            <div className="author-page-toolbar filters">
              <select aria-label="媒介" value={pref.media} onChange={(e) => set({ media: e.target.value })}>
                <option value="">全部媒介</option><option>小说</option><option>漫画</option>
              </select>
              <select aria-label="阅读状态" value={pref.reading} onChange={(e) => set({ reading: e.target.value })}>
                <option value="">全部阅读状态</option>{["未读", "待读", "在读", "已读"].map((value) => <option key={value}>{value}</option>)}
              </select>
              <select aria-label="拥有状态" value={pref.stock} onChange={(e) => set({ stock: e.target.value })}>
                <option value="">全部拥有状态</option><option>无</option>{ownership.map((state) => <option key={state}>{state}</option>)}
              </select>
              <select aria-label="排序" value={pref.sort} onChange={(e) => set({ sort: e.target.value as Sort, descending: ["readDay", "rating"].includes(e.target.value) })}>
                <option value="publication">出版时间</option><option value="readDay">阅读日期</option>
                <option value="rating">评分</option><option value="title">书名</option>
              </select>
              <button type="button" onClick={() => set({ descending: !pref.descending })}>{pref.descending ? "降序" : "升序"}</button>
              <select aria-label="作品布局" value={pref.layout} onChange={(e) => set({ layout: e.target.value as Layout,
                ...(e.target.value === "按出版时间" ? { sort: "publication" as const } : {}) })}>
                {layouts.map((layout) => <option key={layout}>{layout}</option>)}
              </select>
            </div>
            {!works.length ? <p>没有匹配的作品</p> : pref.layout === "按系列分组" ? <div className="author-page-groups">
              {groupRows.map((group) => <section key={group.key}>
                <h2>{group.media} · {group.seriesId != null ?
                  <button className="author-page-link" type="button" onClick={() => onSeries(group.seriesId!)}>{group.title}</button> : group.title}</h2>
                {group.books.map((book) => groupsById.get(book.id)!).sort((a, b) => pref.sort === "publication" && !pref.descending &&
                  group.isSeries && a.seriesIndex != null && b.seriesIndex != null ? a.seriesIndex - b.seriesIndex :
                  compare(a, b, pref.sort, pref.descending)).map((book) => workRow(book, book.title))}
              </section>)}
            </div> : <div className={pref.layout === "书架卡片" ? "author-page-shelf" : "author-page-groups"}>
              {works.map((book) => workRow(book, book.title, pref.layout === "书架卡片"))}
            </div>}
          </>}
          {pref.tab === "系列" && (series.length ? <div className="author-page-series">
            {series.map((group) => {
              const members = group.books.map((book) => shown.books.find((row) => row.id === book.id)!);
              const cover = members.find((row) => row.cover);
              const avg = authorRatingStats(members.map((b) => b.rating)).mean;
              return <button type="button" key={group.key} onClick={() => onSeries(group.seriesId!)}>
                {cover && <img alt="" src={coverUrl(cover.cover, cover.coverVersion)} loading="lazy" />}
                <span><b>{group.title}</b>{group.origTitle && <small>{group.origTitle}</small>}
                  <small>{group.media} · 已读 {members.filter((b) => b.read).length} / {members.length}{avg == null ? "" : ` · 均分 ${avg.toFixed(1)}`}</small></span>
              </button>;
            })}
          </div> : <p>暂无系列</p>)}
          {pref.tab === "阅读时间线" && (shown.timeline.length ? <div className="author-page-entries">
            {shown.timeline.map((row) => <article key={row.id}>
              <button type="button" className="author-page-link" onClick={() => onBook(row.bookId)}>{row.title}</button>
              <small>{[row.start, row.end].filter(Boolean).join(" 至 ") || "日期未填写"}
                {row.rating ? ` · ★ ${row.rating} · ${ratingTierOf(row.rating).label}` : ""}</small>
              {row.note && <p>{row.note}</p>}
            </article>)}
          </div> : <p>暂无阅读记录</p>)}
          {pref.tab === "我的书评" && (shown.reviews.length ? <div className="author-page-entries">
            {shown.reviews.map((row) => <article key={row.id}>
              <button type="button" className="author-page-link" onClick={() => onReview(row)}>{row.title}</button>
              <small>{RATING_TIER_LABEL[reviewGradeOf(row)]}{row.rating ? ` · ★ ${row.rating.toFixed(1)}` : ""}
                {row.happenedAt ? ` · ${row.happenedAt.slice(0, 10)}` : ""}</small>
              {row.excerpt && <p>{row.excerpt}</p>}
            </article>)}
          </div> : <p>暂无书评</p>)}
          {edit && canMaintain && <AuthorProfileDialog key={edit} author={shown} mode={edit}
            onClose={() => setEdit(undefined)} onChanged={onChanged}
            onMerged={(target) => { setEdit(undefined); onMerge(target); }} />}
        </>}
      </>}
    </div>
  </main>;
}
