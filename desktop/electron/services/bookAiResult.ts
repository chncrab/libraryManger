import {
  BOOK_AI_GROUPS, BOOK_AI_TEXT_FIELDS,
  type BookAiCandidate, type BookAiCategory, type BookAiEdition, type BookAiSource
} from "../../shared/bookAi";
import { normalizeDoubanSubject } from "../../shared/isbn";
import { normalizeIsbn } from "../../shared/isbnCore";
import { normalizePublicationDate } from "../../shared/publicationDate";
import { explicitJapaneseSeriesRow, stripMangaVolume } from "../../shared/bookAiClues";
import type { Evidence } from "./bookAiTools";

export function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function smallText(value: unknown, limit = 240): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export function evidenceUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    url.hash = "";
    return url.href;
  } catch { return ""; }
}

export function bookAiCategories(value: unknown): BookAiCategory[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 1500).flatMap((item) => {
    const group = BOOK_AI_GROUPS.find((key) => key === object(item)?.group);
    const name = smallText(item?.name, 80);
    return group && name ? [{ group, name }] : [];
  });
}

const SOURCE_FIELDS = new Set<string>([
  "title", "authors", "authorOriginals", ...BOOK_AI_TEXT_FIELDS, "seriesIndex", "firstEditionIsbn", "edition", "categories"
]);

export class BookAiFormatError extends Error {}

function sameTitle(a: string, b: string): boolean {
  const key = (v: string) => v.normalize("NFKC").replace(/[\p{P}\p{Z}\s]/gu, "").toLocaleLowerCase();
  return Boolean(a && b && key(a) === key(b));
}

function normalizeCandidate(candidate: BookAiCandidate, sourceData: ReadonlyMap<string, Evidence>, series: boolean): void {
  const matches = (title: string, volume?: number) => [candidate.title, candidate.originalTitle || ""].some((name) =>
    sameTitle(stripMangaVolume(name, volume).title, stripMangaVolume(title, volume).title));
  const cited = new Set(candidate.sources.map(({ url }) => url));
  const evidence = [...sourceData.values()];
  const editionHits = evidence.filter((item) => item.edition && matches(item.title, candidate.seriesIndex));
  const exactEdition = editionHits.find((item) => (candidate.edition?.isbn && candidate.edition.isbn === item.edition?.isbn) ||
    (candidate.edition?.doubanSubject && candidate.edition.doubanSubject === item.edition?.doubanSubject))
    ?? (editionHits.length === 1 ? editionHits[0] : undefined);
  if (exactEdition?.edition) {
    candidate.edition = { ...candidate.edition, ...exactEdition.edition };
    if (!candidate.sources.some((source) => source.field === "edition" && source.url === exactEdition.url)) {
      candidate.sources.push({ field: "edition", url: exactEdition.url });
    }
  }
  if (!candidate.mediaType && exactEdition && /漫画|漫畫|コミック/.test(exactEdition.text)) candidate.mediaType = "漫画";

  if (candidate.mediaType === "漫画") {
    const matchedVolumes = evidence.flatMap((item) => {
      const volume = stripMangaVolume(item.title).volume;
      return volume != null && matches(item.title, volume) ? [volume] : [];
    });
    const verified = [...new Set(matchedVolumes)];
    const volume = verified.length === 1 ? verified[0] : candidate.seriesIndex;
    if (volume != null) {
      candidate.title = stripMangaVolume(candidate.title, volume).title;
      if (candidate.originalTitle) candidate.originalTitle = stripMangaVolume(candidate.originalTitle, volume).title;
      candidate.seriesIndex = volume;
      if (verified.length === 1) {
        candidate.inferredVolume = false;
        if (!candidate.seriesName) candidate.seriesName = candidate.title;
        if (!candidate.seriesOriginal && candidate.originalTitle) candidate.seriesOriginal = candidate.originalTitle;
      }
    }
    return;
  }

  const titles = [candidate.title, candidate.originalTitle || ""];
  const matchingRows = evidence.flatMap((item) => {
    const found = explicitJapaneseSeriesRow(item.text, titles);
    return found ? [{ ...found, url: item.url }] : [];
  });
  const first = matchingRows[0];
  if (first && matchingRows.every((row) => row.seriesOriginal === first.seriesOriginal && row.seriesIndex === first.seriesIndex)) {
    candidate.seriesOriginal = first.seriesOriginal;
    candidate.seriesIndex = first.seriesIndex;
    candidate.inferredVolume = false;
    if (!candidate.seriesName) candidate.seriesName = first.seriesOriginal.replace(/^([\p{Script=Han}\s]+)シリーズ$/u, "$1系列");
    candidate.sources.push(
      { field: "seriesOriginal", url: first.url },
      { field: "seriesIndex", url: first.url }
    );
  } else if (!series && candidate.mediaType === "小说" && candidate.seriesIndex !== undefined) {
    // Bare list positions and unlabeled book numbers do not establish a novel's series order.
    const label = candidate.seriesOriginal || candidate.seriesName;
    const index = candidate.seriesIndex;
    const numbered = label && evidence.some((row) => cited.has(row.url) &&
      matches(row.title) && row.text.normalize("NFKC").split(/[\r\n]/u).some((line) =>
        line.includes(label) && [...line.matchAll(/(?:第\s*(\d+(?:\.\d+)?)\s*[作卷巻册冊部]|\(\s*(\d+(?:\.\d+)?)\s*\))/gu)]
          .some((match) => Number(match[1] || match[2]) === index)));
    if (!numbered || matchingRows.length > 1) {
      delete candidate.seriesIndex;
      delete candidate.inferredVolume;
      candidate.note = ["卷号缺少可核实的编号，暂留空。", candidate.note].filter(Boolean).join(" ");
    }
  }
  if (!candidate.seriesOriginal && candidate.seriesName?.endsWith("シリーズ")) candidate.seriesOriginal = candidate.seriesName;
}

export function parseBookAiReply(content: string, links: ReadonlySet<string>, series = false,
  evidence: ReadonlyMap<string, Evidence> = new Map()): BookAiCandidate[] {
  const fenced = content.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  const json = fenced?.[1] ?? (start >= 0 && end > start ? content.slice(start, end + 1) : content.trim());
  let rows: unknown;
  try { rows = object(JSON.parse(json))?.candidates; }
  catch { throw new BookAiFormatError("模型返回的书目信息格式无效，请重试"); }
  if (!Array.isArray(rows)) throw new BookAiFormatError("模型返回的书目信息缺少候选列表");
  return rows.slice(0, series ? 50 : 5).flatMap((row) => {
    const entry = object(row);
    const title = smallText(entry?.title);
    if (!entry || !title) return [];
    const sources: BookAiSource[] = [];
    if (Array.isArray(entry.sources)) for (const value of entry.sources.slice(0, 30)) {
      const source = object(value);
      const url = evidenceUrl(source?.url);
      const field = smallText(source?.field);
      if (!url || !links.has(url) || !SOURCE_FIELDS.has(field)) continue;
      sources.push({ field, url, note: smallText(source?.note, 180) || undefined });
    }
    const known = new Set(sources.map(({ field }) => field));
    if (series && !known.has("title")) return [];
    const authors = known.has("authors") && Array.isArray(entry.authors)
      ? [...new Set(entry.authors.slice(0, 8).map((name) => smallText(name)).filter(Boolean))] : [];
    const authorOriginals = (known.has("authorOriginals") || known.has("authors")) && Array.isArray(entry.authorOriginals)
      ? entry.authorOriginals.slice(0, 8).map((name) => smallText(name)).filter(Boolean)
      : [];
    const candidate: BookAiCandidate = {
      title, authors, ...(authorOriginals.length ? { authorOriginals } : {}),
      categories: [], sources, note: smallText(entry.note, 500) || undefined
    };
    for (const field of BOOK_AI_TEXT_FIELDS) {
      const value = smallText(entry[field]);
      if (!known.has(field) || !value) continue;
      if (field === "publishDate") {
        const normalized = normalizePublicationDate(value);
        if (normalized) candidate.publishDate = normalized;
      } else if (field === "mediaType") {
        if (value === "小说" || value === "漫画") candidate.mediaType = value;
      } else {
        candidate[field] = value;
      }
    }
    if (known.has("firstEditionIsbn")) {
      const normalized = normalizeIsbn(smallText(entry.firstEditionIsbn, 60));
      if (normalized) candidate.firstEditionIsbn = normalized;
    }
    const rawEdition = object(entry.edition);
    const subjectFromSources = sources.filter((source) => source.field === "edition")
      .map((s) => normalizeDoubanSubject(s.url))
      .find((id): id is string => Boolean(id));
    if (known.has("edition") && rawEdition) {
      const name = smallText(rawEdition.name, 120);
      const publisher = smallText(rawEdition.publisher, 200);
      const boxSet = smallText(rawEdition.boxSet, 200);
      const rawDate = smallText(rawEdition.publishDate, 40);
      const publishDate = normalizePublicationDate(rawDate) || rawDate;
      const isbn = normalizeIsbn(smallText(rawEdition.isbn, 60)) || undefined;
      const count = Number(rawEdition.partCount);
      const normalizedSubject = normalizeDoubanSubject(smallText(rawEdition.doubanSubject, 240)) || subjectFromSources || undefined;
      const edition: BookAiEdition = {
        ...(name ? { name } : {}),
        ...(publishDate ? { publishDate } : {}),
        ...(publisher ? { publisher } : {}),
        ...(isbn ? { isbn } : {}),
        ...(boxSet ? { boxSet } : {}),
        ...(Number.isInteger(count) && count >= 1 && count <= 20 ? { partCount: count } : {}),
        ...(normalizedSubject ? { doubanSubject: normalizedSubject } : {})
      };
      if (Object.keys(edition).length) candidate.edition = edition;
    }
    if ((series || candidate.mediaType === "漫画" || candidate.seriesName || candidate.seriesOriginal) && known.has("seriesIndex") &&
        typeof entry.seriesIndex === "number" && Number.isFinite(entry.seriesIndex) &&
        entry.seriesIndex >= 0 && entry.seriesIndex <= 10000) {
      candidate.seriesIndex = entry.seriesIndex;
      candidate.inferredVolume = entry.inferredVolume === true;
    }
    for (const category of bookAiCategories(entry.categories)) {
      if (category.group === "地区" && !known.has("country") && !known.has("categories")) continue;
      const siblings = candidate.categories.filter(({ group }) => group === category.group);
      if (siblings.length < (category.group === "地区" ? 1 : 2) &&
          !siblings.some(({ name }) => name === category.name)) candidate.categories.push(category);
    }
    normalizeCandidate(candidate, evidence, series);
    return [candidate];
  });
}
