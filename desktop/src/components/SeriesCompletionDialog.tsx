import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import api from "../api";
import { isSameSeriesVolume, type NewBookInput, type NewBookOptions, type NewBookResult, type SeriesVolume } from "../../shared/bookCreation";
import type { BookAiCandidate, BookAiSource } from "../../shared/bookAi";
import type { BookRow } from "../../shared/types";

type Row = SeriesVolume & { id: string; include: boolean; sources?: BookAiSource[]; inferredVolume?: boolean };
const newRow = (): Row => ({ id: crypto.randomUUID(), include: true, title: "", seriesIndex: null });

export default function SeriesCompletionDialog({ onClose, onCreate }: {
  onClose: () => void;
  onCreate: (input: NewBookInput) => Promise<NewBookResult>;
}) {
  const [series, setSeries] = useState<NewBookOptions["series"]>();
  const [selected, setSelected] = useState(0);
  const [search, setSearch] = useState("");
  const [members, setMembers] = useState<BookRow[]>();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const job = useRef<string>();
  const choice = series?.find(({ id }) => id === selected);
  const shown = series?.filter(({ name }) => name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? [];
  const checked = rows.filter((row) => row.include);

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
    setRows([]);
    setBusy(false);
    setNotice("");
    setError("");
  }

  function patch(id: string, value: Partial<Row>) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...value } : row));
  }

  function merge(result: BookAiCandidate[]) {
    setRows((current) => {
      const added: Row[] = [];
      for (const item of result) {
        if (current.length + added.length >= 100 ||
            [...current, ...added].some((row) => isSameSeriesVolume(row, item))) continue;
        added.push({ id: crypto.randomUUID(), include: true, title: item.title,
          seriesIndex: item.seriesIndex, originalTitle: item.originalTitle, subtitle: item.subtitle,
          originalSubtitle: item.originalSubtitle, publishDate: item.publishDate, authors: item.authors,
          country: item.country, sources: item.sources, inferredVolume: item.inferredVolume });
      }
      return [...current, ...added];
    });
  }

  async function fill() {
    if (!choice || !members) return;
    const id = crypto.randomUUID();
    job.current = id;
    setBusy(true);
    setError("");
    setNotice("正在查询系列资料。检索可能需要等候，可随时取消。");
    try {
      const first = members[0];
      const result = await window.bookAi.fill({
        id, title: choice.name, author: first?.authors.join("、") || "", categories: [],
        series: { originalName: first?.seriesOriginal || "", members: members.map(({ title, originalTitle, seriesIndex }) =>
          ({ title, originalTitle, seriesIndex })) }
      });
      if (job.current !== id) return;
      if (!result.ok) { setError(result.message); setNotice(""); return; }
      merge(result.value);
      setNotice(result.value.length ? "请勾选要添加的卷册，核对后点「确定添加」。" : "暂未查到有来源的缺失卷册，可以手动补录。");
    } catch {
      if (job.current === id) { setError("AI 系列查询失败"); setNotice(""); }
    } finally {
      if (job.current === id) { job.current = undefined; setBusy(false); }
    }
  }

  async function save() {
    if (saving || !members || !checked.length) return;
    setError("");
    if (checked.some((row) => !row.title.trim())) { setError("请填写勾选卷册的书名"); return; }
    setSaving(true);
    try {
      const volumes = checked.map(({ id: _id, include: _include, sources: _sources, inferredVolume: _inferred, ...volume }) => volume);
      const result = await onCreate({ mode: "series-complete", seriesId: selected, volumes });
      if (!result.ok) setError(result.msg || "批量补全失败");
    } catch {
      setError("无法确认保存结果，请刷新系列后检查");
    } finally { setSaving(false); }
  }

  return createPortal(<>
    <div className="mask on" onClick={() => { if (!saving) onClose(); }} />
    <section className="cadmin vp series-completion" role="dialog" aria-modal="true" aria-label="批量补全系列"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !saving) {
          event.stopPropagation();
          onClose();
        }
      }}>
      <header className="cad-h">
        <h3>批量补全系列</h3><span className="spacer" />
        <button className="xbtn" type="button" aria-label="关闭" onClick={onClose} disabled={saving}>×</button>
      </header>
      <div className="vp-b series-completion-body">
        <label className="vp-row"><span className="vp-l">查找系列</span>
          <input className="vp-in" autoFocus value={search} onChange={(e) => setSearch(e.target.value)} disabled={saving} />
        </label>
        <label className="vp-row"><span className="vp-l">选择系列</span>
          <select className="vp-in" value={selected} onChange={(e) => select(Number(e.target.value))} disabled={saving}>
            <option value={0}>{series ? "请选择" : "读取中…"}</option>
            {choice && !shown.includes(choice) ? <option value={selected}>{choice.name} · {choice.mediaType}</option> : null}
            {shown.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.mediaType}</option>)}
          </select>
        </label>
        {members?.length ? <details>
          <summary>已入库 {members.length} 卷</summary>
          <ul>{members.map((book) => <li key={book.id}>{book.seriesIndex == null ? "" : `第 ${book.seriesIndex} 卷 · `}{book.title}</li>)}</ul>
        </details> : null}
        <div className="settings-actions">
          <button className="mini" type="button" disabled={!members || busy || saving} onClick={() => void fill()}>AI 补全</button>
          {busy ? <button className="mini" type="button" onClick={() => { cancelJob(); setBusy(false); setNotice("已取消查询"); }}>取消查询</button> : null}
          <button className="mini" type="button" disabled={!members || saving || rows.length >= 100}
            onClick={() => setRows((items) => [...items, newRow()])}>手动添加卷册</button>
        </div>
        {notice ? <p role="status">{notice}</p> : null}
        {rows.length ? <table className="series-completion-table">
          <thead><tr><th>添加</th><th>卷号</th><th>书名</th><th>出版日期</th><th>来源</th><th>操作</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id}>
            <td><input type="checkbox" aria-label="添加此卷" checked={row.include} disabled={saving}
              onChange={(e) => patch(row.id, { include: e.target.checked })} /></td>
            <td><input className="vp-in" type="number" min={0} max={10000} step="any" aria-label="卷号" value={row.seriesIndex ?? ""} disabled={saving}
              onChange={(e) => patch(row.id, { seriesIndex: e.target.value ? Number(e.target.value) : null, inferredVolume: false })} />
              {row.inferredVolume ? <small>推定</small> : null}</td>
            <td><input className="vp-in" aria-label="书名" value={row.title} disabled={saving}
              onChange={(e) => patch(row.id, { title: e.target.value })} /></td>
            <td><input className="vp-in" aria-label="出版日期" value={row.publishDate || ""} disabled={saving}
              onChange={(e) => patch(row.id, { publishDate: e.target.value })} /></td>
            <td>{[...new Set(row.sources?.map(({ url }) => url))].map((url, index) =>
              <a key={url} href={url} target="_blank" rel="noreferrer">资料 {index + 1}</a>)}</td>
            <td><button className="mini" type="button" disabled={saving}
              onClick={() => setRows((items) => items.filter(({ id }) => id !== row.id))}>移除</button></td>
          </tr>)}</tbody>
        </table> : null}
        {error ? <p className="vp-err" role="alert">{error}</p> : null}
      </div>
      <footer className="cad-foot">
        <button className="mini" type="button" onClick={onClose} disabled={saving}>取消</button>
        <button className="mini primary" type="button" disabled={saving || busy || !checked.length}
          onClick={() => void save()}>{saving ? "正在添加…" : `确定添加 ${checked.length} 卷`}</button>
      </footer>
    </section>
  </>, document.body);
}
