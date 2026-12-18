import { useEffect, useRef, useState } from "react";
import api from "../api";
import { doubanSubjectUrl, normalizeDoubanSubject, type BookEdition, type EditionIsbnItem } from "../../shared/isbn";
import { normalizeIsbn } from "../../shared/isbnCore";
import type { BookPatch } from "../../shared/types";
import Confirm from "./Confirm";
import "./BookEditionsSection.css";

interface DraftIsbnRow {
  label: string;
  isbn: string;
  customLabel: boolean;
}

function defaultPartLabels(count: number): string[] {
  if (count === 2) return ["上册", "下册"];
  if (count === 3) return ["上册", "中册", "下册"];
  if (count >= 4) return Array.from({ length: count }, (_, i) => `第 ${i + 1} 册`);
  return [""];
}

function formatIsbnPrefix(label: string, idx: number): string {
  return `${label || `第 ${idx + 1} 册`}：`;
}

function defaultEditionTitle(index: number, total: number): string {
  return total <= 1 ? "藏本" : `藏本 ${index + 1}`;
}

function editionTitle(edition: BookEdition | undefined, index: number, total: number): string {
  const custom = edition?.name?.trim();
  return custom || defaultEditionTitle(index, total);
}

function rawNormalizeIsbn(code: string): string {
  return String(code || "").replace(/[\s-]+/g, "").toUpperCase();
}

export function hasSharedMultiIsbn(isbns: EditionIsbnItem[] | undefined): boolean {
  if (!Array.isArray(isbns) || isbns.length <= 1) return false;
  const normalized = isbns.map((item) => rawNormalizeIsbn(item.isbn));
  return normalized.every(Boolean) && new Set(normalized).size === 1;
}

export function countEmptyEditionFields(editions: BookEdition[]): number {
  let empty = 0;
  for (const ed of editions) {
    if (!ed.publishDate?.trim()) empty += 1;
    if (!ed.publisher?.trim()) empty += 1;
    if (!ed.isbns?.some((item) => item.isbn?.trim())) empty += 1;
    if (!ed.doubanSubject?.trim()) empty += 1;
    if (!ed.boxSet?.trim()) empty += 1;
    if (!ed.shelfLocation?.trim()) empty += 1;
  }
  return empty;
}

function parsePartCount(raw: string): number {
  const n = Number.parseInt(String(raw ?? "").trim(), 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 20) : 0;
}

function appendPairDisplay(label: string, value: string | undefined) {
  const display = value?.trim() || "";
  return (
    <>
      <dt>{label}</dt>
      <dd className={display ? "tabular" : "missing"}>{display || "-"}</dd>
    </>
  );
}

export default function BookEditionsSection({
  editions,
  editable,
  editingIndex,
  onEditingIndexChange,
  showEmpty,
  onChange
}: {
  editions: BookEdition[];
  editable: boolean;
  editingIndex: number | null;
  onEditingIndexChange: (index: number | null) => void;
  showEmpty: boolean;
  onChange: (patch: BookPatch) => void;
}) {
  const [confirmDeleteIndex, setConfirmDeleteIndex] = useState<number | null>(null);
  const [feedback, setFeedback] = useState("");

  const confirmDeleteTarget =
    confirmDeleteIndex !== null ? editions[confirmDeleteIndex] : undefined;
  const confirmDeleteTitle =
    confirmDeleteIndex !== null
      ? editionTitle(confirmDeleteTarget, confirmDeleteIndex, editions.length)
      : "";

  const performDelete = (index: number) => {
    const next = editions.filter((_, i) => i !== index);
    setConfirmDeleteIndex(null);
    onEditingIndexChange(null);
    setFeedback("已删除藏本版本");
    onChange({ editions: next });
  };

  return (
    <div className="editions-section">
      <div className="editions-list">
        {editions.map((edition, index) =>
          editingIndex === index ? (
            <EditionEditorCard
              key={edition.id || `edit-${index}`}
              existing={edition}
              index={index}
              projectedTotal={editions.length}
              onCancel={() => {
                onEditingIndexChange(null);
                setFeedback("");
              }}
              onRequestDelete={() => setConfirmDeleteIndex(index)}
              onSave={(saved) => {
                const next = editions.map((item, i) => (i === index ? saved : item));
                onEditingIndexChange(null);
                setFeedback("藏本版本已更新");
                onChange({ editions: next });
              }}
            />
          ) : (
            <EditionReadCard
              key={edition.id || `read-${index}`}
              edition={edition}
              index={index}
              total={editions.length}
              editable={editable}
              busy={editingIndex !== null}
              showEmpty={showEmpty}
              onEdit={() => {
                setFeedback("");
                onEditingIndexChange(index);
              }}
              onDelete={() => setConfirmDeleteIndex(index)}
            />
          )
        )}
        {editingIndex === editions.length && (
          <EditionEditorCard
            key={`new-${editions.length}`}
            index={editions.length}
            projectedTotal={editions.length + 1}
            onCancel={() => {
              onEditingIndexChange(null);
              setFeedback("");
            }}
            onSave={(saved) => {
              const next = [...editions, saved];
              onEditingIndexChange(null);
              setFeedback("已添加藏本版本");
              onChange({ editions: next });
            }}
          />
        )}
        {!editions.length && editingIndex === null && (
          <p className="edition-empty">暂无藏本版本</p>
        )}
      </div>
      {feedback && (
        <p className="edition-feedback" role="status">
          {feedback}
        </p>
      )}
      {confirmDeleteIndex !== null && confirmDeleteTarget && (
        <Confirm
          text={`确定删除「${confirmDeleteTitle}」吗？`}
          okText="删除"
          onOk={() => performDelete(confirmDeleteIndex)}
          onCancel={() => setConfirmDeleteIndex(null)}
        />
      )}
    </div>
  );
}

function EditionReadCard({
  edition,
  index,
  total,
  editable,
  busy,
  showEmpty,
  onEdit,
  onDelete
}: {
  edition: BookEdition;
  index: number;
  total: number;
  editable: boolean;
  busy: boolean;
  showEmpty: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const title = editionTitle(edition, index, total);
  const shared = hasSharedMultiIsbn(edition.isbns);
  const items = edition.isbns?.length ? edition.isbns : [{ label: "", isbn: "" }];
  const hasAnyIsbn = items.some((item) => Boolean(item.isbn?.trim()));
  const hasDate = Boolean(edition.publishDate?.trim());
  const hasPub = Boolean(edition.publisher?.trim());
  const hasSubject = Boolean(edition.doubanSubject?.trim());
  const doubanUrl = doubanSubjectUrl(edition.doubanSubject);
  const hasBox = Boolean(edition.boxSet?.trim());
  const hasShelf = Boolean(edition.shelfLocation?.trim());

  return (
    <section className="edition-card">
      <header className="edition-card-head">
        <div className="edition-card-title-group">
          <h4>{title}</h4>
          {doubanUrl ? (
            <button
              type="button"
              className="edition-douban-tag"
              title="在浏览器打开豆瓣条目"
              aria-label={`打开${title}豆瓣页面`}
              onClick={() => void api.openIsbnSource(doubanUrl)}
            >
              豆瓣
            </button>
          ) : null}
        </div>
        {editable && (
          <div className="edition-card-actions">
            <button
              type="button"
              className="edition-quiet"
              aria-label={`编辑${title}`}
              disabled={busy}
              onClick={onEdit}
            >
              编辑
            </button>
            <button
              type="button"
              className="edition-quiet danger"
              aria-label={`删除${title}`}
              disabled={busy}
              onClick={onDelete}
            >
              删除
            </button>
          </div>
        )}
      </header>
      <dl className="edition-fields">
        {(hasDate || showEmpty) && appendPairDisplay("出版日期", edition.publishDate)}
        {(hasPub || showEmpty) && appendPairDisplay("出版社", edition.publisher)}
        {(hasAnyIsbn || showEmpty) && (shared ? (
          <>
            {appendPairDisplay("ISBN", edition.isbns[0]?.isbn)}
            {appendPairDisplay(
              "分册",
              edition.isbns.map((item, idx) => item.label || `第 ${idx + 1} 册`).join("、")
            )}
          </>
        ) : (
          <>
            <dt>ISBN</dt>
            {items.length === 1 && !items[0].label ? (
              <dd className={items[0].isbn ? "tabular" : "missing"}>{items[0].isbn || "-"}</dd>
            ) : (
              <dd className="edition-isbn-list">
                {items.map((item, idx) => (
                  <div className="edition-isbn-line" key={`${idx}-${item.label}`}>
                    <span className="edition-isbn-tag">{formatIsbnPrefix(item.label, idx)}</span>
                    <span className={item.isbn ? "tabular" : "missing"}>{item.isbn || "-"}</span>
                  </div>
                ))}
              </dd>
            )}
          </>
        ))}
        {(hasBox || showEmpty) && appendPairDisplay("套装", edition.boxSet)}
        {(!hasSubject && showEmpty) && appendPairDisplay("豆瓣 Subject", "")}
        {(hasShelf || showEmpty) && appendPairDisplay("书架位置", edition.shelfLocation)}
      </dl>
    </section>
  );
}

function EditionEditorCard({
  existing,
  index,
  projectedTotal,
  onCancel,
  onRequestDelete,
  onSave
}: {
  existing?: BookEdition;
  index: number;
  projectedTotal: number;
  onCancel: () => void;
  onRequestDelete?: () => void;
  onSave: (edition: BookEdition) => void;
}) {
  const [name, setName] = useState(existing?.name || "");
  const [publishDate, setPublishDate] = useState(existing?.publishDate || "");
  const [publisher, setPublisher] = useState(existing?.publisher || "");
  const [doubanSubject, setDoubanSubject] = useState(existing?.doubanSubject || "");
  const [boxSet, setBoxSet] = useState(existing?.boxSet || "");
  const [partCountText, setPartCountText] = useState(() => {
    const initial = existing?.partCount || (existing?.isbns?.length && existing.isbns.length > 1 ? existing.isbns.length : 1);
    return String(initial);
  });

  const [rows, setRows] = useState<DraftIsbnRow[]>(() => {
    const source = existing?.isbns?.length ? existing.isbns : [{ label: "", isbn: "" }];
    const defaults = defaultPartLabels(source.length);
    return source.map((item, i) => ({
      label: item.label || "",
      isbn: item.isbn || "",
      customLabel: source.length === 1
        ? Boolean(item.label)
        : Boolean(item.label) && item.label !== defaults[i]
    }));
  });
  const rowCache = useRef<DraftIsbnRow[]>(rows.map((r) => ({ ...r })));
  const [error, setError] = useState("");
  const dateInputRef = useRef<HTMLInputElement>(null);
  const isbnInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const pendingFocusIdx = useRef<number | null>(null);

  useEffect(() => {
    dateInputRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (pendingFocusIdx.current === null) return;
    const idx = pendingFocusIdx.current;
    pendingFocusIdx.current = null;
    const target = isbnInputRefs.current[idx] || isbnInputRefs.current[isbnInputRefs.current.length - 1];
    target?.focus();
  }, [rows.length]);

  const syncCache = (currentRows: DraftIsbnRow[]) => {
    currentRows.forEach((row, i) => {
      if (!rowCache.current[i]) rowCache.current[i] = { label: "", isbn: "", customLabel: false };
      rowCache.current[i].isbn = row.isbn;
      if (currentRows.length > 1 || row.customLabel) {
        rowCache.current[i].label = row.label;
        rowCache.current[i].customLabel = row.customLabel;
      }
    });
  };

  const applyDefaultLabels = (nextRows: DraftIsbnRow[]): DraftIsbnRow[] => {
    const defaults = defaultPartLabels(nextRows.length);
    return nextRows.map((row, i) => (row.customLabel ? row : { ...row, label: defaults[i] || "" }));
  };

  const parsedParts = parsePartCount(partCountText);
  const isMulti = rows.length > 1 || parsedParts >= 2 || rows.some((r) => Boolean(r.label));

  const handlePartCountChange = (raw: string) => {
    setPartCountText(raw);
    setError("");
    syncCache(rows);
    const n = parsePartCount(raw);
    if (n >= 2) {
      const next: DraftIsbnRow[] = rows.map((r, i) =>
        i === 0 && rows.length === 1 && rowCache.current[0]?.customLabel
          ? { ...r, label: rowCache.current[0].label, customLabel: true }
          : { ...r }
      );
      while (next.length < n) {
        const cached = rowCache.current[next.length];
        next.push(cached ? { ...cached } : { label: "", isbn: "", customLabel: false });
      }
      if (next.length > n) next.length = n;
      setRows(applyDefaultLabels(next));
    } else if (n === 1) {
      const firstIsbn = rows[0]?.isbn || rowCache.current[0]?.isbn || "";
      setRows([{ label: "", isbn: firstIsbn, customLabel: false }]);
    }
  };

  const handleAddPartRow = () => {
    syncCache(rows);
    setError("");
    let next: DraftIsbnRow[];
    if (rows.length === 1) {
      const first: DraftIsbnRow = rowCache.current[0]?.customLabel
        ? { ...rows[0], label: rowCache.current[0].label, customLabel: true }
        : { ...rows[0], label: "上册", customLabel: false };
      const second: DraftIsbnRow = rowCache.current[1]
        ? { ...rowCache.current[1] }
        : { label: "下册", isbn: "", customLabel: false };
      next = [first, second];
    } else {
      const cached = rowCache.current[rows.length];
      next = [...rows, cached ? { ...cached } : { label: "", isbn: "", customLabel: false }];
    }
    const labeled = applyDefaultLabels(next);
    setPartCountText(String(labeled.length));
    pendingFocusIdx.current = labeled.length - 1;
    setRows(labeled);
  };

  const handleRemovePartRow = (removeIdx: number) => {
    syncCache(rows);
    setError("");
    const next = rows.filter((_, i) => i !== removeIdx);
    rowCache.current.splice(removeIdx, 1);
    setPartCountText(String(Math.max(next.length, 1)));
    if (next.length === 1) {
      setRows([{ ...next[0], label: "", customLabel: false }]);
    } else {
      setRows(applyDefaultLabels(next));
    }
    pendingFocusIdx.current = Math.min(removeIdx, Math.max(next.length - 1, 0));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanedRows: EditionIsbnItem[] = [];
    for (let i = 0; i < rows.length; i++) {
      const rawCode = rows[i].isbn.trim();
      const label = rows.length <= 1 ? "" : rows[i].label.trim();
      if (!rawCode) {
        cleanedRows.push({ label, isbn: "" });
        continue;
      }
      const normalized = normalizeIsbn(rawCode);
      if (!normalized) {
        const tag = rows.length > 1 ? `（${label || `第 ${i + 1} 册`}）` : "";
        setError(`ISBN${tag} 校验失败，请检查位数和末位校验码`);
        return;
      }
      cleanedRows.push({ label, isbn: normalized });
    }
    const isSingle = cleanedRows.length <= 1;
    const isbns: EditionIsbnItem[] = isSingle
      ? [{ label: "", isbn: cleanedRows[0]?.isbn || "" }]
      : cleanedRows;

    const normalizedSubject = normalizeDoubanSubject(doubanSubject);
    if (normalizedSubject === null) {
      setError("豆瓣 Subject 编号格式无效，请填写纯数字或豆瓣条目链接");
      return;
    }

    onSave({
      ...(existing?.id ? { id: existing.id } : {}),
      name: name.trim().slice(0, 120),
      publishDate: publishDate.trim().slice(0, 40),
      publisher: publisher.trim().slice(0, 200),
      partCount: isSingle ? 1 : isbns.length,
      isbns,
      boxSet: boxSet.trim().slice(0, 200),
      shelfLocation: existing?.shelfLocation || "",
      doubanSubject: normalizedSubject,
      ...(existing?.cover ? { cover: existing.cover } : {}),
      ...(existing?.evidence ? { evidence: existing.evidence } : {})
    });
  };

  return (
    <form className="edition-card edition-editor" aria-label="编辑藏本版本" onSubmit={handleSubmit}>
      <header className="edition-card-head">
        <input
          type="text"
          name="name"
          className="edition-title-input"
          aria-label="藏本抬头名称"
          maxLength={120}
          placeholder={defaultEditionTitle(index, projectedTotal)}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <span className="edition-title-hint">可修改抬头</span>
      </header>
      <div className="edition-editor-fields">
        <label>
          <span>出版日期</span>
          <input
            ref={dateInputRef}
            type="text"
            name="publishDate"
            maxLength={40}
            placeholder="YYYY 或 YYYY-MM 或 YYYY-MM-DD"
            value={publishDate}
            onChange={(e) => setPublishDate(e.target.value)}
          />
        </label>
        <label>
          <span>出版社</span>
          <input
            type="text"
            name="publisher"
            maxLength={200}
            placeholder="-"
            value={publisher}
            onChange={(e) => setPublisher(e.target.value)}
          />
        </label>
        <div className="edition-isbn-editor-field">
          <span>ISBN</span>
          <div className="edition-isbn-editor-group">
            {!isMulti ? (
              <input
                ref={(el) => { isbnInputRefs.current[0] = el; }}
                type="text"
                className="edition-isbn-code-input"
                inputMode="numeric"
                maxLength={100}
                placeholder="-"
                aria-label="ISBN"
                value={rows[0]?.isbn || ""}
                onChange={(e) => {
                  setError("");
                  const val = e.target.value;
                  setRows((prev) => {
                    const next = [{ label: "", isbn: val, customLabel: false }, ...prev.slice(1)];
                    syncCache(next);
                    return next;
                  });
                }}
              />
            ) : (
              rows.map((row, i) => (
                <div className="edition-isbn-editor-row" key={i}>
                  <input
                    type="text"
                    className="edition-isbn-label-input"
                    maxLength={60}
                    placeholder="分册名"
                    aria-label={`第 ${i + 1} 册名称`}
                    value={row.label}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRows((prev) => {
                        const next = prev.map((item, idx) =>
                          idx === i ? { ...item, label: val, customLabel: true } : item
                        );
                        syncCache(next);
                        return next;
                      });
                    }}
                  />
                  <span className="edition-isbn-sep">：</span>
                  <input
                    ref={(el) => { isbnInputRefs.current[i] = el; }}
                    type="text"
                    className="edition-isbn-code-input"
                    inputMode="numeric"
                    maxLength={100}
                    placeholder="填写 ISBN"
                    aria-label={`${row.label || `第 ${i + 1} 册`} ISBN`}
                    value={row.isbn}
                    onChange={(e) => {
                      setError("");
                      const val = e.target.value;
                      setRows((prev) => {
                        const next = prev.map((item, idx) =>
                          idx === i ? { ...item, isbn: val } : item
                        );
                        syncCache(next);
                        return next;
                      });
                    }}
                  />
                  {rows.length > 1 && (
                    <button
                      type="button"
                      className="edition-quiet danger edition-isbn-remove-row"
                      aria-label="删除该分册 ISBN"
                      onClick={() => handleRemovePartRow(i)}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))
            )}
            <button
              type="button"
              className="edition-quiet edition-isbn-add-row"
              onClick={handleAddPartRow}
            >
              ＋ 添加分册 ISBN
            </button>
          </div>
        </div>
        <label>
          <span>分册</span>
          <input
            type="number"
            name="partCount"
            min={1}
            max={20}
            step={1}
            inputMode="numeric"
            placeholder="1"
            value={partCountText}
            onChange={(e) => handlePartCountChange(e.target.value)}
          />
        </label>
        <label>
          <span>豆瓣 Subject</span>
          <input
            type="text"
            name="doubanSubject"
            maxLength={200}
            placeholder="Subject 编号或豆瓣链接"
            value={doubanSubject}
            onChange={(e) => { setError(""); setDoubanSubject(e.target.value); }}
          />
        </label>
        <label>
          <span>套装</span>
          <input
            type="text"
            name="boxSet"
            maxLength={200}
            placeholder="填写套装名"
            value={boxSet}
            onChange={(e) => setBoxSet(e.target.value)}
          />
        </label>
        <div className="edition-reserved-field">
          <span>书架位置</span>
          <span>{existing?.shelfLocation || "-"}</span>
        </div>
      </div>
      {error && (
        <p className="edition-error" role="alert">
          {error}
        </p>
      )}
      <div className="edition-editor-actions">
        {existing && onRequestDelete && (
          <button
            type="button"
            className="edition-btn edition-btn-danger edition-delete-in-editor"
            onClick={onRequestDelete}
          >
            删除版本
          </button>
        )}
        <button type="button" className="edition-btn" onClick={onCancel}>
          取消
        </button>
        <button type="submit" className="edition-btn edition-btn-primary">
          保存版本
        </button>
      </div>
    </form>
  );
}
