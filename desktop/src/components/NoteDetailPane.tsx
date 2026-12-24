import { useEffect, useMemo, useState } from "react";
import api from "../api";
import { mdToHtml } from "../markdown";
import type { BookRow, ReviewRow } from "../../shared/types";
import type { ReadingAttempt } from "../../shared/readingFeatures";
import {
  NOTE_TAG_GROUPS,
  PRESET_NOTE_TAGS,
  editionOptionsForBook,
  formatNoteMarkdown,
  noteDisplayTitle,
  parseCustomNoteTags,
  parseNoteMarkdown,
  type LinkedQuoteRef,
  type NoteLinkInput,
  type ReadingNoteRow
} from "../../shared/readingNotes";

export interface NoteBookChoice {
  id: string;
  title: string;
  authors: string[];
}

interface Props {
  note: ReadingNoteRow;
  isNew: boolean;
  startEditing: boolean;
  books: NoteBookChoice[];
  reviews: ReviewRow[];
  allTags: string[];
  canWrite: boolean;
  onSave: (note: ReadingNoteRow) => Promise<void> | void;
  onCancelNew: () => void;
  onDelete: (note: ReadingNoteRow) => void;
  onOpenBook: (bookId: string) => void;
  onJumpReview: (ref: LinkedQuoteRef, reviewId: number) => void;
  onFilterTag: (tag: string) => void;
  onLinksUpdated: (noteId: string, sources: ReadingNoteRow["sources"]) => void;
  onSay: (msg: string) => void;
}

export default function NoteDetailPane({
  note,
  isNew,
  startEditing,
  books,
  reviews,
  allTags,
  canWrite,
  onSave,
  onCancelNew,
  onDelete,
  onOpenBook,
  onJumpReview,
  onFilterTag,
  onLinksUpdated,
  onSay
}: Props) {
  const [editing, setEditing] = useState(startEditing || isNew);
  const [sourceMode, setSourceMode] = useState(startEditing || isNew);
  const [bookId, setBookId] = useState(note.bookId || "");
  const [recordedAt, setRecordedAt] = useState(note.recordedAt);
  const [location, setLocation] = useState(note.location);
  const [editionKey, setEditionKey] = useState(note.editionKey || "electronic");
  const [editionLabel, setEditionLabel] = useState(note.editionLabel || "电子版");
  const [readingEntryId, setReadingEntryId] = useState<string>(note.readingEntryId ? String(note.readingEntryId) : "");
  const [tags, setTags] = useState<string[]>(note.tags);
  const [customTagInput, setCustomTagInput] = useState("");
  const [markdown, setMarkdown] = useState(() => formatNoteMarkdown(note, startEditing || isNew));
  const [saving, setSaving] = useState(false);

  const [bookDetail, setBookDetail] = useState<BookRow | null>(null);
  const [readings, setReadings] = useState<ReadingAttempt[]>([]);
  const [linksModalOpen, setLinksModalOpen] = useState(false);
  const [pickedReviewIds, setPickedReviewIds] = useState<number[]>([]);

  useEffect(() => {
    setEditing(startEditing || isNew);
    setSourceMode(startEditing || isNew);
    setBookId(note.bookId || "");
    setRecordedAt(note.recordedAt);
    setLocation(note.location);
    setEditionKey(note.editionKey || "electronic");
    setEditionLabel(note.editionLabel || "电子版");
    setReadingEntryId(note.readingEntryId ? String(note.readingEntryId) : "");
    setTags(note.tags);
    setCustomTagInput("");
    setMarkdown(formatNoteMarkdown(note, startEditing || isNew));
  }, [note.id, isNew, startEditing]);

  useEffect(() => {
    if (!bookId) {
      setBookDetail(null);
      setReadings([]);
      return;
    }
    let alive = true;
    void api.getBook(bookId).then((res) => {
      if (alive) setBookDetail(res?.book ?? null);
    }).catch(() => {});
    void api.readingHistory(bookId).then((rows) => {
      if (alive) setReadings(rows);
    }).catch(() => {});
    return () => { alive = false; };
  }, [bookId]);

  const editionOptions = useMemo(() => {
    const base = editionOptionsForBook(bookDetail?.editions);
    if (editionKey && editionKey !== "electronic" && !base.some((o) => o.key === editionKey)) {
      base.push({ key: editionKey, label: editionLabel || "已删藏本" });
    }
    return base;
  }, [bookDetail?.editions, editionKey, editionLabel]);

  const customTagPool = useMemo(() => {
    const merged = new Set([...allTags, ...tags]);
    return [...merged].filter((tag) => !PRESET_NOTE_TAGS.has(tag)).sort((a, b) => a.localeCompare(b, "zh"));
  }, [allTags, tags]);

  const toggleTag = (tag: string) => {
    setTags((prev) => prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]);
  };

  const addCustomTags = () => {
    const incoming = parseCustomNoteTags(customTagInput);
    if (!incoming.length) return;
    setTags((prev) => [...new Set([...prev, ...incoming])]);
    setCustomTagInput("");
  };

  const handleSave = async () => {
    if (saving) return;
    const { quote, thought } = parseNoteMarkdown(markdown);
    if (!quote && !thought) {
      onSay("原文和个人感想至少填写一项");
      return;
    }
    const finalTags = [...new Set([...tags, ...parseCustomNoteTags(customTagInput)])];
    const resolvedEdition = editionOptions.find((opt) => opt.key === editionKey);
    const links: NoteLinkInput[] = note.sources.map((s) => ({
      reviewId: s.reviewId,
      quoteSnapshot: s.quoteSnapshot,
      blockIndex: s.blockIndex
    }));
    setSaving(true);
    try {
      const result = await api.notesSave({
        id: isNew ? undefined : note.id,
        bookId: bookId || null,
        seriesId: note.seriesId,
        readingEntryId: readingEntryId ? Number(readingEntryId) : null,
        editionKey,
        editionLabel: resolvedEdition?.label || editionLabel || (editionKey === "electronic" ? "电子版" : ""),
        quote,
        thought,
        markdown,
        location,
        recordedAt,
        tags: finalTags,
        sources: links
      });
      if (!result.ok) {
        onSay(result.msg || "保存笔记失败");
        return;
      }
      setEditing(false);
      setSourceMode(false);
      onSay("已保存笔记");
      await onSave(result.note);
    } catch (err) {
      onSay(err instanceof Error ? err.message : "保存笔记失败");
    } finally {
      setSaving(false);
    }
  };

  const openLinksModal = () => {
    setPickedReviewIds(note.sources.map((s) => s.reviewId));
    setLinksModalOpen(true);
  };

  const saveLinksModal = async () => {
    const previous = new Map(note.sources.map((s) => [s.reviewId, s]));
    const nextLinks: NoteLinkInput[] = pickedReviewIds.map((reviewId) => {
      const old = previous.get(reviewId);
      return {
        reviewId,
        quoteSnapshot: old?.quoteSnapshot || note.quote || "",
        blockIndex: old?.blockIndex ?? -1
      };
    });
    const res = await api.notesSetLinks(note.id, nextLinks);
    if (!res.ok) {
      onSay(res.msg || "保存关联失败");
      return;
    }
    onLinksUpdated(note.id, res.sources ?? []);
    setLinksModalOpen(false);
    onSay("已更新书评关联");
  };

  const sortedLinkableReviews = useMemo(() => {
    return reviews
      .filter((r) => r.kind !== "orphan")
      .sort((a, b) => {
        const aMatch = (a.bookId && a.bookId === note.bookId) || (a.seriesId && a.seriesId === note.seriesId) ? 1 : 0;
        const bMatch = (b.bookId && b.bookId === note.bookId) || (b.seriesId && b.seriesId === note.seriesId) ? 1 : 0;
        if (aMatch !== bMatch) return bMatch - aMatch;
        return (b.happenedAt || "").localeCompare(a.happenedAt || "");
      });
  }, [reviews, note.bookId, note.seriesId]);

  const title = noteDisplayTitle(note);
  const displayMd = editing ? markdown : formatNoteMarkdown(note, false);
  const editionDisplay = note.editionLabel || (note.editionKey === "electronic" ? "电子版" : "");
  const isExcerpt = Boolean(note.quote.trim());

  return (
    <div className="ws-note-pane">
      <div className="rvm-h">
        <span className={`rvi-g ${isExcerpt ? "is-good" : "is-normal"}`}>{isExcerpt ? "摘录" : "笔记"}</span>
        <h2 title={title}>{title}</h2>
        <span className="spacer" />
        {note.bookId ? (
          <button type="button" className="mini" onClick={() => onOpenBook(note.bookId!)}>
            在书库中查看
          </button>
        ) : null}
        {editing ? (
          <>
            <button type="button" className="mini primary" disabled={saving} onClick={() => void handleSave()}>
              保存
            </button>
            <button
              type="button"
              className="mini"
              disabled={saving}
              onClick={() => {
                if (isNew) onCancelNew();
                else {
                  setEditing(false);
                  setSourceMode(false);
                  setMarkdown(formatNoteMarkdown(note, false));
                  setTags(note.tags);
                  setLocation(note.location);
                  setRecordedAt(note.recordedAt);
                  setBookId(note.bookId || "");
                  setEditionKey(note.editionKey || "electronic");
                  setEditionLabel(note.editionLabel || "电子版");
                  setReadingEntryId(note.readingEntryId ? String(note.readingEntryId) : "");
                }
              }}
            >
              撤销
            </button>
          </>
        ) : canWrite ? (
          <>
            <button type="button" className="mini" onClick={() => { setEditing(true); setSourceMode(true); }}>
              编辑
            </button>
            <button type="button" className="mini danger" onClick={() => onDelete(note)}>
              删除
            </button>
          </>
        ) : null}
      </div>

      {editing ? (
        <div className="rvm-fm ws-note-meta">
          <label className="ws-meta-field">
            <span>作品</span>
            <select className="mini" value={bookId} onChange={(e) => {
              setBookId(e.target.value);
              setEditionKey("electronic");
              setEditionLabel("电子版");
              setReadingEntryId("");
            }}>
              <option value="">不指定作品</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>{b.title}{b.authors.length ? `（${b.authors[0]}）` : ""}</option>
              ))}
            </select>
          </label>
          <label className="ws-meta-field">
            <span>记录日期</span>
            <input className="mini" type="date" value={recordedAt} onChange={(e) => setRecordedAt(e.target.value)} />
          </label>
          <label className="ws-meta-field">
            <span>原文位置</span>
            <input className="mini" value={location} placeholder="页码或章节" onChange={(e) => setLocation(e.target.value)} />
          </label>
          <label className="ws-meta-field">
            <span>版本</span>
            <select className="mini" value={editionKey} onChange={(e) => {
              const key = e.target.value;
              setEditionKey(key);
              const found = editionOptions.find((opt) => opt.key === key);
              setEditionLabel(found?.label || (key === "electronic" ? "电子版" : ""));
            }}>
              {editionOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>{opt.label}</option>
              ))}
            </select>
          </label>
          <label className="ws-meta-field">
            <span>关联阅读</span>
            <select className="mini" value={readingEntryId} onChange={(e) => setReadingEntryId(e.target.value)}>
              <option value="">不指定</option>
              {readings.filter((r) => r.state !== "unmarked" || r.start || r.end).map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {(r.end || r.start || "未填日期") + (r.state === "reading" ? " · 在读" : " · 读毕")}
                </option>
              ))}
            </select>
          </label>
          <details className="ws-note-tags">
            <summary>标签 <span>{tags.join("、") || "选择标签"}</span></summary>
            <div className="ws-tag-picker">
              {NOTE_TAG_GROUPS.map((group) => (
                <div key={group.label} className="ws-tag-group">
                  <span className="ws-tag-glabel">{group.label}</span>
                  <div className="ws-tag-vals">
                    {group.tags.map((tag) => (
                      <label key={tag} className={"ws-tag-opt" + (tags.includes(tag) ? " on" : "")}>
                        <input type="checkbox" checked={tags.includes(tag)} onChange={() => toggleTag(tag)} />
                        {tag}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              {customTagPool.length ? (
                <div className="ws-tag-group">
                  <span className="ws-tag-glabel">自定义</span>
                  <div className="ws-tag-vals">
                    {customTagPool.map((tag) => (
                      <label key={tag} className={"ws-tag-opt" + (tags.includes(tag) ? " on" : "")}>
                        <input type="checkbox" checked={tags.includes(tag)} onChange={() => toggleTag(tag)} />
                        {tag}
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="ws-tag-add">
                <input
                  className="mini"
                  value={customTagInput}
                  placeholder="输入自定义标签（可用逗号分隔）"
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      addCustomTags();
                    }
                  }}
                />
                <button type="button" className="mini" onClick={addCustomTags}>添加</button>
              </div>
            </div>
          </details>
        </div>
      ) : (
        <div className="rvm-fm">
          <dl className="ws-meta-dl">
            <div><dt>记录日期</dt><dd>{note.recordedAt || "—"}</dd></div>
            {note.location ? <div><dt>原文位置</dt><dd>{note.location}</dd></div> : null}
            {note.bookAuthors.length ? <div><dt>作者</dt><dd>{note.bookAuthors.join("、")}</dd></div> : null}
            {note.bookId ? (
              <div><dt>书籍</dt><dd><button type="button" className="ws-link" onClick={() => onOpenBook(note.bookId!)}>{note.bookTitle}</button></dd></div>
            ) : note.seriesName ? (
              <div><dt>系列</dt><dd>《{note.seriesName}》</dd></div>
            ) : null}
            {editionDisplay ? <div><dt>版本</dt><dd>{editionDisplay}</dd></div> : null}
            {note.readingEntryId ? (
              <div><dt>关联阅读</dt><dd>{note.readingEnd || "已关联"}{note.readingIsRepeat ? " · 重读" : ""}</dd></div>
            ) : null}
            {note.tags.length ? (
              <div className="ws-meta-wide">
                <dt>标签</dt>
                <dd className="ws-tags-inline">
                  {note.tags.map((tag) => (
                    <button key={tag} type="button" className="mini xs" onClick={() => onFilterTag(tag)}>{tag}</button>
                  ))}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      )}

      <div className="rvm-links">
        <span>来源书评</span>
        {note.sources.map((src) => (
          <button
            key={src.reviewId}
            type="button"
            className="mini xs"
            title={src.quoteSnapshot || src.reviewFileName}
            onClick={() => onJumpReview({ reviewId: src.reviewId, quote: src.quoteSnapshot, blockIndex: src.blockIndex }, src.reviewId)}
          >
            {src.reviewFileName || src.reviewTitle || `书评 #${src.reviewId}`} ↗
          </button>
        ))}
        {!isNew && canWrite ? (
          <button type="button" className="mini xs" onClick={openLinksModal}>
            {note.sources.length ? "管理关联" : "关联书评"}
          </button>
        ) : null}
      </div>

      <div className="rvm-edit">
        <div className="rv-views">
          {sourceMode ? (
            <div className="rv-src">
              <textarea
                className="rv-src-ta"
                aria-label="笔记 Markdown 源代码"
                value={displayMd}
                readOnly={!editing || saving}
                onChange={(e) => setMarkdown(e.target.value)}
                spellCheck={false}
              />
              <div className="rv-src-prev md" dangerouslySetInnerHTML={{ __html: mdToHtml(displayMd) }} />
            </div>
          ) : (
            <div className="rvm-body">
              <div className="md" dangerouslySetInnerHTML={{ __html: mdToHtml(displayMd) }} />
            </div>
          )}
        </div>
        <div className="rvm-foot">
          <button type="button" className={"mini" + (sourceMode ? " on" : "")} onClick={() => setSourceMode(true)}>
            显示源代码
          </button>
          <button type="button" className={"mini" + (!sourceMode ? " on" : "")} onClick={() => setSourceMode(false)}>
            预览
          </button>
          <span className="rvm-stat">{displayMd.length} 字 · 仅自己可见</span>
        </div>
      </div>

      {linksModalOpen ? (
        <>
          <div className="mask on" onClick={() => setLinksModalOpen(false)} />
          <div className="cfm ws-links-dialog" role="dialog" aria-modal="true" aria-label="关联书评">
            <div className="cfm-t">关联书评</div>
            <div className="ws-links-list">
              {sortedLinkableReviews.length ? sortedLinkableReviews.map((review) => {
                const checked = pickedReviewIds.includes(review.id);
                return (
                  <label key={`${review.kind}:${review.id}`} className="ws-link-pick">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setPickedReviewIds((prev) =>
                        checked ? prev.filter((id) => id !== review.id) : [...prev, review.id])}
                    />
                    <span>
                      <b>{review.fileName || review.title}</b>
                      <small>{review.author || ""}{review.happenedAt ? ` · ${review.happenedAt.slice(0, 10)}` : ""}</small>
                    </span>
                  </label>
                );
              }) : <p className="dim">暂无可关联的书评</p>}
            </div>
            <div className="cfm-b">
              <button type="button" className="mini" onClick={() => setLinksModalOpen(false)}>取消</button>
              <button type="button" className="mini primary" onClick={() => void saveLinksModal()}>保存关联</button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
