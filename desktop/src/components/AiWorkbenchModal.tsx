import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import api from "../api";
import {
  BOOK_AI_GROUPS,
  DEFAULT_BOOK_AI_PROMPT,
  type BookAiCandidate,
  type BookAiCategory,
  type BookAiPublicSettings
} from "../../shared/bookAi";
import { isSameSeriesVolume, type DraftBookInput, type NewBookInput, type NewBookOptions, type NewBookResult, type SeriesVolume } from "../../shared/bookCreation";
import { defaultPartLabels, editionReference, normalizeDoubanSubject, type BookEdition } from "../../shared/isbn";
import { stripMangaVolume } from "../../shared/bookAiClues";
import { normalizeIsbn } from "../../shared/isbnCore";
import { OWNERSHIP_STATES } from "../../shared/ownershipStates";
import type { CatNode, FieldDef } from "../../shared/types";
import { categoryTagStyle } from "./CategoryTagDialog";
import { useBookAiOutput } from "./BookAiOutput";
import "./AiWorkbenchModal.css";

const TOOL_LABEL: Record<string, string> = {
  wiki_search: "维基检索",
  wiki_read: "维基正文",
  douban_isbn_lookup: "豆瓣 ISBN",
  douban_lookup: "豆瓣检索",
  fallback_search: "回退检索"
};

const SERIES_COLS: { key: string; label: string; frozen?: boolean; w: number }[] = [
  { key: "seriesIndex", label: "卷号", frozen: true, w: 52 },
  { key: "title", label: "书名", frozen: true, w: 132 },
  { key: "originalTitle", label: "原作名", w: 118 },
  { key: "subtitle", label: "副标题", w: 108 },
  { key: "originalSubtitle", label: "原作副标题", w: 114 },
  { key: "states", label: "拥有状态", w: 88 },
  { key: "categories", label: "分类", w: 196 },
  { key: "publishDate", label: "首发日期", w: 94 },
  { key: "firstEditionPublisher", label: "初版出版社", w: 112 },
  { key: "firstEditionIsbn", label: "原版 ISBN", w: 132 },
  { key: "editionName", label: "版本名", w: 84 },
  { key: "editionIsbn", label: "现版 ISBN", w: 134 },
  { key: "editionPublisher", label: "现版出版社", w: 134 },
  { key: "editionPublishDate", label: "现版出版日期", w: 98 },
  { key: "editionBoxSet", label: "套装", w: 92 },
  { key: "editionPartCount", label: "册数", w: 58 },
  { key: "editionDoubanSubject", label: "豆瓣 Subject", w: 108 }
];

interface VolRow {
  id: string;
  include: boolean;
  seriesIndex: string;
  title: string;
  originalTitle: string;
  subtitle: string;
  originalSubtitle: string;
  states: string;
  categories: string[];
  publishDate: string;
  firstEditionPublisher: string;
  firstEditionIsbn: string;
  editionName: string;
  editionIsbn: string;
  editionPublisher: string;
  editionPublishDate: string;
  editionBoxSet: string;
  editionPartCount: string;
  editionDoubanSubject: string;
}

const blankVol = (idx = ""): VolRow => ({
  id: crypto.randomUUID(),
  include: true,
  seriesIndex: idx,
  title: "",
  originalTitle: "",
  subtitle: "",
  originalSubtitle: "",
  states: "",
  categories: [],
  publishDate: "",
  firstEditionPublisher: "",
  firstEditionIsbn: "",
  editionName: "",
  editionIsbn: "",
  editionPublisher: "",
  editionPublishDate: "",
  editionBoxSet: "",
  editionPartCount: "",
  editionDoubanSubject: ""
});

function parseBatchIsbns(text: string): { seriesIndex?: number; isbn: string }[] {
  const out: { seriesIndex?: number; isbn: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const match = line.match(/^(?:卷\s*)?(\d+(?:\.\d+)?)\s*[:：,，\s]\s*(.+)$/);
    const code = (match ? match[2] : line).trim();
    const isbn = normalizeIsbn(code) || code.replace(/[\s-]/g, "");
    if (!isbn) continue;
    out.push({
      ...(match ? { seriesIndex: Number(match[1]) } : {}),
      isbn
    });
  }
  return out;
}

function readSingleFromDraft(d?: DraftBookInput): VolRow {
  const ed = d?.editions?.[0];
  return {
    ...blankVol(d?.seriesIndex != null ? String(d.seriesIndex) : ""),
    title: d?.title || "",
    originalTitle: d?.originalTitle || "",
    subtitle: d?.subtitle || "",
    originalSubtitle: d?.originalSubtitle || "",
    states: d?.states?.[0] || "",
    categories: d?.categories ? [...d.categories] : [],
    publishDate: d?.publishDate || "",
    firstEditionPublisher: d?.firstEditionPublisher || "",
    firstEditionIsbn: d?.firstEditionIsbn?.isbn || "",
    editionName: ed?.name || "",
    editionIsbn: ed?.isbns?.find((x) => x.isbn.trim())?.isbn || "",
    editionPublisher: ed?.publisher || "",
    editionPublishDate: ed?.publishDate || "",
    editionBoxSet: ed?.boxSet || "",
    editionPartCount: ed && ed.partCount > 1 ? String(ed.partCount) : "",
    editionDoubanSubject: ed?.doubanSubject || ""
  };
}

function mergeCandidateIntoRow(cur: VolRow, item: BookAiCandidate, allowedCats: string[], overwrite: boolean): VolRow {
  const pick = (a: string, b?: string) => (b && (overwrite || !a.trim()) ? b : a);
  const ed = item.edition;
  const normalizedTitle = (value: string, suggested?: string) => {
    if (item.mediaType === "漫画" && item.seriesIndex != null && suggested) {
      const base = stripMangaVolume(value, item.seriesIndex).title;
      if (base !== value && base.normalize("NFKC") === suggested.normalize("NFKC")) return suggested;
    }
    return pick(value, suggested);
  };
  return {
    ...cur,
    title: normalizedTitle(cur.title, item.title),
    seriesIndex: item.seriesIndex != null && (overwrite || !cur.seriesIndex.trim()) ? String(item.seriesIndex) : cur.seriesIndex,
    originalTitle: normalizedTitle(cur.originalTitle, item.originalTitle),
    subtitle: pick(cur.subtitle, item.subtitle),
    originalSubtitle: pick(cur.originalSubtitle, item.originalSubtitle),
    publishDate: pick(cur.publishDate, item.publishDate),
    firstEditionPublisher: pick(cur.firstEditionPublisher, item.firstEditionPublisher),
    firstEditionIsbn: pick(cur.firstEditionIsbn, item.firstEditionIsbn),
    editionName: pick(cur.editionName, ed?.name),
    editionIsbn: pick(cur.editionIsbn, ed?.isbn),
    editionPublisher: pick(cur.editionPublisher, ed?.publisher),
    editionPublishDate: pick(cur.editionPublishDate, ed?.publishDate),
    editionBoxSet: pick(cur.editionBoxSet, ed?.boxSet),
    editionPartCount: pick(cur.editionPartCount, ed?.partCount == null ? undefined : String(ed.partCount)),
    editionDoubanSubject: pick(cur.editionDoubanSubject, ed?.doubanSubject),
    categories: allowedCats.length && (overwrite || cur.categories.length === 0) ? [...new Set(allowedCats)] : cur.categories
  };
}

function rowToEdition(r: VolRow, existing?: BookEdition): BookEdition | undefined {
  const hasAny = r.editionName.trim() || r.editionIsbn.trim() || r.editionPublisher.trim() ||
    r.editionPublishDate.trim() || r.editionBoxSet.trim() || r.editionPartCount.trim() || r.editionDoubanSubject.trim();
  if (!hasAny) return undefined;
  const isbn = r.editionIsbn.trim();
  const partCount = Math.min(20, Math.max(1, Number(r.editionPartCount) || existing?.partCount || 1));
  const existingIsbns = existing?.isbns || [];
  const firstWithIsbn = existingIsbns.findIndex((part) => Boolean(part.isbn.trim()));
  const indexedIsbn = firstWithIsbn >= 0 && firstWithIsbn < partCount ? firstWithIsbn : 0;
  const labels = defaultPartLabels(partCount);
  const isbns = Array.from({ length: partCount }, (_, index) => ({
    label: partCount === 1 ? "" : existingIsbns[index]?.label || labels[index],
    isbn: index === indexedIsbn && isbn ? normalizeIsbn(isbn) || isbn : existingIsbns[index]?.isbn || ""
  }));
  return {
    name: r.editionName.trim(),
    publishDate: r.editionPublishDate.trim(),
    publisher: r.editionPublisher.trim(),
    partCount,
    isbns: partCount > 1 || isbn || existingIsbns.length ? isbns : [],
    boxSet: r.editionBoxSet.trim(),
    shelfLocation: "",
    ...(r.editionDoubanSubject.trim() ? { doubanSubject: normalizeDoubanSubject(r.editionDoubanSubject) || r.editionDoubanSubject.trim() } : {})
  };
}

export interface AiWorkbenchProps {
  open: boolean;
  initialMode: "single" | "series";
  purpose?: "new" | "draft" | "existing";
  initialSeriesId?: number;
  initialDraft?: DraftBookInput;
  fields: FieldDef[];
  cats: CatNode[];
  canCreateCategory: boolean;
  canEditField?: (field: FieldDef) => boolean;
  onClose: () => void;
  onSaveNew?: (input: DraftBookInput) => Promise<{ ok: boolean; msg?: string }>;
  onApplyDraft?: (patch: DraftBookInput) => void;
  onOpenInDrawer?: (draft: DraftBookInput) => void;
  onCreateSeries?: (input: NewBookInput) => Promise<NewBookResult>;
  onCategoriesCreated?: () => void;
}

export default function AiWorkbenchModal({
  open,
  initialMode,
  purpose = "new",
  initialSeriesId,
  initialDraft,
  fields,
  cats,
  canCreateCategory,
  onClose,
  onSaveNew,
  onApplyDraft,
  onOpenInDrawer,
  onCreateSeries,
  onCategoriesCreated
}: AiWorkbenchProps) {
  const [mode, setMode] = useState<"single" | "series">(initialMode);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [traceOpen, setTraceOpen] = useState(false);
  const [showSkill, setShowSkill] = useState(false);
  const [settings, setSettings] = useState<BookAiPublicSettings>();
  const [wikiOn, setWikiOn] = useState(true);
  const [doubanOn, setDoubanOn] = useState(false);
  const [overwrite, setOverwrite] = useState(false);
  const [candidates, setCandidates] = useState<BookAiCandidate[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [newCats, setNewCats] = useState<(BookAiCategory & { checked: boolean })[]>([]);

  // 单本线索与草稿
  const [singleClueTitle, setSingleClueTitle] = useState(initialDraft?.title || "");
  const [singleClueAuthor, setSingleClueAuthor] = useState(initialDraft?.authors?.join("、") || "");
  const [singleClueFirstIsbn, setSingleClueFirstIsbn] = useState(initialDraft?.firstEditionIsbn?.isbn || "");
  const [singleClueEditionIsbn, setSingleClueEditionIsbn] = useState(
    initialDraft?.editions?.[0]?.isbns?.find((x) => x.isbn.trim())?.isbn || ""
  );
  const [singleAuthorOriginals, setSingleAuthorOriginals] = useState(initialDraft?.authorOriginals?.join("、") || "");
  const [singleCountry, setSingleCountry] = useState(initialDraft?.country || "");
  const [singleMediaType, setSingleMediaType] = useState<"小说" | "漫画">(
    initialDraft?.mediaType === "漫画" ? "漫画" : "小说"
  );
  const singleMediaEdited = useRef(false);
  const [singleSeriesName, setSingleSeriesName] = useState(initialDraft?.seriesName || "");
  const [singleSeriesOriginal, setSingleSeriesOriginal] = useState(initialDraft?.seriesOriginal || "");
  const [singleRow, setSingleRow] = useState<VolRow>(() => readSingleFromDraft(initialDraft));

  // 系列选项与共享信息
  const [seriesOptions, setSeriesOptions] = useState<NewBookOptions["series"]>([]);
  const [selectedSeriesId, setSelectedSeriesId] = useState<number>(initialSeriesId || 0);
  const [existingMembers, setExistingMembers] = useState<{ title: string; originalTitle: string; seriesIndex: number | null }[]>([]);
  const [sharedSeriesName, setSharedSeriesName] = useState(initialDraft?.seriesName || "");
  const [sharedSeriesOriginal, setSharedSeriesOriginal] = useState(initialDraft?.seriesOriginal || "");
  const [sharedAuthors, setSharedAuthors] = useState(initialDraft?.authors?.join("、") || "");
  const [sharedAuthorOriginals, setSharedAuthorOriginals] = useState(initialDraft?.authorOriginals?.join("、") || "");
  const [sharedCountry, setSharedCountry] = useState(initialDraft?.country || "");
  const [sharedMediaType, setSharedMediaType] = useState<"小说" | "漫画">(
    initialDraft?.mediaType === "漫画" ? "漫画" : "小说"
  );
  const [sharedCats, setSharedCats] = useState<string[]>(initialDraft?.categories ? [...initialDraft.categories] : []);
  const [volRows, setVolRows] = useState<VolRow[]>([blankVol("1")]);
  const [hiddenCols, setHiddenCols] = useState<Record<string, boolean>>({});
  const [colsOpen, setColsOpen] = useState(false);
  const [showBatchIsbn, setShowBatchIsbn] = useState(false);
  const [batchIsbnText, setBatchIsbnText] = useState("");
  const [catPicker, setCatPicker] = useState<{ scope: string; left: number; top: number } | null>(null);

  const jobRef = useRef<string>();
  const wasOpenRef = useRef(false);
  const sharedCatsRef = useRef<string[]>(sharedCats);
  sharedCatsRef.current = sharedCats;
  const canUseSeries = purpose === "new" && Boolean(onCreateSeries || onSaveNew);
  const stream = useBookAiOutput();
  const colsRef = useRef<HTMLDivElement>(null);

  const stateOptions = useMemo(() => {
    const f = fields.find((x) => x.patchKey === "states");
    return f?.options?.map((o) => o.name) ?? [...OWNERSHIP_STATES];
  }, [fields]);

  const catGroups = useMemo(() => {
    const roots = cats.filter((c) => c.parentId == null);
    return roots.map((root) => ({
      id: root.id,
      name: root.name,
      color: root.color,
      items: cats.filter((c) => c.parentId === root.id)
    })).filter((g) => g.items.length > 0 || (BOOK_AI_GROUPS as readonly string[]).includes(g.name));
  }, [cats]);

  const knownCategories = useMemo<BookAiCategory[]>(() => {
    return BOOK_AI_GROUPS.flatMap((group) => {
      const root = cats.find((c) => c.parentId == null && c.name === group);
      return root ? cats.filter((c) => c.parentId === root.id).map(({ name }) => ({ group, name })) : [];
    });
  }, [cats]);

  const catColorOf = (name: string) => cats.find((c) => c.name === name)?.color;

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setMode(canUseSeries ? initialMode : "single");
    setSelectedSeriesId(initialSeriesId || 0);
    setExistingMembers([]);
    setError("");
    setMessage("");
    setCandidates([]);
    setSelectedIdx(0);
    setNewCats([]);
    setCatPicker(null);
    setColsOpen(false);
    setShowBatchIsbn(false);
    const firstIsbn = initialDraft?.firstEditionIsbn?.isbn || "";
    const edIsbn = initialDraft?.editions?.[0]?.isbns?.find((x) => x.isbn.trim())?.isbn || "";
    setSingleClueTitle(initialDraft?.title || "");
    setSingleClueAuthor(initialDraft?.authors?.join("、") || "");
    setSingleClueFirstIsbn(firstIsbn);
    setSingleClueEditionIsbn(edIsbn);
    setSingleAuthorOriginals(initialDraft?.authorOriginals?.join("、") || "");
    setSingleCountry(initialDraft?.country || "");
    setSingleMediaType(initialDraft?.mediaType === "漫画" ? "漫画" : "小说");
    singleMediaEdited.current = false;
    setSingleSeriesName(initialDraft?.seriesName || "");
    setSingleSeriesOriginal(initialDraft?.seriesOriginal || "");
    setSingleRow(readSingleFromDraft(initialDraft));
    setSharedSeriesName(initialDraft?.seriesName || "");
    setSharedSeriesOriginal(initialDraft?.seriesOriginal || "");
    setSharedAuthors(initialDraft?.authors?.join("、") || "");
    setSharedAuthorOriginals(initialDraft?.authorOriginals?.join("、") || "");
    setSharedCountry(initialDraft?.country || "");
    setSharedMediaType(initialDraft?.mediaType === "漫画" ? "漫画" : "小说");
    setSharedCats(initialDraft?.categories ? [...initialDraft.categories] : []);
    const edSubject = initialDraft?.editions?.[0]?.doubanSubject;
    setDoubanOn(Boolean(edIsbn || edSubject));
    setOverwrite(false);
    setTraceOpen(false);
    void window.bookAi.settings().then((r) => {
      if (r.ok) {
        setSettings(r.value);
        setWikiOn(r.value.wiki !== false);
        if (edIsbn || edSubject) setDoubanOn(true);
      }
    }).catch(() => undefined);
    void api.newBookOptions().then((opts) => {
      setSeriesOptions(opts.series);
      if (initialSeriesId) {
        const match = opts.series.find((s) => s.id === initialSeriesId);
        if (match) {
          setSharedSeriesName(match.name);
          setSharedMediaType(match.mediaType === "漫画" ? "漫画" : "小说");
        }
      }
    }).catch(() => undefined);
  }, [open, initialMode, initialSeriesId, initialDraft]);

  useEffect(() => {
    if (!open || !selectedSeriesId || mode !== "series") {
      setExistingMembers([]);
      return;
    }
    let active = true;
    const match = seriesOptions.find((s) => s.id === selectedSeriesId);
    if (match) {
      setSharedSeriesName(match.name);
      setSharedMediaType(match.mediaType === "漫画" ? "漫画" : "小说");
    }
    void api.seriesBooks(selectedSeriesId).then((books) => {
      if (!active) return;
      setExistingMembers(books.map((b) => ({
        title: b.title,
        originalTitle: b.originalTitle || "",
        seriesIndex: b.seriesIndex ?? null
      })));
      if (!books.length) return;
      const sample = books[0];
      setSharedSeriesOriginal((prev) => prev || sample.seriesOriginal || "");
      setSharedAuthors((prev) => prev || sample.authors.join("、"));
      setSharedAuthorOriginals((prev) => prev || (sample.authorOriginals?.join("、") || ""));
      setSharedCountry((prev) => prev || sample.country || "");
    }).catch(() => undefined);
    return () => { active = false; };
  }, [open, selectedSeriesId, mode, seriesOptions]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (catPicker) { setCatPicker(null); return; }
        if (colsOpen) { setColsOpen(false); return; }
        onClose();
      }
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (catPicker && !target.closest("[data-aiwb-cat-portal]") && !target.closest("[data-aiwb-cat-trigger]")) {
        setCatPicker(null);
      }
      if (colsOpen && colsRef.current && !colsRef.current.contains(target)) {
        setColsOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open, catPicker, colsOpen, onClose]);

  useEffect(() => () => {
    if (jobRef.current) window.bookAi.cancel(jobRef.current);
  }, []);

  if (!open) return null;

  const cancelJob = () => {
    if (jobRef.current) window.bookAi.cancel(jobRef.current);
    jobRef.current = undefined;
    setRunning(false);
  };

  const syncSharedCommonCats = (rows: VolRow[]) => {
    const active = rows.filter((r) => r.include);
    if (!active.length || active.some((r) => r.categories.length === 0)) return [];
    const common = active[0].categories.filter((c) => active.every((r) => r.categories.includes(c)));
    const added = common.filter((c) => !sharedCatsRef.current.includes(c));
    if (added.length) {
      const next = [...new Set([...sharedCatsRef.current, ...added])];
      sharedCatsRef.current = next;
      setSharedCats((prev) => [...new Set([...prev, ...added])]);
    }
    return added;
  };

  const collectProposedNewCats = (items: BookAiCandidate[]) => {
    const seen = new Set<string>();
    const list: (BookAiCategory & { checked: boolean })[] = [];
    for (const item of items) {
      for (const cat of item.categories) {
        const exists = cats.some((existing) => existing.name === cat.name);
        const key = `${cat.group}::${cat.name}`;
        if (!exists && !seen.has(key)) {
          seen.add(key);
          list.push({ ...cat, checked: false });
        }
      }
    }
    if (list.length) {
      setNewCats((prev) => {
        const map = new Map(prev.map((x) => [`${x.group}::${x.name}`, x]));
        for (const item of list) {
          const k = `${item.group}::${item.name}`;
          if (!map.has(k)) map.set(k, item);
        }
        return [...map.values()];
      });
    }
  };

  const allowedCatNamesFor = (item: BookAiCandidate) => {
    const checkedNew = newCats.filter((n) => n.checked).map((n) => n.name);
    const matched = item.categories
      .filter(({ group, name }) => knownCategories.some((k) => k.group === group && k.name === name))
      .map(({ name }) => name);
    return [...new Set([...matched, ...item.categories.filter((c) => checkedNew.includes(c.name)).map((c) => c.name)])];
  };

  const applySingleCandidate = (item: BookAiCandidate, forceOverwrite = overwrite) => {
    const allowed = allowedCatNamesFor(item);
    setSingleRow((cur) => mergeCandidateIntoRow(cur, item, allowed, forceOverwrite));
    if (item.authors.length && (forceOverwrite || !singleClueAuthor.trim())) setSingleClueAuthor(item.authors.join("、"));
    if (item.authorOriginals?.length && (forceOverwrite || !singleAuthorOriginals.trim())) setSingleAuthorOriginals(item.authorOriginals.join("、"));
    if (item.country && (forceOverwrite || !singleCountry.trim())) setSingleCountry(item.country);
    if (item.mediaType && (forceOverwrite || (purpose !== "existing" && !singleMediaEdited.current))) {
      setSingleMediaType(item.mediaType === "漫画" ? "漫画" : "小说");
    }
    if (item.seriesName && (forceOverwrite || !singleSeriesName.trim())) setSingleSeriesName(item.seriesName);
    if (item.seriesOriginal && (forceOverwrite || !singleSeriesOriginal.trim() ||
      singleSeriesOriginal.trim() === singleSeriesName.trim())) setSingleSeriesOriginal(item.seriesOriginal);
  };

  const mergeSeriesResults = (items: BookAiCandidate[], targetRowId?: string) => {
    if (!items.length) return;
    const first = items[0];
    if (first.seriesName && (overwrite || !sharedSeriesName.trim())) setSharedSeriesName(first.seriesName);
    if (first.seriesOriginal && (overwrite || !sharedSeriesOriginal.trim())) setSharedSeriesOriginal(first.seriesOriginal);
    if (first.authors.length && (overwrite || !sharedAuthors.trim())) setSharedAuthors(first.authors.join("、"));
    if (first.authorOriginals?.length && (overwrite || !sharedAuthorOriginals.trim())) setSharedAuthorOriginals(first.authorOriginals.join("、"));
    if (first.country && (overwrite || !sharedCountry.trim())) setSharedCountry(first.country);
    if (first.mediaType && (overwrite || !sharedMediaType)) setSharedMediaType(first.mediaType === "漫画" ? "漫画" : "小说");

    setVolRows((current) => {
      const updated = [...current];
      for (const item of items) {
        let idx = targetRowId ? updated.findIndex((r) => r.id === targetRowId) : -1;
        if (idx < 0 && item.edition?.isbn) {
          const norm = normalizeIsbn(item.edition.isbn);
          idx = updated.findIndex((r) => r.editionIsbn && (normalizeIsbn(r.editionIsbn) || r.editionIsbn) === (norm || item.edition!.isbn));
        }
        if (idx < 0 && item.firstEditionIsbn) {
          const norm = normalizeIsbn(item.firstEditionIsbn);
          idx = updated.findIndex((r) => r.firstEditionIsbn && (normalizeIsbn(r.firstEditionIsbn) || r.firstEditionIsbn) === (norm || item.firstEditionIsbn));
        }
        if (idx < 0) {
          idx = updated.findIndex((r) => isSameSeriesVolume(
            { title: r.title, originalTitle: r.originalTitle, seriesIndex: r.seriesIndex ? Number(r.seriesIndex) : null },
            { title: item.title, originalTitle: item.originalTitle, seriesIndex: item.seriesIndex ?? null }
          ));
        }
        if (idx < 0) idx = updated.findIndex((r) => !r.title.trim() && !r.editionIsbn.trim());
        const allowed = allowedCatNamesFor(item);
        if (idx >= 0) {
          updated[idx] = mergeCandidateIntoRow(updated[idx], item, allowed, overwrite);
        } else if (updated.length < 100) {
          updated.push(mergeCandidateIntoRow(blankVol(item.seriesIndex != null ? String(item.seriesIndex) : ""), item, allowed, true));
        }
      }
      const synced = syncSharedCommonCats(updated);
      if (synced.length) setMessage(`已补全并同步共有分类「${synced.join("、")}」至系列共享`);
      return updated;
    });
  };

  async function runAi(targetRow?: VolRow) {
    setError("");
    const id = crypto.randomUUID();
    const isSeries = mode === "series";
    const queryTitle = targetRow
      ? (targetRow.title.trim() || sharedSeriesName.trim())
      : (isSeries ? sharedSeriesName.trim() : (singleClueTitle.trim() || singleRow.title.trim()));
    const queryAuthor = isSeries ? sharedAuthors.trim() : singleClueAuthor.trim();
    const firstIsbn = targetRow ? targetRow.firstEditionIsbn.trim() : singleClueFirstIsbn.trim();
    const ref = editionReference(targetRow ? targetRow.editionIsbn : singleClueEditionIsbn);
    const edIsbn = ref && "isbn" in ref ? ref.isbn : "";
    const edSubject = (ref && "doubanSubject" in ref ? ref.doubanSubject : "") ||
      (!isSeries || targetRow ? normalizeDoubanSubject(targetRow?.editionDoubanSubject || singleRow.editionDoubanSubject) || "" : "");
    if (!isSeries && singleClueEditionIsbn.trim() && !ref) {
      setError("藏本 ISBN 或豆瓣条目格式无效");
      return;
    }
    const edIsbns = isSeries && !targetRow
      ? volRows.map((r) => r.editionIsbn.trim()).filter(Boolean)
      : (edIsbn ? [edIsbn] : []);

    if (!queryTitle && !firstIsbn && !edIsbns.length && !edSubject) {
      setError("请至少输入书名、系列名、ISBN 或豆瓣条目");
      return;
    }

    cancelJob();
    jobRef.current = id;
    stream.begin(id);
    setRunning(true);
    setTraceOpen(true);
    setMessage(targetRow ? `正在补全「${targetRow.title || `第 ${targetRow.seriesIndex || "?"} 卷`}」…` : "正在检索书目资料…");

    try {
      const result = await window.bookAi.fill({
        id,
        title: queryTitle,
        author: queryAuthor,
        ...(firstIsbn ? { firstEditionIsbn: firstIsbn } : {}),
        ...(edIsbn ? { editionIsbn: edIsbn } : {}),
        ...(edSubject ? { editionDoubanSubject: edSubject } : {}),
        ...(edIsbns.length > 0 ? { editionIsbns: edIsbns } : {}),
        ...(isSeries && !targetRow ? {
          series: {
            originalName: sharedSeriesOriginal.trim(),
            members: selectedSeriesId ? existingMembers : []
          },
          draftVolumes: volRows
            .filter((r) => r.title.trim() || r.seriesIndex.trim() || r.firstEditionIsbn.trim() || r.editionIsbn.trim())
            .map((r) => ({
              title: r.title.trim() || undefined,
              seriesIndex: r.seriesIndex ? Number(r.seriesIndex) : null,
              firstEditionIsbn: r.firstEditionIsbn.trim() || undefined,
              editionIsbn: r.editionIsbn.trim() || undefined
            }))
        } : {}),
        toolsOverride: {
          wiki: wikiOn,
          doubanIsbn: doubanOn
        },
        categories: knownCategories
      });
      if (jobRef.current !== id) return;
      jobRef.current = undefined;
      if (!result.ok) {
        setError(result.message);
        setMessage("");
        return;
      }
      setCandidates(result.value);
      setSelectedIdx(0);
      collectProposedNewCats(result.value);
      if (!result.value.length) {
        setMessage("未检索到可确认的书目资料");
        return;
      }
      if (!isSeries) {
        applySingleCandidate(result.value[0], overwrite);
        setMessage(result.value.length > 1
          ? `找到 ${result.value.length} 个候选，已先填入第 1 项，可切换或展开为系列`
          : (overwrite ? "补全完成（已覆盖已有字段）" : "补全完成（已保留已填字段）"));
      } else {
        mergeSeriesResults(result.value, targetRow?.id);
        setMessage(targetRow
          ? (overwrite ? "单卷重补完成（已覆盖）" : "单卷补全完成（仅补空白）")
          : `已合并 ${result.value.length} 卷资料`);
      }
    } catch {
      if (jobRef.current === id) setError("AI 补全失败，已有草稿已保留");
    } finally {
      if (!jobRef.current || jobRef.current === id) {
        jobRef.current = undefined;
        setRunning(false);
      }
    }
  }

  function promoteToSeries() {
    const activeCand = candidates[selectedIdx];
    setSharedSeriesName(singleSeriesName || activeCand?.seriesName || singleRow.title);
    setSharedSeriesOriginal(singleSeriesOriginal || activeCand?.seriesOriginal || "");
    setSharedAuthors(singleClueAuthor || activeCand?.authors.join("、") || "");
    setSharedAuthorOriginals(singleAuthorOriginals || activeCand?.authorOriginals?.join("、") || "");
    setSharedCountry(singleCountry || activeCand?.country || "");
    setSharedMediaType(singleMediaType);
    setSharedCats([...singleRow.categories]);

    if (candidates.length > 1) {
      const nextRows = candidates.map((item) =>
        mergeCandidateIntoRow(blankVol(item.seriesIndex != null ? String(item.seriesIndex) : ""), item, allowedCatNamesFor(item), true)
      );
      setVolRows(nextRows);
      syncSharedCommonCats(nextRows);
    } else {
      setVolRows([singleRow, blankVol("")]);
    }
    setMode("series");
    setCatPicker(null);
  }

  async function ensureCheckedNewCategories(): Promise<string[]> {
    const picked = newCats.filter((n) => n.checked);
    if (!picked.length || !canCreateCategory) return [];
    const createdNames: string[] = [];
    for (const item of picked) {
      if (cats.some((c) => c.name === item.name)) {
        createdNames.push(item.name);
        continue;
      }
      const root = cats.find((c) => c.parentId == null && c.name === item.group);
      const res = await api.createCategory(item.name, root?.id ?? null);
      if (res.ok) createdNames.push(item.name);
    }
    if (createdNames.length) onCategoriesCreated?.();
    return createdNames;
  }

  function buildSingleDraft(extraCats: string[] = []): DraftBookInput {
    const prevEds = initialDraft?.editions;
    const ed = rowToEdition(singleRow, prevEds?.[0]);
    let nextEditions: BookEdition[] | undefined;
    if (prevEds?.length) {
      if (ed) {
        const cloned = prevEds.map((item) => ({ ...item, isbns: item.isbns.map((x) => ({ ...x })) }));
        const first = cloned[0];
        cloned[0] = {
          ...first,
          name: ed.name || first.name,
          publishDate: ed.publishDate || first.publishDate,
          publisher: ed.publisher || first.publisher,
          boxSet: ed.boxSet || first.boxSet,
          ...(ed.doubanSubject || first.doubanSubject ? { doubanSubject: ed.doubanSubject || first.doubanSubject } : {}),
          partCount: ed.partCount,
          isbns: ed.isbns
        };
        nextEditions = cloned;
      }
    } else if (ed) {
      nextEditions = [ed];
    }
    const authors = singleClueAuthor.split(/[、,，/]+/).map((s) => s.trim()).filter(Boolean);
    const authorOriginals = singleAuthorOriginals.split(/[、，]+/).map((s) => s.trim()).filter(Boolean);
    const mergedCats = [...new Set([...singleRow.categories, ...extraCats])];
    const keepOriginalStates = purpose !== "new" && Boolean(initialDraft?.states?.length) &&
      singleRow.states === (initialDraft?.states?.[0] || "");
    const nextStates = keepOriginalStates ? undefined : (singleRow.states ? [singleRow.states] : undefined);
    const raw: DraftBookInput = {
      title: singleRow.title.trim() || singleClueTitle.trim(),
      originalTitle: singleRow.originalTitle.trim() || undefined,
      subtitle: singleRow.subtitle.trim() || undefined,
      originalSubtitle: singleRow.originalSubtitle.trim() || undefined,
      authors,
      ...(authorOriginals.length ? { authorOriginals } : {}),
      country: singleCountry.trim() || undefined,
      mediaType: singleMediaType,
      seriesName: singleSeriesName.trim() || undefined,
      seriesOriginal: singleSeriesOriginal.trim() || undefined,
      seriesIndex: singleRow.seriesIndex.trim() ? Number(singleRow.seriesIndex) : undefined,
      publishDate: singleRow.publishDate.trim() || undefined,
      firstEditionPublisher: singleRow.firstEditionPublisher.trim() || undefined,
      firstEditionIsbn: singleRow.firstEditionIsbn.trim()
        ? { isbn: normalizeIsbn(singleRow.firstEditionIsbn) || singleRow.firstEditionIsbn.trim() }
        : undefined,
      editions: nextEditions,
      states: nextStates,
      categories: mergedCats.length ? mergedCats : undefined,
      ...(newCats.some((n) => n.checked) ? { newCategories: newCats.filter((n) => n.checked).map(({ group, name }) => ({ group, name })) } : {})
    };
    if (purpose !== "existing") return raw;
    const prev = initialDraft ?? {};
    const patch: DraftBookInput = {};
    const setIfChanged = <K extends keyof DraftBookInput>(key: K, val: DraftBookInput[K], prevVal: unknown) => {
      if (val === undefined) return;
      if (typeof val === "string" && !val.trim()) return;
      if (Array.isArray(val) && val.length === 0) return;
      if (JSON.stringify(val) === JSON.stringify(prevVal)) return;
      patch[key] = val;
    };
    setIfChanged("title", raw.title, prev.title);
    setIfChanged("originalTitle", raw.originalTitle, prev.originalTitle);
    setIfChanged("subtitle", raw.subtitle, prev.subtitle);
    setIfChanged("originalSubtitle", raw.originalSubtitle, prev.originalSubtitle);
    setIfChanged("authors", raw.authors, prev.authors);
    setIfChanged("authorOriginals", raw.authorOriginals, prev.authorOriginals);
    setIfChanged("country", raw.country, prev.country);
    setIfChanged("mediaType", raw.mediaType, prev.mediaType);
    setIfChanged("seriesName", raw.seriesName, prev.seriesName);
    setIfChanged("seriesOriginal", raw.seriesOriginal, prev.seriesOriginal);
    setIfChanged("seriesIndex", raw.seriesIndex, prev.seriesIndex);
    setIfChanged("publishDate", raw.publishDate, prev.publishDate);
    setIfChanged("firstEditionPublisher", raw.firstEditionPublisher, prev.firstEditionPublisher);
    setIfChanged("firstEditionIsbn", raw.firstEditionIsbn, prev.firstEditionIsbn);
    setIfChanged("editions", raw.editions, prev.editions);
    setIfChanged("states", raw.states, prev.states);
    setIfChanged("categories", raw.categories, prev.categories);
    return patch;
  }

  async function submitSingle() {
    setError("");
    const count = Number(singleRow.editionPartCount);
    if (singleRow.editionPartCount && (!Number.isInteger(count) || count < 1 || count > 20)) {
      setError("藏本册数须为 1～20 的整数");
      return;
    }
    if (purpose === "draft" || purpose === "existing") {
      if (purpose === "existing" && newCats.some((n) => n.checked) && canCreateCategory) {
        setSaving(true);
        try {
          const created = await ensureCheckedNewCategories();
          onApplyDraft?.(buildSingleDraft(created));
          onClose();
        } finally { setSaving(false); }
        return;
      }
      onApplyDraft?.(buildSingleDraft());
      onClose();
      return;
    }
    if (!onSaveNew) return;
    const draft = buildSingleDraft();
    if (!draft.title?.trim()) { setError("请先填写书名"); return; }
    setSaving(true);
    try {
      const res = await onSaveNew(draft);
      if (!res.ok) setError(res.msg || "入库失败");
      else onClose();
    } catch { setError("入库失败，请稍后重试"); }
    finally { setSaving(false); }
  }

  async function submitSeries() {
    setError("");
    const active = volRows.filter((r) => r.include && (r.title.trim() || r.originalTitle.trim()));
    if (!active.length) { setError("请至少勾选并填写一卷书名"); return; }
    if (active.some((r) => !r.title.trim())) { setError("请填写所有勾选卷册的中文书名"); return; }
    if (active.some((r) => r.editionPartCount && (!Number.isInteger(Number(r.editionPartCount)) ||
        Number(r.editionPartCount) < 1 || Number(r.editionPartCount) > 20))) {
      setError("藏本册数须为 1～20 的整数");
      return;
    }
    setSaving(true);
    try {
      const createdNew = await ensureCheckedNewCategories();
      const authors = sharedAuthors.split(/[、,，/]+/).map((s) => s.trim()).filter(Boolean);
      const authorOriginals = sharedAuthorOriginals.split(/[、，]+/).map((s) => s.trim()).filter(Boolean);
      if (selectedSeriesId && onCreateSeries) {
        const volumes: SeriesVolume[] = active.map((r) => {
          const ed = rowToEdition(r);
          const mergedCats = [...new Set([...r.categories, ...createdNew])];
          return {
            title: r.title.trim(),
            originalTitle: r.originalTitle.trim() || undefined,
            subtitle: r.subtitle.trim() || undefined,
            originalSubtitle: r.originalSubtitle.trim() || undefined,
            seriesIndex: r.seriesIndex.trim() ? Number(r.seriesIndex) : null,
            publishDate: r.publishDate.trim() || undefined,
            firstEditionPublisher: r.firstEditionPublisher.trim() || undefined,
            firstEditionIsbn: r.firstEditionIsbn.trim()
              ? { isbn: normalizeIsbn(r.firstEditionIsbn) || r.firstEditionIsbn.trim() }
              : undefined,
            editions: ed ? [ed] : undefined,
            ...(authors.length ? { authors } : {}),
            ...(authorOriginals.length ? { authorOriginals } : {}),
            country: sharedCountry.trim() || undefined,
            states: r.states ? [r.states] : undefined,
            categories: mergedCats.length ? mergedCats : undefined
          };
        });
        const res = await onCreateSeries({ mode: "series-complete", seriesId: selectedSeriesId, volumes });
        if (!res.ok) { setError(res.msg || "批量入库失败"); return; }
        onClose();
      } else if (onSaveNew) {
        for (const r of active) {
          const ed = rowToEdition(r);
          const mergedCats = [...new Set([...r.categories, ...createdNew])];
          const res = await onSaveNew({
            title: r.title.trim(),
            originalTitle: r.originalTitle.trim() || undefined,
            subtitle: r.subtitle.trim() || undefined,
            originalSubtitle: r.originalSubtitle.trim() || undefined,
            seriesName: sharedSeriesName.trim() || undefined,
            seriesOriginal: sharedSeriesOriginal.trim() || undefined,
            seriesIndex: r.seriesIndex.trim() ? Number(r.seriesIndex) : null,
            authors,
            ...(authorOriginals.length ? { authorOriginals } : {}),
            country: sharedCountry.trim() || undefined,
            mediaType: sharedMediaType,
            publishDate: r.publishDate.trim() || undefined,
            firstEditionPublisher: r.firstEditionPublisher.trim() || undefined,
            firstEditionIsbn: r.firstEditionIsbn.trim()
              ? { isbn: normalizeIsbn(r.firstEditionIsbn) || r.firstEditionIsbn.trim() }
              : undefined,
            editions: ed ? [ed] : undefined,
            states: r.states ? [r.states] : undefined,
            categories: mergedCats.length ? mergedCats : undefined
          });
          if (!res.ok) { setError(res.msg || `《${r.title}》保存失败`); return; }
        }
        onClose();
      }
    } catch {
      setError("批量入库失败，请检查后重试");
    } finally {
      setSaving(false);
    }
  }

  const getCatsByScope = (scope: string): string[] => {
    if (scope === "single") return singleRow.categories;
    if (scope === "shared") return sharedCats;
    const id = scope.slice(4);
    return volRows.find((r) => r.id === id)?.categories ?? [];
  };

  const setCatsByScope = (scope: string, next: string[]) => {
    if (scope === "single") { setSingleRow((r) => ({ ...r, categories: next })); return; }
    if (scope === "shared") { setSharedCats(next); return; }
    const id = scope.slice(4);
    setVolRows((rows) => {
      const updated = rows.map((r) => (r.id === id ? { ...r, categories: next } : r));
      const synced = syncSharedCommonCats(updated);
      if (synced.length) setMessage(`已选各卷共有「${synced.join("、")}」，已同步至系列共享分类`);
      return updated;
    });
  };

  const openCatPopover = (scope: string, target: HTMLElement) => {
    if (catPicker?.scope === scope) { setCatPicker(null); return; }
    const rect = target.getBoundingClientRect();
    const popW = 286;
    const popH = 290;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popW - 8));
    let top = rect.bottom + 5;
    if (top + popH > window.innerHeight - 8) top = Math.max(8, rect.top - popH - 5);
    setCatPicker({ scope, left, top });
  };

  const renderTagPills = (list: string[], scope: string) => list.map((name) => (
    <span key={name} className="mp-tag" style={categoryTagStyle(catColorOf(name))}>
      <span>{name}</span>
      <button
        type="button"
        className="aiwb-tag-x"
        aria-label={"移除分类 " + name}
        onClick={(e) => {
          e.stopPropagation();
          setCatsByScope(scope, list.filter((x) => x !== name));
        }}
      >
        ×
      </button>
    </span>
  ));

  const visibleSeriesCols = SERIES_COLS.filter((c) => c.frozen || !hiddenCols[c.key]);
  const selectedCand = candidates[selectedIdx];
  const showSeriesBanner = mode === "single" && canUseSeries &&
    Boolean(singleSeriesName.trim() || selectedCand?.seriesName || candidates.length > 1);
  const checkedCount = volRows.filter((r) => r.include && r.title.trim()).length;

  return createPortal(
    <div className="aiwb-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`aiwb-shell mode-${mode}`} role="dialog" aria-modal="true" aria-label={purpose === "existing" ? "AI 补缺" : "AI 书目录入"}>
        <div className="aiwb-head">
          <div className="aiwb-title-wrap">
            <span className="aiwb-title">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8Z" />
              </svg>
              {purpose === "existing" ? "AI 补缺" : "AI 书目录入"}
            </span>
            {canUseSeries ? (
              <div className="aiwb-mode-switch" role="tablist">
                <button type="button" className={mode === "single" ? "on" : ""} onClick={() => setMode("single")}>单本书</button>
                <button type="button" className={mode === "series" ? "on" : ""} onClick={() => setMode("series")}>整个系列</button>
              </div>
            ) : null}
          </div>
          <button type="button" className="xbtn" onClick={onClose} aria-label="关闭">×</button>
        </div>

        <div className="aiwb-clue-bar">
          <div className="aiwb-clue-inputs">
            {mode === "series" ? (
              <>
                <div className="aiwb-clue-field">
                  <label>已有系列（可选）</label>
                  <select
                    value={selectedSeriesId || ""}
                    onChange={(e) => setSelectedSeriesId(Number(e.target.value) || 0)}
                  >
                    <option value="">新建系列 / 自由检索</option>
                    {seriesOptions.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}（{s.mediaType}）</option>
                    ))}
                  </select>
                </div>
                <div className="aiwb-clue-field">
                  <label>系列名</label>
                  <input value={sharedSeriesName} onChange={(e) => setSharedSeriesName(e.target.value)} placeholder="输入系列中文名或原名" />
                </div>
                <div className="aiwb-clue-field">
                  <label>作者</label>
                  <input value={sharedAuthors} onChange={(e) => setSharedAuthors(e.target.value)} placeholder="作者名" />
                </div>
              </>
            ) : (
              <>
                <div className="aiwb-clue-field">
                  <label>书名</label>
                  <input value={singleClueTitle} onChange={(e) => setSingleClueTitle(e.target.value)} placeholder="书名或原名" />
                </div>
                <div className="aiwb-clue-field">
                  <label>作者</label>
                  <input value={singleClueAuthor} onChange={(e) => setSingleClueAuthor(e.target.value)} placeholder="作者名" />
                </div>
                <div className="aiwb-clue-field">
                  <label>原版 ISBN（选填）</label>
                  <input value={singleClueFirstIsbn} onChange={(e) => setSingleClueFirstIsbn(e.target.value)} placeholder="初版 / 日版 ISBN" />
                </div>
                <div className="aiwb-clue-field">
                  <label>
                    <span>藏本 ISBN（选填）</span>
                    <span className="aiwb-auto-tip">{singleClueEditionIsbn.trim() ? "已开豆瓣" : "填后自动开豆瓣"}</span>
                  </label>
                  <input
                    className={singleClueEditionIsbn.trim() ? "auto-lit" : ""}
                    value={singleClueEditionIsbn}
                    aria-label="藏本 ISBN"
                    onChange={(e) => {
                      const val = e.target.value;
                      setSingleClueEditionIsbn(val);
                      if (editionReference(val)) setDoubanOn(true);
                    }}
                    onBlur={(e) => {
                      const identified = editionReference(e.currentTarget.value);
                      if (identified) {
                        setSingleRow((row) => "isbn" in identified
                          ? { ...row, editionIsbn: identified.isbn, editionDoubanSubject: row.editionIsbn === identified.isbn ? row.editionDoubanSubject : "" }
                          : { ...row, editionDoubanSubject: identified.doubanSubject, editionIsbn: row.editionDoubanSubject === identified.doubanSubject ? row.editionIsbn : "" });
                      }
                    }}
                    placeholder="ISBN 或豆瓣条目链接"
                  />
                </div>
              </>
            )}
          </div>

          <div className="aiwb-actions-row">
            <div className="aiwb-pills">
              <button type="button" className={"aiwb-pill" + (wikiOn ? " on" : "")} onClick={() => setWikiOn((v) => !v)}>
                <span className="aiwb-pill-dot" />维基检索
              </button>
              <button type="button" className={"aiwb-pill" + (doubanOn ? " on" : "")} onClick={() => setDoubanOn((v) => !v)}>
                <span className="aiwb-pill-dot" />豆瓣 ISBN
              </button>
              <button
                type="button"
                className={"aiwb-pill" + (overwrite ? " warn-on" : "")}
                onClick={() => setOverwrite((v) => !v)}
                title="关闭时仅补空白字段；开启后 AI 补全/重补会覆盖已填写的字段"
              >
                <span className="aiwb-pill-dot" />覆盖已有
              </button>
              <button type="button" className={"aiwb-pill" + (showSkill ? " on" : "")} onClick={() => setShowSkill((v) => !v)}>
                Skill 规则
              </button>
              <span className={"aiwb-overwrite-hint" + (overwrite ? " warn" : "")}>
                {overwrite ? "将覆盖已填字段" : "仅补空字段"}
              </span>
            </div>
            <div className="aiwb-run-group">
              {running ? (
                <button type="button" className="mini" onClick={() => { cancelJob(); setMessage("已取消"); }}>取消</button>
              ) : null}
              <button type="button" className="mini primary" disabled={running} onClick={() => void runAi()}>
                {running ? "检索补全中…" : mode === "series" ? "补全全部卷" : "开始 AI 补全"}
              </button>
            </div>
          </div>

          {showSkill ? (
            <div className="aiwb-skill-box">{settings?.prompt || DEFAULT_BOOK_AI_PROMPT}</div>
          ) : null}
        </div>

        <div className="aiwb-body">
          {error ? <div className="aiwb-status err" role="alert">{error}</div> : null}
          {message && !error ? <div className="aiwb-status" role="status">{message}</div> : null}

          {stream.tools.length > 0 || stream.output || running ? (
            <div className="aiwb-trace">
              <button type="button" className="aiwb-trace-head" onClick={() => setTraceOpen((v) => !v)}>
                <span className="aiwb-trace-head-left">
                  <span>检索与推理轨迹</span>
                  <span className={"aiwb-trace-badge" + (running ? " running" : "")}>
                    {running ? "运行中…" : `${stream.tools.length} 条记录`}
                  </span>
                </span>
                <span className="dim">{traceOpen ? "收起 ▴" : "展开 ▾"}</span>
              </button>
              {traceOpen ? (
                <div className="aiwb-trace-body">
                  {stream.tools.map((ev, i) => (
                    <div key={i} className="aiwb-trace-step">
                      <span className={"aiwb-trace-tag" + (ev.error ? " err" : ev.phase === "result" ? " ok" : "")}>
                        {TOOL_LABEL[ev.name] || ev.name}
                      </span>
                      <span>{ev.error || ev.summary || ev.args || ""}</span>
                    </div>
                  ))}
                  {stream.output?.text ? <pre className="aiwb-trace-out">{stream.output.text}</pre> : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {mode === "single" ? (
            <>
              {candidates.length > 1 ? (
                <div className="aiwb-candidates">
                  <span className="dim">候选结果：</span>
                  {candidates.map((cand, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className={"aiwb-cand-btn" + (idx === selectedIdx ? " on" : "")}
                      onClick={() => { setSelectedIdx(idx); applySingleCandidate(cand, overwrite); }}
                    >
                      {cand.seriesIndex != null ? `卷 ${cand.seriesIndex} · ` : ""}{cand.title}
                    </button>
                  ))}
                </div>
              ) : null}

              {showSeriesBanner ? (
                <div className="aiwb-series-banner">
                  <span>
                    检测到属于<strong>「{singleSeriesName || selectedCand?.seriesName || "同系列"}」</strong>
                    {candidates.length > 1 ? `（共 ${candidates.length} 卷）` : ""}
                  </span>
                  <button type="button" className="mini" onClick={promoteToSeries}>一键展开为系列批量录入 →</button>
                </div>
              ) : null}

              <div className="aiwb-single-grid">
                <div className="aiwb-card">
                  <div className="aiwb-card-title">基本信息与原作</div>
                  <div className="aiwb-kv"><label>书名</label><input value={singleRow.title} onChange={(e) => setSingleRow((r) => ({ ...r, title: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>原作名</label><input value={singleRow.originalTitle} onChange={(e) => setSingleRow((r) => ({ ...r, originalTitle: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>副标题</label><input value={singleRow.subtitle} onChange={(e) => setSingleRow((r) => ({ ...r, subtitle: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>原作副标题</label><input value={singleRow.originalSubtitle} onChange={(e) => setSingleRow((r) => ({ ...r, originalSubtitle: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>作者原名</label><input value={singleAuthorOriginals} onChange={(e) => setSingleAuthorOriginals(e.target.value)} /></div>
                  <div className="aiwb-kv"><label>国籍</label><input value={singleCountry} onChange={(e) => setSingleCountry(e.target.value)} /></div>
                  <div className="aiwb-kv">
                    <label>媒介</label>
                    <select value={singleMediaType} onChange={(e) => {
                      singleMediaEdited.current = true;
                      setSingleMediaType(e.target.value === "漫画" ? "漫画" : "小说");
                    }}>
                      <option value="小说">小说</option>
                      <option value="漫画">漫画</option>
                    </select>
                  </div>
                  <div className="aiwb-kv"><label>系列名</label><input value={singleSeriesName} onChange={(e) => setSingleSeriesName(e.target.value)} /></div>
                  <div className="aiwb-kv"><label>系列原名</label><input aria-label="系列原名" value={singleSeriesOriginal} onChange={(e) => setSingleSeriesOriginal(e.target.value)} /></div>
                  <div className="aiwb-kv"><label>卷号</label><input value={singleRow.seriesIndex} onChange={(e) => setSingleRow((r) => ({ ...r, seriesIndex: e.target.value }))} /></div>
                </div>
                <div className="aiwb-card">
                  <div className="aiwb-card-title">出版与藏本</div>
                  <div className="aiwb-kv"><label>首发日期</label><input value={singleRow.publishDate} onChange={(e) => setSingleRow((r) => ({ ...r, publishDate: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>初版出版社</label><input value={singleRow.firstEditionPublisher} onChange={(e) => setSingleRow((r) => ({ ...r, firstEditionPublisher: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>原版 ISBN</label><input value={singleRow.firstEditionIsbn} onChange={(e) => setSingleRow((r) => ({ ...r, firstEditionIsbn: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>版本名</label><input value={singleRow.editionName} onChange={(e) => setSingleRow((r) => ({ ...r, editionName: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>现版出版社</label><input value={singleRow.editionPublisher} onChange={(e) => setSingleRow((r) => ({ ...r, editionPublisher: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>现版日期</label><input value={singleRow.editionPublishDate} onChange={(e) => setSingleRow((r) => ({ ...r, editionPublishDate: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>套装名</label><input aria-label="套装名" value={singleRow.editionBoxSet} onChange={(e) => setSingleRow((r) => ({ ...r, editionBoxSet: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>册数</label><input aria-label="册数" type="number" min={1} max={20} step={1} value={singleRow.editionPartCount} onChange={(e) => setSingleRow((r) => ({ ...r, editionPartCount: e.target.value }))} /></div>
                  <div className="aiwb-kv"><label>现版 ISBN</label><input aria-label="现版 ISBN" value={singleRow.editionIsbn} onChange={(e) => {
                    const value = e.target.value;
                    const ref = editionReference(value);
                    setSingleClueEditionIsbn(value);
                    if (ref) setDoubanOn(true);
                    setSingleRow((r) => ref && "doubanSubject" in ref && !/^\d+$/.test(value)
                      ? { ...r, editionDoubanSubject: ref.doubanSubject, editionIsbn: r.editionDoubanSubject === ref.doubanSubject ? r.editionIsbn : "" }
                      : { ...r, editionIsbn: ref && "isbn" in ref ? ref.isbn : value,
                        editionDoubanSubject: ref && "isbn" in ref && ref.isbn !== r.editionIsbn ? "" : r.editionDoubanSubject });
                  }} onBlur={(e) => {
                    const ref = editionReference(e.currentTarget.value);
                    if (ref && "doubanSubject" in ref) setSingleRow((r) => ({ ...r, editionDoubanSubject: ref.doubanSubject, editionIsbn: "" }));
                  }} placeholder="ISBN 或豆瓣条目链接" /></div>
                  <div className="aiwb-kv"><label>豆瓣 Subject</label><input aria-label="豆瓣 Subject" value={singleRow.editionDoubanSubject} onChange={(e) => {
                    const value = e.target.value;
                    const id = normalizeDoubanSubject(value);
                    if (id) setDoubanOn(true);
                    setSingleRow((r) => ({ ...r, editionDoubanSubject: id ?? value }));
                  }} /></div>
                  <div className="aiwb-kv">
                    <label>拥有状态</label>
                    <select value={singleRow.states} onChange={(e) => setSingleRow((r) => ({ ...r, states: e.target.value }))}>
                      <option value="">未填写</option>
                      {stateOptions.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                    </select>
                  </div>
                </div>
                <div className="aiwb-card full">
                  <div className="aiwb-card-title">分类与标签</div>
                  <div className="aiwb-tags">
                    {renderTagPills(singleRow.categories, "single")}
                    <button type="button" className="aiwb-tag-add" data-aiwb-cat-trigger onClick={(e) => openCatPopover("single", e.currentTarget)}>＋ 选择分类</button>
                  </div>
                  {newCats.length > 0 ? (
                    <div className="aiwb-new-cats">
                      <span>{canCreateCategory ? "AI 建议新建分类（勾选随书创建）：" : "库外建议分类（当前账号无创建权限）："}</span>
                      {newCats.map((nc, i) => (
                        <label key={nc.group + nc.name} className="aiwb-new-cat-chk">
                          <input
                            type="checkbox"
                            disabled={!canCreateCategory}
                            checked={nc.checked}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setNewCats((prev) => prev.map((item, j) => (j === i ? { ...item, checked } : item)));
                              if (checked && !singleRow.categories.includes(nc.name)) {
                                setSingleRow((r) => ({ ...r, categories: [...r.categories, nc.name] }));
                              }
                            }}
                          />
                          <span>{nc.name}（{nc.group}）</span>
                        </label>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="aiwb-shared-box">
                <div className="aiwb-shared-strip">
                  <div className="aiwb-shared-item"><label>系列名</label><input value={sharedSeriesName} onChange={(e) => setSharedSeriesName(e.target.value)} /></div>
                  <div className="aiwb-shared-item"><label>系列原名</label><input value={sharedSeriesOriginal} onChange={(e) => setSharedSeriesOriginal(e.target.value)} /></div>
                  <div className="aiwb-shared-item"><label>作者</label><input value={sharedAuthors} onChange={(e) => setSharedAuthors(e.target.value)} /></div>
                  <div className="aiwb-shared-item"><label>作者原名</label><input value={sharedAuthorOriginals} onChange={(e) => setSharedAuthorOriginals(e.target.value)} /></div>
                  <div className="aiwb-shared-item"><label>国籍</label><input value={sharedCountry} onChange={(e) => setSharedCountry(e.target.value)} /></div>
                  <div className="aiwb-shared-item">
                    <label>媒介</label>
                    <select value={sharedMediaType} onChange={(e) => setSharedMediaType(e.target.value === "漫画" ? "漫画" : "小说")}>
                      <option value="小说">小说</option>
                      <option value="漫画">漫画</option>
                    </select>
                  </div>
                </div>
                <div className="aiwb-shared-cats-bar">
                  <div className="aiwb-shared-cats-left">
                    <span className="dim">系列共享分类：</span>
                    {renderTagPills(sharedCats, "shared")}
                    <button type="button" className="aiwb-tag-add" data-aiwb-cat-trigger onClick={(e) => openCatPopover("shared", e.currentTarget)}>＋ 选择分类</button>
                    {newCats.map((nc, i) => (
                      <label key={nc.group + nc.name} className="aiwb-new-cat-chk">
                        <input
                          type="checkbox"
                          disabled={!canCreateCategory}
                          checked={nc.checked}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setNewCats((prev) => prev.map((item, j) => (j === i ? { ...item, checked } : item)));
                          }}
                        />
                        <span>＋新建「{nc.name}」</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="mini xs"
                    onClick={() => {
                      const extra = newCats.filter((n) => n.checked).map((n) => n.name);
                      const target = [...new Set([...sharedCats, ...extra])];
                      setVolRows((rows) => rows.map((r) => ({
                        ...r,
                        categories: overwrite ? [...target] : [...new Set([...r.categories, ...target])]
                      })));
                      setMessage(overwrite ? "已将共享分类覆盖到全部卷" : "已将共享分类合并至全部卷");
                    }}
                  >
                    应用到全部卷
                  </button>
                </div>
              </div>

              <div className="aiwb-sheet-head">
                <span>多卷核对表（首 3 列已冻结 · 显示 {visibleSeriesCols.length} / {SERIES_COLS.length} 列）</span>
                <div className="aiwb-sheet-tools" ref={colsRef}>
                  <button type="button" className={"mini xs" + (showBatchIsbn ? " on" : "")} onClick={() => setShowBatchIsbn((v) => !v)}>批量填 ISBN</button>
                  <button type="button" className={"mini xs" + (colsOpen ? " on" : "")} onClick={() => setColsOpen((v) => !v)}>隐藏列</button>
                  {colsOpen ? (
                    <div className="aiwb-cols-pop">
                      <div className="aiwb-cat-pop-head">
                        <span>勾选显示列</span>
                        <button type="button" className="mini xs" onClick={() => setHiddenCols({})}>全部显示</button>
                      </div>
                      <div className="aiwb-cols-grid">
                        {SERIES_COLS.filter((c) => !c.frozen).map((c) => (
                          <label key={c.key} className="aiwb-col-chk">
                            <input
                              type="checkbox"
                              checked={!hiddenCols[c.key]}
                              onChange={(e) => setHiddenCols((prev) => ({ ...prev, [c.key]: !e.target.checked }))}
                            />
                            <span>{c.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {showBatchIsbn ? (
                <div className="aiwb-batch-isbn">
                  <span>每行一条 <code>卷号: 现版ISBN</code>（或按顺序填写），填入后自动点亮「豆瓣 ISBN」：</span>
                  <textarea value={batchIsbnText} onChange={(e) => setBatchIsbnText(e.target.value)} placeholder={"1: 9787513352116\n2: 9787559491985"} />
                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                    <button type="button" className="mini xs" onClick={() => setShowBatchIsbn(false)}>收起</button>
                    <button
                      type="button"
                      className="mini xs primary"
                      onClick={() => {
                        const entries = parseBatchIsbns(batchIsbnText);
                        if (!entries.length) return;
                        setVolRows((current) => {
                          const next = [...current];
                          entries.forEach((entry, i) => {
                            let idx = entry.seriesIndex != null ? next.findIndex((r) => Number(r.seriesIndex) === entry.seriesIndex) : -1;
                            if (idx < 0) idx = i < next.length ? i : next.findIndex((r) => !r.editionIsbn.trim());
                            if (idx >= 0) next[idx] = { ...next[idx], editionIsbn: entry.isbn };
                            else if (next.length < 100) next.push({ ...blankVol(entry.seriesIndex != null ? String(entry.seriesIndex) : ""), editionIsbn: entry.isbn });
                          });
                          return next;
                        });
                        setDoubanOn(true);
                        setShowBatchIsbn(false);
                        setMessage(`已填入 ${entries.length} 条现版 ISBN 并自动开启豆瓣检索`);
                      }}
                    >
                      填入表格
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="aiwb-table-wrap">
                <table className="aiwb-table">
                  <thead>
                    <tr>
                      <th className="aiwb-c0">入库</th>
                      {visibleSeriesCols.map((c) => {
                        const cls = c.key === "seriesIndex" ? "aiwb-c1" : c.key === "title" ? "aiwb-c2" : "";
                        return <th key={c.key} className={cls} style={{ minWidth: c.w }}>{c.label}</th>;
                      })}
                      <th className="aiwb-end" style={{ minWidth: 120 }}>策略与操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {volRows.map((row) => (
                      <tr key={row.id}>
                        <td className="aiwb-c0">
                          <input
                            type="checkbox"
                            checked={row.include}
                            onChange={(e) => {
                              const include = e.target.checked;
                              setVolRows((prev) => {
                                const updated = prev.map((r) => (r.id === row.id ? { ...r, include } : r));
                                const synced = syncSharedCommonCats(updated);
                                if (synced.length) setMessage(`已选各卷共有「${synced.join("、")}」，已同步至系列共享分类`);
                                return updated;
                              });
                            }}
                          />
                        </td>
                        {visibleSeriesCols.map((c) => {
                          const cls = c.key === "seriesIndex" ? "aiwb-c1" : c.key === "title" ? "aiwb-c2" : "";
                          if (c.key === "categories") {
                            const scope = `vol:${row.id}`;
                            return (
                              <td key={c.key} className={cls}>
                                <div className="aiwb-cats-cell" data-aiwb-cat-trigger onClick={(e) => openCatPopover(scope, e.currentTarget)}>
                                  {renderTagPills(row.categories, scope)}
                                  <button type="button" className="aiwb-tag-add" data-aiwb-cat-trigger onClick={(e) => { e.stopPropagation(); openCatPopover(scope, e.currentTarget); }}>＋</button>
                                </div>
                              </td>
                            );
                          }
                          if (c.key === "states") {
                            return (
                              <td key={c.key} className={cls}>
                                <select
                                  className="aiwb-cell-sel"
                                  style={{ width: c.w - 10 }}
                                  value={row.states}
                                  onChange={(e) => setVolRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, states: e.target.value } : r)))}
                                >
                                  <option value="">—</option>
                                  {stateOptions.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                                </select>
                              </td>
                            );
                          }
                          const val = String((row as unknown as Record<string, unknown>)[c.key] ?? "");
                          const isIsbn = c.key === "firstEditionIsbn" || c.key === "editionIsbn";
                          return (
                            <td key={c.key} className={cls}>
                              <input
                                className={isIsbn ? "aiwb-cell-isbn" : "aiwb-cell-in"}
                                style={{ width: c.w - 10 }}
                                value={val}
                                placeholder="—"
                                onChange={(e) => {
                                  const v = e.target.value;
                                  if (c.key === "editionIsbn" && v.trim()) setDoubanOn(true);
                                  setVolRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, [c.key]: v } : r)));
                                }}
                              />
                            </td>
                          );
                        })}
                        <td className="aiwb-end">
                          <div className="aiwb-end-actions">
                            <span className={"aiwb-lock-pill" + (overwrite ? " overwrite" : "")}>{overwrite ? "将覆盖" : "保留已有"}</span>
                            <button type="button" className="mini xs" disabled={running} onClick={() => void runAi(row)}>重补</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <div className="aiwb-foot">
          <span className="aiwb-foot-hint">
            {mode === "series"
              ? `已选 ${checkedCount} / ${volRows.length} 卷 · ${overwrite ? "覆盖已有模式" : "仅补空字段"}`
              : purpose === "existing"
                ? "确认后仅暂存进详情侧栏草稿，关闭侧栏时统一保存"
                : "可随时在「单本书」与「整个系列」间无缝切换"}
          </span>
          <div className="aiwb-foot-btns">
            {mode === "single" && purpose === "new" && onOpenInDrawer ? (
              <button type="button" className="mini" onClick={() => onOpenInDrawer(buildSingleDraft())}>转入侧栏细编</button>
            ) : null}
            {mode === "series" ? (
              <button type="button" className="mini" onClick={() => setVolRows((prev) => [...prev, { ...blankVol(String(prev.length + 1)), categories: [...sharedCats] }])}>
                ＋ 追加一卷
              </button>
            ) : null}
            <button
              type="button"
              className="mini primary"
              disabled={saving || running}
              onClick={() => void (mode === "series" ? submitSeries() : submitSingle())}
            >
              {saving ? "保存中…" : mode === "series" ? `批量入库（${checkedCount} 卷）` : (purpose === "new" ? "确认入库" : "填入草稿")}
            </button>
          </div>
        </div>
      </div>

      {catPicker ? (
        <div
          className="aiwb-cat-portal"
          data-aiwb-cat-portal
          style={{ left: catPicker.left, top: catPicker.top }}
        >
          <div className="aiwb-cat-pop-head">
            <span>{catPicker.scope === "shared" ? "选择系列共享分类（可连续点选）" : "选择分类（可连续点选）"}</span>
            <button type="button" className="xbtn sm" onClick={() => setCatPicker(null)} aria-label="关闭">×</button>
          </div>
          {catGroups.map((g) => (
            <div key={g.id}>
              <div className="aiwb-cat-group-title">{g.name}</div>
              <div className="aiwb-cat-group-pills">
                {g.items.map((item) => {
                  const picked = getCatsByScope(catPicker.scope).includes(item.name);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={"aiwb-cat-pick" + (picked ? " picked" : "")}
                      style={categoryTagStyle(item.color || g.color)}
                      onClick={() => {
                        const cur = getCatsByScope(catPicker.scope);
                        const next = cur.includes(item.name) ? cur.filter((x) => x !== item.name) : [...cur, item.name];
                        setCatsByScope(catPicker.scope, next);
                      }}
                    >
                      {item.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {newCats.some((n) => n.checked) ? (
            <div>
              <div className="aiwb-cat-group-title">已勾选新建</div>
              <div className="aiwb-cat-group-pills">
                {newCats.filter((n) => n.checked).map((n) => {
                  const picked = getCatsByScope(catPicker.scope).includes(n.name);
                  return (
                    <button
                      key={n.group + n.name}
                      type="button"
                      className={"aiwb-cat-pick" + (picked ? " picked" : "")}
                      onClick={() => {
                        const cur = getCatsByScope(catPicker.scope);
                        const next = cur.includes(n.name) ? cur.filter((x) => x !== n.name) : [...cur, n.name];
                        setCatsByScope(catPicker.scope, next);
                      }}
                    >
                      {n.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>,
    document.body
  );
}
