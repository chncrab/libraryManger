import { useState } from "react";
import { createPortal } from "react-dom";
import type { BookPatch, BookRow, FieldDef } from "../../shared/types";
import { isReadingDay } from "../../shared/readingFeatures";
import { optionsOf, patchOf } from "./FieldRenderer";

export type BatchItem = { row?: BookRow; patch: BookPatch };
export type SheetTarget = { id?: string; title: string; book?: BookRow; values: string[] };
export type PastePlan = {
  fields: FieldDef[];
  targets: SheetTarget[];
  titles: Set<string>;
  data: string[][];
  canAdd: boolean;
  error?: string;
  start: number;
  editable: (field: FieldDef) => boolean;
  categories: string[];
  submit: (items: { target: SheetTarget; patch: BookPatch }[]) => Promise<string[]>;
};

function parseCell(field: FieldDef, raw: string, categories: string[]): BookPatch | string {
  const text = raw.trim();
  if (field.patchKey === "title" && !text) return "请填写书名";
  if (!raw) return patchOf(field, []);
  if (field.type === "switch") {
    if (/^(1|是|✓|true|已读|在读|想读)$/i.test(text)) return patchOf(field, ["1"]);
    if (/^(0|否|false|未读)$/i.test(text)) return patchOf(field, []);
    return "请输入是或否";
  }
  if (field.type === "date") {
    const day = text.replace(/^(\d{4})[-/](\d\d?)[-/](\d\d?)$/, (_, y, m, d) => [y, m.padStart(2, "0"), d.padStart(2, "0")].join("-"));
    if (!isReadingDay(day)) return "请输入有效日期 YYYY-MM-DD";
    return patchOf(field, [day]);
  }
  if (field.type === "rating" || field.type === "number") {
    const number = Number(text);
    if (!text || !Number.isFinite(number)) return "请输入数字";
    if (field.type === "rating" && (number < 0 || number > 10)) return "评分范围 0–10";
    if (field.patchKey === "seriesIndex" && (number < 0 || number > 10000)) return "卷号范围 0–10000";
  }
  const values = field.type === "multiselect" ? raw.split("、").map(s => s.trim()).filter(Boolean) : [raw];
  if (field.type === "multiselect" || field.type === "select") {
    const known = field.patchKey === "categories" ? categories : optionsOf(field);
    const unknown = values.find(value => !known.includes(value));
    if (unknown && (field.patchKey === "categories" || (known.length && !["country", "authors", "authorOriginals"].includes(field.patchKey)))) {
      return "未找到选项 " + unknown;
    }
  }
  return patchOf(field, values);
}

export default function SheetPaste({ plan, close }: { plan: PastePlan; close: () => void }) {
  const [data, setData] = useState(plan.data);
  const [skipEmpty, setSkipEmpty] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(new Set<number>());
  const [failures, setFailures] = useState(new Map<number, string>());
  const [skip, setSkip] = useState(new Set<number>());
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const errors = new Map<string, string>();
  const items: { target: SheetTarget; patch: BookPatch; index: number }[] = [];
  let overwrites = 0;
  let repeats = 0;
  const titles = new Set<string>();
  data.forEach((row, index) => {
    if (saved.has(index) || skip.has(index)) return;
    const target = plan.targets[index];
    const patch: BookPatch = {};
    const report = (col: number, message: string) => errors.set(index + ":" + col, message);
    row.forEach((raw, col) => {
      if ((skipEmpty && !raw) || target.values[col] === raw) return;
      const field = plan.fields[col];
      if (!field || !plan.editable(field)) return report(col, "此列只读");
      const result = parseCell(field, raw, plan.categories);
      if (typeof result === "string") return report(col, result);
      if (target.values[col]) overwrites++;
      if (result.custom) patch.custom = { ...patch.custom, ...result.custom };
      else Object.assign(patch, result);
    });
    if (!Object.keys(patch).length) return;
    if (!target.id && !plan.canAdd) report(0, "不能新增行");
    if (!target.id && !patch.title?.trim()) report(0, "新增行需要包含书名");
    if (patch.isRead && patch.isReading) report(0, "已读与在读不能同时选中");
    const start = patch.readStart ?? target.book?.readStart;
    const end = patch.readDate ?? target.book?.readDate;
    if ((patch.readStart || patch.readDate) && start && end && start > end) report(0, "读毕早于开始");
    if (patch.title) {
      const title = patch.title.trim();
      if (titles.has(title) || (target.title !== title && plan.titles.has(title))) repeats++;
      titles.add(title);
    }
    items.push({ target, patch, index });
  });
  async function apply() {
    setBusy(true);
    setError("");
    try {
      const results = await plan.submit(items);
      const next = new Set(saved);
      const failed = new Map<number, string>();
      items.forEach(({ index }, i) => {
        if (results[i] === "") next.add(index);
        else failed.set(index, results[i] || "没有收到保存结果");
      });
      setSaved(next);
      setFailures(failed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "提交失败，请核对书库后重试");
    } finally {
      setBusy(false);
    }
  }

  const done = saved.size > 0 && !items.length && !errors.size;
  return createPortal(<div className="sheet-mask" onKeyDown={e => {
    e.stopPropagation();
    if (!busy && e.key === "Escape" && !e.nativeEvent.isComposing) close();
  }} onMouseDown={e => { if (!busy && e.target === e.currentTarget) close(); }}>
    <section className="sheet-preview" role="dialog" aria-modal="true" aria-label="批量录入预览">
      <header><strong>批量录入预览</strong>
        <label><input type="checkbox" autoFocus checked={skipEmpty} disabled={busy || done}
          onChange={e => setSkipEmpty(e.target.checked)} /> 跳过空值</label>
        {skipEmpty ? null : <span>空值将清空原内容</span>}
      </header>
      <div>从第 {plan.start + 1} 行 · {plan.fields[0]?.label} 开始，新增 {items.filter(i => !i.target.id).length} 行，覆盖 {overwrites} 格，已应用 {saved.size} 行，跳过 {data.length - items.length - saved.size} 行</div>
      {repeats ? <label><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} /> 已核对 {repeats} 项同名书目，继续写入</label> : null}
      <div className="sheet-data"><table><thead><tr><th>目标</th>
        {plan.fields.map(field => <th key={field.key}>{field.label}</th>)}</tr></thead>
        <tbody>{data.map((row, i) => {
          const target = plan.targets[i];
          return <tr key={i}><td>
            <label><input type="checkbox" checked={!skip.has(i)} disabled={busy || saved.has(i)}
              onChange={() => {
                const next = new Set(skip);
                if (next.has(i)) next.delete(i);
                else next.add(i);
                setSkip(next);
              }} />{plan.start + i + 1} · {target.title || (target.id ? "空白行" : "新增")}</label>
            {target.book && plan.fields.some(f => f.type === "rating") ? <small>{target.book.readDate || target.book.readStart || "日期未填"}</small> : null}
            {saved.has(i) ? <small>已应用</small> : <small role="alert">{failures.get(i)}</small>}
          </td>{row.map((raw, col) => {
            const reason = errors.get(i + ":" + col);
            return <td key={col}><textarea rows={1} value={raw} disabled={busy || saved.has(i) || skip.has(i)}
              title={"原值 " + (target.values[col] || "空")} aria-invalid={!!reason}
              onChange={e => {
                const next = [...data];
                next[i] = [...row];
                next[i][col] = e.target.value;
                setData(next);
                setAccepted(false);
              }} />{reason ? <small role="alert">{reason}</small> : null}</td>;
          })}</tr>;
        })}</tbody></table></div>
      <footer><span role="alert">{plan.error || error || (errors.size ? errors.size + " 处错误，请修正或跳过对应行" : "")}</span>
        <button className="mini" disabled={busy} onClick={close}>{done ? "完成" : "关闭"}</button>
        {!done && <button className="mini primary" disabled={busy || !!plan.error || !!errors.size || !items.length || (!!repeats && !accepted)}
          onClick={apply}>{busy ? "正在应用…" : failures.size ? "重试未成功行" : "确认应用"}</button>}
      </footer>
    </section>
  </div>, document.body);
}
