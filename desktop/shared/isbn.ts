import { normalizeIsbn } from "./isbnCore";

export interface IsbnEvidence {
  title: string;
  author?: string;
  publisher: string;
  date: string;
  language: string;
  edition: string;
  format: string;
  translator: string;
  sources: string[];
}

export interface EditionIsbn {
  isbn: string;
  evidence?: IsbnEvidence;
}

export interface EditionIsbnItem {
  label: string;
  isbn: string;
}

export interface BookEdition {
  id?: string;
  name: string;
  publishDate: string;
  publisher: string;
  partCount: number;
  isbns: EditionIsbnItem[];
  boxSet: string;
  shelfLocation: string;
  doubanSubject?: string;
  cover?: string;
  evidence?: IsbnEvidence;
}

export function normalizeDoubanSubject(raw: string): string | null {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^\d{1,15}$/.test(s)) return s;
  const byUrl = s.match(/(?:https?:\/\/)?(?:book|m)\.douban\.com\/subject\/(\d{1,15})/i);
  if (byUrl) return byUrl[1];
  const byPrefix = s.match(/^(?:subject|douban)\s*[:：]\s*(\d{1,15})$/i);
  if (byPrefix) return byPrefix[1];
  return null;
}

export function doubanSubjectUrl(subjectId: string | undefined): string {
  const normalized = normalizeDoubanSubject(subjectId || "");
  return normalized ? `https://book.douban.com/subject/${normalized}/` : "";
}

export function editionReference(raw: string): { isbn: string } | { doubanSubject: string } | undefined {
  const value = raw.trim().normalize("NFKC");
  const isbn = normalizeIsbn(value);
  if (isbn) return { isbn };
  if (!value) return undefined;
  if (/^\d{1,9}$|^(?:subject|douban)\s*:\s*\d{1,15}$/i.test(value)) {
    const id = normalizeDoubanSubject(value);
    return id ? { doubanSubject: id } : undefined;
  }
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : "https://" + value);
    if (!["http:", "https:"].includes(url.protocol) || !["book.douban.com", "m.douban.com"].includes(url.hostname) ||
        url.username || url.password || url.port) return undefined;
    const subject = /^\/subject\/(\d{1,15})\/?$/.exec(url.pathname);
    if (subject) return { doubanSubject: subject[1] };
    const code = /^\/isbn\/([^/]+)\/?$/.exec(url.pathname);
    const fromUrl = code && normalizeIsbn(decodeURIComponent(code[1]));
    return fromUrl ? { isbn: fromUrl } : undefined;
  } catch {
    return undefined;
  }
}

export function defaultPartLabels(count: number): string[] {
  if (count === 2) return ["上册", "下册"];
  if (count === 3) return ["上册", "中册", "下册"];
  if (count >= 4) return Array.from({ length: count }, (_, i) => `第 ${i + 1} 册`);
  return [""];
}

export interface IsbnQuery {
  title: string;
  originalTitle: string;
  authors: string[];
  country: string;
  volume: number | null;
}

export interface IsbnMatch {
  id: string;
  title: string;
  author: string;
  volume: number | null;
  currentEditionIsbn: EditionIsbn;
}

export interface IsbnLookupResult {
  editions: EditionIsbn[];
  ndlXml?: string;
  notices: string[];
}

export interface IsbnReview {
  id: string;
  title: string;
  author: string;
  volume: number | null;
  candidates: EditionIsbn[];
}

export function isbnSourceUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
