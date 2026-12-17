import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import api from "../api";
import { isSameSeriesVolume, type NewBookInput, type NewBookOptions, type NewBookResult, type SeriesVolume } from "../../shared/bookCreation";
import { BOOK_AI_GROUPS, type BookAiCandidate, type BookAiSource } from "../../shared/bookAi";
import type { BookRow, CatNode, FieldDef } from "../../shared/types";
import { draftValuesOf, FieldEditor, patchOf } from "./FieldRenderer";
import ColumnResizeHandle from "./ColumnResizeHandle";
import { ColumnPanel } from "./ToolPanels";
import { fitColumn, seriesSheet, useFrozenColumns, useSheetLayout } from "./sheetLayout";
import { useSheet } from "./useSheet";
import BookAiDialog from "./BookAiDialog";
import BookAiOutput, { useBookAiOutput } from "./BookAiOutput";

type Row = { id: string; include: boolean; volume: SeriesVolume; sources?: BookAiSource[]; inferredVolume?: boolean };
const newRow = (): Row => ({ id: crypto.randomUUID(), include: true, volume: { title: "" } });
const hasDraft = ({ volume }: Row) => Object.entries(volume).some(([key, value]) =>
  key === "custom" ? Object.values(volume.custom ?? {}).some((items) => items.length > 0) :
    typeof value === "string" ? !!value.trim() : Array.isArray(value) ? value.length > 0 : value != null && value !== false);
const inheritedFields = new Set(["seriesName", "seriesOriginal", "mediaType", "authors", "country"]);
const inheritedLabels = /^(?:系列(?:名|原名)?|作者(?:名|原名|国籍)?|国籍|媒介)$/;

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
  const [manage, setManage] = useState(false);
  const choice = series?.find(({ id }) => id === selected);
  const shown = series?.filter(({ name }) => name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? [];
  const checked = rows.filter((row) => row.include && hasDraft(row));
  const visible = fields.filter((field) => !field.deletedAt && !inheritedFields.has(field.patchKey) && !inheritedLabels.test(field.label));
  const available = [...visible.filter(({ key }) => key === "index"), ...visible.filter(({ key }) => key === "title"),
    ...visible.filter(({ key }) => key !== "index" && key !== "title")];
  const { columns, layout, resize, move } = useSheetLayout(seriesSheet, available, []);
  const sheet = useSheet({
    existingTitles: members?.map(book => book.title),
    ids: rows.map(row => row.id), fields: columns.map(c => c.field), canAdd: true, limit: 100,
    disabled: busy || saving, categories: cats.map(c => c.name),
    editable: f => f.builtin !== 3 && f.type !== "image" && canEditField(f),
    target: i => ({ id: rows[i]?.id, title: rows[i]?.volume.title || "" }),
    text: ({ row, col }) => draftValuesOf(columns[col].field, rows[row].volume).join("、"),
    submit: async items => {
      for (const { target, patch } of items) {
        let id = target.id;
        if (!id) {
          const row = newRow();
          updateRows(previous => [...previous, row]);
          id = row.id;
        }
        patchVolume(id, patch);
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
  function merge(result: BookAiCandidate[]) {
    updateRows((current) => {
      const updated = [...current];
      for (const item of result) {
        const existing = updated.findIndex(({ volume }) => isSameSeriesVolume(volume, item));
        const target = existing >= 0 ? existing : updated.findIndex((row) => !hasDraft(row));
        if (target < 0 && updated.length >= 100) continue;
        const row = updated[target] ?? newRow();
        const current = row.volume;
        const categories = item.categories.filter(({ group, name }) =>
          knownCategories.some((category) => category.group === group && category.name === name)).map(({ name }) => name);
        const volume = { ...current, title: current.title.trim() ? current.title : item.title,
          seriesIndex: current.seriesIndex ?? item.seriesIndex,
          originalTitle: current.originalTitle?.trim() ? current.originalTitle : item.originalTitle,
          subtitle: current.subtitle?.trim() ? current.subtitle : item.subtitle,
          originalSubtitle: current.originalSubtitle?.trim() ? current.originalSubtitle : item.originalSubtitle,
          publishDate: current.publishDate?.trim() ? current.publishDate : item.publishDate,
          categories: current.categories?.length ? current.categories : categories };
        const next = { ...row, volume, sources: item.sources, inferredVolume: current.seriesIndex == null ? item.inferredVolume : row.inferredVolume };
        if (target < 0) updated.push(next);
        else updated[target] = next;
      }
      return updated;
    });
  }

  async function fill() {
    if (!choice || !members) return;
    commitFocusedField();
    const id = crypto.randomUUID();
    job.current = id;
    stream.begin(id);
    setBusy(true);
    setError("");
    setNotice("正在查询系列资料。检索可能需要等候，可随时取消。");
    try {
      const first = members[0];
      const result = await window.bookAi.fill({
        id, title: choice.name, author: first?.authors.join("、") || "", categories: knownCategories,
        series: { originalName: first?.seriesOriginal || "", members: members.map(({ title, originalTitle, seriesIndex }) =>
          ({ title, originalTitle, seriesIndex })) }
      });
      if (job.current !== id) return;
      if (!result.ok) { setError(result.message); setNotice(""); return; }
      merge(result.value);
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
    const volumes = liveRows.current.filter((row) => row.include && hasDraft(row)).map(({ volume }) => volume);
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
    const values = draftValuesOf(field, volume);
    if (!canEditField(field)) return <span className="dim">{values.join("、") || "—"}</span>;
    if (field.patchKey === "seriesIndex") return <>
      <input className="vp-in" type="number" min={0} max={10000} step="any" aria-label="卷号" value={volume.seriesIndex ?? ""}
        onChange={(event) => patchVolume(row.id, { seriesIndex: event.target.value ? Number(event.target.value) : null })} />
      {row.inferredVolume ? <small>推定</small> : null}
    </>;
    if (field.patchKey === "title" || field.patchKey === "publishDate") return <input className="vp-in" aria-label={field.label}
      value={values[0] || ""} onChange={(event) => patchVolume(row.id, patchOf(field, [event.target.value]))} />;
    return <FieldEditor field={field} values={values} pickAll={field.patchKey === "categories" ? cats : undefined}
      onCommit={(next) => patchVolume(row.id, patchOf(field, next))} />;
  }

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
          <button className="mini primary" type="button" disabled={!choice || !members || busy || saving} onClick={() => void fill()}>AI 补全</button>
          {busy ? <button className="mini" type="button" onClick={() => { cancelJob(); setBusy(false); setNotice("已取消查询"); }}>取消查询</button> : null}
          <button className="mini" type="button" disabled={!busy && !stream.meta && !stream.output} onClick={() => setInspectAi(true)}>查看输入与 Skill</button>
          <button className="mini" type="button" disabled={!members || saving || rows.length >= 100}
            onClick={() => updateRows((items) => [...items, newRow()])}>新增行</button>
          <button className="mini" type="button" onClick={() => setManage(true)}>管理列</button>
        </div>
        {notice ? <p role="status">{notice}</p> : null}
        <BookAiOutput output={stream.output} />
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
      title={choice?.name || ""}
      author={members?.[0]?.authors.join("、") || ""}
      categoriesCount={knownCategories.length}
      seriesSummary={choice ? `${choice.name}（已入库 ${members?.length ?? 0} 卷）` : undefined}
      running={busy}
      message={error || notice}
      meta={stream.meta}
      tools={stream.tools}
      output={stream.output}
      round={stream.round}
      onCancel={() => { cancelJob(); setBusy(false); setNotice("已取消查询"); }}
    />
  </>, document.body);
}
