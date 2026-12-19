import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import api from "../api";
import { isSameSeriesVolume, type NewBookInput, type NewBookOptions, type NewBookResult, type SeriesVolume } from "../../shared/bookCreation";
import { BOOK_AI_GROUPS, type BookAiCandidate, type BookAiSource } from "../../shared/bookAi";
import type { BookEdition } from "../../shared/isbn";
import { normalizeIsbn } from "../../shared/isbnCore";
import type { BookPatch, BookRow, CatNode, FieldDef } from "../../shared/types";
import { draftValuesOf, FieldEditor, patchOf } from "./FieldRenderer";
import ColumnResizeHandle from "./ColumnResizeHandle";
import { ColumnPanel } from "./ToolPanels";
import { fitColumn, seriesSheet, useFrozenColumns, useSheetLayout } from "./sheetLayout";
import { useSheet } from "./useSheet";
import BookAiDialog, { type BookAiRunInput } from "./BookAiDialog";
import { useBookAiOutput } from "./BookAiOutput";

type Row = { id: string; include: boolean; volume: SeriesVolume; sources?: BookAiSource[]; inferredVolume?: boolean };
const newRow = (): Row => ({ id: crypto.randomUUID(), include: true, volume: { title: "" } });

const hasEditionContent = (ed: BookEdition) => Boolean(
  ed.name.trim() || ed.publishDate.trim() || ed.publisher.trim() || ed.boxSet.trim() ||
  ed.shelfLocation.trim() || ed.doubanSubject?.trim() || ed.isbns.some((item) => item.isbn.trim())
);

const hasDraft = ({ volume }: Row) => Object.entries(volume).some(([key, value]) =>
  key === "custom" ? Object.values(volume.custom ?? {}).some((items) => items.length > 0) :
    key === "firstEditionIsbn" ? Boolean((value as BookPatch["firstEditionIsbn"])?.isbn?.trim()) :
      key === "editions" ? Array.isArray(value) && value.some((ed) => hasEditionContent(ed as BookEdition)) :
        typeof value === "string" ? !!value.trim() : Array.isArray(value) ? value.length > 0 : value != null && value !== false);

const inheritedFields = new Set(["seriesName", "seriesOriginal", "mediaType", "authors", "authorOriginals", "country"]);
const inheritedLabels = /^(?:系列(?:名|原名)?|作者(?:名|原名|国籍)?|国籍|媒介)$/;
const excludedFields = new Set(["note", "rating", "readStart", "readDate", "wishDay", "isReading", "isRead"]);
const excludedLabels = /^(?:书评|备注|评分|阅读开始(?:时间)?|阅读结束(?:时间)?|想读(?:时间)?|在读|已读)$/;

const SYNTHETIC_PREFIX = "__series_";
const makeSyntheticField = (id: number, key: string, label: string, width: number): FieldDef => ({
  id,
  key: SYNTHETIC_PREFIX + key,
  label,
  type: "text",
  builtin: 1,
  col: "",
  patchKey: key,
  width,
  ord: 100 - id,
  inTable: true,
  searchable: false,
  filterable: false,
  deletedAt: null,
  filled: 0,
  options: []
});

const SYNTHETIC_FIELDS: FieldDef[] = [
  makeSyntheticField(-1, "firstEditionPublisher", "初版出版社", 128),
  makeSyntheticField(-2, "firstEditionIsbn", "原版 ISBN", 144),
  makeSyntheticField(-3, "editionIsbn", "现版 ISBN", 144),
  makeSyntheticField(-4, "editionPublisher", "现版出版社", 128),
  makeSyntheticField(-5, "editionPublishDate", "现版出版日期", 110),
  makeSyntheticField(-6, "editionBoxSet", "套装", 116),
  makeSyntheticField(-7, "editionName", "版本名", 96)
];
const SYNTHETIC_PATCH_KEYS = new Set(SYNTHETIC_FIELDS.map((f) => f.patchKey));
const ISBN_PATCH_KEYS = new Set(["firstEditionIsbn", "editionIsbn"]);

const blankEdition = (): BookEdition => ({
  name: "",
  publishDate: "",
  publisher: "",
  partCount: 1,
  isbns: [],
  boxSet: "",
  shelfLocation: ""
});

function readEdition(volume: SeriesVolume): BookEdition | undefined {
  return volume.editions?.[0];
}

function readEditionIsbn(volume: SeriesVolume): string {
  return readEdition(volume)?.isbns.find((item) => item.isbn)?.isbn ?? "";
}

function readSeriesField(field: FieldDef, volume: SeriesVolume): string[] {
  switch (field.patchKey) {
    case "firstEditionPublisher":
      return volume.firstEditionPublisher ? [volume.firstEditionPublisher] : [];
    case "firstEditionIsbn":
      return volume.firstEditionIsbn?.isbn ? [volume.firstEditionIsbn.isbn] : [];
    case "editionIsbn": {
      const code = readEditionIsbn(volume);
      return code ? [code] : [];
    }
    case "editionPublisher":
      return readEdition(volume)?.publisher ? [readEdition(volume)!.publisher] : [];
    case "editionPublishDate":
      return readEdition(volume)?.publishDate ? [readEdition(volume)!.publishDate] : [];
    case "editionBoxSet":
      return readEdition(volume)?.boxSet ? [readEdition(volume)!.boxSet] : [];
    case "editionName":
      return readEdition(volume)?.name ? [readEdition(volume)!.name] : [];
    default:
      return draftValuesOf(field, volume);
  }
}

function withUpdatedEdition(volume: SeriesVolume, patch: Partial<BookEdition>): Partial<SeriesVolume> {
  const existing = volume.editions ? [...volume.editions] : [];
  const nextEdition: BookEdition = { ...(existing[0] ?? blankEdition()), ...patch };
  if (existing.length <= 1 && !hasEditionContent(nextEdition)) {
    return { editions: undefined };
  }
  if (!existing.length) return { editions: [nextEdition] };
  existing[0] = nextEdition;
  return { editions: existing };
}

function writeSeriesField(field: FieldDef, volume: SeriesVolume, values: string[]): Partial<SeriesVolume> {
  const one = (values[0] ?? "").trim();
  switch (field.patchKey) {
    case "firstEditionPublisher":
      return { firstEditionPublisher: one };
    case "firstEditionIsbn":
      return { firstEditionIsbn: one ? { isbn: one } : undefined };
    case "editionIsbn":
      return withUpdatedEdition(volume, {
        isbns: one ? [{ label: readEdition(volume)?.isbns[0]?.label || "", isbn: one }] : []
      });
    case "editionPublisher":
      return withUpdatedEdition(volume, { publisher: one });
    case "editionPublishDate":
      return withUpdatedEdition(volume, { publishDate: one });
    case "editionBoxSet":
      return withUpdatedEdition(volume, { boxSet: one });
    case "editionName":
      return withUpdatedEdition(volume, { name: one });
    default:
      return patchOf(field, values);
  }
}

function cleanVolumeForSave(volume: SeriesVolume): SeriesVolume {
  const cleaned: SeriesVolume = { ...volume };
  if (!cleaned.firstEditionIsbn?.isbn?.trim()) delete cleaned.firstEditionIsbn;
  else {
    const norm = normalizeIsbn(cleaned.firstEditionIsbn.isbn);
    cleaned.firstEditionIsbn = { ...cleaned.firstEditionIsbn, isbn: norm || cleaned.firstEditionIsbn.isbn.trim() };
  }
  if (cleaned.editions) {
    const kept = cleaned.editions.filter(hasEditionContent).map((ed) => ({
      ...ed,
      isbns: ed.isbns.map((item) => ({
        ...item,
        isbn: item.isbn.trim() ? (normalizeIsbn(item.isbn) || item.isbn.trim()) : ""
      }))
    }));
    if (kept.length) cleaned.editions = kept;
    else delete cleaned.editions;
  }
  return cleaned;
}

function parseBatchEditionIsbns(text: string): { seriesIndex?: number; isbn: string }[] {
  const items: { seriesIndex?: number; isbn: string }[] = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/[\r\n,;，；]+/)) {
    const line = rawLine.trim();
    if (!line) continue;
    let seriesIndex: number | undefined;
    let candidate = line;
    const explicitPrefix = line.match(/^(?:第\s*(\d{1,4})\s*[卷册部话辑.]?|(\d{1,4})\s*(?:[卷册部话辑.:：]))\s*(.+)$/);
    if (explicitPrefix) {
      const num = Number(explicitPrefix[1] ?? explicitPrefix[2]);
      if (Number.isFinite(num) && num >= 0 && num <= 10000) {
        seriesIndex = num;
        candidate = explicitPrefix[3].trim();
      }
    } else if (!normalizeIsbn(line)) {
      const spacePrefix = line.match(/^(\d{1,3})\s+(.+)$/);
      if (spacePrefix && normalizeIsbn(spacePrefix[2])) {
        seriesIndex = Number(spacePrefix[1]);
        candidate = spacePrefix[2].trim();
      }
    }
    const isbn = normalizeIsbn(candidate);
    if (!isbn) continue;
    const key = `${seriesIndex ?? ""}#${isbn}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ ...(seriesIndex !== undefined ? { seriesIndex } : {}), isbn });
  }
  return items;
}

function serializeRowEditionIsbns(rows: Row[]): string {
  return rows
    .map((row) => {
      const code = readEditionIsbn(row.volume);
      if (!code) return "";
      return row.volume.seriesIndex != null ? `${row.volume.seriesIndex}: ${code}` : code;
    })
    .filter(Boolean)
    .join("\n");
}

function sameNormalizedIsbn(a?: string, b?: string): boolean {
  if (!a?.trim() || !b?.trim()) return false;
  return (normalizeIsbn(a) || a.trim()) === (normalizeIsbn(b) || b.trim());
}

export default function SeriesCompletionDialog({ initialSeriesId, fields, cats, canEditField, onClose, onCreate }: {
  initialSeriesId?: number;
  fields: FieldDef[];
  cats: CatNode[];
  canEditField: (field: FieldDef) => boolean;
  onClose: () => void;
  onCreate: (input: NewBookInput) => Promise<NewBookResult>;
}) {
  const [series, setSeries] = useState<NewBookOptions["series"]>();
  const [selected, setSelected] = useState(initialSeriesId ?? 0);
  const [search, setSearch] = useState("");
  const [members, setMembers] = useState<BookRow[]>();
  const [rows, setRows] = useState<Row[]>(() => [newRow()]);
  const liveRows = useRef(rows);
  const panel = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const job = useRef<string>();
  const stream = useBookAiOutput();
  const [inspectAi, setInspectAi] = useState(false);
  const [showBatchIsbn, setShowBatchIsbn] = useState(false);
  const [batchIsbnText, setBatchIsbnText] = useState("");
  const [aiCandidates, setAiCandidates] = useState<BookAiCandidate[]>([]);
  const [aiInput, setAiInput] = useState<{ title?: string; author?: string; firstEditionIsbn: string; editionIsbn: string }>({
    firstEditionIsbn: "",
    editionIsbn: ""
  });
  const [manage, setManage] = useState(false);
  const choice = series?.find(({ id }) => id === selected);
  const shown = series?.filter(({ name }) => name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? [];
  const checked = rows.filter((row) => row.include && hasDraft(row));

  const visible = fields.filter((field) =>
    !field.deletedAt &&
    field.builtin !== 3 &&
    !inheritedFields.has(field.patchKey) &&
    !inheritedLabels.test(field.label) &&
    !excludedFields.has(field.patchKey) &&
    !excludedLabels.test(field.label)
  );
  const indexField = visible.filter(({ key }) => key === "index");
  const titleField = visible.filter(({ key }) => key === "title");
  const restVisible = visible.filter(({ key }) => key !== "index" && key !== "title");
  const pubIdx = restVisible.findIndex(({ patchKey }) => patchKey === "publishDate");
  const beforeIsbn = pubIdx >= 0 ? restVisible.slice(0, pubIdx + 1) : restVisible.slice(0, 3);
  const afterIsbn = pubIdx >= 0 ? restVisible.slice(pubIdx + 1) : restVisible.slice(3);
  const available = [...indexField, ...titleField, ...beforeIsbn, ...SYNTHETIC_FIELDS, ...afterIsbn];

  const { columns, layout, resize, move } = useSheetLayout(seriesSheet, available, []);
  const sheet = useSheet({
    existingTitles: members?.map(book => book.title),
    ids: rows.map(row => row.id), fields: columns.map(c => c.field), canAdd: true, limit: 100,
    disabled: busy || saving, categories: cats.map(c => c.name),
    editable: f => f.builtin !== 3 && f.type !== "image" && canEditField(f),
    target: i => ({ id: rows[i]?.id, title: rows[i]?.volume.title || "" }),
    text: ({ row, col }) => readSeriesField(columns[col].field, rows[row].volume).join("、"),
    submit: async items => {
      for (const { target, patch } of items) {
        let id = target.id;
        if (!id) {
          const row = newRow();
          updateRows(previous => [...previous, row]);
          id = row.id;
        }
        const regularEntries: [string, unknown][] = [];
        const syntheticEntries: [FieldDef, string][] = [];
        for (const [key, val] of Object.entries(patch)) {
          const synth = SYNTHETIC_FIELDS.find((f) => f.patchKey === key);
          if (synth) syntheticEntries.push([synth, typeof val === "string" ? val : ""]);
          else regularEntries.push([key, val]);
        }
        if (regularEntries.length) patchVolume(id, Object.fromEntries(regularEntries) as Partial<SeriesVolume>);
        for (const [synth, val] of syntheticEntries) {
          patchRow(id, (row) => ({ ...row, volume: { ...row.volume, ...writeSeriesField(synth, row.volume, val ? [val] : []) } }));
        }
      }
      return items.map(() => "");
    }
  });
  const frozen = useFrozenColumns(sheet.table, columns, layout.frozen, 44, !!selected);

  function updateRows(update: (previous: Row[]) => Row[]) {
    liveRows.current = update(liveRows.current);
    setRows(liveRows.current);
  }

  function commitFocusedField() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && panel.current?.contains(active)) active.blur();
  }

  function cancelJob() {
    if (job.current) window.bookAi.cancel(job.current);
    job.current = undefined;
  }
  useEffect(() => {
    let active = true;
    void api.newBookOptions().then((options) => { if (active) setSeries(options.series); })
      .catch(() => { if (active) setError("无法读取系列"); });
    return () => { active = false; cancelJob(); };
  }, []);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    void api.seriesBooks(selected).then((books) => { if (active) setMembers(books); })
      .catch(() => { if (active) setError("无法读取此系列已入库的卷册"); });
    return () => { active = false; };
  }, [selected]);

  function select(id: number) {
    cancelJob();
    setSelected(id);
    setMembers(undefined);
    updateRows(() => [newRow()]);
    setBusy(false);
    setNotice("");
    setError("");
    setShowBatchIsbn(false);
    setBatchIsbnText("");
    setAiCandidates([]);
    setAiInput({ firstEditionIsbn: "", editionIsbn: "" });
    setInspectAi(false);
    stream.begin();
  }

  function patchRow(id: string, update: (row: Row) => Row) {
    updateRows((current) => current.map((row) => row.id === id ? update(row) : row));
  }

  function patchVolume(id: string, input: Partial<SeriesVolume>) {
    patchRow(id, (row) => {
      const volume = { ...row.volume, ...input };
      if (input.custom) volume.custom = { ...row.volume.custom, ...input.custom };
      if (input.isRead) volume.isReading = false;
      if (input.isReading) volume.isRead = false;
      return { ...row, volume, inferredVolume: Object.hasOwn(input, "seriesIndex") ? false : row.inferredVolume };
    });
  }

  const knownCategories = BOOK_AI_GROUPS.flatMap((group) => {
    const root = cats.find((node) => node.parentId == null && node.name === group);
    return root ? cats.filter((node) => node.parentId === root.id).map(({ name }) => ({ group, name })) : [];
  });

  function applyBatchEditionIsbns(text: string): { seriesIndex?: number; isbn: string }[] {
    const entries = parseBatchEditionIsbns(text);
    if (!entries.length) return [];
    updateRows((current) => {
      const updated = [...current];
      for (const entry of entries) {
        let idx = updated.findIndex((row) => sameNormalizedIsbn(readEditionIsbn(row.volume), entry.isbn));
        if (idx < 0 && entry.seriesIndex !== undefined) {
          idx = updated.findIndex((row) => row.volume.seriesIndex === entry.seriesIndex);
        }
        if (idx < 0) {
          idx = updated.findIndex((row) => !readEditionIsbn(row.volume));
        }
        if (idx < 0 && updated.length >= 100) continue;
        const row = idx >= 0 ? updated[idx] : newRow();
        const ed = readEdition(row.volume) ?? blankEdition();
        const nextEd: BookEdition = {
          ...ed,
          isbns: [{ label: ed.isbns[0]?.label || "", isbn: entry.isbn }]
        };
        const nextVolume: SeriesVolume = {
          ...row.volume,
          ...(entry.seriesIndex !== undefined && row.volume.seriesIndex == null ? { seriesIndex: entry.seriesIndex } : {}),
          editions: row.volume.editions?.length
            ? [nextEd, ...row.volume.editions.slice(1)]
            : [nextEd]
        };
        const nextRow = { ...row, volume: nextVolume };
        if (idx < 0) updated.push(nextRow);
        else updated[idx] = nextRow;
      }
      return updated;
    });
    return entries;
  }

  function merge(result: BookAiCandidate[], overwrite = false) {
    updateRows((current) => {
      const updated = [...current];
      for (const item of result) {
        const byEditionIsbn = item.edition?.isbn
          ? updated.findIndex(({ volume }) => sameNormalizedIsbn(readEditionIsbn(volume), item.edition!.isbn))
          : -1;
        const byFirstIsbn = byEditionIsbn < 0 && item.firstEditionIsbn
          ? updated.findIndex(({ volume }) => sameNormalizedIsbn(volume.firstEditionIsbn?.isbn, item.firstEditionIsbn))
          : -1;
        const existing = byEditionIsbn >= 0 ? byEditionIsbn : byFirstIsbn >= 0 ? byFirstIsbn
          : updated.findIndex(({ volume }) => isSameSeriesVolume(volume, item));
        const target = existing >= 0 ? existing : updated.findIndex((row) => !hasDraft(row));
        if (target < 0 && updated.length >= 100) continue;
        const row = updated[target] ?? newRow();
        const cur = row.volume;
        const categories = item.categories.filter(({ group, name }) =>
          knownCategories.some((category) => category.group === group && category.name === name)).map(({ name }) => name);
        let nextEditions = cur.editions;
        if (item.edition) {
          if (!cur.editions?.length) {
            nextEditions = [{
              name: item.edition.name || "",
              publishDate: item.edition.publishDate || "",
              publisher: item.edition.publisher || "",
              partCount: 1,
              isbns: item.edition.isbn ? [{ label: "", isbn: item.edition.isbn }] : [],
              boxSet: item.edition.boxSet || "",
              shelfLocation: "",
              ...(item.edition.doubanSubject ? { doubanSubject: item.edition.doubanSubject } : {})
            } satisfies BookEdition];
          } else {
            const firstEd = cur.editions[0];
            const updatedFirst: BookEdition = {
              ...firstEd,
              name: overwrite && item.edition.name ? item.edition.name : (firstEd.name || item.edition.name || ""),
              publishDate: overwrite && item.edition.publishDate ? item.edition.publishDate : (firstEd.publishDate || item.edition.publishDate || ""),
              publisher: overwrite && item.edition.publisher ? item.edition.publisher : (firstEd.publisher || item.edition.publisher || ""),
              boxSet: overwrite && item.edition.boxSet ? item.edition.boxSet : (firstEd.boxSet || item.edition.boxSet || ""),
              doubanSubject: overwrite && item.edition.doubanSubject ? item.edition.doubanSubject : (firstEd.doubanSubject || item.edition.doubanSubject || ""),
              isbns: item.edition.isbn && (overwrite || !firstEd.isbns.some((code) => code.isbn.trim()))
                ? [{ label: firstEd.isbns[0]?.label || "", isbn: item.edition.isbn }]
                : firstEd.isbns
            };
            nextEditions = [updatedFirst, ...cur.editions.slice(1)];
          }
        }
        const pick = (curVal: string | undefined, nextVal: string | undefined) =>
          nextVal && (overwrite || !curVal?.trim()) ? nextVal : curVal;
        const firstEditionPublisher = pick(cur.firstEditionPublisher, item.firstEditionPublisher);
        const firstEditionIsbn = item.firstEditionIsbn && (overwrite || !cur.firstEditionIsbn?.isbn?.trim())
          ? { isbn: item.firstEditionIsbn }
          : cur.firstEditionIsbn;
        const volume: SeriesVolume = {
          ...cur,
          title: (item.title && (overwrite || !cur.title.trim()) ? item.title : cur.title) || "",
          seriesIndex: item.seriesIndex !== undefined && (overwrite || cur.seriesIndex == null) ? item.seriesIndex : cur.seriesIndex,
          originalTitle: pick(cur.originalTitle, item.originalTitle),
          subtitle: pick(cur.subtitle, item.subtitle),
          originalSubtitle: pick(cur.originalSubtitle, item.originalSubtitle),
          publishDate: pick(cur.publishDate, item.publishDate),
          ...(firstEditionPublisher !== undefined ? { firstEditionPublisher } : {}),
          ...(firstEditionIsbn !== undefined ? { firstEditionIsbn } : {}),
          ...(nextEditions !== undefined ? { editions: nextEditions } : {}),
          categories: categories.length && (overwrite || !cur.categories?.length) ? categories : cur.categories
        };
        const next = {
          ...row,
          volume,
          sources: item.sources,
          inferredVolume: (overwrite || cur.seriesIndex == null) ? item.inferredVolume : row.inferredVolume
        };
        if (target < 0) updated.push(next);
        else updated[target] = next;
      }
      return updated;
    });
  }

  function collectEditionIsbns(rawText?: string): string[] {
    const parsedInput = rawText !== undefined
      ? parseBatchEditionIsbns(rawText).map((entry) => entry.isbn)
      : [
          ...parseBatchEditionIsbns(aiInput.editionIsbn).map((entry) => entry.isbn),
          ...parseBatchEditionIsbns(batchIsbnText).map((entry) => entry.isbn)
        ];
    const fromRows = liveRows.current
      .map((row) => readEditionIsbn(row.volume))
      .map((code) => normalizeIsbn(code) || code.trim())
      .filter(Boolean);
    return [...new Set([...fromRows, ...parsedInput])];
  }

  async function fill(params?: BookAiRunInput) {
    if (!choice || !members) return;
    commitFocusedField();
    if (params?.editionIsbn !== undefined) {
      applyBatchEditionIsbns(params.editionIsbn);
    }
    const nextTitle = (params?.title ?? aiInput.title ?? choice.name).trim();
    const nextAuthor = (params?.author ?? aiInput.author ?? members[0]?.authors.join("、") ?? "").trim();
    const nextFirstIsbn = (params?.firstEditionIsbn ?? aiInput.firstEditionIsbn).trim();
    const nextEditionIsbnText = (params?.editionIsbn ?? aiInput.editionIsbn) || serializeRowEditionIsbns(liveRows.current);
    const editionIsbns = collectEditionIsbns(params?.editionIsbn);
    const overwrite = params?.overwrite ?? Boolean(stream.output || aiCandidates.length > 0);
    if (!nextTitle && !nextFirstIsbn && !editionIsbns.length) return;
    setAiInput({
      title: nextTitle,
      author: nextAuthor,
      firstEditionIsbn: nextFirstIsbn,
      editionIsbn: nextEditionIsbnText
    });
    cancelJob();
    const id = crypto.randomUUID();
    job.current = id;
    setAiCandidates([]);
    stream.begin(id);
    setBusy(true);
    setError("");
    setNotice("正在查询系列资料。检索可能需要等候，可随时取消。");
    const toolsOverride = params?.toolsOverride ?? { wiki: true, doubanIsbn: editionIsbns.length > 0 };
    const draftVolumes = liveRows.current
      .filter((row) => hasDraft(row))
      .slice(0, 50)
      .map((row) => ({
        ...(row.volume.title.trim() ? { title: row.volume.title.trim() } : {}),
        ...(row.volume.seriesIndex != null ? { seriesIndex: row.volume.seriesIndex } : {}),
        ...(row.volume.firstEditionIsbn?.isbn?.trim() ? { firstEditionIsbn: row.volume.firstEditionIsbn.isbn.trim() } : {}),
        ...(readEditionIsbn(row.volume) ? { editionIsbn: readEditionIsbn(row.volume) } : {})
      }));
    try {
      const first = members[0];
      const result = await window.bookAi.fill({
        id,
        title: nextTitle,
        author: nextAuthor,
        ...(nextFirstIsbn ? { firstEditionIsbn: nextFirstIsbn } : {}),
        ...(editionIsbns[0] ? { editionIsbn: editionIsbns[0] } : {}),
        ...(editionIsbns.length ? { editionIsbns } : {}),
        ...(draftVolumes.length ? { draftVolumes } : {}),
        toolsOverride,
        categories: knownCategories,
        series: { originalName: first?.seriesOriginal || "", members: members.map(({ title, originalTitle, seriesIndex }) =>
          ({ title, originalTitle, seriesIndex })) }
      });
      if (job.current !== id) return;
      if (!result.ok) { setError(result.message); setNotice(""); return; }
      setAiCandidates(result.value);
      merge(result.value, overwrite);
      setNotice(result.value.length ? "请核对草稿并勾选要入库的卷册。" : "暂未查到有来源的缺失卷册，可以手动补录。");
    } catch {
      if (job.current === id) { setError("AI 系列查询失败"); setNotice(""); }
    } finally {
      if (job.current === id) { job.current = undefined; setBusy(false); }
    }
  }

  async function save() {
    if (saving || !members) return;
    commitFocusedField();
    const volumes = liveRows.current.filter((row) => row.include && hasDraft(row)).map(({ volume }) => cleanVolumeForSave(volume));
    if (!volumes.length) return;
    setError("");
    if (volumes.some((volume) => !volume.title.trim())) { setError("请填写勾选卷册的书名"); return; }
    setSaving(true);
    try {
      const result = await onCreate({ mode: "series-complete", seriesId: selected, volumes });
      if (!result.ok) setError(result.msg || "批量补全失败");
    } catch {
      setError("无法确认保存结果，请刷新系列后检查");
    } finally { setSaving(false); }
  }

  function cell(row: Row, field: FieldDef) {
    const { volume } = row;
    if (field.builtin === 3 || field.type === "image") return <span className="dim" title="入库后可编辑">—</span>;
    const values = readSeriesField(field, volume);
    if (!canEditField(field)) return <span className="dim">{values.join("、") || "—"}</span>;
    if (field.patchKey === "seriesIndex") return <>
      <input className="vp-in" type="number" min={0} max={10000} step="any" aria-label="卷号" value={volume.seriesIndex ?? ""}
        onChange={(event) => patchVolume(row.id, { seriesIndex: event.target.value ? Number(event.target.value) : null })} />
      {row.inferredVolume ? <small>推定</small> : null}
    </>;
    if (field.patchKey === "title" || field.patchKey === "publishDate" || SYNTHETIC_PATCH_KEYS.has(field.patchKey)) {
      const isIsbn = ISBN_PATCH_KEYS.has(field.patchKey);
      return <input
        className={"vp-in" + (isIsbn ? " tabular" : "")}
        aria-label={field.label}
        inputMode={isIsbn ? "numeric" : undefined}
        value={values[0] || ""}
        onChange={(event) => patchVolume(row.id, writeSeriesField(field, volume, [event.target.value]))}
      />;
    }
    return <FieldEditor field={field} values={values} pickAll={field.patchKey === "categories" ? cats : undefined} portalPopover
      onCommit={(next) => patchVolume(row.id, patchOf(field, next))} />;
  }

  const parsedBatchIsbns = parseBatchEditionIsbns(batchIsbnText);
  const dialogEditionIsbn = aiInput.editionIsbn || serializeRowEditionIsbns(rows);

  return createPortal(<>
    <div className="mask on" onClick={() => { if (!saving) onClose(); }} />
    <section ref={panel} className="cadmin vp series-completion" role="dialog" aria-modal="true" aria-label="批量补全系列"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !saving && !inspectAi) {
          event.stopPropagation();
          onClose();
        }
      }}>
      <header className="cad-h">
        <h3>批量补全系列</h3>
        {initialSeriesId && choice ? <span className="dim">{choice.name}</span> : null}
        <span className="spacer" />
        <button className="xbtn" type="button" aria-label="关闭" onClick={onClose} disabled={saving}>×</button>
      </header>
      <div className="vp-b series-completion-body">
        {!initialSeriesId ? <><label className="vp-row"><span className="vp-l">查找系列</span>
          <input className="vp-in" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} disabled={saving} />
        </label>
        <label className="vp-row"><span className="vp-l">选择系列</span>
          <select className="vp-in" value={selected} onChange={(e) => select(Number(e.target.value))} disabled={saving}>
            <option value={0}>{series ? "请选择" : "读取中…"}</option>
            {choice && !shown.includes(choice) ? <option value={selected}>{choice.name} · {choice.mediaType}</option> : null}
            {shown.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.mediaType}</option>)}
          </select>
        </label></> : null}
        <div className="settings-actions series-completion-toolbar">
          <button className="mini primary" type="button" disabled={!choice || !members || saving}
            onClick={() => { setInspectAi(true); if (!busy) void fill(); }}>
            {busy ? "AI 补全中…" : "AI 补全"}
          </button>
          {busy ? <button className="mini" type="button" onClick={() => { cancelJob(); setBusy(false); setNotice("已取消查询"); }}>取消查询</button> : null}
          {!busy && (stream.output || stream.meta || aiCandidates.length > 0 || error || notice) ? (
            <button className="mini" type="button" onClick={() => setInspectAi(true)}>查看补全详情</button>
          ) : null}
          <button className="mini" type="button" disabled={!selected || !members || busy || saving}
            aria-expanded={showBatchIsbn}
            onClick={() => setShowBatchIsbn((v) => !v)}>输入现版 ISBN</button>
          <button className="mini" type="button" disabled={!members || saving || rows.length >= 100}
            onClick={() => updateRows((items) => [...items, newRow()])}>新增行</button>
          <button className="mini" type="button" onClick={() => setManage(true)}>管理列</button>
        </div>
        {selected && showBatchIsbn ? (
          <section className="series-isbn-batch" aria-label="批量输入现版书 ISBN">
            <div className="series-isbn-batch-head">
              <strong>批量输入现版书 ISBN</strong>
              <span className="dim">每行一个（可写「2: 978...」指定卷号），也可直接在下方每卷的「现版 ISBN」列填写</span>
            </div>
            <textarea
              className="vp-in tabular"
              rows={3}
              aria-label="批量现版书 ISBN"
              value={batchIsbnText}
              disabled={busy || saving}
              placeholder={"9787513358347\n2: 9787559670557"}
              onChange={(event) => setBatchIsbnText(event.target.value)}
            />
            <div className="settings-actions">
              <button
                className="mini"
                type="button"
                disabled={busy || saving || !parsedBatchIsbns.length}
                onClick={() => {
                  const applied = applyBatchEditionIsbns(batchIsbnText);
                  if (applied.length) {
                    setNotice(`已将 ${applied.length} 个现版 ISBN 填入各卷草稿`);
                    setShowBatchIsbn(false);
                  }
                }}
              >
                填入各卷
              </button>
              <button
                className="mini primary"
                type="button"
                disabled={busy || saving || !parsedBatchIsbns.length || !choice || !members}
                onClick={() => {
                  const applied = applyBatchEditionIsbns(batchIsbnText);
                  if (!applied.length) return;
                  setShowBatchIsbn(false);
                  const text = serializeRowEditionIsbns(liveRows.current) || applied.map((e) => e.isbn).join("\n");
                  setInspectAi(true);
                  void fill({
                    title: aiInput.title ?? choice?.name ?? "",
                    author: aiInput.author ?? members?.[0]?.authors.join("、") ?? "",
                    firstEditionIsbn: aiInput.firstEditionIsbn,
                    editionIsbn: text,
                    overwrite: Boolean(stream.output || aiCandidates.length > 0),
                    toolsOverride: { wiki: true, doubanIsbn: true }
                  });
                }}
              >
                填入并 AI 补全
              </button>
              <button className="mini" type="button" onClick={() => setShowBatchIsbn(false)}>收起</button>
            </div>
          </section>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
        {selected ? <fieldset className="detail-fields" disabled={saving}><div className="series-completion-grid">
          <table {...sheet.handlers} ref={sheet.table} className="series-completion-table" style={{ width: 188 + columns.reduce((total, column) => total + column.width, 0) }}>
            <colgroup><col style={{ width: 44 }} />
              {columns.map(({ field, width }) => <col key={field.key} style={{ width }} />)}
              <col style={{ width: 70 }} /><col style={{ width: 74 }} />
            </colgroup>
            <thead><tr><th className="sheet-gutter">添加</th>
              {columns.map(({ field, width }) => <th key={field.key} style={frozen(field.key)}
                draggable onDragStart={event => event.dataTransfer.setData("text/field", field.key)}
                onDragOver={event => event.preventDefault()}
                onDrop={event => { event.preventDefault(); move(event.dataTransfer.getData("text/field"), field.key); }}
                onDoubleClick={event => {
                  if ((event.target as Element).closest(".col-resize")) resize(field.key, fitColumn(sheet.table.current!, event.currentTarget.cellIndex), true);
                }}>{field.label}
                <ColumnResizeHandle label={field.label} width={width} onResize={(next, persist) => resize(field.key, next, persist)} />
              </th>)}
              <th>来源</th><th>操作</th>
            </tr></thead>
            <tbody>{rows.map((row) => <tr key={row.id}>
              <td className="sheet-gutter"><input type="checkbox" aria-label="添加此卷" checked={row.include}
                onChange={(event) => patchRow(row.id, (current) => ({ ...current, include: event.target.checked }))} /></td>
              {columns.map(({ field }, col) => <td key={field.key} className="ctl" data-sheet={col} tabIndex={-1}
                style={frozen(field.key)}>{cell(row, field)}</td>)}
              <td>{[...new Set(row.sources?.map(({ url }) => url))].map((url, index) =>
                <a key={url} href={url} target="_blank" rel="noreferrer">资料 {index + 1}</a>)}</td>
              <td><button className="mini" type="button" onClick={() => updateRows((items) =>
                items.length === 1 ? [newRow()] : items.filter(({ id }) => id !== row.id))}>移除</button></td>
            </tr>)}</tbody>
          </table>
        </div></fieldset> : null}
        {error ? <p className="vp-err" role="alert">{error}</p> : null}
      </div>
      <footer className="cad-foot">
        <button className="mini" type="button" onClick={onClose} disabled={saving}>取消</button>
        <button className="mini primary" type="button" disabled={saving || busy || !members || !checked.length}
          onClick={() => void save()}>{saving ? "正在添加…" : "确定添加 " + checked.length + " 卷"}</button>
      </footer>
    </section>
    {sheet.dialog}
    {manage && <div className="sheet-manage"><ColumnPanel fields={available} hidden={[]} viewId={seriesSheet}
      onChange={() => {}} onClose={() => setManage(false)} pos={{ x: Math.max(8, innerWidth / 2 - 175), y: 86 }} /></div>}
    <BookAiDialog
      open={inspectAi}
      onClose={() => setInspectAi(false)}
      title={aiInput.title ?? (choice?.name || "")}
      author={aiInput.author ?? (members?.[0]?.authors.join("、") || "")}
      firstEditionIsbn={aiInput.firstEditionIsbn}
      editionIsbn={dialogEditionIsbn}
      categoriesCount={knownCategories.length}
      seriesSummary={choice ? `${choice.name}（已入库 ${members?.length ?? 0} 卷）` : undefined}
      running={busy}
      message={error || notice}
      meta={stream.meta}
      tools={stream.tools}
      output={stream.output}
      round={stream.round}
      onRun={(runInput) => void fill(runInput)}
      rows={aiCandidates}
      onCancel={() => { cancelJob(); setBusy(false); setNotice("已取消查询"); }}
    />
  </>, document.body);
}
