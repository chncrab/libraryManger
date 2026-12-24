import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import api, { onBookWrite } from "./api";
import BookSearchInput from "./components/BookSearchInput";
import Sidebar, { EMPTY_FILTER, type FilterState } from "./components/Sidebar";
import QuickSidebar, { applyFacetAction, facetRuleActions, quickFacetLabel } from "./components/QuickSidebar";
import { initialCatalogAppearance } from "./components/CatalogAppearance";
import { catalogFacetKey, READING_FACETS, type CatalogFacetJoins, type CatalogFacetRule } from "../shared/catalogFacets";
import { localReadingDay } from "../shared/readingFeatures";
import "./components/catalogAppearance.css";
import FinishDialog, { type RequestFinish } from "./components/FinishDialog";
import GridView from "./components/GridView";
import TableView from "./components/TableView";
import { ActivityPanel, type Panel } from "./components/ActivityPanel";
import { recentStore, type RecentItem } from "./recentStore";
import DetailPanel, { type DetailReturnView } from "./components/DetailPanel";
import AuthorPage from "./components/AuthorPage";
import useFloatingWindows from "./components/useFloatingWindows";
import ReadingWorkspace, { type ReadSubTab } from "./components/ReadingWorkspace";
import ReadingHome from "./components/ReadingHome";
import ReadingExtras from "./components/ReadingExtras";
import type { WritingLaunchRequest } from "./components/WritingStudio";
import CtxMenu, { type CtxItem } from "./components/CtxMenu";
import NasAccount from "./nas/NasAccount";
import NasSyncIndicator from "./nas/NasSyncIndicator";
import type { NasActivity, NasConnection, NasStatus } from "../shared/nas";
import { compareReleaseVersions, parseReleaseVersion } from "../shared/version";
import { useBookDrafts } from "./nas/useBookDrafts";
import { hasNasDrafts } from "./nas/drafts";
import CategoryAdmin from "./components/CategoryAdmin";
import FieldAdmin from "./components/FieldAdmin";
import CoverBatch from "./components/CoverBatch";
import Confirm from "./components/Confirm";
import { DEFAULT_SORTS, normalizeSorts, SortAdd, SortChips } from "./components/SortBar";
import { ColumnPanel, AdvPanel } from "./components/ToolPanels";
import SeriesGrid from "./components/SeriesGrid";
import SeriesTable from "./components/SeriesTable";
import SeriesPanel from "./components/SeriesPanel";
import ViewTabs from "./components/ViewTabs";
import ViewEditor from "./components/ViewEditor";
import LibraryGate from "./components/LibraryGate";
import SettingsDialog, {
  DEFAULT_RATING_SCHEME,
  normalizeRatingScheme,
  normalizeStartupView,
  normalizeTagScheme,
  type RatingScheme,
  type StartupViewPref,
  type TagScheme
} from "./components/SettingsDialog";
import {
  DARK_PRESETS,
  LIGHT_PRESETS,
  normalizeButtonStyle,
  normalizeDarkPreset,
  normalizeLightPreset,
  type ButtonStyle,
  type DarkPreset,
  type LightPreset
} from "./themes";
import {
  collectExternalPresets,
  persistBootThemeSnapshot,
  syncExternalSkinStyles
} from "./skinRuntime";
import type { InstalledSkinPack } from "../shared/skins";
import type { ViewLocation } from "../shared/viewPreferences";
import NewBookDrawer from "./components/NewBookDrawer";
import AiWorkbenchModal from "./components/AiWorkbenchModal";
import useTableZoom from "./components/TableZoom";
import { copyText } from "./clip";
import { loadJson, loadStr, removePref, saveJson, saveStr } from "./store";
import { DEFAULT_HIDDEN, defaultBookSortDir, sortKeyForColumn, sortablesOf } from "./columns";
import { EMPTY_ADV, EMPTY_VIEW_FILTER, FIXED_VIEW_ID } from "../shared/types";
import { loadViews, saveViews } from "./viewBridge";
import { FILTER_OPS, isActiveBookRule, type BookFilterRule } from "../shared/filterRules";
import { contextBookRules, contextFilterFields, type BookFilterCell } from "./contextBookFilter";
import type { DraftBookInput, NewBookInput } from "../shared/bookCreation";
import { newBookDefaults } from "./newBookDefaults";
import type {
  AdvFilter,
  AppInfo,
  BookPatch,
  BookQuery,
  BookRow,
  CatNode,
  Facets,
  FieldDef,
  LibraryView,
  ReviewRow,
  SeriesInfo,
  SeriesQuery,
  SortSpec
} from "../shared/types";

type Page = "home" | "library" | "author" | "read";

const PAGE = 120;

/** 「全部」不存配置，界面按固定规则造一份 */
const ALL_VIEW: LibraryView = {
  id: FIXED_VIEW_ID,
  name: "全部",
  unit: "book",
  layout: "table",
  filter: { ...EMPTY_VIEW_FILTER },
  ord: -1
};

interface TempState {
  q: string;
  qNow: string;
  filter: FilterState;
  adv: AdvFilter;
  contextFilter?: BookFilterRule;
  /** 暂时隐藏的旧版高级筛选键，组规则的隐藏记在规则自己的 paused 上 */
  pausedAdv: string[];
  quickFacets?: CatalogFacetRule[];
  quickFacetJoins?: CatalogFacetJoins;
}

const makeTemp = (): TempState => ({
  q: "",
  qNow: "",
  filter: { ...EMPTY_FILTER },
  adv: { ...EMPTY_ADV, fvals: [] },
  pausedAdv: []
});

const EMPTY_TEMP = makeTemp();

type SerSort = "n" | "name" | "original" | "read" | "rating" | "updated";
const SERIES_SORTS = [
  { key: "n", label: "册数" },
  { key: "name", label: "系列名" },
  { key: "original", label: "原名" },
  { key: "read", label: "已读" },
  { key: "rating", label: "均分" },
  { key: "updated", label: "最近改动" }
];
const seriesSortDirection = (key: string): 1 | -1 => key === "name" || key === "original" ? 1 : -1;

interface CtxState {
  x: number;
  y: number;
  items: CtxItem[];
  book: BookRow;
  filterRules?: BookFilterRule[];
}

const PERSONAL_BOOK_FIELDS = new Set(["isRead", "isReading", "readStart", "readDate", "rating", "wishDay"]);

export default function App({ startupError, onStartupReady, nas, nasNotice, nasAccount, nasStatus, onConnectNas, onExitNas, onUseOfflineNas }: {
  startupError: string;
  onStartupReady: () => void;
  onConnectNas: () => void;
  nas: boolean;
  nasNotice?: string;
  nasAccount: NasConnection | null;
  onUseOfflineNas: () => Promise<string>;
  nasStatus: NasStatus;
  onExitNas: () => Promise<void>;
}) {
  useFloatingWindows();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [infoError, setInfoError] = useState("");
  const [dinfo, setDinfo] = useState<{ dir: string; covers: number; books: number; reviews: number } | null>(null);
  const [scopedFacets, setScopedFacets] = useState<{ key: string; scope: string; tick: number; value: Facets } | null>(null);
  const [rows, setRows] = useState<BookRow[]>([]);
  const [browseError, setBrowseError] = useState("");
  const [total, setTotal] = useState(0);
  /* 查询键与已显示的结果分开，用于在同一书库中原位替换。 */
  const [rowsKey, setRowsKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [manualSyncing, setManualSyncing] = useState(false);

  const [page, setPageState] = useState<Page>("library");
  const detailFlush = useRef<((closing?: boolean) => boolean | Promise<boolean>)>();
  useEffect(() => api.onSaveDetailBeforeClose(async () => (await detailFlush.current?.(true)) !== false), []);
  const afterDetailSave = useCallback((action: () => void, closing = false) => {
    const result = detailFlush.current?.(closing);
    if (result === undefined || result === true) action();
    else if (result !== false) void result.then((ok) => { if (ok) action(); });
  }, []);
  const [readSubTab, setReadSubTab] = useState<ReadSubTab>(() => {
    const saved = loadStr("readSubTab", "timeline");
    return saved === "calendar" || saved === "stats" || saved === "writing" ? saved : "timeline";
  });
  useEffect(() => saveStr("readSubTab", readSubTab), [readSubTab]);
  const [statsPresetMonth, setStatsPresetMonth] = useState<string | null>(null);
  const [writingLaunch, setWritingLaunch] = useState<WritingLaunchRequest | null>(null);
  const [sharedExtras, setSharedExtras] = useState<"next" | "annual" | null>(null);
  const [writingReturn, setWritingReturn] = useState<{ page: Page; authorId: number | null; label: string } | null>(null);
  const openWriting = useCallback((req: Omit<WritingLaunchRequest, "nonce">, back?: { page: Page; authorId: number | null; label: string }) => {
    afterDetailSave(() => {
      setWritingReturn(back ?? null);
      setReviewQuery("");
      setWritingLaunch({ ...req, nonce: Date.now() + Math.random() });
      setReadSubTab("writing");
      setPageState("read");
    }, page === "library");
  }, [afterDetailSave, page]);
  function canLeavePage(next: Page) {
    if (nas && page === "read" && readSubTab === "writing" && next !== page && hasNasDrafts() &&
        !window.confirm("当前窗口还有未保存的草稿。确定离开笔记与书评页？")) return false;
    return true;
  }
  function setPage(next: Page) {
    if (!canLeavePage(next)) return;
    if (next !== page) afterDetailSave(() => {
      if (next !== "read") setReviewFromAuthor(null);
      setPageState(next);
    }, page === "library");
  }
  const [reviewQuery, setReviewQuery] = useState("");
  const [views, setViews] = useState<LibraryView[]>([]);
  const [viewsLoaded, setViewsLoaded] = useState(false);
  const [viewId, setViewId] = useState(FIXED_VIEW_ID);
  const [newDraft, setNewDraft] = useState<DraftBookInput | null>(null);
  const [batchAdd, setBatchAdd] = useState<{ mode?: "single" | "series"; seriesId?: number; draft?: DraftBookInput } | null>(null);
  const [pillPinned, setPillPinned] = useState(false);
  const [ctaMenuOpen, setCtaMenuOpen] = useState(false);
  const ctaMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ctaMenuOpen) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !ctaMenuRef.current?.contains(event.target)) {
        setCtaMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCtaMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctaMenuOpen]);
  const [newRows, setNewRows] = useState<{ key: string; rows: BookRow[] } | null>(null);
  const creatingBook = useRef(false);

  const [temps, setTemps] = useState<Record<string, TempState>>({});

  const [sorts, setSorts] = useState<SortSpec[]>(() => normalizeSorts(loadJson<unknown>("sorts", DEFAULT_SORTS)));
  const [hidden, setHidden] = useState<string[]>(() => loadJson<string[]>("cols", DEFAULT_HIDDEN));
  const appearance = nasAccount?.appearance;
  const [theme, setTheme] = useState(() => loadStr("theme", appearance?.theme || "dark"));
  const [darkPreset, setDarkPreset] = useState<DarkPreset>(() => normalizeDarkPreset(loadStr("darkPreset", appearance?.darkPreset || "obsidian"), true));
  const [lightPreset, setLightPreset] = useState<LightPreset>(() => normalizeLightPreset(loadStr("lightPreset", appearance?.lightPreset || "paper"), true));
  const [catalogAppearance, setCatalogAppearance] = useState(initialCatalogAppearance);
  useEffect(() => {
    document.documentElement.dataset.catalogDensity = catalogAppearance.density;
    saveJson("catalogAppearance", catalogAppearance);
  }, [catalogAppearance]);
  const [buttonStyle, setButtonStyle] = useState<ButtonStyle>(() => normalizeButtonStyle(loadStr("buttonStyle", appearance?.buttonStyle || "raised"), true));
  const nasWritable = nas && nasStatus !== "offline" && nasStatus !== "connecting";
  const canAdd = !nas || (nasWritable && nasAccount?.grants?.addBooks !== false);
  const canMaintain = !nas || (nasWritable && nasAccount?.grants?.metadata !== false);
  const canManageLibrary = !nas || (nasWritable && nasAccount?.admin === true);
  const nasRelease = parseReleaseVersion(nasAccount?.serverVersion);
  const readingFeatures = !nas || Boolean(nasRelease && compareReleaseVersions(nasRelease, { major: 0, minor: 3, patch: 15, development: 0 }) >= 0);
  const atomicReading = !nas || Boolean(nasRelease &&
    compareReleaseVersions(nasRelease, { major: 0, minor: 3, patch: 17, development: 0 }) >= 0);
  const quickFacetsSupported = !nas || Boolean(nasRelease &&
    compareReleaseVersions(nasRelease, { major: 0, minor: 3, patch: 16, development: 0 }) >= 0);
  const canAddDraftCategory = canManageLibrary &&
    (!nas || Boolean(nasRelease && compareReleaseVersions(nasRelease, { major: 0, minor: 3, patch: 13, development: 0 }) >= 0));
  const canRead = !nas || (nasWritable && nasAccount?.grants?.reading !== false);
  const canDelete = !nas || (nasWritable && nasAccount?.grants?.deleteBooks !== false);
  const canEditField = (field: FieldDef) => PERSONAL_BOOK_FIELDS.has(field.patchKey) ? canRead : canMaintain;
  const [skinPacks, setSkinPacks] = useState<InstalledSkinPack[]>([]);
  const [skinWarnings, setSkinWarnings] = useState<string[]>([]);
  const [skinSafeMode, setSkinSafeMode] = useState(false);
  const [skinsDir, setSkinsDir] = useState("");
  const [skinsLoaded, setSkinsLoaded] = useState(false);
  const [tagScheme, setTagScheme] = useState<TagScheme>(() => normalizeTagScheme(loadStr("tagScheme", "soft")));
  const [ratingScheme, setRatingScheme] = useState<RatingScheme>(() => normalizeRatingScheme(loadStr("ratingScheme", DEFAULT_RATING_SCHEME)));
  const [startupView, setStartupView] = useState<StartupViewPref>(() => normalizeStartupView(loadStr("startupView", "last")));
  const nasViewKey = nasAccount ? JSON.stringify([nasAccount.address, nasAccount.id || nasAccount.username]) : "";
  const [confirmBookDelete, setConfirmBookDelete] = useState<boolean>(() => loadStr("confirmBookDelete", "1") !== "0");
  const [tableContextFilter, setTableContextFilter] = useState(() => loadStr("tableContextFilter", "auto"));
  const [shelfContextFilter, setShelfContextFilter] = useState(() => loadStr("shelfContextFilter", "off"));
  const [viewPrefsGen, setViewPrefsGen] = useState(0);
  const startupApplied = useRef(false);
  const [motionPref, setMotionPref] = useState<"auto" | "1" | "0">(() => {
    const v = loadStr("reduceMotion", "auto");
    return v === "1" || v === "0" ? v : "auto";
  });
  const [sysReduceMotion, setSysReduceMotion] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );
  const motionReduced = motionPref === "1" || (motionPref === "auto" && sysReduceMotion);

  /* 多选：普通点击替换，Shift 或 Ctrl 点击叠加。详情面板认最后一本 */
  const libraryScope = nasViewKey || info?.libraryRoot || "";
  const recent = useMemo(() => recentStore(libraryScope), [libraryScope]);
  const [activityPanel,setActivityPanel] = useState<Panel>();
  const [undoMessage,setUndoMessage] = useState("");
  const undoTimer = useRef<number>();
  const restoreTop = useRef<number>();
  function showUndo(message: string) {
    window.clearTimeout(undoTimer.current);
    setUndoMessage(message);
    undoTimer.current = window.setTimeout(() => setUndoMessage(""), 4500);
  }
  const personalViews = useRef(loadJson<Record<string, LibraryView[]>>("personalCatalogViews", {}));
  const [layoutOverrides, setLayoutOverrides] = useState(() => loadJson<Record<string, "shelf" | "table">>("catalogViewLayouts", {}));
  const [quickMenu, setQuickMenu] = useState<{ x: number; y: number; rule: CatalogFacetRule }>();
  const [bookSelection, setBookSelection] = useState<{
    picked: string[];
    trail: { picked: string[]; view: DetailReturnView }[];
    forward?: { picked: string[]; view: DetailReturnView }[];
    returnView?: DetailReturnView;
  }>({ picked: [], trail: [] });
  const { picked } = bookSelection;
  const [batchMode, setBatchMode] = useState(false);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const batchLibrary = useRef(libraryScope);
  batchLibrary.current = libraryScope;
  const setPicked = useCallback((update: SetStateAction<string[]>) => {
    const next = typeof update === "function" ? update(picked) : update;
    afterDetailSave(() => setBookSelection({ picked: next, trail: [] }), !next.length);
  }, [afterDetailSave, picked]);
  const selected = picked.length ? picked[picked.length - 1] : null;
  const pickBook = (id: string, multi = false) => {
    if (!multi) {
      setPicked([id]);
      return;
    }
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };
  const pickAuthorBook = (id: string, view: DetailReturnView) => {
    afterDetailSave(() => setBookSelection((current) => ({ picked: [id], trail: [...current.trail, { picked: current.picked, view }] })));
  };
  const backToBook = (view: DetailReturnView) => afterDetailSave(() => setBookSelection((current) => {
    const prior = current.trail.at(-1);
    return prior ? { picked: prior.picked, trail: current.trail.slice(0, -1), returnView: prior.view,
      forward: [...(current.forward || []), { picked: current.picked, view }] } : current;
  }));
  const forwardToBook = (view: DetailReturnView) => afterDetailSave(() => setBookSelection(current => {
    const next = current.forward?.at(-1);
    return next ? { picked: next.picked, trail: [...current.trail, { picked: current.picked, view }],
      forward: current.forward?.slice(0, -1), returnView: next.view } : current;
  }));
  const [reviews, setReviews] = useState<ReviewRow[]>([]);
  const [cats, setCats] = useState<CatNode[]>([]);
  /* 字段定义：表格列、详情行、排序键、筛选控件全从它来 */
  const [fields, setFields] = useState<FieldDef[]>([]);
  const filterableFields = useMemo(() => contextFilterFields(fields), [fields]);

  const [seriesRows, setSeriesRows] = useState<SeriesInfo[]>([]);
  const [seriesRowsKey, setSeriesRowsKey] = useState("");
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [serSorts, setSerSorts] = useState<SortSpec[]>(() => {
    const old = loadStr("serSort", "n");
    return normalizeSorts(loadJson("seriesSorts", [{ key: old, dir: seriesSortDirection(old) }]));
  });
  const [serPanel, setSerPanel] = useState<SeriesInfo | null>(null);

  const [ctx, setCtx] = useState<CtxState | null>(null);
  const [vctx, setVctx] = useState<{ x: number; y: number; view: LibraryView } | null>(null);
  const [nasActivity, setNasActivity] = useState<NasActivity>({});
  useEffect(() => nas ? window.nasApi.onActivity(setNasActivity) : undefined, [nas]);
  const [cadmin, setCadmin] = useState(false);
  const [fadmin, setFadmin] = useState(false);
  const [cbatch, setCbatch] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [colOpen, setColOpen] = useState(false);
  const [advOpen, setAdvOpen] = useState(false);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number; right?: number } | null>(null);

  const [editor, setEditor] = useState<{ view: LibraryView | null; presetKeywords?: string[] } | null>(null);
  const [delView, setDelView] = useState<LibraryView | null>(null);

  /* 浮层挂在触发按钮正下方，按钮在哪它就在哪 */
  const anchor = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setPanelPos({ x: r.left, right: r.right, y: r.bottom + 6 });
  };
  const [ask, setAsk] = useState<{ text: string; onOk: () => void } | null>(null);
  const [toast, setToast] = useState("");
  const [reviewFocus, setReviewFocus] = useState<string | null>(null);
  const saveReviewBeforeFinish = useRef<() => Promise<boolean>>();
  const [reviewLaunch, setReviewLaunch] = useState(0);
  const [editFinishedReview, setEditFinishedReview] = useState(false);
  const [reviewRetry, setReviewRetry] = useState<{
    scope: string; bookId: string; entryId: number; day: string; reread: boolean; reason: string;
    candidates?: { fileName: string; version: string }[];
  } | null>(null);
  const [dirInfo, setDirInfo] = useState<{ dir: string; exist: boolean; files: number } | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);

  /* 任何写操作之后 counter 加一，列表、分面、顶栏计数全部重取 */
  const [tick, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);
  const bookDrafts = useBookDrafts(nas, fields, (book) => {
    updateNewRow(book);
    bump();
    say("已保存");
  });

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const authorScroll = useRef<HTMLElement>(null);
  const [authorId, setAuthorId] = useState<number | null>(null);
  const [reviewFromAuthor, setReviewFromAuthor] = useState<number | null>(null);
  const authorHistory = useRef<{
    page: Page; authorId: number | null; viewId: string; temp: TempState | undefined;
    selection: typeof bookSelection; top: number
  }[]>([]);
  const authorScope = useRef(libraryScope);
  authorScope.current = libraryScope;
  useEffect(() => {
    authorHistory.current = [];
    setAuthorId(null);
    setReviewFromAuthor(null);
  }, [libraryScope]);

  function openAuthor(id: number) {
    if ((page === "author" && id === authorId) || !canLeavePage("author")) return;
    afterDetailSave(() => {
      authorHistory.current.push({
        page, authorId, viewId, temp: temps[viewId], selection: bookSelection,
        top: (page === "author" ? authorScroll.current : scrollRef.current)?.scrollTop ?? 0
      });
      setBookSelection({ picked: [], trail: [] });
      setAuthorId(id);
      setReviewFromAuthor(null);
      setPageState("author");
      if (authorScroll.current) authorScroll.current.scrollTop = 0;
    }, true);
  }
  function openAuthorIndex() {
    if (!canLeavePage("author")) return;
    afterDetailSave(() => {
      authorHistory.current = [];
      setAuthorId(null);
      setReviewFromAuthor(null);
      setBookSelection({ picked: [], trail: [] });
      setPageState("author");
      if (authorScroll.current) authorScroll.current.scrollTop = 0;
    }, true);
  }
  function backFromAuthor() {
    afterDetailSave(() => {
      const prior = authorHistory.current.pop();
      setAuthorId(prior?.authorId ?? null);
      setPageState(prior?.page ?? "author");
      setBookSelection(prior?.selection ?? { picked: [], trail: [] });
      if (prior?.page === "library") {
        setViewId(prior.viewId);
        if (prior.temp) setTemps((old) => ({ ...old, [prior.viewId]: prior.temp! }));
      }
      requestAnimationFrame(() => {
        const host = prior?.page === "library" ? scrollRef.current : authorScroll.current;
        if (host) host.scrollTop = prior?.top ?? 0;
      });
    }, true);
  }
  function openBookAuthor(bookId: string, name: string) {
    const root = authorScope.current;
    void api.listAuthors(bookId).then((authors) => {
      if (root !== authorScope.current) return;
      const choice = authors.find((author) => author.name === name);
      if (choice) openAuthor(choice.id);
      else say("没有找到这位作者");
    }, (error: Error) => { if (root === authorScope.current) say(error.message || "作者页暂不可用"); });
  }
  function openAuthorReview(review: Pick<ReviewRow, "kind" | "id">) {
    setReviewFromAuthor(authorId);
    setBookSelection({ picked: [], trail: [] });
    openWriting(
      { reviewKey: review.kind + ":" + review.id },
      { page: "author", authorId, label: "← 作者页" }
    );
  }
  const offsetRef = useRef(0);
  const loadingRef = useRef(false);
  const bookSeq = useRef(0);
  const seriesSeq = useRef(0);
  const lastBookKey = useRef("");
  const loadedBooks = useRef<{ key: string; tick: number }>();
  const loadedSeries = useRef<{ key: string; tick: number }>();
  const keep = useRef({ top: 0, count: 0 });

  const viewsRef = useRef<LibraryView[]>([]);
  const viewIdRef = useRef(viewId);
  useEffect(() => {
    viewIdRef.current = viewId;
  }, [viewId]);

  const say = (t: string) => {
    setToast(t);
    window.setTimeout(() => setToast(""), 2200);
  };

  const putViews = useCallback((shared: LibraryView[]) => {
    const list = [...shared.filter(view => !view.personal), ...(personalViews.current[libraryScope] || [])];
    if (JSON.stringify(viewsRef.current) === JSON.stringify(list)) return viewsRef.current;
    viewsRef.current = list;
    setViews(list);
    return list;
  }, [libraryScope]);

  const currentView = useMemo(() => {
    const fallback = nasAccount?.layout === "grid" ? { ...ALL_VIEW, layout: "shelf" as const } : ALL_VIEW;
    if (viewId === FIXED_VIEW_ID) return fallback;
    return views.find((v) => v.id === viewId) || fallback;
  }, [views, viewId, nasAccount?.layout]);
  const unit = currentView.unit;
  const layoutKey = JSON.stringify([libraryScope, viewId]);
  const layout = layoutOverrides[layoutKey] || currentView.layout;
  const batchActive = batchMode && page === "library" && layout === "table" && unit === "book";
  useEffect(() => {
    setBatchMode(false);
    setBatchIds([]);
  }, [layoutKey, page, unit]);
  useEffect(() => {
    if (layout !== "table") {
      setBatchMode(false);
      setBatchIds([]);
    }
  }, [layout]);

  function enterBatch() {
    if (batchMode || batchBusy || (!canAdd && !canDelete) || unit !== "book") return;
    afterDetailSave(() => {
      if (layout !== "table") switchCatalogLayout("table");
      setBookSelection({ picked: [], trail: [] });
      setBatchIds([]);
      setBatchMode(true);
    }, true);
  }
  function switchCatalogLayout(next: "shelf" | "table") {
    const values = { ...layoutOverrides, [layoutKey]: next };
    setLayoutOverrides(values);
    saveJson("catalogViewLayouts", values);
  }
  useEffect(() => {
    if (currentView.display?.sorts) {
      if (unit === "book") setSorts(currentView.display.sorts);
      else setSerSorts(currentView.display.sorts);
    }
    if (currentView.display?.hidden) setHidden(currentView.display.hidden);
  }, [currentView, unit]);
  const viewMedia = currentView.filter.media;

  const temp = temps[viewId] ?? EMPTY_TEMP;
  const facetMedia = viewMedia || temp.filter.media;
  const sortables = useMemo(() => sortablesOf(fields), [fields]);

  /* Ctrl+滚轮只跟着书库的表格走：书架布局不挂，单册和系列共用同一个字号。
     把书库门禁也算进 key，首次进入书库时 .scroll 才挂得上监听 */
  const tableZoomOn = page === "library" && layout === "table";
  useTableZoom(tableZoomOn, scrollRef, unit + (info?.hasLibrary ? "|lib" : "|gate") + "|" + viewPrefsGen);

  useEffect(() => {
    let active = true;
    api.info().then((value) => {
      if (!active) return;
      setInfo(value);
      setInfoError("");
    }).catch(() => {
      if (active) setInfoError("无法读取书库状态，请重新选择书库。");
    });
    return () => { active = false; };
  }, [tick]);

  useEffect(() => {
    if (!info?.hasLibrary) return;
    void api.dataInfo().then(setDinfo).catch(() => undefined);
  }, [tick, info?.hasLibrary]);

  /* 任何写操作之后把书评清单也重拉一遍，删掉的那篇不该还留在左栏 */
  const reloadReviews = useCallback(() => api.reviews().then(setReviews), []);
  useEffect(() => {
    if (!info?.hasLibrary || !(page === "read" && readSubTab === "writing")) return;
    void reloadReviews().catch((error) => { if (nas) say(error?.message || "此书评列表尚无可用缓存"); });
  }, [page, readSubTab, tick, reloadReviews, info?.hasLibrary]);

  /* 表格里的分类多选要用整棵树，分类管理改完也要跟着变。
     新建视图的编辑器在书评页也能打开，所以这里只按库门禁，不按页面 */
  useEffect(() => {
    if (!info?.hasLibrary) return;
    void api.categoryTree().then(setCats).catch(() => undefined);
  }, [tick, info?.hasLibrary]);

  useEffect(() => {
    if (!info?.hasLibrary || page !== "library") return;
    void api.listFields().then(setFields).catch(() => undefined);
  }, [tick, page, info?.hasLibrary]);

  useEffect(() => {
    if (!info?.hasLibrary || !(page === "read" && readSubTab === "writing")) return;
    void api.reviewDirInfo().then(setDirInfo).catch(() => undefined);
  }, [tick, page, readSubTab, info?.hasLibrary]);

  /* 在书库的 reviews 文件夹里改了 md，主进程同步完会喊一声，界面这边重取 */
  useEffect(() => api.onReviewsChanged(() => setTick((t) => t + 1)), []);
  useEffect(() => nas ? window.nasApi.onNotice((message) => say(message)) : undefined, [nas]);
  useEffect(() => {
    if (!nas) return;
    let active = true;
    const unsubscribe = window.nasApi.onRefreshRequired(() => {
      setTick((t) => t + 1);
      void loadViews().then((result) => { if (active) putViews(result.views); }).catch(() => undefined);
    });
    return () => { active = false; unsubscribe(); };
  }, [nas, putViews]);
  useEffect(() => { if (nasNotice) say(nasNotice); }, [nasNotice]);
  useEffect(() => {
    let active = true;
    const off = api.onCategoriesChanged((changes) => {
      const names = new Map(changes.map(({ before, after }) => [before, after]));
      const updateNames = (list: string[]) => list.flatMap((name) => {
        const next = names.get(name);
        return next === null ? [] : [next ?? name];
      });
      setTemps((prev) => Object.fromEntries(Object.entries(prev).map(([id, state]) => [
        id,
        {
          ...state,
          filter: {
            ...state.filter,
            categories: updateNames(state.filter.categories),
            pausedCategories: updateNames(state.filter.pausedCategories),
            excludedCategories: updateNames(state.filter.excludedCategories)
          },
          adv: state.adv.group ? {
            ...state.adv,
            group: {
              ...state.adv.group,
              rules: state.adv.group.rules.flatMap((rule) => {
                if (rule.key !== "categories" || typeof rule.value !== "string") return [rule];
                const next = names.get(rule.value);
                return next === null ? [] : [{ ...rule, value: next ?? rule.value }];
              })
            }
          } : state.adv
        }
      ])));
      void loadViews().then((r) => { if (active) putViews(r.views); });
      setTick((t) => t + 1);
    });
    return () => { active = false; off(); };
  }, [info?.libraryRoot, putViews]);

  /* 视图配置按库读一次。空列表就是用户删空了，不补预设 */
  useEffect(() => {
    if (!info?.hasLibrary || !info.libraryRoot) return;
    let alive = true;
    loadViews()
      .then((r) => {
        if (!alive) return;
        const available = putViews(r.views);
        if (!startupApplied.current) {
          startupApplied.current = true;
          if (startupView === "home") {
            setPageState("home");
          } else if (startupView === "firstShelf") {
            const first = available.find((v) => v.layout === "shelf");
            if (first) setViewId(first.id);
          } else if (startupView === "last") {
            const last = nasViewKey ? loadJson<Record<string, ViewLocation>>("nasViewLocations", {})[nasViewKey] : {
              page: loadStr("lastPage", "library"),
              viewId: loadStr("lastViewId", FIXED_VIEW_ID)
            };
            const lp = last?.page;
            if (lp === "review") {
              setReadSubTab("writing");
              setPageState("read");
            } else if (lp === "home" || lp === "read" || lp === "library" || lp === "author") {
              setPageState(lp);
            }
            const lv = last?.viewId;
            if (lv && (lv === FIXED_VIEW_ID || available.some((v) => v.id === lv))) setViewId(lv);
          }
        }
        if (r.msg) say(r.msg);
      })
      .finally(() => {
        if (alive) setViewsLoaded(true);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.hasLibrary, info?.libraryRoot, putViews]);

  useEffect(() => {
    if (!viewsLoaded) return;
    if (nasViewKey) {
      const locations = loadJson<Record<string, ViewLocation>>("nasViewLocations", {});
      saveJson("nasViewLocations", { ...locations, [nasViewKey]: { page, viewId } });
    } else {
      saveStr("lastPage", page);
      saveStr("lastViewId", viewId);
    }
  }, [viewsLoaded, page, viewId, nasViewKey]);

  useEffect(() => saveStr("startupView", startupView), [startupView]);
  useEffect(() => saveStr("confirmBookDelete", confirmBookDelete ? "1" : "0"), [confirmBookDelete]);
  useEffect(() => saveStr("tableContextFilter", tableContextFilter), [tableContextFilter]);
  useEffect(() => saveStr("shelfContextFilter", shelfContextFilter), [shelfContextFilter]);

  /* 当前标签在配置里没了（坏数据或别处删掉）就回「全部」 */
  useEffect(() => {
    if (!viewsLoaded) return;
    if (viewId !== FIXED_VIEW_ID && !views.some((v) => v.id === viewId)) setViewId(FIXED_VIEW_ID);
  }, [viewsLoaded, views, viewId]);

  /* 输入框停顿一下再查，避免一个字一个请求 */
  useEffect(() => {
    const id = viewId;
    const t = window.setTimeout(() => {
      setTemps((prev) => {
        const cur = prev[id];
        if (!cur) return prev;
        const qNow = cur.q.trim();
        if (cur.qNow === qNow) return prev;
        return { ...prev, [id]: { ...cur, qNow } };
      });
    }, 220);
    return () => window.clearTimeout(t);
  }, [temp.q, viewId]);

  const refreshSkins = useCallback(async () => {
    try {
      const res = await api.listSkins();
      setSkinPacks(res.packs || []);
      setSkinWarnings(res.warnings || []);
      setSkinSafeMode(Boolean(res.safeMode));
      setSkinsDir(res.dir || "");
      return res;
    } catch {
      setSkinPacks([]);
      setSkinWarnings([]);
      setSkinSafeMode(false);
      return null;
    } finally {
      setSkinsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshSkins();
  }, [refreshSkins]);

  useEffect(() => {
    if (!skinsLoaded) return;
    const ext = collectExternalPresets(skinPacks);
    const validDark = DARK_PRESETS.some((p) => p.id === darkPreset)
      || (!skinSafeMode && ext.dark.some((p) => p.id === darkPreset));
    if (!validDark) setDarkPreset("obsidian");

    const validLight = LIGHT_PRESETS.some((p) => p.id === lightPreset)
      || (!skinSafeMode && ext.light.some((p) => p.id === lightPreset));
    if (!validLight) setLightPreset("paper");

    const validCtrl = normalizeButtonStyle(buttonStyle, false) === buttonStyle
      || (!skinSafeMode && ext.controls.some((c) => c.id === buttonStyle));
    if (!validCtrl) setButtonStyle("raised");
  }, [skinsLoaded, skinPacks, skinSafeMode, darkPreset, lightPreset, buttonStyle]);

  useEffect(() => saveJson("sorts", sorts), [sorts]);
  useEffect(() => saveJson("cols", hidden), [hidden]);
  useEffect(() => saveJson("seriesSorts", serSorts), [serSorts]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.darkPreset = darkPreset;
    document.documentElement.dataset.lightPreset = lightPreset;
    document.documentElement.dataset.btnStyle = buttonStyle;
    saveStr("theme", theme);
    saveStr("darkPreset", darkPreset);
    saveStr("lightPreset", lightPreset);
    saveStr("buttonStyle", buttonStyle);
    syncExternalSkinStyles({ packs: skinPacks, activeDarkId: darkPreset, activeLightId: lightPreset, safeMode: skinSafeMode });

    const ext = skinSafeMode ? { dark: [], light: [], controls: [] } : collectExternalPresets(skinPacks);
    const mode = theme === "light" ? "light" : "dark";
    const meta = mode === "light"
      ? LIGHT_PRESETS.find((p) => p.id === lightPreset) || ext.light.find((p) => p.id === lightPreset)
      : DARK_PRESETS.find((p) => p.id === darkPreset) || ext.dark.find((p) => p.id === darkPreset);
    if (meta) {
      persistBootThemeSnapshot({
        theme: mode,
        preset: mode === "light" ? lightPreset : darkPreset,
        bg: meta.bg,
        bg2: meta.bg2,
        fg: meta.fg,
        line: meta.line
      });
      void api.setWindowTheme({
        theme: mode,
        bg: meta.bg,
        color: meta.bg2,
        symbolColor: meta.fg
      }).catch(() => undefined);
    } else if (skinsLoaded) {
      const fb = mode === "light" ? LIGHT_PRESETS[0] : DARK_PRESETS[0];
      void api.setWindowTheme({
        theme: mode,
        bg: fb.bg,
        color: fb.bg2,
        symbolColor: fb.fg
      }).catch(() => undefined);
    }
  }, [theme, darkPreset, lightPreset, buttonStyle, skinPacks, skinSafeMode, skinsLoaded]);
  useEffect(() => {
    document.documentElement.dataset.tagScheme = tagScheme;
    saveStr("tagScheme", tagScheme);
  }, [tagScheme]);
  useEffect(() => {
    document.documentElement.dataset.ratingScheme = ratingScheme;
    saveStr("ratingScheme", ratingScheme);
  }, [ratingScheme]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setSysReduceMotion(e.matches);
    setSysReduceMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-reduce-motion", motionReduced);
    document.documentElement.dataset.motionPref = motionPref;
    saveStr("reduceMotion", motionPref);
  }, [motionPref, motionReduced]);

  const setTemp = (p: Partial<TempState>) => {
    const id = viewId;
    setTemps((prev) => ({ ...prev, [id]: { ...(prev[id] || makeTemp()), ...p } }));
  };

  const patch = (p: Partial<FilterState>) => {
    const id = viewId;
    setTemps((prev) => {
      const cur = prev[id] || makeTemp();
      const filter = { ...cur.filter, ...p };
      if (filter.media !== cur.filter.media) filter.seriesId = null;
      if (p.categories) {
        filter.pausedCategories = filter.pausedCategories.filter((name) => filter.categories.includes(name));
        filter.excludedCategories = filter.excludedCategories.filter((name) => filter.categories.includes(name));
      }
      return { ...prev, [id]: { ...cur, filter } };
    });
  };

  const setAdv = (a: AdvFilter) => {
    const id = viewId;
    setTemps((prev) => {
      const cur = prev[id] || makeTemp();
      const pausedAdv = cur.pausedAdv.filter((key) => {
        if (key === "rmin") return a.ratingMin != null;
        if (key === "rmax") return a.ratingMax != null;
        if (key === "yfrom") return a.yearFrom != null;
        if (key === "yto") return a.yearTo != null;
        if (key === "hasrv") return a.hasReview !== null;
        if (key === "note") return !!a.note.trim();
        if (key.startsWith("fv-")) return (a.fvals || []).some((fv) => "fv-" + fv.key === key);
        return false;
      });
      return { ...prev, [id]: { ...cur, adv: a, pausedAdv } };
    });
  };
  const toggleAdvPausedKey = (key: string) => {
    const cur = temp.pausedAdv;
    setTemp({ pausedAdv: cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key] });
  };
  const toggleRulePaused = (index: number) => {
    const group = temp.adv.group;
    if (!group) return;
    setAdv({
      ...temp.adv,
      group: {
        ...group,
        rules: group.rules.map((rule, i) => (i === index ? { ...rule, paused: !rule.paused } : rule))
      }
    });
  };

  const clearFilters = () => setTemp({ q: "", qNow: "", filter: { ...EMPTY_FILTER }, adv: { ...EMPTY_ADV, fvals: [] },
    contextFilter: undefined, pausedAdv: [], quickFacets: [], quickFacetJoins: undefined });
  const clearSearch = () => setTemp({ q: "", qNow: "" });

  const activeCategories = temp.filter.categories.filter((name) => !temp.filter.pausedCategories.includes(name));
  const includeCategories = activeCategories.filter((name) => !temp.filter.excludedCategories.includes(name));
  const excludeCategories = activeCategories.filter((name) => temp.filter.excludedCategories.includes(name));
  const activeContextRule = temp.contextFilter?.paused ? undefined : temp.contextFilter;
  const advancedGroup = temp.adv.group;
  const activeRules = (advancedGroup?.rules || []).filter((rule) => !rule.paused);
  // Merge compatible rules so older NAS versions can still apply the common cases.
  const separateContextRule = activeContextRule && advancedGroup?.join === "or" && activeRules.length > 1;
  const appliedGroup = activeContextRule && !separateContextRule
    ? { join: "and" as const, rules: [...activeRules, activeContextRule] }
    : advancedGroup && { join: advancedGroup.join, rules: activeRules };
  const effectiveAdv: AdvFilter = {
    ...temp.adv,
    ratingMin: temp.pausedAdv.includes("rmin") ? null : temp.adv.ratingMin,
    ratingMax: temp.pausedAdv.includes("rmax") ? null : temp.adv.ratingMax,
    yearFrom: temp.pausedAdv.includes("yfrom") ? null : temp.adv.yearFrom,
    yearTo: temp.pausedAdv.includes("yto") ? null : temp.adv.yearTo,
    hasReview: temp.pausedAdv.includes("hasrv") ? null : temp.adv.hasReview,
    note: temp.pausedAdv.includes("note") ? "" : temp.adv.note,
    fvals: (temp.adv.fvals || []).filter((fv) => !temp.pausedAdv.includes("fv-" + fv.key)),
    group: appliedGroup,
    contextRule: separateContextRule ? activeContextRule : undefined
  };

  const presetKey = JSON.stringify(currentView.filter);
  const tempKey = JSON.stringify({ q: temp.qNow, filter: temp.filter, adv: effectiveAdv, quickFacets: temp.quickFacets, quickFacetJoins: temp.quickFacetJoins });
  const resultScope = JSON.stringify([libraryScope, unit]) + "|";
  const seriesKey = resultScope + JSON.stringify(viewId) + "|" + presetKey + "|" + tempKey;
  const bookKey = seriesKey + "|" + JSON.stringify(sorts);
  const newRowsKey = JSON.stringify([info?.libraryRoot, viewId, layout, currentView.filter, temp.q, temp.filter, effectiveAdv]);
  const pinned = layout === "table" && newRows?.key === newRowsKey ? newRows.rows : [];

  const shownRows = rowsKey.startsWith(resultScope) ? rows : [];
  const booksCurrent = rowsKey === bookKey;
  const seriesCurrent = seriesRowsKey === seriesKey;
  const tableRows = pinned.length ? [...pinned, ...shownRows.filter((book) => !pinned.some((row) => row.id === book.id))] : shownRows;
  const shownTotal = rowsKey.startsWith(resultScope) ? total : 0;

  const buildBookQuery = (offset: number, limit: number): BookQuery => {
    const preset = currentView.filter;
    return {
      q: temp.qNow || undefined,
      presetQ: preset.keywords.join(" ").trim() || undefined,
      media: preset.media || temp.filter.media || undefined,
      presetRead: preset.read !== "all" ? preset.read : undefined,
      presetCategories: preset.categories.length ? preset.categories : undefined,
      quickFacets: quickFacetsSupported ? temp.quickFacets : undefined,
      quickFacetJoins: quickFacetsSupported ? temp.quickFacetJoins : undefined,
      presetQuickFacets: quickFacetsSupported ? preset.quickFacets : undefined,
      presetQuickFacetJoins: quickFacetsSupported ? preset.quickFacetJoins : undefined,
      presetAdvanced: quickFacetsSupported ? preset.advanced : undefined,
      presetExcludeCategories: quickFacetsSupported ? preset.excludeCategories : undefined,
      read: temp.filter.read !== "all" ? temp.filter.read : undefined,
      noCover: temp.filter.noCover,
      categories: includeCategories.length ? includeCategories : undefined,
      excludeCategories: excludeCategories.length ? excludeCategories : undefined,
      states: temp.filter.states.length ? temp.filter.states : undefined,
      decades: temp.filter.decades.length ? temp.filter.decades : undefined,
      seriesId: temp.filter.seriesId,
      sorts,
      adv: effectiveAdv,
      fvals: effectiveAdv.fvals || [],
      offset: offset || undefined,
      limit
    };
  };

  const buildSeriesQuery = (): SeriesQuery => {
    const preset = currentView.filter;
    return {
      q: temp.qNow || undefined,
      presetQ: preset.keywords.join(" ").trim() || undefined,
      media: preset.media || temp.filter.media || undefined,
      presetCategories: preset.categories.length ? preset.categories : undefined,
      quickFacets: quickFacetsSupported ? temp.quickFacets : undefined,
      quickFacetJoins: quickFacetsSupported ? temp.quickFacetJoins : undefined,
      presetQuickFacets: quickFacetsSupported ? preset.quickFacets : undefined,
      presetQuickFacetJoins: quickFacetsSupported ? preset.quickFacetJoins : undefined,
      presetAdvanced: quickFacetsSupported ? preset.advanced : undefined,
      presetExcludeCategories: quickFacetsSupported ? preset.excludeCategories : undefined,
      categories: includeCategories.length ? includeCategories : undefined,
      excludeCategories: excludeCategories.length ? excludeCategories : undefined,
      presetRead: preset.read !== "all" ? preset.read : undefined,
      read: temp.filter.read !== "all" ? temp.filter.read : undefined,
      states: temp.filter.states.length ? temp.filter.states : undefined,
      decades: temp.filter.decades.length ? temp.filter.decades : undefined,
      adv: effectiveAdv,
      fvals: effectiveAdv.fvals || []
    };
  };

  const facetQuery = quickFacetsSupported ? (unit === "series" ? buildSeriesQuery() : buildBookQuery(0, 1)) : undefined;
  const facetKey = facetQuery ? JSON.stringify([unit, { ...facetQuery, offset: undefined, limit: undefined, sorts: undefined }]) : facetMedia;
  const facets = scopedFacets?.scope === libraryScope ? scopedFacets.value : undefined;
  const facetsCurrent = scopedFacets?.key === facetKey && scopedFacets.tick === tick && scopedFacets.scope === libraryScope;
  useEffect(() => {
    if (!info?.hasLibrary || page !== "library" || facetsCurrent) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      api.facets(facetQuery ? "" : facetMedia, facetQuery, unit).then(value => {
        if (alive) setScopedFacets({ key: facetKey, scope: libraryScope, tick, value });
      }).catch(() => undefined);
    }, nas ? 180 : 90);
    return () => { alive = false; window.clearTimeout(timer); };
    // facetKey contains the effective query and excludes pagination and sort.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facetKey, tick, page, info?.hasLibrary, libraryScope, facetsCurrent]);

  /* 单册分页。请求带序号，切标签或改条件后旧结果直接丢掉 */
  useEffect(() => {
    if (!info?.hasLibrary || page !== "library" || unit !== "book") {
      /* 离开单册模式时把序号推一下，还在飞的分页请求回来也不会再写 rows */
      bookSeq.current++;
      loadingRef.current = false;
      return;
    }
    let alive = true;
    let raf = 0;
    const seq = ++bookSeq.current;
    const sameQuery = lastBookKey.current === bookKey;
    lastBookKey.current = bookKey;
    if (loadedBooks.current?.key === bookKey && loadedBooks.current.tick === tick) {
      setLoading(false);
      setBrowseError("");
      loadingRef.current = false;
      const top = keep.current.top;
      raf = requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = top; });
      return () => cancelAnimationFrame(raf);
    }
    if (!sameQuery) {
      keep.current = { top: 0, count: 0 };
    }
    setLoading(true);
    setBrowseError("");
    loadingRef.current = true;
    const want = Math.max(PAGE, sameQuery ? keep.current.count : 0,
      restoreTop.current ? Math.min(2000, Math.ceil(restoreTop.current / 18) + PAGE) : 0);
    api
      .listBooks(buildBookQuery(0, want))
      .then((r) => {
        if (!alive || seq !== bookSeq.current) return;
        loadedBooks.current = { key: bookKey, tick };
        setRowsKey(bookKey);
        setRows(r.rows);
        setTotal(r.total);
        offsetRef.current = r.rows.length;
        keep.current.count = r.rows.length;
        const top = restoreTop.current ?? (sameQuery ? keep.current.top : 0);
        restoreTop.current = undefined;
        raf = requestAnimationFrame(() => {
          if (seq !== bookSeq.current) return;
          if (scrollRef.current) scrollRef.current.scrollTop = top;
        });
      })
      .catch((error) => {
        if (!alive || seq !== bookSeq.current) return;
        if (nas) setBrowseError(error?.message?.includes("缓存") ? "此页尚无可用缓存，联网后可查看" : "书目读取失败，请刷新后重试");
        if (rowsKey.startsWith(resultScope) && rows.length) return;
        setRowsKey(bookKey);
        setRows([]);
        setTotal(0);
      })
      .finally(() => {
        if (!alive || seq !== bookSeq.current) return;
        setLoading(false);
        loadingRef.current = false;
      });
    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, unit, bookKey, tick, info?.hasLibrary]);

  /* 系列不分页，一次取回后在内存里排 */
  useEffect(() => {
    if (!info?.hasLibrary || page !== "library" || unit !== "series") {
      /* 离开系列模式同样让旧请求失效 */
      seriesSeq.current++;
      setSeriesLoading(false);
      return;
    }
    if (loadedSeries.current?.key === seriesKey && loadedSeries.current.tick === tick) {
      setSeriesLoading(false);
      setBrowseError("");
      return;
    }
    let alive = true;
    const seq = ++seriesSeq.current;
    setSeriesLoading(true);
    setBrowseError("");
    api
      .seriesList(buildSeriesQuery())
      .then((list) => {
        if (!alive || seq !== seriesSeq.current) return;
        loadedSeries.current = { key: seriesKey, tick };
        setSeriesRowsKey(seriesKey);
        setSeriesRows(Array.isArray(list) ? list : []);
      })
      .catch((error) => {
        if (!alive || seq !== seriesSeq.current) return;
        if (nas) setBrowseError(error?.message?.includes("缓存") ? "此系列列表尚无可用缓存，联网后可查看" : "系列读取失败，请刷新后重试");
        if (seriesRowsKey.startsWith(resultScope) && seriesRows.length) return;
        setSeriesRowsKey(seriesKey);
        setSeriesRows([]);
      })
      .finally(() => {
        if (!alive || seq !== seriesSeq.current) return;
        setSeriesLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, unit, seriesKey, tick, info?.hasLibrary]);

  const loadMore = useCallback(() => {
    if (page !== "library" || unit !== "book" || loadingRef.current) return;
    /* 新 key 的查询还没落地时不要拿旧偏移去续页 */
    if (!booksCurrent || lastBookKey.current !== bookKey) return;
    if (!total || offsetRef.current >= total) return;
    loadingRef.current = true;
    const seq = bookSeq.current;
    api
      .listBooks(buildBookQuery(offsetRef.current, PAGE))
      .then((r) => {
        if (seq !== bookSeq.current || lastBookKey.current !== bookKey) return;
        setRows((prev) => [...prev, ...r.rows]);
        offsetRef.current += r.rows.length;
        keep.current.count = offsetRef.current;
      })
      .catch((error) => { if (nas && seq === bookSeq.current) say(error?.message || "此页尚无可用缓存，联网后可查看"); })
      .finally(() => {
        if (seq === bookSeq.current) loadingRef.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, unit, total, temp, currentView, sorts, booksCurrent]);

  const adjacentInFlight = useRef(false);
  async function adjacentBook(direction: -1 | 1) {
    if (!booksCurrent || adjacentInFlight.current) return;
    const index = tableRows.findIndex(row => row.id === selected);
    if (index < 0) return;
    const request = bookSeq.current;
    adjacentInFlight.current = true;
    try {
      let target = tableRows[index + direction];
      if (!target && direction === 1 && rows.length < shownTotal) {
        const result = await api.listBooks(buildBookQuery(rows.length, PAGE));
        if (request !== bookSeq.current || lastBookKey.current !== bookKey) return;
        const known = new Set(rows.map(row => row.id));
        const next = result.rows.filter(row => !known.has(row.id));
        target = next[0];
        if (!target) return;
        setRows(prev => [...prev, ...next.filter(row => !prev.some(old => old.id === row.id))]);
        offsetRef.current = Math.max(offsetRef.current, rows.length + result.rows.length);
        keep.current.count = offsetRef.current;
      }
      if (!target || (await detailFlush.current?.()) === false || lastBookKey.current !== bookKey) return;
      const targetId = target.id;
      setBookSelection(current => current.picked.at(-1) === selected ? { picked: [targetId], trail: [] } : current);
    } catch (error) { say(error instanceof Error ? error.message : "下一页书目暂不可用"); }
    finally { adjacentInFlight.current = false; }
  }

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || page !== "library" || !booksCurrent) return;
    keep.current.top = el.scrollTop;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 400) loadMore();
  };

  /* 离开书库只关闭浮层，保留视图和该视图的查询。 */
  useEffect(() => {
    if (page !== "library") {
      setPicked([]);
      setColOpen(false);
      setAdvOpen(false);
      setSerPanel(null);
      setNewDraft(null);
      setBatchAdd(null);
    }
    if (!(page === "read" && readSubTab === "writing")) setReviewQuery("");
  }, [page, readSubTab]);

  const selectView = (id: string) => afterDetailSave(() => {
    if (id !== viewId || page !== "library") setPicked([]);
    setPage("library");
    setViewId(id);
    setNewRows(null);
    setNewDraft(null);
    setSerPanel(null);
    setColOpen(false);
    setAdvOpen(false);
  }, id !== viewId || page !== "library");

  /* 全局快捷键：/ 聚焦当前搜索，Ctrl 1 第一个自定义书架，Ctrl 2 全部，Ctrl 3 书评，Ctrl 4 阅读 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t?.closest("dialog[open], .series-completion")) return;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (e.key === "/" && !typing && searchRef.current) {
        e.preventDefault();
        searchRef.current.focus();
        return;
      }
      if (e.key === "Escape") {
        setColOpen(false);
        setAdvOpen(false);
        setVctx(null);
        setSerPanel(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === ",") {
        e.preventDefault();
        setColOpen(false);
        setAdvOpen(false);
        setVctx(null);
        setSettingsOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "L" || e.key === "l")) {
        e.preventDefault();
        setTheme((x) => (x === "dark" ? "light" : "dark"));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        if (e.key === "1") {
          e.preventDefault();
          const first = views.find((v) => v.layout === "shelf");
          selectView(first ? first.id : FIXED_VIEW_ID);
          return;
        }
        if (e.key === "2") {
          e.preventDefault();
          selectView(FIXED_VIEW_ID);
          return;
        }
        if (e.key === "3") {
          e.preventDefault();
          setReadSubTab("writing");
          setPage("read");
          return;
        }
        if (e.key === "4") {
          e.preventDefault();
          setPage("read");
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, views]);

  const openCtx = (e: React.MouseEvent, b: BookRow, cell?: BookFilterCell) => {
    e.preventDefault();
    e.stopPropagation();
    const rules = contextBookRules(filterableFields, b, cell ? tableContextFilter : shelfContextFilter, cell);
    const fieldLabel = rules.length ? filterableFields.find(({ key }) => key === rules[0].key)?.label : undefined;
    const filters: CtxItem[] = rules.map((rule, index) => ({ key: "filter-" + index, label: "按" + fieldLabel + "筛选「" + rule.value + "」" }));
    const filterItems = filters.length ? [{ key: "s1", label: "", sep: true }, ...filters] : [];
    const items: CtxItem[] = [
      { key: "open", label: "查看详情" },
      ...(canAdd ? [{ key: "copy", label: "创建副本" }] : []),
      ...(cell && unit === "book" ? [{ key: "batchEdit", label: "批量编辑", disabled: batchActive || (!canDelete && !canAdd) }] : []),
      { key: "copyName", label: "复制书名和作者" },
      ...filterItems,
      ...(canDelete ? [{ key: "s2", label: "", sep: true }, { key: "del", label: "删除书籍", danger: true }] : [])
    ];
    setCtx({ x: e.clientX, y: e.clientY, items, book: b, filterRules: rules });
  };

  async function copySelectedBooks() {
    if (!batchActive || !canAdd || !batchIds.length || batchBusy) return;
    const ids = batchIds;
    const scope = libraryScope;
    setBatchBusy(true);
    try {
      const made = await api.copyBooks(ids);
      if (batchLibrary.current !== scope) return;
      bump();
      setBatchIds([]);
      if (made.length && activityAllowed) showUndo("已拷贝 " + made.length + " 本");
      say("已拷贝 " + made.length + " 本" + (made.length < ids.length ? "，部分书目已不可用" : ""));
    } catch (error) {
      say(error instanceof Error ? error.message : "批量拷贝失败");
    } finally {
      setBatchBusy(false);
    }
  }

  async function deleteSelectedBooks() {
    if (!batchActive || !canDelete || !batchIds.length || batchBusy) return;
    const ids = batchIds;
    const scope = libraryScope;
    const doDeleteMany = async () => {
      if (batchLibrary.current !== scope) return;
      setBatchBusy(true);
      try {
        const batch = "batch-" + crypto.randomUUID();
        const failed: string[] = [];
        for (const id of ids) {
          if (batchLibrary.current !== scope) return;
          try { if (!await api.deleteBook(id,batch)) failed.push(id); }
          catch { failed.push(id); }
        }
        if (batchLibrary.current !== scope) return;
        if (activityAllowed && failed.length < ids.length) showUndo("已移入回收站 " + (ids.length - failed.length) + " 本");
        setBatchIds(failed);
        const removed = new Set(ids.filter(id => !failed.includes(id)));
        setNewRows(current => current ? { ...current, rows: current.rows.filter(row => !removed.has(row.id)) } : current);
        bump();
        if (failed.length) {
          say("删除成功 " + (ids.length-failed.length) + " 本，失败 " + failed.length + " 本，已保留选中");
        } else {
          say("已删除 " + ids.length + " 本");
        }
      } finally {
        setBatchBusy(false);
      }
    };
    if (!confirmBookDelete) {
      await doDeleteMany();
      return;
    }
    setAsk({
      text: "将选中的 " + ids.length + " 本书移入回收站？封面、书评和各账号阅读记录一并保留。",
      onOk: doDeleteMany
    });
  }

  const pickCtx = async (key: string) => {
    const b = ctx?.book;
    if (!b) return;
    if (key === "batchEdit") enterBatch();
    if (key === "open") pickBook(b.id);
    if (key === "copyName") {
      await copyText(b.title + (b.authors.length ? "\t" + b.authors.join("、") : ""));
      say("已复制书名和作者");
    }
    if (key === "copy") {
      const nb = await api.copyBook(b.id);
      if (nb) {
        bump();
        say("已复制成「" + nb.title + "」");
      }
    }
    if (key.startsWith("filter-")) {
      const rule = ctx?.filterRules?.[Number(key.slice(7))];
      if (rule) setTemp({ contextFilter: rule });
      return;
    }
    if (key === "del") {
      const doDeleteOne = async () => {
        try {
          if (!await api.deleteBook(b.id)) { say("书目已不在书库中"); return; }
        } catch (error) {
          say(error instanceof Error ? error.message : "删除失败");
          return;
        }
        setPicked((p) => p.filter((x) => x !== b.id));
        setNewRows((current) => current ? { ...current, rows: current.rows.filter((row) => row.id !== b.id) } : current);
        bump();
        say("已删除");
      };
      if (!confirmBookDelete) {
        await doDeleteOne();
        return;
      }
      setAsk({
        text: "将《" + b.title + "》移入回收站？封面、书评和各账号阅读记录一并保留。",
        onOk: doDeleteOne
      });
    }
  };

  const updateNewRow = (book: BookRow) => {
    setNewRows((current) => current?.rows.some((row) => row.id === book.id)
      ? { ...current, rows: current.rows.map((row) => row.id === book.id ? book : row) }
      : current);
  };

  const saveAndRefresh = () => {
    if (selected && pinned.some((row) => row.id === selected)) {
      void api.getBook(selected).then((entry) => { if (entry) updateNewRow(entry.book); }).catch(() => {});
    }
    bump();
  };

  const saveNewBook = async (draft: DraftBookInput) => {
    const result = await api.createDraftBook(draft);
    if (result.ok) {
      setNewDraft(null);
      bump();
      say("已新增书目");
    }
    return result;
  };

  const beginNewBook = async (insertRow = false) => {
    const draft = newBookDefaults(preset, temp.filter, effectiveAdv, fields, includeCategories, facets?.series);
    setPicked([]);
    setSerPanel(null);
    if (!insertRow) {
      setNewDraft(draft);
      return;
    }
    if (creatingBook.current) return;
    creatingBook.current = true;
    try {
      const result = await saveNewBook(draft);
      if (!result.ok || !result.book) {
        say(result.msg || "新增失败");
        return;
      }
      const book = result.book;
      setNewRows((current) => ({
        key: newRowsKey,
        rows: [book, ...(current?.key === newRowsKey ? current.rows : [])]
      }));
      keep.current.top = 0;
      scrollRef.current?.scrollTo({ top: 0 });
    } catch (error) {
      say(error instanceof Error ? error.message : "新增失败");
    } finally {
      creatingBook.current = false;
    }
  };

  const addBooks = async (input: NewBookInput) => {
    const result = await api.createBooks(input);
    if (!result.ok) return result;
    setBatchAdd(null);
    const added = result.ids?.length ?? 0;
    say(`已添加 ${added} 卷` + (result.skipped ? `，跳过 ${result.skipped} 卷已有书目` : ""));
    bump();
    return result;
  };

  /* 表格里就地改字段走这条，落库后统一刷新，滚动位置由 keep 还原 */
  const patchBook = async (id: string, p: BookPatch, expected?: BookRow): Promise<BookRow | null> => {
    if (nas && expected) return await bookDrafts.save(expected, p, true);
    try {
      const nb = await api.updateBook(id, p);
      if (!nb) { say("保存失败"); return null; }
      updateNewRow(nb);
      bump();
      return nb;
    } catch (error) { say(error instanceof Error ? error.message : "保存失败"); return null; }
  };

  const [finishMenu, setFinishMenu] = useState<{
    scope: string;
    book: BookRow;
    anchor: DOMRect;
    commit?: Parameters<RequestFinish>[2];
  }>();
  const requestFinish: RequestFinish = (book, anchor, commit) => {
    setFinishMenu({ scope: libraryScope, book, anchor, commit });
  };
  async function submitFinish(day: string, rating: number | null, review: boolean) {
    if (!finishMenu || finishMenu.scope !== libraryScope || !canRead) throw new Error("当前无法保存阅读记录");
    const { book, commit } = finishMenu;
    let records;
    if (commit) {
      records = await commit(day, rating);
    } else {
      const patch = { isRead: true, isReading: false, readDate: day, rating };
      const saved = nas ? await bookDrafts.save(book, patch) : await api.updateBook(book.id, patch);
      if (!saved) throw new Error("读毕未保存，请检查连接或书目冲突");
      if (!nas) { updateNewRow(saved); bump(); }
    }
    setFinishMenu(undefined);
    if (review) {
      if (!records) { say("已读毕，当前服务器需要升级才能创建书评"); return; }
      const entry = records.find(row => row.current && row.state === "completed" && row.end === day);
      if (!entry) { say("已读毕，阅读记录发生变化，请核对后再写书评"); return; }
      const reread = records.some(row => !row.current && row.state === "completed");
      await writeFinishedReview(book.id, entry.id, day, reread);
    }
  }

  async function batchEdit(items: {row?:BookRow; patch:BookPatch}[]) {
    const group = "batch-" + crypto.randomUUID();
    const errors: string[] = [];
    for (const {row,patch} of items) {
      try {
        if (row) {
          const saved = await api.updateBook(row.id,patch,row,group);
          if (!saved) throw new Error("书目已不可用");
          updateNewRow(saved);
        } else {
          const result = await api.createDraftBook(patch,group);
          if (!result.ok) throw new Error(result.msg || "新增失败");
        }
        errors.push("");
      } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
    }
    const count = errors.filter(message => !message).length;
    if (count) {
      bump();
      if (activityAllowed) showUndo("已更新 " + count + " 本");
    }
    return errors;
  }

  const readingUpdates = useRef(new Set<string>());
  async function changeReading(id: string, action: "wish" | "start" | "finish" | "unread" | "set-wish", anchor?: DOMRect) {
    if (!canRead || readingUpdates.current.has(id)) return false;
    readingUpdates.current.add(id);
    try {
      const book = (await api.getBook(id))?.book;
      if (!book) throw new Error("书目已不可用");
      if (action === "finish") {
        const position = anchor ?? new DOMRect(window.innerWidth / 2 - 150, window.innerHeight / 2 - 100);
        if (!atomicReading) {
          requestFinish(book, position);
          return true;
        }
        const history = await api.readingHistory(id);
        const current = history.find(row => row.current);
        const versions = history.map(({ id, revision }) => ({ id, revision }));
        requestFinish(book, position, async (day, rating) => {
          const result = await api.applyReadingEntries(id, versions, [
            ...(!current ? [{ kind: "start" as const, tempId: -1, day }] : []),
            { kind: "save", targetId: current?.id ?? -1, patch: {
              state: "completed", start: current?.start ?? "", end: day, rating, note: current?.note ?? ""
            } }
          ]);
          if (!result.ok) throw new Error(result.msg);
          bump();
          return result.value;
        });
        return true;
      }
      if (action === "start" && readingFeatures) {
        const result = await api.startReadingEntry(id, localReadingDay());
        if (!result.ok) throw new Error(result.msg);
        bump();
        return true;
      }
      const patch: BookPatch = action === "wish" || action === "set-wish"
        ? { wishDay: action === "wish" && book.wishDay != null ? null : localReadingDay() }
        : action === "start" ? { isReading: true, readStart: localReadingDay() }
        : { isRead: false, isReading: false, readDate: "", wishDay: null };
      const saved = nas ? await bookDrafts.save(book, patch) : await api.updateBook(id, patch);
      if (!saved) return false;
      if (!nas) { updateNewRow(saved); bump(); }
      return true;
    } catch (error) { say(error instanceof Error ? error.message : "阅读状态未保存"); return false; }
    finally { readingUpdates.current.delete(id); }
  }

  async function writeFinishedReview(bookId: string, entryId: number, day: string, reread: boolean,
    selectedFile?: { fileName: string; version: string }) {
    setReviewRetry(null);
    try {
      if (await saveReviewBeforeFinish.current?.() === false) throw new Error("当前书评尚未保存，请先处理草稿");
      const result = await api.prepareFinishedReview(bookId, entryId, day, reread, selectedFile);
      if (result.candidates?.length) {
        setReviewRetry({ scope: libraryScope, bookId, entryId, day, reread,
          reason: result.msg || "请选择书评", candidates: result.candidates });
        return;
      }
      if (!result.ok || !result.id) throw new Error(result.msg || "未能打开书评");
      const list = await api.reviews();
      if (!list.some(row => row.kind === "book" && row.bookId === bookId && row.id === result.id)) {
        throw new Error("未找到本次书评，请检查书评目录");
      }
      setReviews(list);
      setReviewQuery("");
      setReviewFocus("book:" + result.id);
      window.dispatchEvent(new CustomEvent("review-recent", {
        detail: { id: "book:" + result.id, title: result.fileName, action: reread ? "追加重读" : "编辑书评" }
      }));
      setEditFinishedReview(true);
      setReviewLaunch(n => n + 1);
      if (page === "read" && readSubTab === "writing") setPicked([]);
      openWriting({ reviewKey: "book:" + result.id, editReview: true });
    } catch (error) {
      setReviewRetry({ scope: libraryScope, bookId, entryId, day, reread,
        reason: error instanceof Error ? error.message : "书评写入失败" });
    }
  }

  /* 从系列弹层进书评库：没有总评就先建一篇空白的，再切过去 */
  const writeSeriesReview = async (s: SeriesInfo) => {
    const cur = await api.seriesReview(s.id);
    let id = cur?.id;
    if (!id) {
      const r = await api.createReview({ seriesId: s.id, name: s.label, grade: "normal", md: "" });
      if (!r.ok || !r.id) {
        say(r.msg || "新建系列书评失败");
        return;
      }
      id = r.id;
    }
    bump();
    setSerPanel(null);
    openWriting({ reviewKey: "series:" + id });
  };

  /* 从系列详情进「全部」，只保留该系列的临时条件 */
  const onlySeries = (s: SeriesInfo) => {
    setPage("library");
    setViewId(FIXED_VIEW_ID);
    setTemps((prev) => ({
      ...prev,
      [FIXED_VIEW_ID]: {
        q: "",
        qNow: "",
        filter: { ...EMPTY_FILTER, seriesId: s.id },
        adv: { ...EMPTY_ADV, fvals: [] },
        pausedAdv: []
      }
    }));
    setSerPanel(null);
    setPicked([]);
    setColOpen(false);
    setAdvOpen(false);
  };

  /* 视图配置整排保存。串行排队，连续操作不会拿旧数组覆盖新数组 */
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const persistViews = (
    op: (cur: LibraryView[]) => LibraryView[] | null,
    onSaved?: (saved: LibraryView[]) => void
  ): Promise<{ ok: boolean; msg?: string }> => {
    const task = saveChain.current.then(async () => {
      const next = op(viewsRef.current);
      if (!next) return { ok: true };
      const before = viewsRef.current.filter(v => !v.personal);
      const shared = next.filter(v => !v.personal);
      const own = next.filter(v => v.personal);
      const r = JSON.stringify(before) === JSON.stringify(shared) ? { ok: true, views: before } :
        await saveViews(shared, info?.libraryRoot || undefined);
      if (!r.ok) return { ok: false, msg: "msg" in r ? r.msg || "视图配置没有保存成功" : "视图配置没有保存成功" };
      personalViews.current = { ...personalViews.current, [libraryScope]: own };
      saveJson("personalCatalogViews", personalViews.current);
      const saved = putViews(r.views ?? shared);
      onSaved?.(saved);
      return { ok: true };
    });
    saveChain.current = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  };

  const saveView = async (v: LibraryView): Promise<string | null> => {
    const name = v.name.trim();
    if (!name) return "名称不能为空";
    const clean: LibraryView = { ...v, name, personal: v.personal || (!canManageLibrary && !viewsRef.current.some(item => item.id === v.id)) };
    const isNew = !viewsRef.current.some((x) => x.id === clean.id);
    const res = await persistViews((cur) => {
      if (cur.some((x) => x.id === clean.id)) return cur.map((x) => (x.id === clean.id ? clean : x));
      return [...cur, { ...clean, ord: cur.length }];
    });
    if (!res.ok) return res.msg || "保存失败";
    if (isNew) {
      /* 从书评或阅读页新建也要落到书库，并直接打开这个新标签 */
      setPage("library");
      setViewId(clean.id);
    }
    setSerPanel(null);
    setEditor(null);
    return null;
  };

  const confirmDeleteView = () => {
    const target = delView;
    setDelView(null);
    if (!target) return;
    /* 右邻下标在真正轮到这条队列任务时才算，避免连续操作时偏一位 */
    let removedAt = -1;
    void persistViews(
      (cur) => {
        removedAt = cur.findIndex((x) => x.id === target.id);
        if (removedAt < 0) return null;
        return cur.filter((x) => x.id !== target.id);
      },
      (saved) => {
        /* 保存成功后才改选中：优先右邻，右侧空了选左侧，都空回「全部」 */
        if (viewIdRef.current === target.id) {
          const nb = removedAt >= 0 ? saved[removedAt] || saved[removedAt - 1] : saved[0];
          setViewId(nb ? nb.id : FIXED_VIEW_ID);
        }
        setTemps((prev) => {
          if (!(target.id in prev)) return prev;
          const n = { ...prev };
          delete n[target.id];
          return n;
        });
      }
    ).then((r) => {
      if (!r.ok) say(r.msg || "删除视图没有保存成功");
    });
  };

  const moveView = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    void persistViews((cur) => {
      const from = cur.findIndex((x) => x.id === fromId);
      const to = cur.findIndex((x) => x.id === toId);
      if (from < 0 || to < 0) return null;
      const next = cur.slice();
      const [it] = next.splice(from, 1);
      let at = next.findIndex((x) => x.id === toId);
      if (at < 0) at = next.length;
      else if (from < to) at += 1;
      next.splice(at, 0, it);
      return next;
    }).then((r) => {
      if (!r.ok) say(r.msg || "调整视图顺序没有保存成功");
    });
  };

  const editCurrentView = () => {
    if (currentView.id === FIXED_VIEW_ID) return;
    setEditor({ view: currentView });
  };

  const activityAllowed = atomicReading;
  const activityRows = useRef(rows);
  activityRows.current = rows;
  const reviewRows = useRef(reviews);
  reviewRows.current = reviews;
  useEffect(() => {
    setActivityPanel(undefined);
    setUndoMessage("");
    if (!libraryScope) return;
    const location = () => ({view:viewIdRef.current, top:scrollRef.current?.scrollTop ?? 0});
    const opened = (event: Event) => {
      const book = (event as CustomEvent<BookRow>).detail;
      recent.add("browse",{kind:"book",id:book.id,title:book.title,detail:book.authors.join("、"),time:Date.now(),...location()});
    };
    const author = (event: Event) => {
      const name = (event as CustomEvent<string>).detail;
      recent.add("browse",{kind:"author",id:name,title:name,detail:"作品",time:Date.now()});
    };
    const review = (event: Event) => {
      const {id,title,action,position} = (event as CustomEvent).detail;
      const row = reviewRows.current.find(r => r.kind+":"+r.id === id);
      recent.add(action ? "edit" : "browse",{kind:"review",id,title:title || row?.title || "书评",
        detail:action || row?.author || "",time:Date.now(),position});
    };
    const offReview = api.onReviewSaveState((kind,id,result) => {
      if (!result.ok) return;
      const area = document.querySelector<HTMLElement>(".rv-src-ta, .rve, .rvm-body");
      review(new CustomEvent("review-recent",{detail:{id:kind+":"+id,action:"修改书评",position:area?.scrollTop}}));
    });
    const off = onBookWrite((id,action,title,batch) => {
      if (!batch && activityAllowed) showUndo(action);
      const prior = recent.list("browse").find(x => x.kind==="book" && x.id===id);
      const name = title || activityRows.current.find(row => row.id===id)?.title || prior?.title;
      if (name) recent.add("edit",{kind:"book",id,title:name,detail:action,time:Date.now(),...location()});
    });
    window.addEventListener("book-opened",opened);
    window.addEventListener("author-opened",author);
    window.addEventListener("review-recent",review);
    return () => {
      off(); offReview();
      window.clearTimeout(undoTimer.current);
      window.removeEventListener("book-opened",opened);
      window.removeEventListener("author-opened",author);
      window.removeEventListener("review-recent",review);
    };
  },[recent,activityAllowed]);
  useEffect(() => {
    if (serPanel) recent.add("browse",{kind:"series",id:String(serPanel.id),title:serPanel.label || serPanel.name,
      detail:serPanel.author || "", time:Date.now()});
  },[serPanel,recent]);

  async function openRecent(item: RecentItem) {
    if (item.kind === "review") {
      if (!reviews.some(r => r.kind+":"+r.id===item.id)) throw new Error("书评已不可用");
      if (item.position) reviewPosition.current = item;
      openWriting({ reviewKey: item.id });
    } else if (item.kind === "series") {
      const series = (await api.seriesList()).find(row => String(row.id)===item.id);
      if (!series) throw new Error("系列已不可用");
      setPage("library");
      setSerPanel(series);
    } else if (item.kind === "author") {
      const author = (await api.listAuthors()).find((entry) => entry.name === item.id);
      if (!author) throw new Error("作者已不可用");
      openAuthor(author.id);
    } else {
      if (!await api.getBook(item.id)) throw new Error("书目已删除或不可用");
      const view = views.find(v => v.id===item.view)?.id ?? FIXED_VIEW_ID;
      selectView(view);
      if (view!==viewId) restoreTop.current = item.top;
      else {
        keep.current.top = item.top || 0;
        if (scrollRef.current) scrollRef.current.scrollTop = keep.current.top;
      }
      setPicked([item.id]);
    }
    setActivityPanel(undefined);
  }
  function refreshActivity() {
    setNewRows(null);
    setBookSelection({picked:[],trail:[]});
    setUndoMessage("");
    bump();
    void reloadReviews();
  }
  const reviewPosition = useRef<RecentItem>();
  const replaying = useRef(false);
  async function replay(redo:boolean) {
    if (replaying.current || hasNasDrafts()) return;
    replaying.current = true;
    try {
      const action = await api.replay(redo);
      refreshActivity();
      say((redo ? "已重做" : "已撤销") + action);
    } catch (error) { say(error instanceof Error ? error.message : String(error)); }
    finally { replaying.current = false; }
  }
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (!activityAllowed || !e.ctrlKey || e.altKey || e.isComposing || e.defaultPrevented || e.repeat ||
          !["z","y"].includes(e.key.toLowerCase()) || page !== "library" || hasNasDrafts() ||
          document.querySelector("dialog[open], .mask.on:not(.drawer-mask), .drawer.on, .series-completion") ||
          (e.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable=true]")) return;
      e.preventDefault();
      void replay(e.key.toLowerCase()==="y" || e.shiftKey);
    }
    window.addEventListener("keydown",keyboard);
    return () => window.removeEventListener("keydown",keyboard);
  });
  const syncBusy = nasStatus === "syncing";

  const moreItems: CtxItem[] = [
    ...(page === "library" ? [{ key: "moreOperations", label: "更多操作", children: [
      { key: "batchEdit", label: "批量编辑", disabled: batchActive || batchBusy || unit !== "book" || (!canAdd && !canDelete) },
      ...(quickFacetsSupported ? [
        { key: "captureView", label: "保存为视图" },
        { key: "switchLayout", label: layout === "shelf" ? "切换为表格" : "切换为书柜" }
      ] : [])
    ] }] : []),
    {key:"recent",label:"最近访问…"},
    ...(activityAllowed && (!nas || nasWritable) ? [{key:"history",label:"操作历史…"},
      ...(canManageLibrary ? [{key:"trash",label:"回收站…"}] : [])] : []),
    ...(page === "library" && canAdd ? [{ key: "batchAdd", label: "批量补全系列…" }] : []),
    ...(canMaintain ? [{ key: "covers", label: "批量匹配封面…" }] : []),
    ...(canManageLibrary ? [{ key: "cats", label: "分类管理…" }, { key: "fields", label: "字段管理…" }] : []),
    ...(nas ? nasAccount?.admin ? [{ key: "backupMenu", label: "备份与迁移", children: [
      { key: "backup", label: "立即备份…" },
      { key: "restore", label: "从备份恢复或导入数据库…" },
      { key: "copyLib", label: "导出完整书库…" },
      { key: "copyInstallation", label: "导出书库与配置…" }
    ] }] : [] : [{ key: "switch", label: "切换书库…" }, {
      key: "backupMenu",
      label: "备份与迁移",
      children: [
        { key: "backup", label: "立即备份…" },
        { key: "restore", label: "从备份恢复…" },
        { key: "backupDir", label: "打开备份目录" },
        { key: "copyLib", label: "导出完整书库…", sep: true }
      ]
    },
    {
      key: "dirMenu",
      label: "目录与路径",
      children: [
        { key: "revealLib", label: "打开书库目录" },
        { key: "revealRv", label: "打开书评目录" },
        { key: "dbPath", label: "复制书库路径", sep: true }
      ]
    }]),
    { key: "s2", label: "", sep: true },
    { key: "theme", label: theme === "dark" ? "切换至浅色模式" : "切换至深色模式", shortcut: "Ctrl+Shift+L" },
    { key: "settings", label: "设置…", shortcut: "Ctrl+," }
  ];

  async function leaveAccount(switchAccount: boolean) {
    if (syncBusy) return;
    if (hasNasDrafts() && !window.confirm("当前窗口还有未保存的修改。确定离开并丢弃草稿？")) return;
    try {
      const result = canMaintain ? await api.flushReviews() : { ok: true, msg: "" };
      if (!result.ok) { say(result.msg || "书评还没保存好，请先保存再继续"); return; }
    } catch {
      if (nasStatus !== "offline" || !window.confirm("NAS 已断开，未发送的书评可能还留在编辑窗口。确定继续切换？")) {
        say("暂时无法保存 NAS 书评，请恢复连接后再试");
        return;
      }
    }
    try {
      if (switchAccount) onConnectNas();
      else await onExitNas();
    } catch { say("无法退出账号，请稍后重试"); }
  }

  const pickMore = async (k: string) => {
    if (k === "batchEdit") { enterBatch(); return; }
    if (k === "captureView") { captureView(); return; }
    if (k === "switchLayout") { switchCatalogLayout(layout === "shelf" ? "table" : "shelf"); return; }
    if (k==="history" || k==="recent" || k==="trash") {
      afterDetailSave(() => setActivityPanel(k));
      return;
    }
    if (k === "revealLib") await api.revealLibrary();
    if (k === "revealRv") await api.openReviewDir();
    if (k === "backup") {
      const r = await api.backupDb();
      if (r?.ok) say("已备份到 " + (r.file || ""));
      else if (r) say(r.msg || "备份未完成");
    }
    if (k === "backupDir") await api.openBackupDir();
    if (k === "restore") {
      const r = await api.restoreDb();
      if (r && !r.ok) say(r.msg || "已取消");
    }
    if (k === "covers") setCbatch(true);
    if (k === "batchAdd") setBatchAdd({ mode: "series" });
    if (k === "fields") setFadmin(true);
    if (k === "cats") setCadmin(true);
    if (k === "settings") setSettingsOpen(true);
    if (k === "theme") setTheme((t) => (t === "dark" ? "light" : "dark"));
    if (k === "copyLib" || k === "copyInstallation") {
      const r = await api.copyLibraryTo(k === "copyInstallation");
      if (r?.ok) say("已导出至 " + (r.dir || "") + "（" + (r.files || 0) + " 个文件）");
      else if (r) say(r.msg || "导出未完成");
    }
    if (k === "switch") {
      const r = await api.chooseLibrary();
      if (r?.ok) window.location.reload();
      else if (r) say(r.msg || "已取消");
    }
    if (k === "auto" || k === "push" || k === "pull") {
      try {
        const result = await window.nasApi.sync(k);
        say(result.ok ? result.value.message : result.message);
        if (result.ok && result.value.changedNas) {
          bump();
          void loadViews().then((views) => putViews(views.views)).catch(() => undefined);
        }
      } catch { say("同步未完成，请重试"); }
    }
    if (k === "dbPath") {
      await copyText(dinfo?.dir || info?.libraryRoot || "");
      say("已复制书库路径");
    }
  };

  const readLabel = (r: string) => READING_FACETS[r as keyof typeof READING_FACETS] || "";

  type Chip = {
    key: string;
    label: string;
    clear: () => void;
    preset?: boolean;
    category?: string;
    advanced?: boolean;
    paused?: boolean;
    togglePause?: () => void;
    quick?: CatalogFacetRule;
  };
  const chips: Chip[] = [];
  const preset = currentView.filter;
  for (const kw of preset.keywords)
    chips.push({ key: "p-kw-" + kw, label: "预设关键词 " + kw, preset: true, clear: editCurrentView });
  for (const c of preset.categories) chips.push({ key: "p-cat-" + c, label: "预设分类 " + c, preset: true, clear: editCurrentView });
  if (preset.read !== "all") chips.push({ key: "p-read", label: "预设 " + readLabel(preset.read), preset: true, clear: editCurrentView });

  for (const rule of preset.quickFacets || []) chips.push({ key: "preset-" + catalogFacetKey(rule),
    label: "预设 " + (rule.excluded ? "排除 " : "") + quickFacetLabel(rule, facets), preset: true, clear: editCurrentView });
  for (const rule of temp.quickFacets || []) chips.push({ key: "quick-" + catalogFacetKey(rule),
    label: (rule.excluded ? "排除 " : "") + quickFacetLabel(rule, facets), quick: rule,
    clear: () => setTemp({ quickFacets: applyFacetAction(temp.quickFacets || [], rule, "remove") }) });

  if (!preset.media && temp.filter.media)
    chips.push({ key: "media", label: "媒介 " + temp.filter.media, clear: () => patch({ media: "" }) });
  if (temp.filter.read !== "all")
    chips.push({ key: "read", label: readLabel(temp.filter.read), clear: () => patch({ read: "all" }) });
  if (temp.filter.noCover !== null)
    chips.push({ key: "cover", label: temp.filter.noCover ? "无封面" : "有封面", clear: () => patch({ noCover: null }) });
  for (const c of temp.filter.categories) chips.push({
    key: "cat-" + c,
    label: c,
    category: c,
    clear: () => patch({ categories: temp.filter.categories.filter((x) => x !== c) })
  });
  for (const s of temp.filter.states)
    chips.push({ key: "st-" + s, label: "拥有 " + s, clear: () => patch({ states: temp.filter.states.filter((x) => x !== s) }) });
  for (const d of temp.filter.decades)
    chips.push({ key: "dec-" + d, label: d + " 年代", clear: () => patch({ decades: temp.filter.decades.filter((x) => x !== d) }) });
  if (temp.filter.seriesId) {
    const s = facets?.series.find((x) => x.id === temp.filter.seriesId) || seriesRows.find((x) => x.id === temp.filter.seriesId);
    chips.push({ key: "series", label: "系列 " + (s?.name || ""), clear: () => patch({ seriesId: null }) });
  }
  const advancedChipStart = chips.length;
  if (temp.adv.ratingMin != null)
    chips.push({ key: "rmin", label: "评分 ≥ " + temp.adv.ratingMin, advanced: true, paused: temp.pausedAdv.includes("rmin"), togglePause: () => toggleAdvPausedKey("rmin"), clear: () => setAdv({ ...temp.adv, ratingMin: null }) });
  if (temp.adv.ratingMax != null)
    chips.push({ key: "rmax", label: "评分 ≤ " + temp.adv.ratingMax, advanced: true, paused: temp.pausedAdv.includes("rmax"), togglePause: () => toggleAdvPausedKey("rmax"), clear: () => setAdv({ ...temp.adv, ratingMax: null }) });
  if (temp.adv.yearFrom != null)
    chips.push({ key: "yfrom", label: "出版 ≥ " + temp.adv.yearFrom, advanced: true, paused: temp.pausedAdv.includes("yfrom"), togglePause: () => toggleAdvPausedKey("yfrom"), clear: () => setAdv({ ...temp.adv, yearFrom: null }) });
  if (temp.adv.yearTo != null)
    chips.push({ key: "yto", label: "出版 ≤ " + temp.adv.yearTo, advanced: true, paused: temp.pausedAdv.includes("yto"), togglePause: () => toggleAdvPausedKey("yto"), clear: () => setAdv({ ...temp.adv, yearTo: null }) });
  if (temp.adv.hasReview !== null)
    chips.push({ key: "hasrv", label: temp.adv.hasReview ? "有书评" : "没书评", advanced: true, paused: temp.pausedAdv.includes("hasrv"), togglePause: () => toggleAdvPausedKey("hasrv"), clear: () => setAdv({ ...temp.adv, hasReview: null }) });
  if (temp.adv.note.trim())
    chips.push({ key: "note", label: "备注含 " + temp.adv.note.trim(), advanced: true, paused: temp.pausedAdv.includes("note"), togglePause: () => toggleAdvPausedKey("note"), clear: () => setAdv({ ...temp.adv, note: "" }) });
  for (const fv of temp.adv.fvals || []) {
    const fd = fields.find((f) => f.key === fv.key);
    const chipKey = "fv-" + fv.key;
    chips.push({
      key: chipKey,
      label: (fd ? fd.label : fv.key) + " " + (fv.op === "between" ? (fv.a || "") + " 到 " + (fv.b || "") : fv.a || ""),
      advanced: true,
      paused: temp.pausedAdv.includes(chipKey),
      togglePause: () => toggleAdvPausedKey(chipKey),
      clear: () => setAdv({ ...temp.adv, fvals: (temp.adv.fvals || []).filter((x) => x.key !== fv.key) })
    });
  }

  for (const [index, rule] of (temp.adv.group?.rules || []).entries()) {
    if (!isActiveBookRule(rule)) continue;
    chips.push({
      key: "rule-" + index,
      label: [fields.find((f) => f.key === rule.key)?.label || "出版年", FILTER_OPS[rule.op], rule.value].filter(Boolean).join(" "),
      advanced: true,
      paused: !!rule.paused,
      togglePause: () => toggleRulePaused(index),
      clear: () => {
        const group = temp.adv.group;
        if (group) setAdv({ ...temp.adv, group: { ...group, rules: group.rules.filter((_, i) => i !== index) } });
      }
    });
  }
  if (temp.contextFilter) {
    const rule = temp.contextFilter;
    chips.push({
      key: "context-filter",
      label: [filterableFields.find((f) => f.key === rule.key)?.label || rule.key, FILTER_OPS[rule.op], rule.value].join(" "),
      advanced: true,
      paused: !!rule.paused,
      togglePause: () => setTemp({ contextFilter: { ...rule, paused: !rule.paused } }),
      clear: () => setTemp({ contextFilter: undefined })
    });
  }
  const advCount =
    [temp.adv.ratingMin, temp.adv.ratingMax, temp.adv.yearFrom, temp.adv.yearTo].filter((x) => x != null).length +
    (temp.adv.hasReview === null ? 0 : 1) +
    (temp.adv.note.trim() ? 1 : 0) +
    (temp.adv.fvals || []).length +
    (temp.adv.group?.rules || []).filter(isActiveBookRule).length;

  const tempDirty =
    temp.filter.media !== "" ||
    temp.filter.read !== "all" ||
    temp.filter.noCover !== null ||
    temp.filter.categories.length > 0 ||
    temp.filter.states.length > 0 ||
    temp.filter.decades.length > 0 ||
    temp.filter.seriesId !== null ||
    advCount > 0 || !!temp.contextFilter || !!temp.quickFacets?.length || !!temp.q;

  /* 系列在内存里按册数、名字、均分或最近改动排 */
  const shownSeries = useMemo(() => {
    if (!seriesRowsKey.startsWith(resultScope)) return [];
    const cmp: Record<SerSort, (a: SeriesInfo, b: SeriesInfo) => number> = {
      n: (a, b) => a.n - b.n,
      name: (a, b) => a.label.localeCompare(b.label, "zh"),
      original: (a, b) => String(a.original && a.original !== a.label ? a.original : "").localeCompare(String(b.original && b.original !== b.label ? b.original : ""), "zh"),
      read: (a, b) => a.read - b.read,
      rating: (a, b) => (a.avg ?? -1) - (b.avg ?? -1),
      updated: (a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt))
    };
    if (!serSorts.length) return seriesRows;
    return seriesRows.slice().sort((a, b) => {
      for (const { key, dir } of serSorts) {
        if (!Object.hasOwn(cmp, key)) continue;
        if (key === "rating" && (a.avg == null) !== (b.avg == null)) return a.avg == null ? 1 : -1;
        if (key === "original") {
          const ao = a.original && a.original !== a.label ? a.original : "";
          const bo = b.original && b.original !== b.label ? b.original : "";
          if (!ao !== !bo) return ao ? -1 : 1;
        }
        const compared = cmp[key as SerSort](a, b);
        if (compared) return compared * dir;
      }
      return a.label.localeCompare(b.label, "zh");
    });
  }, [seriesRows, seriesRowsKey, resultScope, serSorts]);
  const showingPreviousResults = page === "library" && (unit === "series"
    ? !seriesCurrent && shownSeries.length > 0 : !booksCurrent && tableRows.length > 0);
  useLayoutEffect(() => {
    const results = scrollRef.current;
    if (!results || page !== "library") return;
    results.inert = showingPreviousResults;
    return () => { results.inert = false; };
  }, [showingPreviousResults, page, unit, layout, info?.hasLibrary]);

  const resultsStatus = showingPreviousResults
    ? browseError || "正在更新书库结果…"
    : browseError && (unit === "series" ? shownSeries.length > 0 : shownRows.length > 0) ? browseError : "";
  const catalogStatus = resultsStatus ? <div className="catalog-results-status" role="status"><span>{resultsStatus}</span></div> : null;

  useEffect(() => {
    const displayed = page !== "library" || (unit === "series" ? seriesRowsKey === seriesKey : rowsKey === bookKey);
    if (skinsLoaded && (infoError || (info && (!info.hasLibrary || displayed)))) onStartupReady();
  }, [skinsLoaded, info, infoError, page, unit, rowsKey, bookKey, seriesRowsKey, seriesKey, onStartupReady]);

  /* 还没选书库就先把整页换成选择页，主界面一律不铺 */
  if (!info?.hasLibrary) {
    return (
      <div className="app">
        <div className="window-titlebar-placeholder" aria-hidden="true" />
        {info || infoError ? (
          <LibraryGate
            initialMessage={startupError || infoError}
            onOpened={() => window.location.reload()}
            onConnectNas={onConnectNas}
          />
        ) : null}
      </div>
    );
  }

  const sidebar = quickFacetsSupported ? <QuickSidebar facets={facets ?? null} pending={!facetsCurrent && nasStatus !== "offline"} rules={temp.quickFacets || []}
    joins={temp.quickFacetJoins}
    onToggleJoin={(kind) => {
      const next: CatalogFacetJoins = { ...(temp.quickFacetJoins || {}) };
      if (next[kind] === "and") delete next[kind];
      else next[kind] = "and";
      setTemp({ quickFacetJoins: Object.keys(next).length ? next : undefined });
    }}
    unit={unit}
    scope={libraryScope} view={viewId} onChange={quickFacets => setTemp({ quickFacets })}
    onManageCats={canManageLibrary ? () => setCadmin(true) : undefined} /> : (
    <Sidebar
      facets={facets ?? null}
      filter={temp.filter}
      presetMedia={viewMedia}
      unit={unit}
      onChange={patch}
      onManageCats={canManageLibrary ? () => setCadmin(true) : undefined}
      onCategoryChanged={bump}
    />
  );

  const currentSorts = unit === "series" ? serSorts : sorts;
  const captureView = () => {
    const mergedJoins: CatalogFacetJoins = { ...(currentView.filter.quickFacetJoins || {}), ...(temp.quickFacetJoins || {}) };
    setEditor({ presetKeywords: currentView.filter.keywords, view: {
      id: crypto.randomUUID(), name: "", unit, layout, ord: views.length, personal: true,
      display: { sorts: currentSorts, hidden },
      filter: {
        ...currentView.filter,
        keywords: [...currentView.filter.keywords, ...temp.qNow.split(/\s+/).filter(Boolean)],
        categories: [...currentView.filter.categories, ...includeCategories],
        quickFacets: [...(currentView.filter.quickFacets || []), ...(temp.quickFacets || [])],
        ...(Object.keys(mergedJoins).length ? { quickFacetJoins: mergedJoins } : {}),
        excludeCategories: [...(currentView.filter.excludeCategories || []), ...excludeCategories],
        advanced: advCount ? effectiveAdv : currentView.filter.advanced
      }
    } });
  };
  const availableSorts = unit === "series" ? SERIES_SORTS : sortables;
  const changeSorts = (next: SortSpec[]) => {
    setNewRows(null);
    if (unit === "series") setSerSorts(next);
    else setSorts(next);
  };
  const toggleHeaderSort = (key: string) => {
    const dirOf = unit === "series" ? seriesSortDirection : defaultBookSortDir;
    const cur = currentSorts;
    const normalized = unit === "series" ? key : sortKeyForColumn(key);
    const idx = cur.findIndex((s) => (unit === "series" ? s.key : sortKeyForColumn(s.key)) === normalized);
    if (idx === 0) {
      changeSorts([{ key: normalized, dir: cur[0].dir === 1 ? -1 : 1 }, ...cur.slice(1)]);
    } else if (idx > 0) {
      changeSorts([{ key: normalized, dir: cur[idx].dir }, ...cur.filter((_, i) => i !== idx)]);
    } else {
      changeSorts([{ key: normalized, dir: dirOf(normalized) }, ...cur]);
    }
  };
  const renderChip = (chip: Chip) => {
    if (chip.quick) {
      const rule = chip.quick;
      const openMenu = (e: React.MouseEvent) => { e.preventDefault(); setQuickMenu({ x: e.clientX, y: e.clientY, rule }); };
      return <button type="button" className={"chip on" + (rule.paused ? " paused" : "")} key={chip.key} title="点击或右键管理条件"
        onClick={openMenu} onContextMenu={openMenu} onAuxClick={e => {
          if (e.button !== 1) return;
          e.preventDefault();
          setTemp({ quickFacets: applyFacetAction(temp.quickFacets || [], rule, rule.excluded ? "include" : "exclude") });
        }}>{rule.paused ? "已暂停 · " : ""}{chip.label}</button>;
    }
    const name = chip.category;
    if (name !== undefined) {
      const paused = temp.filter.pausedCategories.includes(name);
      const reversed = temp.filter.excludedCategories.includes(name);
      const toggle = (key: "pausedCategories" | "excludedCategories") => {
        const values = temp.filter[key];
        patch({ [key]: values.includes(name) ? values.filter((category) => category !== name) : [...values, name] });
      };
      return (
        <button
          key={chip.key} type="button"
          className={"chip category-chip" + (paused ? " paused" : " on") + (reversed ? " excluded" : "")}
          aria-pressed={!paused}
          title="左键暂停或恢复，右键删除，中键切换包含或排除"
          onClick={() => toggle("pausedCategories")}
          onContextMenu={(event) => { event.preventDefault(); chip.clear(); }}
          onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
          onAuxClick={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            toggle("excludedCategories");
          }}
        >
          {reversed ? "排除 " : ""}{name}
        </button>
      );
    }
    if (chip.advanced) {
      return (
        <button
          key={chip.key}
          type="button"
          className={"chip adv-chip" + (chip.paused ? " paused" : " on")}
          aria-pressed={!chip.paused}
          title="左键显示/隐藏，右键删除"
          onClick={() => chip.togglePause?.()}
          onContextMenu={(event) => {
            event.preventDefault();
            chip.clear();
          }}
        >
          {chip.label}
        </button>
      );
    }
    return (
      <span key={chip.key} className={"chip on" + (chip.preset ? " preset" : "")} onClick={chip.clear}
        title={chip.preset ? "点一下编辑视图的预设" : "点掉这个条件"}>
        {chip.preset ? chip.label : chip.label + " ×"}
      </span>
    );
  };

  const pillActiveCount = advCount + (tempDirty ? 1 : 0) + (currentSorts.length > 1 ? 1 : 0);
  const pillExpanded = pillPinned || advOpen || colOpen;

  const toolbar = (
    <div className="toolbar">
      <span>{unit === "series" ? "共 " + shownSeries.length + " 个系列" : "共 " + shownTotal + " 本"}</span>
      {batchActive ? <span aria-live="polite">已选 {batchIds.length} 本</span> : unit === "book" && picked.length > 1 ? (
        <span className="chip on" onClick={() => setPicked([])} title="取消多选">已选 {picked.length} 本 ×</span>
      ) : null}
      <div className="toolbar-conditions">
        <SortChips sorts={currentSorts} onChange={changeSorts} sortables={availableSorts} />
        {currentSorts.length > 0 && chips.length > advancedChipStart ? <span className="toolbar-divider" role="separator" aria-orientation="vertical" /> : null}
        {chips.length > advancedChipStart ? <div className="chips advanced-chips">{chips.slice(advancedChipStart).map(renderChip)}</div> : null}
        {advancedChipStart ? <div className="chips">{chips.slice(0, advancedChipStart).map(renderChip)}</div> : null}
      </div>
      {(unit === "series" ? seriesLoading : loading) ? <span>读取中…</span> : null}
      <div className="toolbar-actions">
        <div className={"pill-island-4c" + (!canAdd ? " no-cta" : "")}>
          <div className={"pill-tools" + (pillExpanded ? " expanded" : "")}>
            <div className="pill-drawer">
              <SortAdd
                iconOnly
                sorts={currentSorts}
                onChange={changeSorts}
                sortables={availableSorts}
                defaultDir={unit === "series" ? seriesSortDirection : undefined}
              />
              <button
                type="button"
                className={"pill-icon-btn" + (advCount || tempDirty ? " active" : "") + (advOpen ? " open" : "")}
                aria-label="筛选"
                aria-expanded={advOpen}
                data-tip={advCount ? `筛选 · ${advCount}` : tempDirty ? "筛选 · 已启用" : "筛选"}
                onClick={(e) => {
                  anchor(e);
                  setColOpen(false);
                  setAdvOpen(!advOpen);
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                </svg>
                {advCount || tempDirty ? <span className="pill-dot" aria-hidden="true" /> : null}
              </button>
              {layout === "table" && unit === "book" ? (
                <button
                  type="button"
                  className={"pill-icon-btn" + (colOpen ? " open active" : "")}
                  aria-label="隐藏列"
                  aria-expanded={colOpen}
                  data-tip="隐藏列"
                  onClick={(e) => {
                    anchor(e);
                    setAdvOpen(false);
                    setColOpen(!colOpen);
                  }}
                >
                  <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="M9 4v16M15 4v16" />
                  </svg>
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className={"pill-trigger" + (pillExpanded ? " active" : "")}
              aria-label="工具栏控制"
              aria-pressed={pillPinned}
              data-tip={pillPinned ? "收起工具" : "排序 · 筛选 · 隐藏列"}
              onClick={() => {
                setPillPinned((v) => {
                  if (v) { setAdvOpen(false); setColOpen(false); }
                  return !v;
                });
              }}
            >
              <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" />
                <circle cx="9" cy="6" r="2" fill="var(--bg2)" />
                <circle cx="15" cy="12" r="2" fill="var(--bg2)" />
                <circle cx="10" cy="18" r="2" fill="var(--bg2)" />
              </svg>
              {pillActiveCount ? <span className="pill-badge">{pillActiveCount}</span> : null}
            </button>
          </div>
          {canAdd ? (
            <div className="pill-cta-wrap" ref={ctaMenuRef}>
              <button
                type="button"
                className="pill-cta-plus"
                aria-label="新增书目"
                data-tip="新增书目"
                disabled={!fields.length}
                onClick={() => {
                  setCtaMenuOpen(false);
                  void beginNewBook();
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
              </button>
              <button
                type="button"
                className="pill-cta-caret"
                aria-label="更多新增"
                aria-expanded={ctaMenuOpen}
                onClick={() => setCtaMenuOpen((v) => !v)}
              >
                ▾
              </button>
              {ctaMenuOpen ? (
                <div className="pill-cta-pop" role="menu">
                  {layout === "table" ? (
                    <button
                      type="button"
                      className="pill-cta-item"
                      role="menuitem"
                      disabled={!fields.length}
                      onClick={() => {
                        setCtaMenuOpen(false);
                        void beginNewBook(true);
                      }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <path d="M4 7h16M4 13h9M16 14v6M13 17h6" />
                      </svg>
                      <span>新增行</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="pill-cta-item"
                    role="menuitem"
                    onClick={() => {
                      setCtaMenuOpen(false);
                      setBatchAdd({ mode: "single" });
                    }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8Z" />
                    </svg>
                    <span>AI 录入</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );

  return (
    <div className="app">
      <ViewTabs
        views={views}
        currentId={viewId}
        active={page === "library"}
        onSelect={selectView}
        onAdd={() => setEditor({ view: null })}
        onMenu={(e, v) => { if (canManageLibrary || v.personal) setVctx({ x: e.clientX, y: e.clientY, view: v }); }}
        onDelete={(v) => { if (canManageLibrary || v.personal) setDelView(v); }}
        onMove={(from, to) => { if (canManageLibrary) moveView(from, to); }}
        addDisabled={!viewsLoaded || !canManageLibrary}
      />
      <header className="topbar topbar-centered">
        <div className="topbar-left">
          {page === "library" ? (
            <BookSearchInput
              key="book-search"
              ref={searchRef}
              label={unit === "series" ? "搜索系列" : "搜索藏书"}
              value={temp.q}
              onChange={(q) => setTemp({ q })}
              onClear={clearSearch}
              suggest={(field, prefix, remaining) => api.suggestBookField(
                { ...(unit === "series" ? buildSeriesQuery() : buildBookQuery(0, PAGE)), q: remaining },
                field,
                prefix,
                unit === "series"
              )}
              placeholder={unit === "series" ? "搜系列名、原名（@ 选字段）" : "搜书名、作者、原名（@ 选字段）"}
            />
          ) : null}
        </div>
        <div className="topbar-center">
          <div className="seg">
            <button className={page === "home" ? "on" : ""} onClick={() => setPage("home")}>
              首页
            </button>
            <button className={page === "library" ? "on" : ""} onClick={() => {
              if (page !== "library") setPicked([]);
              setPage("library");
            }}>
              书库
            </button>
            <button className={page === "author" ? "on" : ""} onClick={openAuthorIndex}>
              作者
            </button>
            <button className={page === "read" ? "on" : ""} onClick={() => setPage("read")}>
              阅读记录
            </button>
          </div>
        </div>
        <div className="topbar-right">
          <div className="top-pill-c2">
            <NasSyncIndicator
              nas={nas}
              status={nasStatus}
              activity={nasActivity}
              account={nasAccount}
              drafts={bookDrafts.items}
              busyCount={bookDrafts.busyCount}
              manualSyncing={manualSyncing}
              onSync={async () => {
                if (manualSyncing) return;
                setManualSyncing(true);
                try {
                  await detailFlush.current?.(true);
                  await bookDrafts.retryAll();
                  await window.nasApi.refresh();
                } finally {
                  setManualSyncing(false);
                }
              }}
              onOpenDraft={bookDrafts.openDraft}
              connect={() => { void leaveAccount(true); }}
              exit={() => { void leaveAccount(false); }}
            />
            <button
              type="button"
              className="mini top-pill-theme-btn"
              title={theme === "dark" ? "切换至浅色模式（Ctrl+Shift+L）" : "切换至深色模式（Ctrl+Shift+L）"}
              aria-label={theme === "dark" ? "切换至浅色模式" : "切换至深色模式"}
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                </svg>
              ) : (
                <svg width="13.5" height="13.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
                </svg>
              )}
            </button>
            <NasAccount account={nasAccount} items={moreItems} clientVersion={info.version}
              onPick={(key) => { void pickMore(key); }} />
          </div>
        </div>
      </header>
      {bookDrafts.render}

      <div className="body" onMouseDownCapture={(e) => {
        if (page !== "library" || !e.shiftKey || e.button !== 0 || !(e.target instanceof Element)) return;
        if (e.target.closest("input, textarea, select, [contenteditable=true]")) return;
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
      }}>
        {page === "home" ? (
          <ReadingHome
            key={"home:" + libraryScope}
            scope={libraryScope}
            ver={tick}
            nas={nas}
            nasStatus={nasStatus}
            nasConfirmedAt={nasActivity.confirmedAt}
            canRead={canRead}
            canAdd={canAdd}
            onPickBook={(id) => pickBook(id)}
            onOpenStatsMonth={(month) => {
              setStatsPresetMonth(month);
              setReadSubTab("stats");
              setPage("read");
            }}
            onOpenCatalogAdded={() => {
              setPage("library");
              setViewId(FIXED_VIEW_ID);
              setSorts([{ key: "createdAt", dir: -1 }]);
            }}
            onOpenNext={() => setSharedExtras("next")}
            onAddBook={() => {
              setPage("library");
              void beginNewBook(false);
            }}
            onConnectNas={() => { void leaveAccount(true); }}
            onSaved={bump}
            onSay={say}
          />
        ) : page === "read" ? (
          <ReadingWorkspace
            key={"read:" + libraryScope}
            subTab={readSubTab}
            onSubTab={(next) => {
              if (nas && readSubTab === "writing" && next !== "writing" && hasNasDrafts() &&
                  !window.confirm("当前窗口还有未保存的草稿。确定离开笔记与书评？")) return;
              setReadSubTab(next);
            }}
            ver={tick}
            nas={nas}
            detailOpen={!!selected}
            readingFeatures={readingFeatures}
            canRecordReading={canRead}
            canMaintain={canMaintain}
            canManageLibrary={canManageLibrary}
            reviews={reviews}
            reviewQuery={reviewQuery}
            statsPresetMonth={statsPresetMonth}
            onStatsPresetConsumed={() => setStatsPresetMonth(null)}
            writingLaunch={writingLaunch}
            onWritingLaunchConsumed={() => setWritingLaunch(null)}
            onBack={writingReturn ? () => {
              if (!canLeavePage(writingReturn.page)) return;
              const target = writingReturn;
              afterDetailSave(() => {
                setWritingReturn(null);
                if (target.page === "author") setAuthorId(target.authorId);
                setReviewFromAuthor(null);
                setBookSelection({ picked: [], trail: [] });
                setPageState(target.page);
              }, true);
            } : reviewFromAuthor !== null ? () => {
              if (!canLeavePage("author")) return;
              afterDetailSave(() => {
                setAuthorId(reviewFromAuthor);
                setReviewFromAuthor(null);
                setBookSelection({ picked: [], trail: [] });
                setPageState("author");
              }, true);
            } : undefined}
            backLabel={writingReturn?.label || "← 作者页"}
            saveBeforeFinish={saveReviewBeforeFinish}
            restorePosition={reviewPosition}
            dirInfo={dirInfo}
            onRefreshDir={() => api.reviewDirInfo().then(setDirInfo)}
            onPickBook={(id) => pickBook(id)}
            onGotoBook={(id) => {
              setPage("library");
              setViewId(FIXED_VIEW_ID);
              pickBook(id);
            }}
            onChanged={bump}
            onSay={say}
            onOpenExtras={(kind) => setSharedExtras(kind)}
            viewPrefsGen={viewPrefsGen}
          />
        ) : null}
        <AuthorPage key={"author:" + libraryScope} id={authorId} active={page === "author"} revision={tick}
          canMaintain={canMaintain} canWrite={!nas || nasWritable} scrollRef={authorScroll}
          onOpen={openAuthor} onBack={backFromAuthor} onBook={(id) => pickBook(id)}
          onSeries={(id) => {
            const root = authorScope.current;
            void api.seriesList().then((rows) => {
              if (root !== authorScope.current) return;
              const series = rows.find((item) => item.id === id);
              if (series) setSerPanel(series);
              else say("系列已不可用");
            }, (error: Error) => say(error.message || "无法读取系列"));
          }}
          onReview={openAuthorReview} onChanged={bump} onMerge={setAuthorId} />
        <div className="catalog-page" hidden={page !== "library"}>
        {unit === "series" ? (
          <>
            {sidebar}
            <div className="main">
              {toolbar}
              {catalogStatus}

              {advOpen ? (
                <AdvPanel adv={temp.adv} fields={fields} categories={cats.map((c) => c.name)} onChange={setAdv}
                  onClearAll={clearFilters} hasActiveFilters={tempDirty} onClose={() => setAdvOpen(false)} pos={panelPos} />
              ) : null}

              <div className={"scroll" + (tableZoomOn ? " table-zoom" : "")} ref={scrollRef}>
                {!shownSeries.length && (seriesLoading || browseError) ? (
                  <div className="empty">{browseError || "读取中…"}</div>
                ) : layout === "table" ? (
                  <>
                    {pinned.length ? (
                      <section className="new-series-books" aria-label="新增书目">
                        <TableView rows={pinned} selected={picked} fields={fields} cats={cats} hidden={hidden}
                          viewId={layoutKey} canAdd={canAdd} onBatch={batchEdit}
                          onSelect={pickBook} onCtx={openCtx} onPatch={patchBook} canEditField={canEditField} newBookId={pinned[0]?.id}
                          nas={nas} offline={nasStatus === "offline"} />
                      </section>
                    ) : null}
                      <SeriesTable key={"st-" + viewPrefsGen} list={shownSeries} sorts={currentSorts} onSort={toggleHeaderSort} onOpen={setSerPanel} />
                    </>
                  ) : (
                    <SeriesGrid key={"sg-" + viewPrefsGen} list={shownSeries} onOpen={setSerPanel} appearance={catalogAppearance} />
                  )}
              </div>
            </div>
          </>
        ) : (
          <>
            {sidebar}
            <div className="main">
              {toolbar}
              {catalogStatus}

              {colOpen ? (
                <ColumnPanel viewId={layoutKey} fields={fields} hidden={hidden} onChange={setHidden} onClose={() => setColOpen(false)} pos={panelPos} />
              ) : null}
              {advOpen ? (
                <AdvPanel adv={temp.adv} fields={fields} categories={cats.map((c) => c.name)} onChange={setAdv}
                  onClearAll={clearFilters} hasActiveFilters={tempDirty} onClose={() => setAdvOpen(false)} pos={panelPos} />
              ) : null}

              <div className={"scroll" + (tableZoomOn ? " table-zoom" : "")} ref={scrollRef} onScroll={onScroll}>
                {(layout === "table" ? tableRows.length : shownRows.length) ? (
                  <>
                    {layout === "shelf" ? (
                      <GridView key={"gv-" + viewPrefsGen} rows={shownRows} selected={picked} onSelect={pickBook} onCtx={openCtx}
                        appearance={catalogAppearance} onReading={canRead ? (book, action, anchor) => afterDetailSave(() => { void changeReading(book.id, action, anchor); }) : undefined} />
                    ) : (
                      <TableView
                        viewId={layoutKey} canAdd={canAdd} onBatch={batchEdit}
                        batchSelection={batchActive ? { ids: batchIds, setIds: setBatchIds, busy: batchBusy } : undefined}
                        key={"tv-" + viewPrefsGen}
                        rows={tableRows}
                        selected={picked}
                        fields={fields}
                        cats={cats}
                        hidden={hidden}
                        sorts={currentSorts}
                        onSort={toggleHeaderSort}
                        onSelect={pickBook}
                        onCtx={openCtx}
                        onPatch={patchBook}
                        nas={nas}
                        canEditField={canEditField}
                        newBookId={pinned[0]?.id}
                      />
                    )}
                    <div className="loadmore">
                      {booksCurrent ? (shownRows.length < shownTotal ? "往下滚继续加载（已显示 " + shownRows.length + "）" : "到底了") : null}
                    </div>
                  </>
                ) : info.bookCount === 0 ? (
                  <div className="emptyguide">
                    <div className="eg-t">这个书库还是空的</div>
                    <div className="eg-d">
                      书只存在这个书库文件夹里，程序本身不带任何书目。
                      之前整理好的库放在别处，用「切换书库」指过去；手里只有散的书评，把 md 导进来。
                    </div>
                    <div className="eg-acts">
                      <button className="mini primary" onClick={() => pickMore("switch")}>
                        切换书库…
                      </button>
                      <button
                        className="mini"
                        onClick={async () => {
                          const r = await api.importReviewFiles();
                          if (r) {
                            say("导入：" + (r.added + r.updated + r.orphan) + " 篇");
                            bump();
                          }
                        }}
                      >
                        导入书评 Markdown…
                      </button>
                      <button className="mini" onClick={() => api.revealLibrary()}>
                        打开书库目录
                      </button>
                    </div>
                    <div className="eg-path">{dinfo?.dir || info.libraryRoot}</div>
                  </div>
                ) : (
                  <div className="empty">{browseError || (loading || !booksCurrent ? "读取中…" : "没有符合条件的书")}</div>
                )}
              </div>
              {batchActive ? (
                <div className="floating-batch-dock" role="region" aria-label="批量操作">
                  <span className="dock-count">已选 {batchIds.length} 本</span>
                  <button type="button" className="mini" disabled={!canAdd || !batchIds.length || batchBusy} onClick={() => void copySelectedBooks()}>批量拷贝</button>
                  <button type="button" className="mini danger" disabled={!canDelete || !batchIds.length || batchBusy} onClick={() => void deleteSelectedBooks()}>批量删除</button>
                  <button type="button" className="dock-close" disabled={batchBusy} onClick={() => { setBatchIds([]); setBatchMode(false); }} aria-label="关闭批量选择" title="关闭批量选择">×</button>
                </div>
              ) : null}
            </div>
          </>
        )}
        </div>
      </div>

      {quickMenu && <CtxMenu x={quickMenu.x} y={quickMenu.y} items={facetRuleActions(quickMenu.rule)}
        onClose={() => setQuickMenu(undefined)} onPick={action => setTemp({ quickFacets: applyFacetAction(temp.quickFacets || [], quickMenu.rule, action) })} />}
      {finishMenu?.scope === libraryScope && <FinishDialog anchor={finishMenu.anchor}
        date={finishMenu.book.readDate || localReadingDay()} start={finishMenu.book.readStart}
        rating={finishMenu.book.rating} canReview={canMaintain && atomicReading}
        onSubmit={submitFinish} onCancel={() => setFinishMenu(undefined)} />}
      <DetailPanel atomicReading={atomicReading} requestFinish={requestFinish} key={libraryScope} id={selected} fields={fields} cats={cats} flushRef={detailFlush}
        onClose={() => afterDetailSave(() => setBookSelection({ picked: [], trail: [] }), true)} onSaved={saveAndRefresh}
        appearance={catalogAppearance} scope={libraryScope} modern={quickFacetsSupported}
        onReading={changeReading} canPin={page === "library"}
        bookPosition={page === "library" && unit === "book" && booksCurrent && tableRows.some(row => row.id === selected)
          ? { index: tableRows.findIndex(row => row.id === selected), total: shownTotal, onMove: adjacentBook } : undefined}
        canEditField={canEditField} canMaintain={canMaintain} canManageLibrary={canManageLibrary}
        refresh={tick} saveNasBook={nas ? bookDrafts.save : undefined} offline={nasStatus === "offline" || nasStatus === "connecting"}
        readingFeatures={readingFeatures} canRecordReading={canRead} onPickAuthorBook={pickAuthorBook}
        onOpenAuthor={openBookAuthor}
        onOpenNote={(noteId) => openWriting({ noteId }, { page, authorId, label: "← 返回" })}
        onNewNote={(bookId) => openWriting({ newNoteForBook: bookId }, { page, authorId, label: "← 返回" })}
        onOpenBookNotes={(bookId) => openWriting({ filterBookId: bookId }, { page, authorId, label: "← 返回" })}
        onBack={bookSelection.trail.length ? backToBook : undefined}
        onForward={bookSelection.forward?.length ? forwardToBook : undefined} returnView={bookSelection.returnView} />
      {sharedExtras ? (
        <ReadingExtras
          kind={sharedExtras}
          editable={canRead}
          detailOpen={!!selected}
          refresh={tick}
          onClose={() => setSharedExtras(null)}
          onPick={(id) => { setSharedExtras(null); pickBook(id); }}
          onSaved={bump}
        />
      ) : null}
      {page === "library" && newDraft ? (
        <NewBookDrawer initial={newDraft} fields={fields} cats={cats} nas={nas} canCreateCategory={canAddDraftCategory}
          appearance={catalogAppearance} scope={libraryScope} modern={quickFacetsSupported}
          readingFeatures={readingFeatures} canRecordReading={canRead} canEditField={canEditField}
          onSave={saveNewBook} onClose={() => setNewDraft(null)} />
      ) : null}
      {batchAdd ? (
        <AiWorkbenchModal
          open
          initialMode={batchAdd.mode || "series"}
          purpose="new"
          initialSeriesId={batchAdd.seriesId}
          initialDraft={batchAdd.draft}
          fields={fields}
          cats={cats}
          canCreateCategory={canAddDraftCategory}
          canEditField={(field) => canRead || !PERSONAL_BOOK_FIELDS.has(field.patchKey)}
          onClose={() => setBatchAdd(null)}
          onSaveNew={saveNewBook}
          onOpenInDrawer={(draft) => { setBatchAdd(null); setNewDraft(draft); }}
          onCreateSeries={addBooks}
          onCategoriesCreated={bump}
        />
      ) : null}

      {serPanel ? (
        <SeriesPanel
          key={serPanel.id}
          series={serPanel}
          readingFeatures={readingFeatures}
          refresh={tick}
          readOnly={!canMaintain}
          completionOpen={!!batchAdd}
          onComplete={canAdd ? () => setBatchAdd({ mode: "series", seriesId: serPanel.id }) : undefined}
          onClose={() => setSerPanel(null)}
          onOpenBook={(id) => {
            setSerPanel(null);
            pickBook(id);
          }}
          onWriteReview={writeSeriesReview}
          onFilterSeries={onlySeries}
          onChanged={bump}
        />
      ) : null}

      {ctx ? <CtxMenu x={ctx.x} y={ctx.y} items={ctx.items} onPick={pickCtx} onClose={() => setCtx(null)} /> : null}
      {vctx ? (
        <CtxMenu
          x={vctx.x}
          y={vctx.y}
          items={[{ key: "edit", label: "编辑视图" }]}
          onPick={() => setEditor({ view: vctx.view })}
          onClose={() => setVctx(null)}
        />
      ) : null}

      {cadmin && canManageLibrary ? <CategoryAdmin onClose={() => setCadmin(false)} onChanged={bump} /> : null}
      {fadmin && canManageLibrary ? <FieldAdmin onClose={() => setFadmin(false)} onChanged={bump} /> : null}
      {cbatch ? <CoverBatch canBackfill={canManageLibrary} onClose={() => setCbatch(false)} onChanged={bump} /> : null}
      {settingsOpen ? (
        <SettingsDialog
          nas={nas}
          canManageLibrary={canManageLibrary}
          theme={theme}
          onChangeTheme={setTheme}
          darkPreset={darkPreset}
          onChangeDarkPreset={setDarkPreset}
          lightPreset={lightPreset}
          onChangeLightPreset={setLightPreset}
          catalogAppearance={catalogAppearance} onCatalogAppearance={setCatalogAppearance}
          buttonStyle={buttonStyle}
          onChangeButtonStyle={setButtonStyle}
          tagScheme={tagScheme}
          onChangeTagScheme={setTagScheme}
          ratingScheme={ratingScheme}
          onChangeRatingScheme={setRatingScheme}
          skinPacks={skinPacks}
          skinWarnings={skinWarnings}
          skinSafeMode={skinSafeMode}
          skinsDir={skinsDir}
          onRefreshSkins={refreshSkins}
          motionPref={motionPref}
          onChangeMotionPref={setMotionPref}
          startupView={startupView}
          onChangeStartupView={setStartupView}
          confirmBookDelete={confirmBookDelete}
          onChangeConfirmBookDelete={setConfirmBookDelete}
          contextFilterFields={filterableFields}
          tableContextFilter={tableContextFilter}
          onChangeTableContextFilter={setTableContextFilter}
          shelfContextFilter={shelfContextFilter}
          onChangeShelfContextFilter={setShelfContextFilter}
          onResetZoom={() => {
            for (const k of [
              "tableZoomSize",
              "shelfZoom.book",
              "shelfZoom.series",
              "readAxisZoom",
              "readFeedZoom",
              "readAxisCoverScale",
              "readFeedRowZoom",
              "reviewZoom"
            ]) {
              removePref(k);
            }
            scrollRef.current?.style.removeProperty("--table-zoom-size");
            setViewPrefsGen((g) => g + 1);
            say("已重置各视图缩放比例");
          }}
          onResetLayout={() => {
            for (const k of ["bookColumnWidths", "seriesColumnWidths", "reviewAsideW", "sheetLayouts"]) {
              removePref(k);
            }
            setViewPrefsGen((g) => g + 1);
            say("已重置列宽与侧栏宽度");
          }}
          libraryPath={dinfo?.dir || info?.libraryRoot || ""}
          clientVersion={info.version}
          serverVersion={nasAccount ? nasAccount.serverVersion ?? null : undefined}
          legacySync={nasAccount ? { status: nasStatus, admin: !!nasAccount.admin, canWrite: canRead, start: (direction) => pickMore(direction),
            openCopy: async () => {
              if (hasNasDrafts()) return "请先处理未保存的草稿";
              return onUseOfflineNas();
            } } : undefined}
          stats={dinfo ? { books: dinfo.books, covers: dinfo.covers, reviews: dinfo.reviews } : null}
          onSay={say}
          onChanged={bump}
          onOpenCats={() => setCadmin(true)}
          onOpenFields={() => setFadmin(true)}
          onClose={() => setSettingsOpen(false)}
        />
      ) : null}

      {editor ? (
        <ViewEditor
          key={editor.view?.id || "new"}
          initial={editor.view}
          presetKeywords={editor.presetKeywords}
          canShare={canManageLibrary}
          cats={cats}
          onCancel={() => setEditor(null)}
          onSave={saveView}
        />
      ) : null}

      {reviewRetry && reviewRetry.scope === libraryScope && (reviewRetry.candidates ? <>
        <div className="mask on" onClick={() => setReviewRetry(null)} />
        <div className="cfm" role="dialog" aria-label="选择书评">
          <div className="cfm-t">{reviewRetry.reason}</div>
          <div style={{ display: "grid", gap: 6, maxHeight: "50vh", overflow: "auto" }}>
            {reviewRetry.candidates.map(file => <button className="mini" key={file.fileName}
              onClick={() => void writeFinishedReview(reviewRetry.bookId, reviewRetry.entryId, reviewRetry.day, reviewRetry.reread, file)}>
              {file.fileName}
            </button>)}
          </div>
          <div className="cfm-b"><button className="mini" onClick={() => setReviewRetry(null)}>取消</button></div>
        </div>
      </> : (
        <Confirm text={`读毕记录已保存。${reviewRetry.reason}`} okText="重试写书评"
          onCancel={() => setReviewRetry(null)}
          onOk={() => void writeFinishedReview(reviewRetry.bookId, reviewRetry.entryId, reviewRetry.day, reviewRetry.reread)} />
      ))}

      {delView ? (
        <Confirm
          text={"删除视图「" + delView.name + "」？只删除这条视图配置，书和书评都不动。"}
          okText="删除视图"
          onOk={confirmDeleteView}
          onCancel={() => setDelView(null)}
        />
      ) : null}

      {ask ? (
        <Confirm
          text={ask.text}
          onOk={() => {
            ask.onOk();
            setAsk(null);
          }}
          onCancel={() => setAsk(null)}
        />
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
      {activityPanel && <ActivityPanel key={activityPanel} panel={activityPanel} store={recent}
        reviewIds={new Set(reviews.map(r => r.kind+":"+r.id))}
        close={() => setActivityPanel(undefined)} open={openRecent} changed={refreshActivity} />}
      {undoMessage && !activityPanel && page==="library" && <div className="activity-undo">{undoMessage}
        <button className="mini" onClick={() => void replay(false)}>撤销</button>
      </div>}
    </div>
  );
}
