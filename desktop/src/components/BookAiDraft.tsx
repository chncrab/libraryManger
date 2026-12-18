import { useEffect, useRef, useState } from "react";
import { BOOK_AI_GROUPS, BOOK_AI_TEXT_FIELDS, type BookAiCandidate, type BookAiCategory } from "../../shared/bookAi";
import type { DraftBookInput } from "../../shared/bookCreation";
import { normalizeIsbn } from "../../shared/isbnCore";
import type { BookEdition } from "../../shared/isbn";
import type { CatNode } from "../../shared/types";
import BookAiDialog, { type BookAiRunInput } from "./BookAiDialog";
import { useBookAiOutput } from "./BookAiOutput";

export default function BookAiDraft({ draft, current, cats, canCreateCategory, change }: {
  draft: DraftBookInput;
  current: () => DraftBookInput;
  cats: CatNode[];
  canCreateCategory: boolean;
  change: (patch: DraftBookInput) => void;
}) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<BookAiCandidate[]>([]);
  const [selected, setSelected] = useState<BookAiCandidate>();
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const job = useRef<{ id: string; key: string }>();
  const lastOverwriteRef = useRef(false);
  const identity = JSON.stringify([draft.title?.trim() ?? "", draft.authors ?? []]);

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

  function apply(candidate: BookAiCandidate, overwrite = false) {
    const original = current();
    const patch: DraftBookInput = {};
    if (candidate.title && (overwrite || !original.title?.trim())) patch.title = candidate.title;
    for (const field of BOOK_AI_TEXT_FIELDS) {
      if (field === "mediaType") {
        if (candidate.mediaType && (overwrite || !original.mediaType || (original.mediaType === "小说" && candidate.mediaType === "漫画"))) {
          patch.mediaType = candidate.mediaType;
        }
        continue;
      }
      if (candidate[field] && (overwrite || !original[field])) patch[field] = candidate[field];
    }
    if (candidate.authors.length && (overwrite || !original.authors?.length)) patch.authors = candidate.authors;
    if (candidate.seriesIndex !== undefined && (overwrite || original.seriesIndex == null)) patch.seriesIndex = candidate.seriesIndex;
    if (!overwrite && candidate.seriesName && original.seriesName && original.seriesName !== candidate.seriesName) {
      delete patch.seriesOriginal;
      delete patch.seriesIndex;
    }
    if (candidate.firstEditionIsbn && (overwrite || !original.firstEditionIsbn)) {
      patch.firstEditionIsbn = { isbn: candidate.firstEditionIsbn };
    }
    if (candidate.edition) {
      const ed = candidate.edition;
      const existing = original.editions ? [...original.editions] : [];
      if (!existing.length) {
        const created: BookEdition = {
          name: ed.name || "",
          publishDate: ed.publishDate || "",
          publisher: ed.publisher || "",
          partCount: 1,
          isbns: ed.isbn ? [{ label: "", isbn: ed.isbn }] : [],
          boxSet: ed.boxSet || "",
          shelfLocation: "",
          ...(ed.doubanSubject ? { doubanSubject: ed.doubanSubject } : {})
        };
        patch.editions = [created];
      } else {
        const idx = ed.isbn
          ? Math.max(0, existing.findIndex((item) => item.isbns.some((code) => code.isbn === ed.isbn)))
          : 0;
        const target = existing[idx];
        const updated: BookEdition = {
          ...target,
          name: overwrite && ed.name ? ed.name : (target.name || ed.name || ""),
          publishDate: overwrite && ed.publishDate ? ed.publishDate : (target.publishDate || ed.publishDate || ""),
          publisher: overwrite && ed.publisher ? ed.publisher : (target.publisher || ed.publisher || ""),
          boxSet: overwrite && ed.boxSet ? ed.boxSet : (target.boxSet || ed.boxSet || ""),
          doubanSubject: overwrite && ed.doubanSubject ? ed.doubanSubject : (target.doubanSubject || ed.doubanSubject || ""),
          isbns: ed.isbn && (overwrite || !target.isbns.some((item) => item.isbn))
            ? [{ label: target.isbns[0]?.label || "", isbn: ed.isbn }]
            : target.isbns
        };
        existing[idx] = updated;
        patch.editions = existing;
      }
    }
    if (overwrite || !original.categories?.length) {
      const names = candidate.categories.filter(sameCategory).map(({ name }) => name);
      if (names.length) patch.categories = names;
    }
    setSelected(candidate);
    setMessage(Object.keys(patch).length ? "已填入草稿，请核对后保存" : "已返回建议，请查看有依据的字段");
    change(patch);
  }

  const draftFirstIsbn = draft.firstEditionIsbn?.isbn || "";
  const draftEditionIsbn = draft.editions?.[0]?.isbns?.find((item) => item.isbn)?.isbn || "";

  const stream = useBookAiOutput();
  async function fill(params?: BookAiRunInput) {
    (document.activeElement as HTMLElement | null)?.blur();
    const input = current();
    const nextTitle = (params?.title ?? input.title ?? "").trim();
    const nextAuthors = params?.author !== undefined
      ? params.author.split(/[、,，/]+/).map((s) => s.trim()).filter(Boolean)
      : (input.authors ?? []);
    const nextFirstIsbn = (params?.firstEditionIsbn ?? input.firstEditionIsbn?.isbn ?? "").trim();
    const nextEditionIsbn = (params?.editionIsbn ?? input.editions?.[0]?.isbns?.find((item) => item.isbn)?.isbn ?? "").trim();
    if (!nextTitle && !nextFirstIsbn && !nextEditionIsbn) return;

    if (params) {
      const syncPatch: DraftBookInput = {};
      if (nextTitle !== (input.title?.trim() ?? "")) syncPatch.title = nextTitle || undefined;
      if (JSON.stringify(nextAuthors) !== JSON.stringify(input.authors ?? [])) syncPatch.authors = nextAuthors;
      const normFirst = nextFirstIsbn ? normalizeIsbn(nextFirstIsbn) : null;
      if (!nextFirstIsbn && input.firstEditionIsbn) syncPatch.firstEditionIsbn = null;
      else if (normFirst && normFirst !== input.firstEditionIsbn?.isbn) syncPatch.firstEditionIsbn = { isbn: normFirst };
      const normEdition = nextEditionIsbn ? normalizeIsbn(nextEditionIsbn) : null;
      if (normEdition && !(input.editions || []).some((ed) => ed.isbns.some((code) => code.isbn === normEdition))) {
        const list = input.editions ? [...input.editions] : [];
        if (!list.length) {
          list.push({ name: "", publishDate: "", publisher: "", partCount: 1, isbns: [{ label: "", isbn: normEdition }], boxSet: "", shelfLocation: "" });
        } else if (!list[0].isbns.some((code) => code.isbn)) {
          list[0] = { ...list[0], partCount: 1, isbns: [{ label: "", isbn: normEdition }] };
        }
        syncPatch.editions = list;
      }
      if (Object.keys(syncPatch).length) change(syncPatch);
    }

    cancel();
    lastOverwriteRef.current = Boolean(params?.overwrite);
    const id = crypto.randomUUID();
    const key = JSON.stringify([nextTitle, nextAuthors]);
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
    const toolsOverride = params?.toolsOverride ?? { wiki: true, doubanIsbn: Boolean(nextEditionIsbn) };
    try {
      const result = await window.bookAi.fill({
        id,
        title: nextTitle,
        author: nextAuthors.join("、"),
        ...(nextFirstIsbn ? { firstEditionIsbn: nextFirstIsbn } : {}),
        ...(nextEditionIsbn ? { editionIsbn: nextEditionIsbn } : {}),
        toolsOverride,
        categories
      });
      const live = current();
      if (job.current?.id !== id || key !== JSON.stringify([live.title?.trim() ?? "", live.authors ?? []])) return;
      job.current = undefined;
      if (!result.ok) { setMessage(result.message); return; }
      setRows(result.value);
      if (result.value.length === 1) apply(result.value[0], lastOverwriteRef.current);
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

  function chooseCategory(category: BookAiCategory, checked: boolean) {
    const others = (current().newCategories ?? []).filter(({ group, name }) => group !== category.group || name !== category.name);
    change({ newCategories: checked ? [...others, category] : others });
  }

  const knownCategoriesCount = BOOK_AI_GROUPS.reduce((total, group) => {
    const parent = groups.get(group);
    return total + (parent === undefined ? 0 : cats.filter((cat) => cat.parentId === parent).length);
  }, 0);

  return (
    <div className="book-ai-draft" aria-label="AI 书目补全">
      <button
        type="button"
        className="mini primary catalog-ai-cta"
        onClick={() => {
          setOpen(true);
          if (!running && (draft.title?.trim() || draftFirstIsbn || draftEditionIsbn)) void fill();
        }}
      >
        {running ? "AI 补全中…" : "AI 补全"}
      </button>
      {(stream.output || selected || message) && !running ? (
        <button type="button" className="mini" onClick={() => setOpen(true)}>
          查看补全详情
        </button>
      ) : null}
      {draft.newCategories?.length ? (
        <span className="dim book-ai-draft-note">
          将新建分类：{draft.newCategories.map(({ name }) => name).join("、")}{" "}
          <button type="button" className="mini xs" onClick={() => change({ newCategories: undefined })}>清除</button>
        </span>
      ) : null}
      <BookAiDialog
        open={open}
        onClose={() => setOpen(false)}
        title={draft.title || ""}
        author={draft.authors?.join("、") || ""}
        firstEditionIsbn={draftFirstIsbn}
        editionIsbn={draftEditionIsbn}
        categoriesCount={knownCategoriesCount}
        running={running}
        message={message}
        meta={stream.meta}
        tools={stream.tools}
        output={stream.output}
        round={stream.round}
        onRun={(runInput) => void fill(runInput)}
        onCancel={() => {
          cancel();
          setRunning(false);
          setMessage("已取消 AI 补全");
        }}
        rows={rows}
        selected={selected}
        draft={draft}
        cats={cats}
        canCreateCategory={canCreateCategory}
        sameCategory={sameCategory}
        onApplyCandidate={(candidate) => apply(candidate, lastOverwriteRef.current)}
        onChangeDraft={change}
        onChooseNewCategory={chooseCategory}
      />
    </div>
  );
}
