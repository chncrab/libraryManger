import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BOOK_AI_TEXT_FIELDS,
  DEFAULT_BOOK_AI_PROMPT,
  type BookAiCandidate,
  type BookAiCategory,
  type BookAiMetaEvent,
  type BookAiPublicSettings,
  type BookAiToolEvent,
  type BookAiToolsOverride
} from "../../shared/bookAi";
import type { DraftBookInput } from "../../shared/bookCreation";
import type { CatNode } from "../../shared/types";
import type { BookAiStreamState } from "./BookAiOutput";
import "./BookAiDialog.css";

const FIELD_LABEL: Record<string, string> = {
  title: "书名",
  authors: "作者",
  authorOriginals: "作者原名",
  originalTitle: "原作名",
  subtitle: "副标题",
  originalSubtitle: "原作副标题",
  mediaType: "媒介",
  seriesName: "系列名",
  seriesOriginal: "系列原名",
  seriesIndex: "卷号",
  country: "国籍",
  publishDate: "首发日期",
  firstEditionPublisher: "初版出版社",
  firstEditionIsbn: "原版 ISBN",
  edition: "藏本版本",
  categories: "分类"
};

const TOOL_LABEL: Record<string, string> = {
  wiki_search: "维基检索",
  wiki_read: "维基正文",
  douban_isbn_lookup: "豆瓣 ISBN 检索",
  douban_lookup: "豆瓣检索",
  fallback_search: "回退检索"
};

function formatJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export type BookAiRunInput = {
  title: string;
  author: string;
  firstEditionIsbn: string;
  editionIsbn: string;
  overwrite: boolean;
  toolsOverride: BookAiToolsOverride;
};

interface BookAiDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  author: string;
  firstEditionIsbn?: string;
  editionIsbn?: string;
  categoriesCount: number;
  seriesSummary?: string;
  running: boolean;
  message: string;
  meta?: BookAiMetaEvent;
  tools: BookAiToolEvent[];
  output?: BookAiStreamState;
  round: number;
  onRun?: (input: BookAiRunInput) => void;
  onCancel?: () => void;
  /* Draft candidate resolution (present in NewBookDrawer) */
  rows?: BookAiCandidate[];
  selected?: BookAiCandidate;
  draft?: DraftBookInput;
  cats?: CatNode[];
  canCreateCategory?: boolean;
  sameCategory?: (cat: BookAiCategory) => boolean;
  onApplyCandidate?: (candidate: BookAiCandidate) => void;
  onChangeDraft?: (patch: DraftBookInput) => void;
  onChooseNewCategory?: (category: BookAiCategory, checked: boolean) => void;
}

export default function BookAiDialog({
  open,
  onClose,
  title,
  author,
  firstEditionIsbn = "",
  editionIsbn = "",
  categoriesCount,
  seriesSummary,
  running,
  message,
  meta,
  tools,
  output,
  round,
  onRun,
  onCancel,
  rows = [],
  selected,
  draft,
  cats = [],
  canCreateCategory = true,
  sameCategory,
  onApplyCandidate,
  onChangeDraft,
  onChooseNewCategory
}: BookAiDialogProps) {
  const [settings, setSettings] = useState<BookAiPublicSettings>();
  const [inputTitle, setInputTitle] = useState(title);
  const [inputAuthor, setInputAuthor] = useState(author);
  const [inputFirstIsbn, setInputFirstIsbn] = useState(firstEditionIsbn);
  const [inputEditionIsbn, setInputEditionIsbn] = useState(editionIsbn);
  const [wikiEnabled, setWikiEnabled] = useState(true);
  const [doubanManual, setDoubanManual] = useState<boolean>();
  const [disabledCustomTools, setDisabledCustomTools] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const wasOpenRef = useRef(false);
  const hasRunRef = useRef(Boolean(onRun));
  hasRunRef.current = Boolean(onRun);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setInputTitle(title);
    setInputAuthor(author);
    setInputFirstIsbn(firstEditionIsbn);
    setInputEditionIsbn(editionIsbn);
    setWikiEnabled(true);
    setDoubanManual(undefined);
    setDisabledCustomTools([]);
    setCopied(false);
  }, [open, title, author, firstEditionIsbn, editionIsbn]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void window.bookAi.settings().then((res) => {
      if (active && res.ok) setSettings(res.value);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      if (hasRunRef.current && titleRef.current) titleRef.current.focus();
      else dialogRef.current?.focus();
    }, 0);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useEffect(() => {
    if (preRef.current) preRef.current.scrollTop = output?.final ? 0 : preRef.current.scrollHeight;
  }, [output]);

  const doubanEnabled = doubanManual ?? Boolean(inputEditionIsbn.trim());
  const customToolDefs = useMemo(() => settings?.tools.filter((t) => !!t.name) ?? [], [settings]);

  const readonlyTools = useMemo(() => {
    if (meta?.tools) return meta.tools;
    if (!settings) return [];
    const list: { name: string; description: string }[] = [];
    if (settings.wiki) {
      list.push({ name: "wiki_search", description: "原语种维基百科检索" });
      list.push({ name: "wiki_read", description: "读取维基词条" });
    }
    for (const t of settings.tools) {
      if (t.name) list.push({ name: t.name, description: t.url });
    }
    if (settings.douban) {
      list.push({ name: "douban_isbn_lookup", description: "豆瓣 ISBN 页面检索" });
    }
    return list;
  }, [meta, settings]);

  if (!open) return null;

  const proposed = selected && sameCategory && draft
    ? selected.categories.filter((cat) =>
        !sameCategory(cat) && !cats.some((existing) => existing.name === cat.name)
      )
    : [];

  const statusText = running
    ? "运行中…"
    : output?.final
      ? "已完成"
      : message.includes("取消")
        ? "已取消"
        : message.includes("失败") || message.includes("错误")
          ? "失败"
          : "就绪";

  const copyOutput = async () => {
    const text = output?.text;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* 忽略剪贴板权限拒绝 */
    }
  };

  const currentToolsOverride = (): BookAiToolsOverride => ({
    wiki: wikiEnabled,
    doubanIsbn: doubanEnabled,
    customTools: customToolDefs.map((t) => t.name).filter((name) => !disabledCustomTools.includes(name))
  });

  const triggerRun = () => {
    if (!onRun || running) return;
    const t = inputTitle.trim();
    const f = inputFirstIsbn.trim();
    const e = inputEditionIsbn.trim();
    if (!t && !f && !e) return;
    onRun({
      title: t,
      author: inputAuthor.trim(),
      firstEditionIsbn: f,
      editionIsbn: e,
      overwrite: Boolean(output || rows.length > 0),
      toolsOverride: currentToolsOverride()
    });
  };

  const canStart = !!onRun && !running && Boolean(inputTitle.trim() || inputFirstIsbn.trim() || inputEditionIsbn.trim());
  const enabledCount = (wikiEnabled ? 1 : 0) + (doubanEnabled ? 1 : 0) +
    customToolDefs.filter((t) => !disabledCustomTools.includes(t.name)).length;

  return createPortal(
    <>
      <div className="mask on book-ai-mask" onClick={onClose} />
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="cadmin vp book-ai-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={seriesSummary ? "AI 系列补全" : "AI 书目补全"}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
      >
        <header className="cad-h">
          <h3>{seriesSummary ? "AI 系列补全" : "AI 书目补全"}</h3>
          <div className="book-ai-dialog-head-meta">
            <span className={"book-ai-pill" + (running ? " running" : statusText === "失败" ? " error" : "")}>
              {statusText}
            </span>
            {(meta?.model || settings?.model) ? (
              <span className="book-ai-pill">{meta?.model || settings?.model}</span>
            ) : null}
          </div>
          <span className="spacer" />
          <button className="xbtn" type="button" aria-label="关闭" onClick={onClose}>×</button>
        </header>

        <div className="vp-b book-ai-dialog-body">
          <section className="book-ai-sec" data-ai-section="input">
            <div className="book-ai-sec-head">
              <h4>我的输入</h4>
              {onRun ? (
                <div className="settings-actions">
                  <button
                    type="button"
                    className="mini primary"
                    disabled={!canStart}
                    onClick={triggerRun}
                  >
                    {output ? "重新补全" : "开始补全"}
                  </button>
                  {running && onCancel ? (
                    <button type="button" className="mini" onClick={onCancel}>取消查询</button>
                  ) : null}
                </div>
              ) : null}
            </div>
            {onRun ? (
              <div className="book-ai-input-grid">
                <label>
                  <span>{seriesSummary ? "系列名" : "书名"}</span>
                  <input
                    ref={titleRef}
                    className="vp-in"
                    aria-label={seriesSummary ? "补全系列名" : "补全书名"}
                    value={inputTitle}
                    disabled={running}
                    placeholder={seriesSummary ? "输入系列名（或直接填下方 ISBN）" : "输入书名（或直接填下方 ISBN）"}
                    onChange={(event) => setInputTitle(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing && canStart) {
                        event.preventDefault();
                        triggerRun();
                      }
                    }}
                  />
                </label>
                <label>
                  <span>作者（可选）</span>
                  <input
                    className="vp-in"
                    aria-label="补全作者"
                    value={inputAuthor}
                    disabled={running}
                    placeholder="留空时由 AI 自动查证"
                    onChange={(event) => setInputAuthor(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing && canStart) {
                        event.preventDefault();
                        triggerRun();
                      }
                    }}
                  />
                </label>
                <label>
                  <span>原版 ISBN（可选）</span>
                  <input
                    className="vp-in tabular"
                    aria-label="原版 ISBN"
                    inputMode="numeric"
                    value={inputFirstIsbn}
                    disabled={running}
                    placeholder="补充初版 / 原版 ISBN 辅助核对"
                    onChange={(event) => setInputFirstIsbn(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing && canStart) {
                        event.preventDefault();
                        triggerRun();
                      }
                    }}
                  />
                </label>
                <label className={seriesSummary ? "book-ai-field-full" : undefined}>
                  <span>{seriesSummary ? "现版书 ISBN（每卷一行，可选）" : "藏书 ISBN（可选）"}</span>
                  {seriesSummary ? (
                    <textarea
                      className="vp-in tabular book-ai-isbn-area"
                      aria-label="藏书 ISBN"
                      rows={4}
                      value={inputEditionIsbn}
                      disabled={running}
                      placeholder="每行输入一个现版书 ISBN（可附卷号如「2: 978...」，也会自动同步每卷表格里的现版 ISBN）；填写后自动开启豆瓣 ISBN 检索"
                      onChange={(event) => {
                        const next = event.target.value;
                        const wasNonEmpty = Boolean(inputEditionIsbn.trim());
                        const nowNonEmpty = Boolean(next.trim());
                        setInputEditionIsbn(next);
                        if (wasNonEmpty !== nowNonEmpty) {
                          setDoubanManual(undefined);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && event.ctrlKey && !event.nativeEvent.isComposing && canStart) {
                          event.preventDefault();
                          triggerRun();
                        }
                      }}
                    />
                  ) : (
                    <input
                      className="vp-in tabular"
                      aria-label="藏书 ISBN"
                      inputMode="numeric"
                      value={inputEditionIsbn}
                      disabled={running}
                      placeholder="填写后自动开启豆瓣 ISBN 检索"
                      onChange={(event) => {
                        const next = event.target.value;
                        const wasNonEmpty = Boolean(inputEditionIsbn.trim());
                        const nowNonEmpty = Boolean(next.trim());
                        setInputEditionIsbn(next);
                        if (wasNonEmpty !== nowNonEmpty) {
                          setDoubanManual(undefined);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing && canStart) {
                          event.preventDefault();
                          triggerRun();
                        }
                      }}
                    />
                  )}
                </label>
              </div>
            ) : (
              <div className="book-ai-meta-line">
                <span>书名：{title || "—"}</span>
                {author ? <span>作者：{author}</span> : null}
                {firstEditionIsbn ? <span>原版 ISBN：{firstEditionIsbn}</span> : null}
                {editionIsbn ? <span>藏书 ISBN：{editionIsbn}</span> : null}
              </div>
            )}
            <div className="book-ai-meta-line">
              {seriesSummary ? <span>系列：{seriesSummary}</span> : null}
              <span>库内已知分类：{categoriesCount} 个</span>
              {meta?.query ? <span>检索词：{meta.query}</span> : null}
              {(meta?.baseUrl || settings?.baseUrl) ? <span>接口：{meta?.baseUrl || settings?.baseUrl}</span> : null}
            </div>
            {meta?.userMessage ? (
              <details>
                <summary>原始输入消息（User Prompt）</summary>
                <pre className="book-ai-skill-pre">{formatJson(meta.userMessage)}</pre>
              </details>
            ) : null}
          </section>

          <section className="book-ai-sec" data-ai-section="skill">
            <div className="book-ai-sec-head">
              <h4>Skill（编目指令与检索工具）</h4>
              <span className="dim">
                {onRun
                  ? (enabledCount ? `已启用 ${enabledCount} 项检索工具` : "未启用检索工具")
                  : (readonlyTools.length ? `${readonlyTools.length} 个工具已启用` : "未启用外部检索工具")}
              </span>
            </div>
            {onRun ? (
              <>
                <div className="book-ai-tools-bar" role="group" aria-label="检索工具开关">
                  <button
                    type="button"
                    className="book-ai-tool-toggle"
                    aria-pressed={wikiEnabled}
                    disabled={running}
                    title="检索日文 / 中文 / 英文维基百科与正文条目"
                    onClick={() => setWikiEnabled((v) => !v)}
                  >
                    <span>{wikiEnabled ? "✓" : "○"}</span>
                    <span>维基检索</span>
                  </button>
                  <button
                    type="button"
                    className="book-ai-tool-toggle"
                    aria-pressed={doubanEnabled}
                    disabled={running}
                    title="通过 https://book.douban.com/isbn/{isbn}/ 直接抓取藏书详情与标签"
                    onClick={() => setDoubanManual(!doubanEnabled)}
                  >
                    <span>{doubanEnabled ? "✓" : "○"}</span>
                    <span>豆瓣 ISBN 检索</span>
                  </button>
                  {customToolDefs.map((tool) => {
                    const active = !disabledCustomTools.includes(tool.name);
                    return (
                      <button
                        key={tool.name}
                        type="button"
                        className="book-ai-tool-toggle"
                        aria-pressed={active}
                        disabled={running}
                        title={tool.url}
                        onClick={() => setDisabledCustomTools((list) =>
                          list.includes(tool.name) ? list.filter((n) => n !== tool.name) : [...list, tool.name]
                        )}
                      >
                        <span>{active ? "✓" : "○"}</span>
                        <span>{tool.name}</span>
                      </button>
                    );
                  })}
                </div>
                <span className="book-ai-tool-hint">
                  点击按钮可随时打开或关闭检索工具；默认开启维基、关闭豆瓣，填写「藏书 ISBN」时自动开启豆瓣 ISBN 检索。
                </span>
              </>
            ) : readonlyTools.length ? (
              <div className="book-ai-tools-bar">
                {readonlyTools.map((tool) => (
                  <span key={tool.name} className="book-ai-pill" title={tool.description}>
                    {TOOL_LABEL[tool.name] || tool.name}（{tool.name}）
                  </span>
                ))}
              </div>
            ) : null}
            <pre className="book-ai-skill-pre">
              {meta?.prompt || settings?.prompt || DEFAULT_BOOK_AI_PROMPT}
            </pre>
            {meta?.systemMessage ? (
              <details>
                <summary>完整 System Prompt（含输出 JSON 规范）</summary>
                <pre className="book-ai-skill-pre">{meta.systemMessage}</pre>
              </details>
            ) : null}
            {tools.length ? (
              <details open>
                <summary>检索工具调用轨迹（{tools.length}）</summary>
                <ul className="book-ai-trace-list">
                  {tools.map((item, idx) => (
                    <li key={idx} className="book-ai-trace-item">
                      <div className="book-ai-trace-top">
                        <span className={"book-ai-pill" + (item.error ? " error" : "")}>
                          {item.phase === "call" ? "调用" : item.phase === "fallback" ? "回退" : item.error ? "失败" : "结果"}
                        </span>
                        <strong>{TOOL_LABEL[item.name] || item.name}</strong>
                        {item.args ? <span className="dim">{item.args}</span> : null}
                      </div>
                      {item.summary ? <span>{item.summary}</span> : null}
                      {item.error ? <span className="dcol-err">{item.error}</span> : null}
                      {item.urls?.length ? (
                        <div className="book-ai-trace-links">
                          {item.urls.map((url, urlIdx) => (
                            <a key={url + urlIdx} href={url} target="_blank" rel="noreferrer">{url}</a>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </section>

          <section className="book-ai-sec" data-ai-section="output">
            <div className="book-ai-sec-head">
              <h4>
                {output?.final ? "AI 最终输出" : "AI 实时输出"}
                {round > 1 ? `（第 ${round} 轮）` : ""}
              </h4>
              <button
                type="button"
                className="mini xs"
                disabled={!output?.text}
                onClick={() => void copyOutput()}
              >
                {copied ? "已复制" : "复制输出"}
              </button>
            </div>
            <pre ref={preRef} className="book-ai-live-pre" tabIndex={0}>
              {output?.text || (running ? "正在联系模型与检索工具，等待输出…" : "输入书名或 ISBN 后点击「开始补全」，将在此实时展示模型输出与检索过程。")}
            </pre>
          </section>

          {(rows.length > 0 || selected) && onApplyCandidate ? (
            <section className="book-ai-sec book-ai-candidates" data-ai-section="results">
              <div className="book-ai-sec-head">
                <h4>补全结果与来源</h4>
              </div>
              {rows.length > 1 ? (
                <ul className="book-ai-candidate-list">
                  {rows.map((row, index) => (
                    <li key={index}>
                      <button type="button" className="mini" onClick={() => onApplyCandidate(row)}>
                        {[row.title, row.authors.join("、"), row.seriesIndex === undefined ? "" : `卷 ${row.seriesIndex}`, row.publishDate].filter(Boolean).join(" · ")}
                      </button>
                      {row.note ? <span className="dim"> {row.note}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {selected && draft ? (
                <>
                  {selected.note ? <p>{selected.note}</p> : null}
                  {selected.inferredVolume ? <p>卷号按出版顺序推定，请核对。</p> : null}
                  <ul className="book-ai-result-list">
                    {(["authors", "authorOriginals", ...BOOK_AI_TEXT_FIELDS, "seriesIndex"] as const).map((field) => {
                      const value = selected[field];
                      if (value === undefined || (Array.isArray(value) && !value.length)) return null;
                      const formatted = Array.isArray(value) ? value.join("、") : String(value);
                      const prior = Array.isArray(draft[field]) ? (draft[field] as string[]).join("、") : String(draft[field] ?? "");
                      return (
                        <li key={field}>
                          {FIELD_LABEL[field] || field}：{formatted}
                          {prior && prior !== formatted ? "（草稿保留原值）" : ""}
                        </li>
                      );
                    })}
                    {selected.firstEditionIsbn ? (
                      <li>
                        {FIELD_LABEL.firstEditionIsbn}：{selected.firstEditionIsbn}
                        {draft.firstEditionIsbn?.isbn && draft.firstEditionIsbn.isbn !== selected.firstEditionIsbn ? "（草稿保留原值）" : ""}
                      </li>
                    ) : null}
                    {selected.edition ? (
                      <li>
                        {FIELD_LABEL.edition}：
                        {[
                          selected.edition.name,
                          selected.edition.publisher,
                          selected.edition.publishDate,
                          selected.edition.isbn ? `ISBN ${selected.edition.isbn}` : "",
                          selected.edition.boxSet ? `套装 ${selected.edition.boxSet}` : ""
                        ].filter(Boolean).join(" · ")}
                      </li>
                    ) : null}
                    {selected.sources.map((source, index) => (
                      <li key={index}>
                        <a href={source.url} target="_blank" rel="noreferrer">{FIELD_LABEL[source.field] || source.field}来源</a>
                        {source.note ? " · " + source.note : ""}
                      </li>
                    ))}
                  </ul>
                  {sameCategory && onChangeDraft && selected.categories.some((item) => sameCategory(item) && !draft.categories?.includes(item.name)) ? (
                    <button
                      type="button"
                      className="mini"
                      onClick={() => {
                        const names = selected.categories.filter(sameCategory).map(({ name }) => name);
                        onChangeDraft({ categories: [...new Set([...(draft.categories ?? []), ...names])] });
                      }}
                    >
                      加入建议的已有分类
                    </button>
                  ) : null}
                  {proposed.length && onChooseNewCategory ? (
                    <div className="book-ai-new-cats">
                      <span className="dim">{canCreateCategory ? "勾选后随书目一起创建分类" : "当前书库只可从已有分类中选择"}</span>
                      {proposed.map((item) => (
                        <label key={item.group + item.name}>
                          <input
                            type="checkbox"
                            disabled={!canCreateCategory}
                            checked={draft.newCategories?.some(({ group, name }) => group === item.group && name === item.name) ?? false}
                            onChange={(e) => onChooseNewCategory(item, e.target.checked)}
                          />
                          {item.group} · {item.name}
                        </label>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : null}
            </section>
          ) : null}
          {rows.length > 0 && !onApplyCandidate ? (
            <section className="book-ai-sec book-ai-candidates" data-ai-section="results">
              <div className="book-ai-sec-head">
                <h4>补全结果与来源</h4>
                <span className="dim">共 {rows.length} 卷，已合并至批量补全草稿</span>
              </div>
              <ul className="book-ai-series-result-list">
                {rows.map((row, index) => {
                  const heading = [
                    row.seriesIndex != null ? `卷 ${row.seriesIndex}${row.inferredVolume ? "（推定）" : ""}` : "",
                    row.title,
                    row.originalTitle ? `（${row.originalTitle}）` : ""
                  ].filter(Boolean).join(" · ");
                  const editionText = row.edition
                    ? [
                        row.edition.name,
                        row.edition.publisher,
                        row.edition.publishDate,
                        row.edition.isbn ? `ISBN ${row.edition.isbn}` : "",
                        row.edition.boxSet ? `套装 ${row.edition.boxSet}` : ""
                      ].filter(Boolean).join(" · ")
                    : "";
                  const details = [
                    row.publishDate ? `首发 ${row.publishDate}` : "",
                    row.firstEditionPublisher ? `初版 ${row.firstEditionPublisher}` : "",
                    row.firstEditionIsbn ? `原版 ISBN ${row.firstEditionIsbn}` : "",
                    editionText ? `藏本 ${editionText}` : "",
                    row.categories.length ? `分类 ${row.categories.map(({ name }) => name).join("、")}` : ""
                  ].filter(Boolean).join(" · ");
                  return (
                    <li key={index} className="book-ai-series-result-item">
                      <strong>{heading}</strong>
                      {details ? <span className="dim">{details}</span> : null}
                      {row.note ? <span className="dim">{row.note}</span> : null}
                      {row.sources.length ? (
                        <div className="book-ai-trace-links">
                          {row.sources.map((source, sIdx) => (
                            <a key={sIdx} href={source.url} target="_blank" rel="noreferrer">
                              {FIELD_LABEL[source.field] || source.field}来源{source.note ? ` · ${source.note}` : ""}
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>

        <div className="cad-foot book-ai-dialog-foot">
          <span className="dim book-ai-status" role="status">{message}</span>
          <button type="button" className="mini primary" onClick={onClose}>
            {selected || rows.length > 0 ? "完成并回到草稿" : "关闭"}
          </button>
        </div>
      </section>
    </>,
    document.body
  );
}
