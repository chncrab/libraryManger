/** 主进程与渲染进程共用的类型。改这里两边同时生效。 */

import type { BookSearchField } from "./bookSearch";
import type { BookFilterGroup, BookFilterRule } from "./filterRules";
import type { CatalogFacetJoins, CatalogFacetRule, ReadingFacet } from "./catalogFacets";
import type { NewBookInput, NewBookOptions, NewBookResult } from "./bookCreation";
import type { SkinInstallResult, SkinListResult } from "./skins";
import type { ViewPreferenceKey, ViewPreferences } from "./viewPreferences";
import type { BookEdition, EditionIsbn, IsbnLookupResult, IsbnMatch, IsbnQuery, IsbnReview } from "./isbn";
import type { UpdateInstallResult, UpdateStatus } from "./updates";
import type { ReadingAttempt, ReadingAttemptInput, ReadingVersion, StagedReadingOp, ReadingFeatureResult, SeriesOrder, AuthorWorks } from "./readingFeatures";
import type { InsightBook, InsightReading } from "./readingInsights";
import type { AuthorDetails, AuthorMergePreview, AuthorPatch, AuthorProfile } from "./authors";

export type MediaType = "小说" | "漫画";

/* 排序键不再写死，自定义字段建出来就能拿来排 */
export type SortKey = string;

export interface SortSpec {
  key: SortKey;
  /** 1 升序，-1 降序 */
  dir: 1 | -1;
}

/* ---- 字段定义 ---- */

/** 十种字段类型。控件、排序依据、筛选方式都按它分派 */
export type FieldType =
  | "text"
  | "longtext"
  | "number"
  | "date"
  | "switch"
  | "rating"
  | "select"
  | "multiselect"
  | "image"
  | "ref";

export const FIELD_TYPES: { type: FieldType; label: string }[] = [
  { type: "text", label: "文本" },
  { type: "longtext", label: "长文本" },
  { type: "number", label: "数字" },
  { type: "date", label: "日期" },
  { type: "switch", label: "是否" },
  { type: "rating", label: "评分" },
  { type: "select", label: "单选" },
  { type: "multiselect", label: "多选" },
  { type: "image", label: "图片" },
  { type: "ref", label: "关联" }
];

export interface FieldOption {
  id: number;
  name: string;
  color: string;
  ord: number;
}

/** 字段定义。builtin 0 自定义，1 对应 books 表某一列，2 内建多对多，3 派生只读 */
export interface FieldDef {
  id: number;
  key: string;
  label: string;
  type: FieldType;
  builtin: number;
  col: string;
  /** 内建字段提交时用的补丁键，自定义字段为空，走 custom */
  patchKey: string;
  width: number;
  ord: number;
  inTable: boolean;
  searchable: boolean;
  filterable: boolean;
  deletedAt: string | null;
  /** 有多少本书填了这一项，字段管理页显示，删除前据此提示 */
  filled: number;
  options: FieldOption[];
}

export interface FieldInput {
  label: string;
  type: FieldType;
  /** 自己定 key，只有程序内部建字段用。不传就随机生成 */
  key?: string;
  options?: string[];
  inTable?: boolean;
  searchable?: boolean;
  filterable?: boolean;
  width?: number;
}

export interface FieldPatch {
  label?: string;
  inTable?: boolean;
  searchable?: boolean;
  filterable?: boolean;
  width?: number;
}

/** 改类型时拒绝的条目，界面上列出来给人看，不静默清空 */
export interface FieldReject {
  bookId: string;
  title: string;
  value: string;
}

export interface FieldResult {
  ok: boolean;
  id?: number;
  msg?: string;
  rejected?: FieldReject[];
}

/** 自定义字段的筛选条件。op 决定用 val 还是 num 还是 day 去比 */
export interface FieldFilter {
  key: string;
  op: "like" | "between" | "eq" | "has" | "yes" | "no";
  a?: string;
  b?: string;
}

export interface BookRow {
  id: string;
  title: string;
  subtitle: string;
  originalTitle: string;
  originalSubtitle: string;
  mediaType: string;
  seriesId: number | null;
  /** 所属系列显示用的名字，译名优先，没有译名才是原名 */
  seriesName: string;
  /** 单册原名，有覆盖用覆盖，没有覆盖才用系列原名 */
  seriesOriginal: string;
  seriesIndex: number | null;
  country: string;
  isMystery: boolean;
  publishDate: string;
  publishYear: number | null;
  firstEditionPublisher?: string;
  firstEditionIsbn?: EditionIsbn | null;
  currentEditionIsbn?: EditionIsbn | null;
  editions?: BookEdition[];
  defaultEditionId?: string;
  isRead: boolean;
  /** 是否正在阅读。与 isRead 互斥，勾一个会清掉另一个 */
  isReading: boolean;
  rereading?: boolean;
  wishDay?: string | null;
  /** 读完那天。空串表示没填 */
  readDate: string;
  /** 开始读那天。空串表示没填，读取的地方按当天读完处理 */
  readStart: string;
  rating: number | null;
  ebookState: string;
  note: string;
  cover: string;
  /** 封面版本，取 books.updated_at。换封面后文件名多半不变，界面靠它换地址把旧图顶掉 */
  coverV: string;
  authors: string[];
  authorOriginals: string[];
  categories: string[];
  states: string[];
  reviewGrade: string | null;
  /** 自定义字段的值，一律给数组，多选就是多个元素。键是字段 key */
  custom: Record<string, string[]>;
}

/** 高级筛选的区间与存在性条件，面板里填，空值表示不限 */
export interface AdvFilter {
  group?: BookFilterGroup;
  /** 与高级筛选组同时生效的右键条件。 */
  contextRule?: BookFilterRule;
  ratingMin: number | null;
  ratingMax: number | null;
  yearFrom: number | null;
  yearTo: number | null;
  /** true 只看有书评的，false 只看没书评的，null 不限 */
  hasReview: boolean | null;
  /** 备注关键词 */
  note: string;
  /** 自定义字段的筛选条件 */
  fvals: FieldFilter[];
}

export const EMPTY_ADV: AdvFilter = {
  ratingMin: null,
  ratingMax: null,
  yearFrom: null,
  yearTo: null,
  hasReview: null,
  note: "",
  fvals: []
};

/** 阅读状态筛选。单册、系列与视图配置共用这一组值 */
export type ReadFilter = "all" | ReadingFacet;

export interface BookQuery {
  quickFacets?: CatalogFacetRule[];
  quickFacetJoins?: CatalogFacetJoins;
  presetQuickFacets?: CatalogFacetRule[];
  presetQuickFacetJoins?: CatalogFacetJoins;
  presetAdvanced?: AdvFilter;
  presetExcludeCategories?: string[];
  /** 当前录入的书目临时排到表格顶部，后续仍按视图顺序排列。 */
  firstIds?: string[];
  q?: string;
  /** 视图预设关键词。与 q 各自成一条条件，两组都要命中 */
  presetQ?: string;
  media?: string;
  seriesId?: number | null;
  read?: ReadFilter;
  /** 视图预设阅读状态。与 read 同时成立，两层条件都生效 */
  presetRead?: ReadFilter;
  noCover?: boolean | null;
  categories?: string[];
  /** 视图预设分类。与 categories 各自成一条条件，同一本册要同时落在两边 */
  presetCategories?: string[];
  /** 排除的分类，服务层展开后代后整支排除 */
  excludeCategories?: string[];
  states?: string[];
  ebook?: string[];
  decades?: number[];
  /** 多字段排序，前一条相同再比下一条；不传则按书名 */
  sorts?: SortSpec[];
  adv?: AdvFilter;
  /** 自定义字段的筛选条件，一条一个 EXISTS */
  fvals?: FieldFilter[];
  offset?: number;
  limit?: number;
}

export interface ListResult {
  total: number;
  rows: BookRow[];
}

/**
 * 系列集合的筛选条件。关键词按系列原名与译名匹配；
 * 分类、阅读状态这些单册条件要求系列里至少有一册同时满足，
 * 册数、已读数、均分与封面仍按整套在架的书算。
 */
export interface SeriesQuery {
  quickFacets?: CatalogFacetRule[];
  quickFacetJoins?: CatalogFacetJoins;
  presetQuickFacets?: CatalogFacetRule[];
  presetQuickFacetJoins?: CatalogFacetJoins;
  presetAdvanced?: AdvFilter;
  presetExcludeCategories?: string[];
  media?: string;
  /** 视图预设关键词。与 q 各自成一条条件 */
  presetQ?: string;
  q?: string;
  presetCategories?: string[];
  categories?: string[];
  /** 排除的分类，成员条件里同样要求这一册不落在被排除的子树 */
  excludeCategories?: string[];
  presetRead?: ReadFilter;
  read?: ReadFilter;
  states?: string[];
  ebook?: string[];
  decades?: number[];
  adv?: AdvFilter;
  fvals?: FieldFilter[];
  /** 顺带取系列主作者，关联这类要显示作者的场合才开，默认不查 */
  includeAuthor?: boolean;
}

/* ---- 自定义书库视图 ---- */

/** 一格一本书还是一格一个系列 */
export type ViewUnit = "book" | "series";

/** 书架卡片或表格行 */
export type ViewLayout = "shelf" | "table";

/** 视图保存下来的预筛选。进视图后的临时条件在它之上再与一层 */
export interface LibraryViewFilter {
  quickFacets?: CatalogFacetRule[];
  quickFacetJoins?: CatalogFacetJoins;
  excludeCategories?: string[];
  advanced?: AdvFilter;
  /** 空串表示全媒介 */
  media: string;
  /** 预设关键词，空格分词后每个词都要命中 */
  keywords: string[];
  /** 预设分类，展开后代后与临时分类各自成条件 */
  categories: string[];
  read: ReadFilter;
}

export const EMPTY_VIEW_FILTER: LibraryViewFilter = {
  media: "",
  keywords: [],
  categories: [],
  read: "all"
};

export interface LibraryView {
  display?: { sorts?: SortSpec[]; hidden?: string[] };
  /** 稳定 ID，保存后不再变，界面靠它记住当前标签 */
  id: string;
  name: string;
  unit: ViewUnit;
  layout: ViewLayout;
  filter: LibraryViewFilter;
  /** 顺序。保存时按数组下标重排，这里存一份方便界面直接读 */
  ord: number;
  personal?: boolean;
}

/** 「全部」由界面虚拟构建，不进配置；这个 ID 不许出现在保存的视图里 */
export const FIXED_VIEW_ID = "all";

/** 视图配置在 SQLite settings 里的键，带版本号，结构变了另起一个 */
export const VIEW_CONFIG_KEY = "library_views_v1";

/**
 * 首次初始化写进配置的四个预设。「全部」另有，不在这里。
 * 只初始化一次，之后整排删空也不再补回来，所以界面要用得先复制一份。
 */
export const VIEW_PRESETS: LibraryView[] = [
  {
    id: "preset-novel",
    name: "小说",
    unit: "book",
    layout: "shelf",
    filter: { media: "小说", keywords: [], categories: [], read: "all" },
    ord: 0
  },
  {
    id: "preset-manga",
    name: "漫画",
    unit: "book",
    layout: "shelf",
    filter: { media: "漫画", keywords: [], categories: [], read: "all" },
    ord: 1
  },
  {
    id: "preset-series-novel",
    name: "系列小说",
    unit: "series",
    layout: "shelf",
    filter: { media: "小说", keywords: [], categories: [], read: "all" },
    ord: 2
  },
  {
    id: "preset-series-manga",
    name: "系列漫画",
    unit: "series",
    layout: "shelf",
    filter: { media: "漫画", keywords: [], categories: [], read: "all" },
    ord: 3
  }
];

/** 给新视图发一个稳定 ID。保存时原样存回，之后不再变 */
export function newViewId(): string {
  const c: { randomUUID?: () => string } | undefined = (globalThis as any).crypto;
  if (c && typeof c.randomUUID === "function") return "view-" + c.randomUUID();
  return "view-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

/** ok 读到完整配置；seeded 首次初始化；empty 自定义视图已删空；
    repaired 跳过了坏条目；corrupt 整份读不出来，只剩界面上的「全部」 */
export type ViewConfigStatus = "ok" | "seeded" | "empty" | "repaired" | "corrupt";

export interface ViewConfigResult {
  views: LibraryView[];
  status: ViewConfigStatus;
  msg?: string;
}

export interface ViewSaveResult {
  ok: boolean;
  views?: LibraryView[];
  msg?: string;
}

/** 时间线上的一条。只装画那一条要用的东西，不把 BookRow 那二十几个字段搬过来 */
export interface ReadEntry {
  id: string;
  readingId?: number;
  title: string;
  authors: string[];
  seriesName: string;
  seriesIndex: number | null;
  cover: string;
  coverV: string;
  rating: number | null;
  /** 开始读那天，没填与 end 相同 */
  start: string;
  /** 读完那天，空串表示这本只有开始时间 */
  end: string;
  /** 落在时间线上的那天，取 end，没有就取 start，年份分组也按它 */
  anchor: string;
  /** 起止差几天，当天读完是 1 */
  days: number;
  /** 有没有真的跨天，界面靠它决定要不要写成区间 */
  span: boolean;
  reviewGrade: string | null;
}

/** 时间线与日历顶栏那几个数，服务层一次算好，界面不另算一套 */
export interface ReadStats {
  /** 落在时间线上的本数 */
  total: number;
  /** 今年读完几本 */
  yearRead: number;
  /** 按年计数，新的在前 */
  byYear: { year: number; n: number }[];
  /** 按天计数，画日历用，早的在前 */
  byDay: { day: string; n: number }[];
  first: string;
  last: string;
  /** 一天里读过最多的是哪天、几本 */
  busiest: { day: string; n: number } | null;
  /** 有评分的那些的平均分 */
  avgRating: number | null;
  /** 最长连读：连着几天、止于哪天 */
  streak: { days: number; end: string };
  /** 标了已读却没填结束时间，落不到时间线上的本数 */
  noDate: number;
}

export interface FacetItem {
  name: string;
  color?: string;
  n: number;
  tier?: number;
  ord?: number;
  id?: number;
  parentId?: number | null;
}

export interface Facets {
  quickCounts?: Record<string, number>;
  media: FacetItem[];
  read: FacetItem[];
  cover: FacetItem[];
  categories: FacetItem[];
  countries?: FacetItem[];
  series: { id: number; name: string; mediaType: string; n: number }[];
  states: FacetItem[];
  ebook: FacetItem[];
  decades: FacetItem[];
}

export interface SeriesAvg {
  avg: number | null;
  read: number;
  total: number;
}

/** 系列集合视图的一格 */
export interface SeriesInfo {
  id: number;
  /** 系列原名，原作语言的写法，也是系列的身份 */
  name: string;
  /** 中文译名，没录就是空串 */
  zhName: string;
  /** 去掉尾部「系列 / シリーズ / series」的显示名，译名优先 */
  label: string;
  /** 去掉尾部尾缀的原名，与 label 相同就不必显示副行 */
  original: string;
  mediaType: string;
  n: number;
  read: number;
  avg: number | null;
  cover: string;
  /** 封面版本，取那张封面所属书的 updated_at，道理同 BookRow.coverV */
  coverV: string;
  updatedAt: string;
  /** 系列主作者，册序最靠前那本的作者。只有 SeriesQuery.includeAuthor 为真时才有 */
  author?: string;
}

/** 改系列名：只传要改的那个键，没传的保持原值 */
export interface SeriesPatch {
  name?: string;
  zhName?: string;
  /** 从哪本书发起改名。校验它在系列里，并清掉这一册的单册原名覆盖 */
  sourceBookId?: string;
}

export interface SeriesResult {
  ok: boolean;
  /** 失败原因是拦下的理由，成功时是提醒（比如译名与别的系列重了） */
  msg?: string;
  series?: SeriesInfo;
  /** 原名真的换了，系列总评的文件名要跟着改 */
  renamed?: boolean;
}

export interface ReviewRow {
  id: number;
  bookId: string | null;
  seriesId: number | null;
  title: string;
  /** 书评文件中的手动评级 */
  grade: string;
  /** 关联单册的评分或系列均分 */
  rating?: number | null;
  md: string;
  fileName: string;
  happenedAt: string;
  updatedAt: string;
  /** 文件内容哈希，用于判定外部改动与冲突 */
  fileVersion?: string;
  /** 正文字节数，列表页不需要每次读文件 */
  length?: number;
  /** 书评、系列总评、新建草稿、未匹配四种来源，id 各自独立，前端 key 要带上它 */
  kind: "book" | "series" | "draft" | "orphan";
  /** 系列总评带上系列显示名，导出文件名要用 */
  seriesLabel?: string;
  /** 所属书籍的作者，导出成「作者-《书名》书评.md」要用 */
  author?: string;
  /** 读完日期。单本取这一册的，系列取成员里最晚的非空日期，草稿与未匹配为空串 */
  readDate?: string;
}

export interface ReviewFrontmatterField {
  key: string;
  value: string;
}

export type ReviewFileContent = ReviewRow & {
  raw: string;
  version: string;
  frontmatter: ReviewFrontmatterField[];
};

export interface ReviewInput {
  bookId?: string | null;
  seriesId?: number | null;
  name?: string;
  grade?: string;
  md?: string;
  happenedAt?: string;
}

export interface ReviewPatch {
  grade?: string;
  md?: string;
  happenedAt?: string;
  name?: string;
  frontmatter?: ReviewFrontmatterField[];
  expectedVersion?: string;
  expectedFileName?: string;
  fileName?: string;
  editRevision?: number;
}

export interface RvResult {
  ok: boolean;
  candidates?: { fileName: string; version: string }[];
  id?: number;
  msg?: string;
  version?: string;
  recoveryPath?: string;
  kind?: "book" | "series" | "draft" | "orphan" | string;
  fileName?: string;
  editRevision?: number;
}

/** 导入或同步一批 md 之后的汇总 */
export interface ReviewIoSummary {
  /** 匹配上并新建的书评 */
  added: number;
  /** 匹配上并更新了正文的 */
  updated: number;
  /** 没匹配上、进了未匹配池的 */
  orphan: number;
  /** 已有书评、同内容或同名，跳过的 */
  skipped: number;
  /** 写出去的篇数，导出与同步才有 */
  written: number;
  /** 目录里没了、库里跟着删掉的篇数，只有同步才有 */
  removed?: number;
  /** 在外面改了文件名、库里跟着改映射的篇数，只有同步才有 */
  renamed?: number;
  /** 补标签补了几篇，撤销标签撤了几篇 */
  filled?: number;
  /** 动手前那份备份在哪，补标签与撤销标签才有 */
  backup?: string;
  dir?: string;
  msgs: string[];
}

export interface AppInfo {
  version: string;
  dbFile: string;
  /** 书库文件夹。书、封面、书评、备份全在它里面 */
  libraryRoot: string;
  reviewDir: string;
  /** 还没选书库时为 false，界面出选择页 */
  hasLibrary: boolean;
  bookCount: number;
  reviewCount: number;
  orphanCount: number;
}

/** 一个书库文件夹的概况，选择书库时列出来用 */
export interface LibraryBrief {
  root: string;
  db: boolean;
  books: number;
  covers: number;
  reviews: number;
}

export interface LibraryOpenResult {
  ok: boolean;
  msg?: string;
  root?: string;
  books?: number;
}

/** 编辑书时只传改过的字段，其余保持原值。作者、分类、实体书传了就是整组重写 */
export interface BookPatch {
  catalogTags?: { create?: { name: string; parentId: number | null; color: string }[]; prune?: string[] };
  title?: string;
  subtitle?: string;
  originalTitle?: string;
  originalSubtitle?: string;
  mediaType?: string;
  country?: string;
  publishDate?: string;
  firstEditionPublisher?: string;
  firstEditionIsbn?: EditionIsbn | null;
  currentEditionIsbn?: EditionIsbn | null;
  editions?: BookEdition[];
  isRead?: boolean;
  isReading?: boolean;
  wishDay?: string | null;
  /** 兼容旧客户端输入，保存时忽略。 */
  wishHistoryDay?: string | null;
  readDate?: string;
  readStart?: string;
  rating?: number | null;
  ebookState?: string;
  note?: string;
  seriesName?: string;
  /** 单册原名覆盖。空串、null、与系列原名相同都清除；不改系列本身 */
  seriesOriginal?: string | null;
  seriesIndex?: number | null;
  coverFile?: string;
  authors?: string[];
  authorOriginals?: string[];
  categories?: string[];
  states?: string[];
  /** 自定义字段的值，键是字段 key，空数组表示清空。传了哪个键就整组重写哪个 */
  custom?: Record<string, string[]>;
}

export interface CatNode {
  id: number;
  name: string;
  color?: string;
  parentId: number | null;
  tier: number;
  ord: number;
  n: number;
}

export interface CatResult {
  ok: boolean;
  id?: number;
  msg?: string;
}

export interface BackupResult {
  ok: boolean;
  file?: string;
  msg?: string;
}

/** 数据包导出/导入的结果，dir 是实际用的目录，covers 是这次搬运的封面张数 */
export interface PackResult {
  ok: boolean;
  dir?: string;
  covers?: number;
  msg?: string;
}

/** 搜到的一张候选。pic 是缩略图，image 是大图，落盘用大图 */
export interface CoverCandidate {
  id: string;
  title: string;
  authors: string;
  year: string;
  publisher: string;
  pic: string;
  image: string;
  /** 自动识别给的匹配分，手动搜出来的是 0 */
  score: number;
}

/** 条目详情。info 里是页面上那几行原样字段，键为中文标签 */
export interface CoverDetail {
  id: string;
  image: string;
  info: Record<string, string>;
}

/** 一次搜索结果。cached 表示这次没走网络，用的是二十四小时内的旧结果 */
export interface CoverSearchResult {
  ok: boolean;
  candidates: CoverCandidate[];
  cached?: boolean;
  msg?: string;
}

/** 落封面的结果。filled 是顺手补上的字段名，skipped 是有值没动的 */
export interface CoverApplyResult {
  ok: boolean;
  cover?: string;
  doubanSubject?: string;
  filled?: string[];
  skipped?: string[];
  msg?: string;
}

/** 批量识别的进度，前端按这个画条 */
export interface CoverBatchState {
  running: boolean;
  total: number;
  done: number;
  applied: number;
  queued: number;
  failed: number;
  /** 当前正在处理的书名，停下来时为空 */
  current: string;
  /** 停下来的原因，跑完或被限速打断 */
  stopReason?: string;
}

/** 待确认队列的一条。candidate 是打分最高的那张，score 没到阈值 */
export interface CoverQueueItem {
  bookId: string;
  title: string;
  authors: string;
  cover: string;
  candidate: CoverCandidate | null;
  score: number;
  createdAt: string;
}

export interface StartupProgress {
  percent: number;
  message: string;
}

export interface BooklibApi {
  startLibrary(): Promise<{ hasLibrary: boolean; error: string; nasError?: string }>;
  checkUpdates(refresh?: boolean): Promise<UpdateStatus>;
  installUpdate(): Promise<UpdateInstallResult>;
  cancelUpdate(): Promise<void>;
  onUpdateDownload(cb: (download: import("./updates").UpdateDownload) => void): () => void;
  startupPresented(): void;
  openUpdateReleases(): Promise<void>;
  loadViewPreferences(legacy: ViewPreferences): Promise<ViewPreferences>;
  setViewPreference(key: ViewPreferenceKey, value: unknown): Promise<boolean>;
  onStartupProgress(cb: (progress: StartupProgress) => void): () => void;
  info(): Promise<AppInfo>;
  setWindowTheme(theme: "light" | "dark" | { theme: "light" | "dark"; bg?: string; color?: string; symbolColor?: string }): Promise<void>;
  setTitleBarSymbol?(symbolColor: string | null): Promise<void>;
  isWindowMaximized(): Promise<boolean>;
  onWindowMaximized(cb: (maximized: boolean) => void): () => void;
  onSaveDetailBeforeClose(cb: () => Promise<boolean>): () => void;

  /* 书库文件夹：一个文件夹装全部用户数据，换机器搬它就行 */
  libraryRecent(): Promise<LibraryBrief[]>;
  /** 弹目录选择框，里面有库就打开，没有就问一句在原地新建 */
  chooseLibrary(): Promise<LibraryOpenResult>;
  openLibrary(root: string): Promise<LibraryOpenResult>;
  /** 文档目录下的「我的书库」，没有就建 */
  defaultLibrary(): Promise<LibraryOpenResult>;
  defaultLibraryPath(): Promise<string>;
  forgetRecentLibrary(root: string): Promise<LibraryBrief[]>;
  revealLibrary(): Promise<boolean>;
  /** 导出完整书库副本到其他位置 */
  copyLibraryTo(includeConfig?: boolean): Promise<{ ok: boolean; msg?: string; files?: number; dir?: string } | null>;
  /** 将当前书库完整复制到新目录并切换至新位置（原目录保留不删） */
  migrateLibrary(): Promise<{ ok: boolean; msg?: string; files?: number; dir?: string; oldDir?: string } | null>;
  /** 外部改了 reviews 里的 md，主进程同步完之后通知界面重取 */
  onReviewsChanged(cb: () => void): () => void;

  /** 即时读取被索引书评的实际文件正文；缺失返回 null */
  readReview(kind: string, id: number): Promise<ReviewFileContent | null>;
  /** 在 reviews 文件正文里搜索，返回 kind:id[] */
  searchReviewText(q: string): Promise<string[]>;
  /** 暂存正文，默认防抖 2 秒，也可立即写盘并返回结果 */
  stageReview(kind: string, id: number, p: ReviewPatch, immediate?: boolean): Promise<RvResult>;
  /** 立即把所有暂存写盘 */
  flushReviews(): Promise<RvResult>;
  /** 主进程完成写盘或冲突时的通知 */
  onReviewSaveState(cb: (kind: string, id: number, result: RvResult) => void): () => void;

  listBooks(q: BookQuery): Promise<ListResult>;
  suggestBookField(q: BookQuery, field: BookSearchField, prefix: string, seriesMode: boolean): Promise<string[]>;
  getBook(id: string): Promise<{ book: BookRow; review: { md: string; grade: string; happenedAt: string } | null; wishDay?: string | null } | null>;
  facets(media?: string, query?: BookQuery, unit?: ViewUnit): Promise<Facets>;
  /** 本库未删除书目里出现过的国籍，去空白去重，供国籍下拉使用 */
  bookCountries(): Promise<string[]>;
  seriesAvg(id: number): Promise<SeriesAvg>;
  /** 传媒介字符串是旧调用；传 SeriesQuery 时按系列与成员条件筛 */
  seriesList(query?: string | SeriesQuery): Promise<SeriesInfo[]>;
  seriesBooks(id: number): Promise<BookRow[]>;
  seriesReview(id: number): Promise<{ id: number; md: string; grade: string } | null>;
  /** 改系列原名与译名。原名撞键会被拒，译名撞名只提示 */
  seriesUpdate(id: number, patch: SeriesPatch): Promise<SeriesResult>;
  reviews(): Promise<ReviewRow[]>;
  /** 阅读时间线的全部条目，按结束日期从近到远；只读，不写库 */
  readTimeline(media?: string, history?: boolean): Promise<ReadEntry[]>;
  /** 时间线顶栏那几个数 */
  readStats(media?: string, history?: boolean): Promise<ReadStats>;
  readingHistory(id: string): Promise<ReadingAttempt[]>;
  applyReadingEntries(id: string, versions: ReadingVersion[], ops: StagedReadingOp[]): Promise<ReadingFeatureResult<ReadingAttempt[]>>;
  startReadingEntry(id: string, day: string): Promise<ReadingFeatureResult<ReadingAttempt[]>>;
  saveReadingWish(id: string, day: string | null): Promise<ReadingFeatureResult<string | null>>;
  saveReadingEntry(id: string, entry: number, patch: ReadingAttemptInput): Promise<ReadingFeatureResult<ReadingAttempt[]>>;
  deleteReadingReread(id: string, entry: number, revision: number): Promise<ReadingFeatureResult<ReadingAttempt[]>>;
  readingRecommendations(): Promise<InsightBook[]>;
  readingAnnual(): Promise<{ books: InsightBook[]; readings: InsightReading[] }>;
  readingHome(today?: string): Promise<import("./readingHome").ReadingHomeData>;
  readingAnalytics(filter?: import("./readingAnalytics").AnalyticsFilter): Promise<import("./readingAnalytics").AnalyticsResponse>;
  readingAnalyticsDetails(filter: import("./readingAnalytics").AnalyticsFilter | undefined, detailKey: string, offset?: number, limit?: number): Promise<import("./readingAnalytics").AnalyticsDetailPage>;
  notesList(query?: import("./readingNotes").NoteQuery): Promise<import("./readingNotes").ReadingNoteRow[]>;
  notesGet(id: string): Promise<import("./readingNotes").ReadingNoteRow | null>;
  notesForBook(bookId: string): Promise<import("./readingNotes").ReadingNoteRow[]>;
  notesByReview(reviewId: number): Promise<import("./readingNotes").ReviewBacklink[]>;
  notesForReading(entryId: number): Promise<{ count: number; notes: import("./readingNotes").NoteReadingRef[] }>;
  notesSave(input: import("./readingNotes").NoteSaveInput): Promise<{ ok: true; note: import("./readingNotes").ReadingNoteRow } | { ok: false; msg: string }>;
  notesDelete(id: string): Promise<{ ok: boolean; msg?: string }>;
  notesSetLinks(noteId: string, links: import("./readingNotes").NoteLinkInput[]): Promise<{ ok: boolean; sources?: import("./readingNotes").NoteSourceLink[]; msg?: string }>;
  notesReassignReading(fromEntryId: number, toEntryId: number | null): Promise<{ ok: boolean; updated: number; msg?: string }>;
  authorWorks(author: string): Promise<AuthorWorks>;
  listAuthors(bookId?: string): Promise<AuthorDetails[]>;
  authorProfile(id: number): Promise<AuthorProfile | null>;
  setAuthorFavorite(id: number, favorite: boolean): Promise<boolean>;
  updateAuthorProfile(id: number, patch: AuthorPatch): Promise<boolean>;
  setAuthorAvatar(id: number, image: string): Promise<string>;
  clearAuthorAvatar(id: number): Promise<boolean>;
  previewAuthorMerge(source: number, target: number): Promise<AuthorMergePreview>;
  mergeAuthors(source: number, target: number, expected: AuthorMergePreview): Promise<number>;
  saveAuthorWish(author: string, wish: { title: string; publication: string }): Promise<ReadingFeatureResult<AuthorWorks>>;
  changeAuthorWish(author: string, id: number, book: string | null): Promise<ReadingFeatureResult<AuthorWorks>>;
  saveAuthorPick(author: string, book: string, note: string): Promise<ReadingFeatureResult<AuthorWorks>>;
  seriesReadingOrder(id: number): Promise<SeriesOrder>;
  saveSeriesReadingOrder(id: number, order: string[], expected: string[]): Promise<ReadingFeatureResult<SeriesOrder>>;
  saveAnnualPng(year: number, bytes: Uint8Array): Promise<boolean>;
  /** 单篇导出用的文件名，与落盘那份同一套规则（作者-《书名》书评.md / 作者-《系列名》系列.md） */
  reviewFileName(kind: string, id: number): Promise<string>;
  setRead(id: string, read: boolean): Promise<boolean>;
  setRating(id: string, rating: number | null): Promise<boolean>;
  updateBook(id: string, patch: BookPatch, expected?: BookRow, batch?: string, tableEdit?: boolean): Promise<BookRow | null>;
  isbnMatches(isbns: string[], bookId: string): Promise<IsbnMatch[]>;
  legacyIsbns(bookId: string): Promise<string[]>;
  lookupIsbn(query: IsbnQuery, requestId: string): Promise<IsbnLookupResult>;
  cancelIsbnLookup(requestId: string): Promise<void>;
  openIsbnSource(url: string): Promise<void>;
  isbnReview(update?: IsbnReview): Promise<IsbnReview[]>;
  deleteBook(id: string, batch?: string): Promise<boolean>;
  activity(): Promise<{seq:number; action:string; time:number; undone:boolean; books:{id:string;title:string}[]}[]>;
  replay(redo: boolean, seq?: number): Promise<string>;
  trash(): Promise<{id:string; title:string; time:string; cover:number; review:number; duplicate:number}[]>;
  purge(id: string, time: string): Promise<boolean>;
  restoreBook(id: string): Promise<boolean>;
  copyBook(id: string): Promise<BookRow | null>;
  copyBooks(ids: string[]): Promise<BookRow[]>;
  newBookOptions(): Promise<NewBookOptions>;
  createBooks(input: NewBookInput): Promise<NewBookResult>;
  createDraftBook(input: import("./bookCreation").DraftBookInput, batch?: string): Promise<{ ok: boolean; book?: BookRow; msg?: string }>;
  categoryTree(): Promise<CatNode[]>;
  saveCategoryDraft(input: import("./categoryDraft").CategoryDraftInput): Promise<import("./categoryDraft").CategoryDraftResult>;
  createCategory(name: string, parentId: number | null, color?: string): Promise<CatResult>;
  setCategoryColor(id: number, color: string): Promise<CatResult>;
  onCategoriesChanged(cb: (changes: NonNullable<import("./categoryDraft").CategoryDraftResult["changes"]>) => void): () => void;
  renameCategory(id: number, name: string, color?: string): Promise<CatResult>;
  setCategoryParent(id: number, parentId: number | null): Promise<CatResult>;
  removeCategory(id: number): Promise<CatResult>;
  moveCategory(id: number, dir: -1 | 1): Promise<CatResult>;
  createReview(p: ReviewInput): Promise<RvResult>;
  prepareFinishedReview(bookId: string, entryId: number, day: string, reread: boolean,
    selected?: { fileName: string; version: string }): Promise<RvResult>;
  updateReview(kind: string, id: number, p: ReviewPatch): Promise<RvResult>;
  deleteReview(kind: string, id: number): Promise<RvResult>;
  associateOrphan(orphanId: number, bookId: string): Promise<RvResult>;
  /* kind 必须带：未匹配表的 id 与书评表各从 1 起，只给 id 会挂错那篇 */
  moveReview(kind: string, id: number, bookId: string): Promise<RvResult>;
  moveReviewToSeries(kind: string, id: number, seriesId: number): Promise<RvResult>;
  /** 把系列总评搬回单本 */
  moveReviewToBook(kind: string, id: number, bookId: string): Promise<RvResult>;

  /** 换封面与移除封面，走主进程的文件对话框 */
  pickCover(bookId: string, editionId?: string): Promise<{ ok: boolean; cover?: string; msg?: string }>;
  resetCover(bookId: string, editionId?: string): Promise<{ ok: boolean; cover?: string; msg?: string }>;
  setDefaultEditionCover(bookId: string, editionId: string): Promise<{ ok: boolean; cover?: string; msg?: string }>;
  fetchEditionCover(bookId: string, editionId: string): Promise<CoverApplyResult>;

  /** 书评导入导出。目录固定是书库里的 reviews，会自动同步 */
  importReviewFiles(): Promise<ReviewIoSummary | null>;
  importReviewFolder(): Promise<ReviewIoSummary | null>;
  exportReviews(): Promise<ReviewIoSummary | null>;
  reviewDirInfo(): Promise<{ dir: string; exist: boolean; files: number }>;
  syncReviewDir(): Promise<ReviewIoSummary | null>;
  /** 把已经挂上书或系列的书评 md 改回规范名，renamed 是改了几份 */
  renameReviewFiles(): Promise<ReviewIoSummary | null>;
  /** 现有书评一次性补齐开头那块标签，filled 是补了几篇 */
  fillReviewFront(): Promise<ReviewIoSummary | null>;
  /** 把开头那块整段删掉，之后不再自动写 */
  stripReviewFront(): Promise<ReviewIoSummary | null>;
  openReviewDir(): Promise<boolean>;

  /** 备份与恢复 */
  backupDb(): Promise<BackupResult | null>;
  openBackupDir(): Promise<boolean>;
  restoreDb(filePath?: string): Promise<BackupResult | null>;
  autoBackups(): Promise<{ file: string; size: number; at: string }[]>;
  getAutoBackupConfig(): Promise<{ enabled: boolean; keep: number }>;
  setAutoBackupConfig(patch: { enabled?: boolean; keep?: number }): Promise<{ enabled: boolean; keep: number }>;

  /** 当前书库概况 */
  dataInfo(): Promise<{ dir: string; covers: number; bytes: number; books: number; reviews: number }>;

  /** 通用键值设置，主题、列设置、排序都存这里 */
  getSetting(key: string): Promise<string>;
  setSetting(key: string, value: string): Promise<boolean>;

  /** 书库视图配置。读取时负责首次初始化，返回状态区分缺失、删空与损坏 */
  views(): Promise<ViewConfigResult>;
  /** 整排保存：新增、改名、改条件、拖动排序、删除都走这一条，按数组顺序落 ord。
      expectedRoot 传当前书库根目录，切换书库后才到的保存会被拒，不会写进另一库 */
  saveViews(views: LibraryView[], expectedRoot?: string): Promise<ViewSaveResult>;

  /** 字段定义。表格列、详情行、排序键、筛选控件都从这里取 */
  listFields(includeDeleted?: boolean): Promise<FieldDef[]>;
  createField(p: FieldInput): Promise<FieldResult>;
  updateField(id: number, p: FieldPatch): Promise<FieldResult>;
  /** 改类型，解析不了的值会返回 rejected 清单，不清空 */
  changeFieldType(id: number, type: FieldType): Promise<FieldResult>;
  removeField(id: number): Promise<FieldResult>;
  restoreField(id: number): Promise<FieldResult>;
  moveField(id: number, dir: -1 | 1): Promise<FieldResult>;
  addFieldOption(fieldId: number, name: string): Promise<FieldResult>;
  renameFieldOption(id: number, name: string): Promise<FieldResult>;
  removeFieldOption(id: number): Promise<FieldResult>;
  /** 图片类型字段选一张本地图，落进书库的 covers 目录，返回值就是文件名 */
  pickFieldImage(fieldKey: string, bookId: string): Promise<{ ok: boolean; name?: string; msg?: string } | null>;

  /** 按书名、作者或 ISBN 搜封面候选。十三位数字当 ISBN 走 /isbn/ 那条 */
  searchCovers(q: string): Promise<CoverSearchResult>;
  /** 取条目详情，选中时才调 */
  coverDetail(id: string): Promise<CoverDetail | null>;
  /** 候选缩略图。图片站认 Referer，界面直连会被挡，由主进程取回转成 data URL */
  coverThumb(url: string): Promise<string>;
  /** 把选中的候选下下来落盘，backfill 为真时顺带补空着的书目字段 */
  applyCover(bookId: string, hit: CoverCandidate, backfill: boolean, editionId?: string): Promise<CoverApplyResult>;
  /** 批量识别缺封面的书，backfill 为真时顺手补空着的书目字段，进度用 onCoverProgress 推 */
  startCoverBatch(backfill: boolean): Promise<CoverBatchState>;
  stopCoverBatch(): Promise<CoverBatchState>;
  coverBatchState(): Promise<CoverBatchState>;
  onCoverProgress(cb: (s: CoverBatchState) => void): () => void;
  /** 待确认队列 */
  coverQueue(): Promise<CoverQueueItem[]>;
  acceptQueuedCover(bookId: string, backfill: boolean): Promise<CoverApplyResult>;
  skipQueuedCover(bookId: string): Promise<{ ok: boolean }>;

  /** 外置主题与控件样式包管理 */
  pathForFile(file: File): string;
  listSkins(): Promise<SkinListResult>;
  installSkinZip(): Promise<SkinInstallResult>;
  installSkinDir(): Promise<SkinInstallResult>;
  installSkinPath(sourcePath: string, overwrite?: boolean): Promise<SkinInstallResult>;
  uninstallSkin(id: string): Promise<{ ok: boolean; msg?: string }>;
  openSkinsDir(): Promise<boolean>;
  exportSkinTemplate(): Promise<{ ok: boolean; dir?: string; canceled?: boolean; msg?: string }>;
}
