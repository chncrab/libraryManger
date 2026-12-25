import type { BookAiCandidate } from "../../shared/bookAi";
import type { DraftBookInput } from "../../shared/bookCreation";
import { stripMangaVolume } from "../../shared/bookAiClues";
import { defaultPartLabels, normalizeDoubanSubject, type BookEdition } from "../../shared/isbn";
import { normalizeIsbn } from "../../shared/isbnCore";

export const TOOL_LABEL: Record<string, string> = {
  wiki_search: "维基检索",
  wiki_read: "维基正文",
  douban_isbn_lookup: "豆瓣 ISBN",
  douban_lookup: "豆瓣检索",
  fallback_search: "回退检索"
};

export const SERIES_COLS: { key: string; label: string; frozen?: boolean; w: number }[] = [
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

export interface VolRow {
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

export const blankVol = (idx = ""): VolRow => ({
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

export function parseBatchIsbns(text: string): { seriesIndex?: number; isbn: string }[] {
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

export function readSingleFromDraft(d?: DraftBookInput): VolRow {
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

export function mergeCandidateIntoRow(cur: VolRow, item: BookAiCandidate, allowedCats: string[], overwrite: boolean): VolRow {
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

export function rowToEdition(r: VolRow, existing?: BookEdition): BookEdition | undefined {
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
