import { useEffect, useRef, useState } from "react";
import { BOOK_AI_GROUPS, BOOK_AI_TEXT_FIELDS, type BookAiCandidate, type BookAiCategory } from "../../shared/bookAi";
import type { DraftBookInput } from "../../shared/bookCreation";
import type { CatNode } from "../../shared/types";
import BookAiOutput, { useBookAiOutput } from "./BookAiOutput";

const label: Record<string, string> = {
  title: "书名", authors: "作者", originalTitle: "原作名", subtitle: "副标题", originalSubtitle: "原作副标题",
  seriesName: "系列名", seriesOriginal: "系列原名", seriesIndex: "卷号", country: "国籍", publishDate: "首发日期", categories: "分类"
};

export default function BookAiDraft({ draft, current, cats, canCreateCategory, change }: {
  draft: DraftBookInput;
  current: () => DraftBookInput;
  cats: CatNode[];
  canCreateCategory: boolean;
  change: (patch: DraftBookInput) => void;
}) {
  const [rows, setRows] = useState<BookAiCandidate[]>([]);
  const [selected, setSelected] = useState<BookAiCandidate>();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const job = useRef<{ id: string; key: string }>();
  const identity = JSON.stringify([draft.title, draft.authors ?? []]);

  function cancel() {
    if (job.current) window.bookAi.cancel(job.current.id);
    job.current = undefined;
  }
  useEffect(() => () => cancel(), []);
  useEffect(() => {
    if (!job.current || job.current.key === identity) return;
    cancel();
    setRunning(false);
    setMessage("书名或作者已更改，请重新补全");
  }, [identity]);

  const groups = new Map(BOOK_AI_GROUPS.map((group) => [
    group, cats.find((cat) => cat.name === group && cat.parentId === null)?.id
  ]));
  const sameCategory = ({ group, name }: BookAiCategory) => {
    const parent = groups.get(group);
    return parent !== undefined && cats.some((cat) => cat.parentId === parent && cat.name === name);
  };

  function apply(candidate: BookAiCandidate) {
    const original = current();
    const patch: DraftBookInput = {};
    for (const field of BOOK_AI_TEXT_FIELDS) {
      if (!original[field] && candidate[field]) patch[field] = candidate[field];
    }
    if (!original.authors?.length && candidate.authors.length) patch.authors = candidate.authors;
    if (original.seriesIndex == null && candidate.seriesIndex !== undefined) patch.seriesIndex = candidate.seriesIndex;
    if (candidate.seriesName && original.seriesName && original.seriesName !== candidate.seriesName) {
      delete patch.seriesOriginal;
      delete patch.seriesIndex;
    }
    if (!original.categories?.length) {
      const names = candidate.categories.filter(sameCategory).map(({ name }) => name);
      if (names.length) patch.categories = names;
    }
    setSelected(candidate);
    setMessage(Object.keys(patch).length ? "已填入草稿，请核对后保存" : "已返回建议，请查看有依据的字段");
    change(patch);
  }

  const stream = useBookAiOutput();
  async function fill() {
    (document.activeElement as HTMLElement | null)?.blur();
    const input = current();
    const title = input.title?.trim();
    if (!title) return;
    cancel();
    const id = crypto.randomUUID();
    const key = JSON.stringify([input.title, input.authors ?? []]);
    job.current = { id, key };
    stream.begin(id);
    setRunning(true);
    setRows([]);
    setSelected(undefined);
    setMessage("正在查找书目资料…");
    const categories = BOOK_AI_GROUPS.flatMap((group) => {
      const parent = groups.get(group);
      return parent === undefined ? [] : cats.filter((cat) => cat.parentId === parent).map(({ name }) => ({ group, name }));
    });
    try {
      const result = await window.bookAi.fill({ id, title, author: input.authors?.join("、") || "", categories });
      const live = current();
      if (job.current?.id !== id || key !== JSON.stringify([live.title, live.authors ?? []])) return;
      job.current = undefined;
      if (!result.ok) { setMessage(result.message); return; }
      setRows(result.value);
      if (result.value.length === 1) apply(result.value[0]);
      else setMessage(result.value.length ? "找到多个候选，请选择对应作品或卷册" : "没有找到可确认的书目");
    } catch {
      if (job.current?.id === id) setMessage("AI 补全失败，草稿已保留");
    } finally {
      if (!job.current || job.current.id === id) {
        job.current = undefined;
        setRunning(false);
      }
    }
  }

  const proposed = selected?.categories.filter((cat) => !sameCategory(cat) && groups.has(cat.group) &&
    groups.get(cat.group) !== undefined && !cats.some((existing) => existing.name === cat.name)) ?? [];

  function chooseCategory(category: BookAiCategory, checked: boolean) {
    const others = (current().newCategories ?? []).filter(({ group, name }) => group !== category.group || name !== category.name);
    change({ newCategories: checked ? [...others, category] : others });
  }

  return (
    <section className="book-ai-draft" aria-label="AI 书目补全">
      <div className="settings-actions">
        <button type="button" className="mini" disabled={running || !draft.title?.trim()} onClick={() => void fill()}>AI 补全</button>
        {running ? <button type="button" className="mini" onClick={() => {
          cancel(); setRunning(false); setMessage("已取消 AI 补全");
        }}>取消查询</button> : null}
      </div>
      {message ? <p role="status">{message}</p> : null}
      <BookAiOutput output={stream.output} />
      {rows.length > 1 ? <ul>{rows.map((row, index) => <li key={index}>
        <button type="button" className="mini" onClick={() => apply(row)}>
          {[row.title, row.authors.join("、"), row.seriesIndex === undefined ? "" : `卷 ${row.seriesIndex}`, row.publishDate].filter(Boolean).join(" · ")}
        </button>{row.note ? <span className="dim"> {row.note}</span> : null}
      </li>)}</ul> : null}
      {selected ? <details open>
        <summary>补全结果和来源</summary>
        {selected.note ? <p>{selected.note}</p> : null}
        {selected.inferredVolume ? <p>卷号按出版顺序推定，请核对。</p> : null}
        <ul>
          {(["authors", ...BOOK_AI_TEXT_FIELDS, "seriesIndex"] as const).map((field) => {
            const value = selected[field];
            if (value === undefined || (Array.isArray(value) && !value.length)) return null;
            const formatted = Array.isArray(value) ? value.join("、") : String(value);
            const prior = Array.isArray(draft[field]) ? (draft[field] as string[]).join("、") : String(draft[field] ?? "");
            return <li key={field}>{label[field]}：{formatted}{prior && prior !== formatted ? "（草稿保留原值）" : ""}</li>;
          })}
          {selected.sources.map((source, index) => <li key={index}>
            <a href={source.url} target="_blank" rel="noreferrer">{label[source.field]}来源</a>
            {source.note ? " · " + source.note : ""}
          </li>)}
        </ul>
        {selected.categories.some((item) => sameCategory(item) && !draft.categories?.includes(item.name)) ?
          <button type="button" className="mini" onClick={() => {
            const names = selected.categories.filter(sameCategory).map(({ name }) => name);
            change({ categories: [...new Set([...(current().categories ?? []), ...names])] });
          }}>加入建议的已有分类</button> : null}
        {proposed.length ? <div>
          <p>{canCreateCategory ? "勾选后随书目一起创建分类" : "当前书库只可从已有分类中选择"}</p>
          {proposed.map((item) => <label key={item.group + item.name}>
            <input type="checkbox" disabled={!canCreateCategory}
              checked={draft.newCategories?.some(({ group, name }) => group === item.group && name === item.name) ?? false}
              onChange={(e) => chooseCategory(item, e.target.checked)} /> {item.group} · {item.name}
          </label>)}
        </div> : null}
      </details> : null}
      {draft.newCategories?.length ? <p>
        保存时新增分类：{draft.newCategories.map(({ name }) => name).join("、")}{" "}
        <button type="button" className="mini" onClick={() => change({ newCategories: undefined })}>清除</button>
      </p> : null}
    </section>
  );
}
