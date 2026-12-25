import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import api from "../api";
import { mdToHtml } from "../markdown";
import { copyText } from "../clip";
import { loadJson, saveJson } from "../store";
import CtxMenu, { type CtxItem } from "./CtxMenu";
import Confirm from "./Confirm";
import ReviewAssociationDialog, { type ReviewAssociationTarget } from "./ReviewAssociationDialog";
import { ToolPanel } from "./ToolPanels";
import RichEditor, { type RichHandle } from "./RichEditor";
import ReviewFrontmatter, { frontmatterChanges } from "./ReviewFrontmatter";
import type { ReviewFileContent, ReviewFrontmatterField, ReviewIoSummary, ReviewRow } from "../../shared/types";
import type { LinkedQuoteRef, ReviewBacklink } from "../../shared/readingNotes";
import { setNasDraftDirty } from "../nas/drafts";
import "./ReviewLib.css";

interface Props {
  reviews: ReviewRow[];
  q: string;
  onGoto: (bookId: string) => void;
  onBackToAuthor?: () => void;
  onOpenBook: (bookId: string) => void;
  onChanged: () => void;
  /** 从系列弹层切过来时指定要选中的那一篇，形如 series:12 */
  focusKey?: string | null;
  restorePosition?: {current: {id:string; position?:number} | undefined};
  editOnOpen?: boolean;
  saveBeforeFinish?: React.MutableRefObject<(() => Promise<boolean>) | undefined>;
  onFocusDone?: () => void;
  onSay?: (t: string) => void;
  dirInfo?: { dir: string; exist: boolean; files: number } | null;
  onRefreshDir?: () => void;
  readOnly?: boolean;
  canManageLibrary?: boolean;
  nas?: boolean;
  embedded?: boolean;
  externalSelKey?: string | null;
  linkedQuoteRef?: LinkedQuoteRef | null;
  backlinks?: ReviewBacklink[];
  onOpenNote?: (noteId: string) => void;
  onSaveExcerpt?: (payload: { reviewId: number; bookId: string | null; seriesId: number | null; quote: string; blockIndex: number }) => void;
  reviewMenuRequest?: { x: number; y: number; nonce: number } | null;
  reviewRefreshNonce?: number;
}

import { RATING_TIER_LABEL, reviewGradeOf, type RatingTierKey } from "./ratingTiers";

const GRADES: [string, string][] = [
  ["all", "全部"],
  ["god", RATING_TIER_LABEL.god],
  ["good", RATING_TIER_LABEL.good],
  ["normal", RATING_TIER_LABEL.normal],
  ["bad", RATING_TIER_LABEL.bad]
];

const GRADE_NAME: Record<string, string> = RATING_TIER_LABEL;
const TIER_ORDER: RatingTierKey[] = ["god", "good", "normal", "bad"];
const gradeOf = (row: ReviewRow): RatingTierKey => reviewGradeOf(row);

const keyOf = (r: ReviewRow) => r.kind + ":" + r.id;

const REVIEW_SORTS = [
  { key: "rating", label: "评分", dir: -1 },
  { key: "author", label: "作者", dir: 1 },
  { key: "title", label: "书名", dir: 1 },
  { key: "readDate", label: "阅读时间", dir: -1 }
] as const;

type ReviewSortKey = typeof REVIEW_SORTS[number]["key"];
type ReviewSort = { key: ReviewSortKey; dir: number };

function compareReviews(a: ReviewRow, b: ReviewRow, sort: ReviewSort | null) {
  if (!sort) return (b.happenedAt || "").localeCompare(a.happenedAt || "");
  const left = a[sort.key];
  const right = b[sort.key];
  if (left == null || left === "") return right == null || right === "" ? 0 : 1;
  if (right == null || right === "") return -1;
  if (typeof left === "number" && typeof right === "number") return (left - right) * sort.dir;
  return String(left).localeCompare(String(right), "zh") * sort.dir;
}

const KIND_TAG: Record<string, string> = { series: "系列", draft: "草稿", orphan: "未匹配" };

/* 系列名有的本身自带书名号，外面不要再套一层 */
const bracket = (s: string) => (/^[《〈【]/.test(s || "") ? s : "《" + (s || "") + "》");

type Snap = { md: string; version: string; fileName: string; frontmatter: ReviewFrontmatterField[] };
type RenameDraft = { row: ReviewRow; file: ReviewFileContent; name: string; error: string };

/** 编辑区的三种看法：所见即所得、源代码分栏、只读预览 */
type EditView = "rich" | "source" | "preview";

const fileNameOf = (r: ReviewRow | null | undefined) =>
  (r as (ReviewRow & { fileName?: string }) | null | undefined)?.fileName || r?.title || "(未命名)";

export default function ReviewLib({
  reviews,
  q,
  onGoto,
  onBackToAuthor,
  onOpenBook,
  onChanged,
  focusKey,
  restorePosition,
  editOnOpen,
  saveBeforeFinish,
  onFocusDone,
  onSay,
  dirInfo,
  onRefreshDir,
  readOnly = false,
  canManageLibrary = true,
  nas = false,
  embedded = false,
  externalSelKey,
  linkedQuoteRef,
  backlinks,
  onOpenNote,
  onSaveExcerpt,
  reviewMenuRequest,
  reviewRefreshNonce
}: Props) {
  const [selKey, setSelKey] = useState<string | null>(editOnOpen ? focusKey ?? null : externalSelKey ?? null);
  const [refNotice, setRefNotice] = useState("");
  const [sort, setSort] = useState<ReviewSort | null>(null);
  const [sortMenu, setSortMenu] = useState<{ x: number; y: number } | null>(null);
  const [grade, setGrade] = useState("all");

  const [editing, setEditing] = useState(false);
  const [editView, setEditView] = useState<EditView>("rich");
  const [saving, setSaving] = useState(false);
  const [fmDraft, setFmDraft] = useState<ReviewFrontmatterField[]>([]);
  const [draft, setDraft] = useState("");
  const [stat, setStat] = useState("");
  const [snap, setSnap] = useState<Snap | null>(null);
  const [conflict, setConflict] = useState<{ key: string; remote: ReviewFileContent } | null>(null);
  const draftMarker = useRef({});
  const reviewDirty = editing && (draft !== (snap?.md ?? "") ||
    frontmatterChanges(snap?.frontmatter || [], fmDraft).length > 0);
  useEffect(() => {
    if (nas) setNasDraftDirty(draftMarker.current, reviewDirty);
  }, [nas, reviewDirty]);
  useEffect(() => {
    const key = draftMarker.current;
    return () => { if (nas) setNasDraftDirty(key, false); };
  }, [nas]);
  const [hits, setHits] = useState<Set<string> | null>(null);
  const [loading, setLoading] = useState(false);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [asideW, setAsideW] = useState(() => {
    const v = loadJson<unknown>("reviewAsideW", 290);
    return typeof v === "number" && Number.isFinite(v) ? Math.max(210, Math.min(560, Math.round(v))) : 290;
  });
  const [dragging, setDragging] = useState(false);
  const [zoom, setZoom] = useState(() => {
    const v = loadJson<unknown>("reviewZoom", 1);
    return typeof v === "number" && Number.isFinite(v)
      ? Math.max(0.8, Math.min(2.4, Math.round(v * 10) / 10))
      : 1;
  });

  const [ctx, setCtx] = useState<{ x: number; y: number; items: CtxItem[]; row: ReviewRow } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [rename, setRename] = useState<RenameDraft | null>(null);
  const [del, setDel] = useState<ReviewRow | null>(null);
  const [association, setAssociation] = useState<ReviewRow | null>(null);
  const [stripAsk, setStripAsk] = useState(false);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState("");
  const richRef = useRef<RichHandle | null>(null);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!menu && !rename) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      setMenu(null);
      setRename(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [menu, rename, busy]);

  /* 后一句提示要顶掉前一句，前一句的收尾定时器也得一并撤掉，
     否则它到点会把刚弹出来的新提示一起清掉 */
  const say = (t: string) => {
    setToast(t);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
    onSay?.(t);
  };

  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    const out = reviews.filter((r) => {
      if (grade !== "all" && gradeOf(r) !== grade) return false;
      if (!k) return true;
      return (
        fileNameOf(r).toLowerCase().indexOf(k) >= 0 ||
        (r.title || "").toLowerCase().indexOf(k) >= 0 ||
        !!hits?.has(keyOf(r))
      );
    });
    out.sort((a, b) => compareReviews(a, b, sort));
    return out;
  }, [reviews, q, sort, grade, hits]);

  /* 换筛选后当前选中的那条可能被筛掉，自动落到第一条 */
  const effectiveSelKey = externalSelKey !== undefined ? externalSelKey : selKey;
  const cur = (embedded ? reviews : list).find((r) => keyOf(r) === effectiveSelKey) || (embedded ? null : list[0] || null);
  const curKey = cur ? keyOf(cur) : "";
  const dirBad = !!dirInfo && !dirInfo.exist;

  const curRef = useRef<ReviewRow | null>(null);
  const snapRef = useRef<Snap | null>(null);
  const editingRef = useRef(false);
  const draftRef = useRef("");
  const dirBadRef = useRef(false);
  const revRef = useRef(0);
  const sentRef = useRef<{ rev: number; md: string } | null>(null);
  const activeKeyRef = useRef("");
  const readSeq = useRef(0);
  const wantEdit = useRef<string | null>(null);
  const sourceAtEnd = useRef<string | null>(null);
  const sayRef = useRef(say);
  /** 撤销只回到「进入编辑时」或「最近一次显式保存成功」的正文 */
  const undoRef = useRef<{ key: string; md: string } | null>(null);
  /** 显式保存/撤销期间不接收新的暂存写入 */
  const explicitRef = useRef<{ key: string; rev: number } | null>(null);
  const fileActionRef = useRef(false);
  /** 显式操作已经自己处理过的 revision，忽略随后迟到的广播 */
  const ignoredRevRef = useRef<number | null>(null);
  const editRootRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; w: number } | null>(null);
  curRef.current = cur;
  snapRef.current = snap;
  editingRef.current = editing;
  draftRef.current = draft;
  dirBadRef.current = dirBad;
  sayRef.current = say;
  activeKeyRef.current = curKey;

  useEffect(() => {
    const root = editRootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !e.deltaY || !(e.target instanceof Element)) return;
      if (!e.target.closest(".rve, .rvm-body, .rv-src-ta, .rv-src-prev")) return;
      e.preventDefault();
      const dir = e.deltaY > 0 ? -1 : 1;
      setZoom((value) => {
        const next = Math.max(0.8, Math.min(2.4, Math.round(value * 10 + dir) / 10));
        saveJson("reviewZoom", next);
        return next;
      });
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => root.removeEventListener("wheel", onWheel);
  }, [curKey, dirBad]);

  useEffect(() => {
    saveJson("reviewAsideW", asideW);
  }, [asideW]);

  const flushNow = useCallback(async () => {
    try {
      const r = await api.flushReviews();
      if (r && !r.ok && r.recoveryPath) sayRef.current?.("保存冲突，恢复文件：" + r.recoveryPath);
      return r;
    } catch {
      return null;
    }
  }, []);

  const [switchAsk, setSwitchAsk] = useState<string | null | undefined>(undefined);

  const commitSelectKey = (k: string | null) => {
    if (k === selKey || explicitRef.current) return;
    void flushNow();
    setSelKey(k);
  };

  const selectKey = (k: string | null) => {
    if (nas && k !== activeKeyRef.current && reviewDirty) {
      setSwitchAsk(k);
      return;
    }
    commitSelectKey(k);
  };

  const loadRow = useCallback(async (row: ReviewRow, key: string, external: boolean) => {
    const seq = ++readSeq.current;
    setLoading(true);
    try {
      const c = await api.readReview(row.kind, row.id);
      if (seq !== readSeq.current || activeKeyRef.current !== key) return;
      const dirtyNow = editingRef.current && draftRef.current !== (snapRef.current?.md ?? "");
      if (dirtyNow || (external && (explicitRef.current || editingRef.current))) return;
      if (!c) {
        setSnap(null);
        setStat(dirBadRef.current ? "书评目录不可用" : "读取失败");
        return;
      }
      const s: Snap = {
        md: c.md || "",
        version: c.version || row.fileVersion || "",
        fileName: fileNameOf(c as any),
        frontmatter: c.frontmatter || []
      };
      if (external && s.version === snapRef.current?.version && s.fileName === snapRef.current.fileName) return;
      setSnap(s);
      if (restorePosition?.current?.id === key) {
        const top = restorePosition.current.position ?? 0;
        restorePosition.current = undefined;
        requestAnimationFrame(() => {
          const area = editRootRef.current?.querySelector<HTMLElement>(".rv-src-ta, .rve, .rvm-body");
          if (area && activeKeyRef.current===key) area.scrollTop = top;
        });
      }
      if (!external) window.dispatchEvent(new CustomEvent("review-recent", {detail:{id:key,title:row.title || row.fileName}}));
      snapRef.current = s;
      if (external) setEditorEpoch((e) => e + 1);
      draftRef.current = s.md;
      setDraft(s.md);
      setStat("");
      if (wantEdit.current === key) {
        wantEdit.current = null;
        const openSource = sourceAtEnd.current === key;
        undoRef.current = { key, md: s.md };
        setFmDraft(s.frontmatter);
        setEditing(true);
        setEditView(openSource ? "source" : "rich");
        setDraft(s.md);
        sentRef.current = null;
        setStat("");
        if (!openSource) setTimeout(() => richRef.current?.focus(), 60);
      }
    } catch {
      if (seq === readSeq.current) setStat("读取失败");
    } finally {
      if (seq === readSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const k = q.trim();
    if (!k) {
      setHits(null);
      return;
    }
    let alive = true;
    const t = window.setTimeout(async () => {
      try {
        const ids = await api.searchReviewText(k);
        if (alive) setHits(new Set(ids));
      } catch {
        if (alive) setHits(new Set());
      }
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q]);

  /* 从系列弹层切过来，等清单里有了这一篇再选中 */
  useEffect(() => {
    if (!focusKey) return;
    if (reviews.some((r) => keyOf(r) === focusKey)) {
      if (editOnOpen && !readOnly) {
        sourceAtEnd.current = focusKey;
        wantEdit.current = focusKey;
      }
      selectKey(focusKey);
      onFocusDone?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, reviews, onFocusDone, editOnOpen, readOnly]);

  useEffect(() => {
    if (!editing || editView !== "source" || sourceAtEnd.current !== curKey) return;
    const area = editRootRef.current?.querySelector<HTMLTextAreaElement>(".rv-src-ta");
    if (!area) return;
    sourceAtEnd.current = null;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
    area.scrollTop = area.scrollHeight;
  }, [editing, editView, curKey]);

  const enterEdit = (r: ReviewRow, focus = true) => {
    if (explicitRef.current) return;
    const k = keyOf(r);
    if (k === curKey && editing) return;
    wantEdit.current = k;
    if (k !== curKey) {
      selectKey(k);
      return;
    }
    if (!snap) {
      setStat("读取中…");
      void loadRow(r, k, false);
      return;
    }
    wantEdit.current = null;
    undoRef.current = { key: k, md: snap.md };
    setFmDraft(snap.frontmatter);
    setEditing(true);
    setEditView("rich");
    setDraft(snap.md);
    sentRef.current = null;
    setStat("");
    if (focus) setTimeout(() => richRef.current?.focus(), 80);
  };

  const startEdit = () => {
    if (cur) enterEdit(cur);
  };

  /* 切到另一篇时退出编辑。主进程已经持有 staged 草稿，离开前立刻 flush。 */
  useEffect(() => {
    activeKeyRef.current = curKey;
    setEditing(false);
    setEditView("rich");
    setFmDraft([]);
    setDraft("");
    draftRef.current = "";
    setSnap(null);
    undoRef.current = null;
    sentRef.current = null;
    setStat("");
    const row = curRef.current;
    if (row) void loadRow(row, curKey, false);
    return () => {
      if (!explicitRef.current) void flushNow();
    };
  }, [curKey, loadRow, flushNow]);

  /* 外部目录变化才重读当前正文；自己保存后的列表刷新不重挂编辑器，避免光标复位。 */
  useEffect(() => {
    const off = api.onReviewsChanged(() => {
      if (explicitRef.current) return;
      const row = curRef.current;
      const key = activeKeyRef.current;
      if (!row || !key) return;
      if (editingRef.current) return;
      void loadRow(row, key, true);
    });
    return off;
  }, [loadRow]);

  useEffect(() => {
    const off = api.onReviewSaveState((kind, id, result) => {
      const key = kind + ":" + id;
      if (key !== activeKeyRef.current) return;
      /* 显式保存/撤销自己看 flush 的返回值；这条迟到的广播不再重复处理 */
      if (explicitRef.current) return;
      const rev = result.editRevision;
      if (rev != null && (rev === ignoredRevRef.current || rev !== revRef.current)) return;
      if (!result.ok) {
        setStat(result.msg || "保存失败");
        if (result.recoveryPath) sayRef.current?.("保存失败，恢复文件：" + result.recoveryPath);
        return;
      }
      const sent = sentRef.current;
      if (sent && rev != null && sent.rev === rev) {
        setSnap((s) => {
          const next: Snap = {
            md: sent.md,
            version: result.version || "",
            fileName: result.fileName || fileNameOf(curRef.current),
            frontmatter: s?.frontmatter || snapRef.current?.frontmatter || []
          };
          snapRef.current = next;
          return next;
        });
        setStat("已保存");
        onChanged();
        onRefreshDir?.();
        return;
      }
      if (rev == null && result.version) {
        setSnap((s) => {
          if (!s) return s;
          const next = { ...s, version: result.version || s.version, fileName: result.fileName || s.fileName };
          snapRef.current = next;
          return next;
        });
        setStat("已保存");
      }
    });
    return off;
  }, [onChanged, onRefreshDir]);

  /* 自动保存：每次改动只暂存，主进程 2 秒防抖后写盘。显式保存/撤销期间先不动 */
  const stageDraft = useCallback((md: string) => {
    const row = curRef.current;
    if (!row || explicitRef.current) return;
    const base = snapRef.current;
    if (!base) return;
    const key = keyOf(row);
    const rev = ++revRef.current;
    sentRef.current = { rev, md };
    setStat("待写入…");
    void api
      .stageReview(row.kind, row.id, {
        md,
        expectedFileName: base.fileName,
        expectedVersion: base.version,
        editRevision: rev
      })
      .then((r) => {
        if (sentRef.current?.rev !== rev || activeKeyRef.current !== key) return;
        if (!r.ok) {
          setStat(r.msg || "保存失败");
          if (r.recoveryPath) sayRef.current?.("保存冲突，恢复文件：" + r.recoveryPath);
        }
      })
      .catch(() => {
        if (sentRef.current?.rev === rev && activeKeyRef.current === key) setStat("保存失败");
      });
  }, []);

  const onDraft = (md: string) => {
    draftRef.current = md;
    setDraft(md);
    if (explicitRef.current) {
      setStat("保存中…");
      return;
    }
    stageDraft(md);
  };

  /* 保存与撤销在同一次主进程调用中替换待写入正文并落盘。 */
  const explicitSave = useCallback(
    async (md: string, label: "保存" | "撤销", frontmatter: ReviewFrontmatterField[] = [], confirmed?: ReviewFileContent) => {
      const row = curRef.current;
      const base = confirmed || snapRef.current;
      if (!row || !base || !base.version || explicitRef.current) return false;
      const key = keyOf(row);
      const originalDraft = draftRef.current;
      const rev = ++revRef.current;
      explicitRef.current = { key, rev };
      ignoredRevRef.current = rev;
      sentRef.current = { rev, md };
      setSaving(true);
      setStat(label === "撤销" ? "撤销中…" : "写入中…");
      let ok = false;
      try {
        const r = await api.stageReview(row.kind, row.id, {
          md,
          ...(frontmatter.length ? { frontmatter } : {}),
          expectedFileName: base.fileName,
          expectedVersion: base.version,
          editRevision: rev
        }, true);
        if (activeKeyRef.current !== key) return false;
        if (!r.ok || !r.version) {
          setStat(r.msg || "保存失败");
          if (r.recoveryPath) sayRef.current("保存冲突，恢复文件：" + r.recoveryPath);
          if (nas && r.recoveryPath) {
            const remote = await api.readReview(row.kind, row.id).catch(() => null);
            if (remote && activeKeyRef.current === key) setConflict({ key, remote });
          }
          return false;
        }
        const nextKind = r.kind || row.kind;
        const nextId = r.id ?? row.id;
        const nextKey = nextKind + ":" + nextId;
        const saved = label === "保存" && frontmatter.length && nextKey === key
          ? await api.readReview(nextKind, nextId).catch(() => null)
          : null;
        if (activeKeyRef.current !== key) return false;
        const next: Snap = {
          md: saved?.md ?? md,
          version: saved?.version || r.version,
          fileName: saved?.fileName || r.fileName || base.fileName,
          frontmatter: saved?.frontmatter ?? base.frontmatter
        };
        snapRef.current = next;
        setSnap(next);
        undoRef.current = { key, md };
        if (label === "保存") {
          editingRef.current = false;
          setEditing(false);
          setEditView("rich");
          setFmDraft([]);
          draftRef.current = md;
          setDraft(md);
          if (nextKey !== key) setSelKey(nextKey);
        } else if (draftRef.current === originalDraft) {
          draftRef.current = md;
          setDraft(md);
          setEditorEpoch((epoch) => epoch + 1);
        }
        setStat("已保存");
        setConflict(null);
        onChanged();
        onRefreshDir?.();
        sayRef.current(label === "撤销" ? "已恢复到保存点" : "已保存");
        ok = true;
        return true;
      } catch {
        if (activeKeyRef.current === key) setStat("保存失败");
        return false;
      } finally {
        if (explicitRef.current?.rev === rev) explicitRef.current = null;
        setSaving(false);
        /* 保存期间用户又改了字：马上用刚成功的新版本再暂存一次，不丢输入 */
        if (ok && activeKeyRef.current === key && draftRef.current !== md) stageDraft(draftRef.current);
      }
    },
    [nas, onChanged, onRefreshDir, stageDraft]
  );

  const undoNow = () => {
    const row = curRef.current;
    const base = undoRef.current;
    if (!row || !base || explicitRef.current) return;
    if (base.key !== keyOf(row)) return;
    void explicitSave(base.md, "撤销");
  };

  const addNew = async () => {
    const r = await api.createReview({ name: "新书评", grade: "normal", md: "" });
    if (!r.ok || !r.id) {
      say(r.msg || "新建失败");
      return;
    }
    onChanged();
    wantEdit.current = "draft:" + r.id;
    selectKey("draft:" + r.id);
  };

  const setGradeOf = async (g: string) => {
    if (!cur) return;
    const r = await api.updateReview(cur.kind, cur.id, { grade: g });
    if (r.ok) {
      onChanged();
      say("已标为" + (GRADE_NAME[g] || g));
    }
  };

  const exportMd = async (r: ReviewRow) => {
    const curFile = await api.readReview(r.kind, r.id).catch(() => null);
    if (!curFile) {
      say(dirBad ? "书评目录不可用，读不到磁盘上的 Markdown" : "读不到这篇的 Markdown");
      return;
    }
    const base = fileNameOf(curFile as any) || fileNameOf(r);
    const name = /\.md$/i.test(base) ? base : base + ".md";
    const blob = new Blob([curFile.raw || ""], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name.replace(/[\\/:*?"<>|]/g, "_");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  /* 正文和标签共用当前文件版本，在一次写入中保存。 */
  const saveNow = () => {
    const base = snapRef.current;
    if (base) void explicitSave(draftRef.current, "保存", frontmatterChanges(base.frontmatter, fmDraft));
  };

  const afterSavingEdits = async (action: () => Promise<void>) => {
    if (fileActionRef.current || explicitRef.current || busy) return;
    fileActionRef.current = true;
    try {
      const base = snapRef.current;
      const saved = editingRef.current
        ? base && await explicitSave(draftRef.current, "保存", frontmatterChanges(base.frontmatter, fmDraft))
        : await flushNow().then((r) => r?.ok && !r.recoveryPath);
      if (!saved) {
        say("书评还有内容未保存，请处理后再试");
        return;
      }
      await action();
    } catch (error) {
      say(error instanceof Error ? error.message : "书评操作失败");
    } finally {
      fileActionRef.current = false;
    }
  };

  useEffect(() => {
    if (!saveBeforeFinish) return;
    saveBeforeFinish.current = async () => {
      if (fileActionRef.current || explicitRef.current || busy) return false;
      if (!editingRef.current) return true;
      const base = snapRef.current;
      return !!base && explicitSave(draftRef.current, "保存", frontmatterChanges(base.frontmatter, fmDraft));
    };
    return () => { saveBeforeFinish.current = undefined; };
  }, [saveBeforeFinish, busy, explicitSave, fmDraft]);

  const openRename = (row: ReviewRow) => afterSavingEdits(async () => {
    const file = await api.readReview(row.kind, row.id);
    if (!file?.version || !file.fileName) {
      say("无法读取书评文件");
      return;
    }
    setRename({ row, file, name: file.fileName.replace(/\.md$/i, ""), error: "" });
  });

  const submitRename = async (draft: RenameDraft) => {
    if (fileActionRef.current || busy) return;
    const name = draft.name.trim();
    if (!name || !name.replace(/\.md$/i, "").trim()) {
      setRename({ ...draft, error: "请输入书评文件名" });
      return;
    }
    fileActionRef.current = true;
    setBusy("更名中…");
    try {
      const result = await api.updateReview(draft.row.kind, draft.row.id, {
        fileName: name,
        expectedFileName: draft.file.fileName,
        expectedVersion: draft.file.version
      });
      if (!result.ok) {
        setRename({ ...draft, error: result.msg || "更名失败" });
        return;
      }
      setRename(null);
      const key = (result.kind || draft.row.kind) + ":" + (result.id ?? draft.row.id);
      setSelKey(key);
      if (key === activeKeyRef.current) void loadRow(draft.row, key, true);
      onChanged();
      onRefreshDir?.();
      say("书评已更名");
    } catch (error) {
      setRename({ ...draft, error: error instanceof Error ? error.message : "更名失败" });
    } finally {
      fileActionRef.current = false;
      setBusy("");
    }
  };

  const doDelete = async (r: ReviewRow) => {
    /* 未匹配那份在另一张表里，kind 必须一起给，不然会删到同 id 的另一篇书评 */
    const res = await api.deleteReview(r.kind, r.id);
    if (res.ok) {
      if (keyOf(r) === selKey) selectKey(null);
      onChanged();
      onRefreshDir?.();
      say("已删除");
    } else say(res.msg || "删除失败");
  };

  const openAssociation = (row: ReviewRow) => {
    const base = snapRef.current;
    const changesAssociation = keyOf(row) === curKey && editing && base
      && frontmatterChanges(base.frontmatter, fmDraft).length > 0;
    return afterSavingEdits(async () => {
      // Saving a changed title or series tag may have reindexed the same file.
      const source = changesAssociation
        ? (await api.reviews()).find((item) => item.fileName === row.fileName)
        : row;
      if (!source) return say("无法找到已保存的书评");
      setAssociation(source);
    });
  };

  const associate = async (target: ReviewAssociationTarget) => {
    if (!association) return { ok: false, msg: "请选择书评" };
    const { kind, id } = association;
    const result = target.kind === "series"
      ? await api.moveReviewToSeries(kind, id, target.id)
      : kind === "orphan"
        ? await api.associateOrphan(id, target.id)
        : await api.moveReview(kind, id, target.id);
    if (result.ok) {
      selectKey((result.kind ?? target.kind) + ":" + (result.id ?? id));
      onChanged();
      onRefreshDir?.();
      say(target.kind === "book" ? "已关联到书籍" : "已关联到系列");
    }
    return result;
  };

  /* ---- 导入导出与目录同步 ---- */
  const summarize = (verb: string, r: ReviewIoSummary) => {
    const parts: string[] = [];
    if (r.added) parts.push("新增 " + r.added);
    if (r.updated) parts.push("更新 " + r.updated);
    if (r.orphan) parts.push("未匹配 " + r.orphan);
    if (r.skipped) parts.push("跳过 " + r.skipped);
    if (r.written) parts.push("写入 " + r.written);
    if (r.removed) parts.push("删除 " + r.removed);
    if (r.renamed) parts.push("跟随改名 " + r.renamed);
    say(verb + "：" + (parts.join("，") || "没有变化"));
  };

  const runIo = async (kind: "importFiles" | "importFolder" | "export" | "sync") => {
    if (kind === "sync" && dirBad) {
      say("书评目录不可用，请先检查书评文件夹");
      return;
    }
    setBusy(kind === "sync" ? "同步中…" : "处理中…");
    try {
      const r =
        kind === "importFiles"
          ? await api.importReviewFiles()
          : kind === "importFolder"
            ? await api.importReviewFolder()
            : kind === "export"
              ? await api.exportReviews()
              : await api.syncReviewDir();
      if (!r) return;
      const verb =
        kind === "importFiles" ? "导入文件" : kind === "importFolder" ? "导入文件夹" : kind === "export" ? "导出" : "同步";
      summarize(verb, r);
      if (r.msgs?.length) window.setTimeout(() => say(r.msgs[0]), 2800);
      onChanged();
      onRefreshDir?.();
    } finally {
      setBusy("");
    }
  };

  /* 刷新：重新扫一遍目录再拉清单。外面改过 md、或者监听慢了半拍，点一下就对齐 */
  const doRefresh = async () => {
    if (dirBad) {
      say("书评目录不可用，请先检查书评文件夹");
      return;
    }
    setBusy("刷新中…");
    try {
      const r = await api.syncReviewDir();
      if (!r) {
        say("刷新失败");
        return;
      }
      summarize("刷新", r);
      onChanged();
      onRefreshDir?.();
    } finally {
      setBusy("");
    }
  };

  const doRenameAll = async () => {
    setBusy("重命名中…");
    try {
      const r = await api.renameReviewFiles();
      if (!r) {
        say("重命名失败");
        return;
      }
      const changes = [
        r.renamed ? "已重命名 " + r.renamed + " 篇" : "",
        r.filled ? "已更新 " + r.filled + " 篇系列标签" : ""
      ].filter(Boolean);
      say(changes.join("，") || r.msgs[0] || "文件名和系列标签已符合规范");
      onChanged();
      onRefreshDir?.();
    } finally {
      setBusy("");
    }
  };

  /* 补齐开头那块：阅读时间、评分、书籍或系列、分类。只动开头，正文不碰 */
  const doFillFront = async () => {
    setBusy("补标签中…");
    try {
      const r = await api.fillReviewFront();
      if (!r) {
        say("补标签失败");
        return;
      }
      const n = r.filled || 0;
      say(n ? "补标签：" + n + " 篇补齐，跳过 " + r.skipped + " 篇已齐" : "补标签：都齐了，没动一篇");
      if (r.backup) window.setTimeout(() => say("备份在 " + r.backup), 3000);
      onChanged();
      onRefreshDir?.();
    } finally {
      setBusy("");
    }
  };

  /* 撤销标签：开头那块整段删掉，之后不再自动写 */
  const doStripFront = async () => {
    setBusy("撤销中…");
    try {
      const r = await api.stripReviewFront();
      if (!r) {
        say("撤销失败");
        return;
      }
      const n = r.filled || 0;
      say(n ? "已撤掉 " + n + " 篇的开头标签" : "没有可撤的标签");
      if (r.backup) window.setTimeout(() => say("备份在 " + r.backup), 3000);
      onChanged();
      onRefreshDir?.();
    } finally {
      setBusy("");
    }
  };

  const diag = () => {
    say(
      "桌面版 · 库内 " +
        reviews.length +
        " 篇书评 · 书评文件夹 " +
        (dirInfo?.dir || "未设置") +
        (dirInfo?.dir ? "（" + dirInfo.files + " 个 md）" : "") +
        (busy ? " · " + busy : "")
    );
  };

  const menuItems: CtxItem[] = readOnly ? [
    ...(cur?.bookId ? [{ key: "goto", label: "定位至书库" }] : []), { key: "diag", label: "存储诊断" }
  ] : [
    ...(cur ? [
      { key: "assoc", label: "关联书目", disabled: dirBad },
      ...(cur.bookId ? [{ key: "goto", label: "定位至书库" }] : []),
      { key: "exportOne", label: "导出当前文档…" },
      { key: "del", label: "删除书评", danger: true, disabled: dirBad }
    ] : []),
    { key: "renameAll", label: "规范文件命名…", sep: !!cur, disabled: dirBad },
    { key: "importFiles", label: "导入文档…" },
    { key: "importFolder", label: "导入目录…" },
    { key: "export", label: "导出全部书评…" },
    { key: "openDir", label: "打开书评目录" },
    ...(canManageLibrary ? [{ key: "fillFront", label: "补全前置元数据…", sep: true },
      { key: "stripFront", label: "移除前置元数据" }] : []),
    { key: "diag", label: "存储诊断", sep: true }
  ];

  const pickMenu = async (k: string) => {
    setMenu(null);
    if (k === "renameAll") return afterSavingEdits(doRenameAll);
    if (k === "importFiles" || k === "importFolder" || k === "export") return afterSavingEdits(() => runIo(k));
    if (k === "fillFront") return afterSavingEdits(doFillFront);
    if (k === "stripFront") {
      setStripAsk(true);
      return;
    }
    if (k === "openDir") {
      await api.openReviewDir();
      return;
    }
    if (k === "diag") diag();
    if (!cur) return;
    if (k === "del") setDel(cur);
    if (k === "exportOne") return afterSavingEdits(() => exportMd(cur));
    if (k === "goto" && cur.bookId) return afterSavingEdits(async () => onGoto(cur.bookId as string));
    if (k === "assoc") return openAssociation(cur);
  };

  const openCtx = (e: React.MouseEvent, r: ReviewRow) => {
    e.preventDefault();
    e.stopPropagation();
    const disabled = !!busy || saving || dirBad;
    const items: CtxItem[] = readOnly ? [{ key: "copy", label: "拷贝" }] : [
      { key: "assoc", label: "关联", disabled },
      { key: "rename", label: "更名", disabled },
      { key: "copy", label: "拷贝" },
      { key: "refresh", label: "刷新", disabled },
      { key: "del", label: "删除", danger: true, disabled }
    ];
    setCtx({ x: e.clientX, y: e.clientY, items, row: r });
  };

  const pickCtx = async (k: string) => {
    const r = ctx?.row;
    if (!r) return;
    if (k === "assoc") return openAssociation(r);
    if (k === "rename") return openRename(r);
    if (k === "refresh") return afterSavingEdits(doRefresh);
    if (k === "copy") {
      const text = keyOf(r) === curKey && editing
        ? draftRef.current
        : (await api.readReview(r.kind, r.id).catch(() => null))?.md;
      if (text === undefined) return say("读不到这篇书评");
      await copyText(text);
      say("已复制正文");
    }
    if (k === "del") setDel(r);
  };

  useEffect(() => {
    if (!reviewMenuRequest) return;
    setMenu({ x: reviewMenuRequest.x, y: reviewMenuRequest.y });
  }, [reviewMenuRequest]);

  useEffect(() => {
    if (!reviewRefreshNonce) return;
    if (readOnly) onChanged();
    else void afterSavingEdits(doRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewRefreshNonce]);

  useEffect(() => {
    setRefNotice("");
    if (!linkedQuoteRef || !cur || cur.id !== linkedQuoteRef.reviewId || !linkedQuoteRef.quote.trim()) return;
    const isPreview = editView === "preview" || (!editing && editView !== "source");
    if (!isPreview) return;
    const timer = window.requestAnimationFrame(() => {
      const container = editRootRef.current?.querySelector<HTMLElement>(".rvm-body .md");
      if (!container) return;
      container.querySelectorAll("mark.linked-quote").forEach((mark) => {
        const textNode = document.createTextNode(mark.textContent || "");
        mark.replaceWith(textNode);
      });
      container.normalize();
      const blocks = [...container.querySelectorAll<HTMLElement>("p, blockquote, h1, h2, h3, h4, h5, h6, li")];
      const needle = linkedQuoteRef.quote.trim();
      const hits: { el: HTMLElement; idx: number; pos: number }[] = [];
      blocks.forEach((el, idx) => {
        const txt = el.textContent || "";
        const pos = txt.indexOf(needle);
        if (pos >= 0) hits.push({ el, idx, pos });
      });
      const preferred = hits.filter((h) => h.idx === linkedQuoteRef.blockIndex);
      const chosen = preferred.length === 1 ? preferred[0] : hits.length === 1 ? hits[0] : null;
      if (!chosen) {
        setRefNotice("原段落已变动或无法唯一定位，笔记中仍保留原摘录。");
        return;
      }
      const walker = document.createTreeWalker(chosen.el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      let offset = 0;
      while (node) {
        const val = node.nodeValue || "";
        const at = val.indexOf(needle);
        if (at >= 0 || (offset <= chosen.pos && offset + val.length >= chosen.pos + needle.length)) {
          const start = at >= 0 ? at : chosen.pos - offset;
          const range = document.createRange();
          range.setStart(node, Math.max(0, start));
          range.setEnd(node, Math.min(val.length, start + needle.length));
          const mark = document.createElement("mark");
          mark.className = "linked-quote";
          try {
            range.surroundContents(mark);
            mark.scrollIntoView({ block: "nearest" });
            setRefNotice("");
          } catch {
            setRefNotice("原段落已变动或无法唯一定位，笔记中仍保留原摘录。");
          }
          return;
        }
        offset += val.length;
        node = walker.nextNode();
      }
      setRefNotice("原段落已变动或无法唯一定位，笔记中仍保留原摘录。");
    });
    return () => window.cancelAnimationFrame(timer);
  }, [linkedQuoteRef, cur, snap?.md, draft, editView, editing]);

  const handleSaveExcerpt = () => {
    if (!cur || !onSaveExcerpt) return;
    const bodyEl = editRootRef.current?.querySelector<HTMLElement>(".rvm-body .md, .rv-src-prev");
    const selection = window.getSelection();
    let quote = "";
    let blockIndex = -1;
    if (selection && bodyEl && selection.anchorNode && selection.focusNode &&
        bodyEl.contains(selection.anchorNode) && bodyEl.contains(selection.focusNode)) {
      const selected = selection.toString().trim();
      if (selected) {
        quote = selected;
        const blocks = [...bodyEl.querySelectorAll<HTMLElement>("p, blockquote, h1, h2, h3, h4, h5, h6, li")];
        blockIndex = blocks.findIndex((el) => el.contains(selection.anchorNode!));
      }
    }
    if (!quote) {
      const lines = (editing ? draft : snap?.md || "").split(/\r?\n/);
      const firstQuote = lines.find((line) => /^\s*>\s*\S/.test(line));
      if (firstQuote) quote = firstQuote.replace(/^\s*>\s*/, "").trim();
      else {
        const firstPara = lines.find((line) => line.trim() && !/^\s*(?:#{1,6}\s|[-*_]{3,}\s*$)/.test(line));
        quote = firstPara ? firstPara.trim().slice(0, 240) : "";
      }
    }
    if (!quote) {
      say("这篇书评还没有可摘录的文字");
      return;
    }
    onSaveExcerpt({
      reviewId: cur.id,
      bookId: cur.bookId ?? null,
      seriesId: cur.seriesId ?? null,
      quote,
      blockIndex
    });
  };

  const body = editing ? draft : snap?.md || "";
  const previewing = editView === "preview" || (!editing && editView !== "source");

  return (
    <div className={"rvlib" + (embedded ? " is-embedded" : "") + (dragging ? " rvlib-dragging" : "")}>
      {!embedded ? (
      <>
      <aside className="rvs" style={{ width: asideW }}>
        <div className="rvs-h">
          {onBackToAuthor && <button type="button" className="mini" onClick={() => void afterSavingEdits(async () => onBackToAuthor())}>← 作者页</button>}
          {!readOnly ? <button className="mini primary" onClick={addNew} title="新建一篇空书评，写完再挂到书上">
            新增
          </button> : null}
          <button className="mini" aria-expanded={!!sortMenu} onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setSortMenu({ x: r.left, y: r.bottom + 6 });
          }}>
            排序 ▾
          </button>
          <button className="mini" onClick={() => readOnly ? onChanged() : void afterSavingEdits(doRefresh)} disabled={!!busy || saving} title={readOnly ? "刷新列表" : "重新扫描书评文件夹"}>
            刷新
          </button>
          <button
            className="mini"
            title="书评筛选与文件管理"
            aria-expanded={!!menu}
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setMenu({ x: Math.max(8, r.left - 100), y: r.bottom + 6 });
            }}
          >
            更多 ▾
          </button>
        </div>
        <div className="rvs-list">
          {list.map((r) => (
            <div
              key={keyOf(r)}
              className={"rvi" + (cur && curKey === keyOf(r) ? " on" : "")}
              onClick={() => selectKey(keyOf(r))}
              onContextMenu={(e) => openCtx(e, r)}
            >
              <span className={`rvi-g is-${gradeOf(r)}`}>{GRADE_NAME[gradeOf(r)]}</span>
              <div className="rvi-b">
                <div className="rvi-t">
                  <span className="rvi-name">{fileNameOf(r)}</span>
                  {KIND_TAG[r.kind] ? <span className="rvi-badge">{KIND_TAG[r.kind]}</span> : null}
                </div>
                <div className="rvi-m">
                  {r.length ?? 0} 字 · {(r.happenedAt || "").slice(0, 10)}
                </div>
              </div>
            </div>
          ))}
          {list.length === 0 ? <div className="empty">没有符合条件的书评</div> : null}
        </div>
      </aside>

      <div
        className={"rvlib-resizer" + (dragging ? " on" : "")}
        role="separator"
        aria-label="书评列表宽度"
        aria-orientation="vertical"
        title="拖动调整书评列表宽度"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          const w = e.currentTarget.previousElementSibling?.getBoundingClientRect().width ?? asideW;
          dragRef.current = { x: e.clientX, w };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          setAsideW(Math.max(210, Math.min(560, drag.w + e.clientX - drag.x)));
        }}
        onLostPointerCapture={() => {
          dragRef.current = null;
          setDragging(false);
        }}
      />
      </>
      ) : null}

      <section className="rvm">
        {dirBad ? (
          <div className="empty">书评文件夹不可用：{dirInfo?.dir || "未设置"}。请检查目录后点「刷新」。</div>
        ) : cur ? (
          <>
            <div className="rvm-h">
              <span className={`rvm-g is-${gradeOf(cur)}`}>{GRADE_NAME[gradeOf(cur)]}</span>
              <h2 title={cur.title}>{fileNameOf(cur)}</h2>
              {!readOnly && cur.rating == null ? (
                <div className="rvm-gs">
                  {TIER_ORDER.map((g) => (
                    <button
                      key={g}
                      className={`gbtn is-${g}` + (gradeOf(cur) === g ? " on" : "")}
                      title={GRADE_NAME[g]}
                      onClick={() => setGradeOf(g)}
                    >
                      {GRADE_NAME[g]}
                    </button>
                  ))}
                </div>
              ) : null}
              <span className="spacer" />
              {cur.bookId ? (
                <button className="mini" onClick={() => onGoto(cur.bookId as string)}>
                  在书库中查看
                </button>
              ) : !readOnly ? (
                <button className="mini" disabled={saving || !!busy} onClick={() => void openAssociation(cur)}>
                  关联
                </button>
              ) : null}
              {!editing && onSaveExcerpt && cur.kind !== "orphan" ? (
                <button type="button" className="mini" onMouseDown={(e) => e.preventDefault()} onClick={handleSaveExcerpt}>
                  保存为摘录
                </button>
              ) : null}
              {editing ? (
                <>
                  <button className="mini primary" onClick={saveNow} disabled={saving} title="立刻保存，并把这篇写成书评文件夹里的 md">
                    保存
                  </button>
                  <button
                    className="mini"
                    onClick={undoNow}
                    disabled={saving || !undoRef.current}
                    title="回到进入编辑时或最近一次显式保存成功时的正文"
                  >
                    撤销
                  </button>
                </>
              ) : !readOnly ? (
                <button className="mini" disabled={saving || loading} onClick={startEdit}>
                  编辑
                </button>
              ) : null}
            </div>

            <ReviewFrontmatter
              key={curKey}
              fields={editing ? fmDraft : snap?.frontmatter || []}
              onChange={editing ? setFmDraft : undefined}
              disabled={saving}
              bookId={cur.bookId}
              seriesId={cur.seriesId}
              onOpenBook={onOpenBook}
            />

            {backlinks && backlinks.length > 0 && onOpenNote ? (
              <div className="rvm-links">
                <span>关联笔记</span>
                {backlinks.map((link) => (
                  <button
                    key={link.noteId}
                    type="button"
                    className="mini xs"
                    title={link.quoteSnapshot || link.title}
                    onClick={() => onOpenNote(link.noteId)}
                  >
                    {link.title} ↗
                  </button>
                ))}
              </div>
            ) : null}

            {refNotice ? (
              <div className="rvm-reference" role="status">{refNotice}</div>
            ) : null}

            <div className="rvm-edit" ref={editRootRef} style={{ "--rv-zoom": zoom } as CSSProperties}>
              <div className="rv-views">
                {editView === "source" ? (
                  <div className="rv-src">
                    <textarea
                      className="rv-src-ta"
                      aria-label="Markdown 源代码"
                      value={body}
                      readOnly={!editing || saving}
                      onChange={(e) => onDraft(e.target.value)}
                      spellCheck={false}
                    />
                    <div className="rv-src-prev md" dangerouslySetInnerHTML={{ __html: mdToHtml(body) }} />
                  </div>
                ) : previewing ? (
                  <div className="rvm-body">
                    {body.trim() ? (
                      <div className="md" dangerouslySetInnerHTML={{ __html: mdToHtml(body) }} />
                    ) : (
                      <div className="empty">{loading ? "读取中…" : "这篇书评暂无正文"}</div>
                    )}
                  </div>
                ) : (
                  <RichEditor key={curKey + ":" + editorEpoch} ref={richRef} md={draft} onChange={onDraft} readOnly={saving} />
                )}
              </div>
              <div className="rvm-foot">
                <button
                  className={"mini" + (editView === "source" ? " on" : "")}
                  aria-pressed={editView === "source"}
                  disabled={saving}
                  onClick={() => setEditView((view) => view === "source" ? (editing ? "rich" : "preview") : "source")}
                >
                  显示源代码
                </button>
                <button
                  className={"mini" + (previewing ? " on" : "")}
                  aria-pressed={previewing}
                  disabled={saving}
                  onClick={() => setEditView((view) => editing && view === "preview" ? "rich" : "preview")}
                >
                  预览
                </button>
                <span className="rvm-stat" role="status">
                  {body.length} 字{stat ? " · " + stat : editing ? " · 2 秒后自动保存" : ""}
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="empty">{busy || (loading ? "读取中…" : "左边挑一篇书评")}</div>
        )}
      </section>

      {conflict && conflict.key === curKey ? <>
        <div className="mask on" onClick={() => setConflict(null)} />
        <div className="cfm nas-draft-dialog" role="dialog" aria-label="书评保存冲突">
          <div className="cfm-t">这篇书评已在 NAS 上修改</div>
          <p>NAS 已保存</p><pre>{conflict.remote.md}</pre>
          <p>当前输入</p><pre>{draft}</pre>
          <div className="cfm-b">
            <button className="mini" onClick={() => setConflict(null)}>保留草稿</button>
            <button className="mini primary" disabled={saving} onClick={() => {
              void explicitSave(draft, "保存", frontmatterChanges(snap?.frontmatter || [], fmDraft), conflict.remote);
            }}>确认提交当前输入</button>
          </div>
        </div>
      </> : null}
      {ctx ? <CtxMenu x={ctx.x} y={ctx.y} items={ctx.items} onPick={pickCtx} onClose={() => setCtx(null)} /> : null}
      {sortMenu ? (
        <CtxMenu {...sortMenu}
          items={REVIEW_SORTS.map(({ key, label }) => ({
            key,
            label: label + (sort?.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : "")
          }))}
          onPick={(key) => {
            const selected = REVIEW_SORTS.find((item) => item.key === key);
            if (!selected) return;
            if (cur) setSelKey(keyOf(cur));
            setSort((prev) => ({ key: selected.key, dir: prev?.key === key ? -prev.dir : selected.dir }));
          }}
          onClose={() => setSortMenu(null)}
        />
      ) : null}
      {menu ? (
        <ToolPanel title="书评" width={236} pos={menu} onClose={() => setMenu(null)}>
          <div className="rv-more-prefs">
            <label>
              评价
              <select aria-label="书评评价筛选" value={grade} onChange={(e) => {
                const next = e.target.value;
                void afterSavingEdits(async () => setGrade(next));
              }}>
                {GRADES.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
              </select>
            </label>
            <span className="dim" title={dirInfo?.dir}>{dirInfo?.files ?? 0} 个 Markdown 文件</span>
          </div>
          <div className="rv-more-actions">
            {menuItems.map((item) => (
              <div key={item.key}>
                {item.sep ? <hr className="rv-more-sep" /> : null}
                <button
                  className={"mini" + (item.danger ? " danger" : "")}
                  disabled={item.disabled || !!busy || saving}
                  onClick={() => void pickMenu(item.key)}
                >
                  {item.label}
                </button>
              </div>
            ))}
          </div>
        </ToolPanel>
      ) : null}

      {rename ? (
        <>
          <div className="mask on" onClick={() => { if (!busy) setRename(null); }} />
          <form className="cadmin vp rv-rename" role="dialog" aria-modal="true" aria-label="更名书评" onSubmit={(event) => {
            event.preventDefault();
            void submitRename(rename);
          }}>
            <div className="cad-h"><h3>更名书评</h3></div>
            <div className="vp-b">
              <label className="vp-row">
                <span className="vp-l">文件名</span>
                <input className="vp-in" autoFocus disabled={!!busy} value={rename.name} onChange={(event) =>
                  setRename({ ...rename, name: event.target.value, error: "" })
                } />
              </label>
              {rename.error ? <div className="vp-err" role="alert">{rename.error}</div> : null}
            </div>
            <div className="cad-foot vp-foot">
              <button type="button" className="mini" disabled={!!busy} onClick={() => setRename(null)}>取消</button>
              <button type="submit" className="mini primary" disabled={!!busy}>更名</button>
            </div>
          </form>
        </>
      ) : null}

      {del ? (
        <Confirm
          text={"删除 Markdown 文件「" + fileNameOf(del) + "」？"}
          onOk={() => {
            void afterSavingEdits(() => doDelete(del));
            setDel(null);
          }}
          onCancel={() => setDel(null)}
        />
      ) : null}

      {association ? (
        <ReviewAssociationDialog title={fileNameOf(association)}
          initialKind={association.kind === "series" ? "series" : "book"}
          onConfirm={associate} onClose={() => setAssociation(null)} />
      ) : null}

      {stripAsk ? (
        <Confirm
          text="将移除所有 Markdown 书评顶部的前置元数据（正文保留，执行前自动备份整目录）。后续导入新书评时也不再自动写入，如需恢复可在菜单中点击「补全前置元数据」。"
          okText="确认移除"
          onOk={() => {
            setStripAsk(false);
            void afterSavingEdits(doStripFront);
          }}
          onCancel={() => setStripAsk(false)}
        />
      ) : null}

      {switchAsk !== undefined ? (
        <Confirm
          text="这篇书评有未保存的修改。确定切换书评并离开草稿？"
          okText="切换并离开"
          onOk={() => {
            const target = switchAsk;
            setSwitchAsk(undefined);
            commitSelectKey(target);
          }}
          onCancel={() => setSwitchAsk(undefined)}
        />
      ) : null}

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  );
}
