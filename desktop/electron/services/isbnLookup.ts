import type { EditionIsbn, IsbnEvidence, IsbnLookupResult, IsbnQuery } from "../../shared/isbn";
import { normalizeIsbn } from "../../shared/isbnCore";
import { DiskCache } from "../diskCache";
import { createRequestGate, RequestCooldownError, type RequestGate } from "./requestGate";

const openLibrary = createRequestGate({ gapMs: 2000 });
const ndl = createRequestGate({ gapMs: 3000 });
const google = createRequestGate({ gapMs: 2000 });
const MAX_RESPONSE = 768 * 1024;
const CACHE_AGE = 7 * 86400_000;

type Summary = Partial<Omit<IsbnEvidence, "sources">> & Pick<IsbnEvidence, "sources">;
type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const str = (value: unknown): string => typeof value === "string" ? value.trim().slice(0, 300) : "";
const first = (value: unknown): string => str(list(value)[0]);

function edition(number: unknown, summary: Summary): EditionIsbn | undefined {
  const isbn = normalizeIsbn(str(number));
  if (!isbn) return undefined;
  return { isbn, evidence: {
    title: "", publisher: "", date: "", language: "", edition: "", format: "", translator: "", ...summary
  } };
}

function append(out: EditionIsbn[], numbers: unknown[], summary: Summary): void {
  for (const number of numbers.slice(0, 4)) {
    const result = edition(number, summary);
    if (result) out.push(result);
  }
}

export function isbnQuery(raw: unknown): IsbnQuery {
  const value = object(raw);
  const title = str(value.title);
  if (!title) throw new Error("请先填写书名");
  return {
    title, originalTitle: str(value.originalTitle), authors: list(value.authors).slice(0, 3).map(str).filter(Boolean),
    country: str(value.country), volume: typeof value.volume === "number" && Number.isFinite(value.volume) ? value.volume : null
  };
}

async function boundedText(response: Response): Promise<string> {
  if (Number(response.headers.get("content-length")) > MAX_RESPONSE) throw new Error("书目响应过大");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("目录未返回内容");
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.length;
      if (bytes > MAX_RESPONSE) throw new Error("书目响应过大");
      chunks.push(Buffer.from(part.value));
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function lookupIsbn(raw: unknown, cache: DiskCache, signal: AbortSignal, apiKey?: string,
  fetcher: typeof fetch = fetch): Promise<IsbnLookupResult> {
  const query = isbnQuery(raw);
  const editions: EditionIsbn[] = [];
  const notices: string[] = [];
  const text = async (gate: RequestGate, url: URL, key?: string) => {
    const scope = "isbn-public-v1";
    const cached = () => {
      if (key) return undefined;
      const data = cache.read(scope, url.href);
      if (!data || data.length < 8 || Date.now() - data.readDoubleLE(0) > CACHE_AGE) return undefined;
      return data.toString("utf8", 8);
    };
    const hit = cached();
    if (hit !== undefined) return hit;
    return gate.run(signal, async () => {
      const warmed = cached();
      if (warmed !== undefined) return warmed;
      const response = await fetcher(url, {
        headers: { "User-Agent": "Booklib ISBN lookup (https://github.com/chncrab/libraryManger)",
          ...(key ? { "X-Goog-Api-Key": key } : {}) },
        redirect: "error", credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      });
      if (response.status === 429 || response.status === 503 || response.status === 403) {
        await response.body?.cancel();
        const retryAfter = response.headers.get("retry-after");
        const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Date.now() + Number(retryAfter) * 1000 : NaN;
        const until = Math.max(Date.now() + 60_000, seconds || Date.parse(retryAfter || "") || 0);
        gate.pauseUntil(until);
        throw new RequestCooldownError(until);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("HTTP " + response.status);
      }
      const body = await boundedText(response);
      if (!key) {
        const stamp = Buffer.alloc(8);
        stamp.writeDoubleLE(Date.now());
        cache.write(scope, url.href, Buffer.concat([stamp, Buffer.from(body)]));
      }
      return body;
    });
  };

  const search = async (source: string, work: () => Promise<void>) => {
    signal.throwIfAborted();
    try { await work(); }
    catch (error) {
      signal.throwIfAborted();
      notices.push(source + (error instanceof RequestCooldownError
        ? " 暂时限制查询，请稍后重试。" : " 暂时无法读取记录。"));
    }
  };

  const terms = query.volume == null || /\d+[\s巻卷册集部]?\s*$/.test(query.title) ? query.title : `${query.title} ${query.volume}`;
  const author = query.authors.at(0);
  const matches = (a: string, b: string) => {
    const key = (v: string) => v.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]+/gu, "");
    return !!a && !!b && key(a) === key(b);
  };
  await search("Open Library", async () => {
    const url = new URL("https://openlibrary.org/search.json");
    url.search = new URLSearchParams({ title: terms, ...(author ? { author } : {}), fields: "key,title,author_name", limit: "5" }).toString();
    const base = object(JSON.parse(await text(openLibrary, url)));
    const works = list(base.docs).map(object);
    const likely = works.find(work => matches(str(work.title), terms) ||
      (query.volume == null && matches(str(work.title), query.originalTitle)));
    const workPath = str(likely?.key);
    if (!/^\/works\/OL\d+W$/.test(workPath)) return;
    const urlEditions = new URL(workPath + "/editions.json?limit=40", url.origin);
    const data = object(JSON.parse(await text(openLibrary, urlEditions)));
    for (const item of list(data.entries).map(object).slice(0, 40)) {
      const id = str(item.key);
      if (!/^\/books\/OL\d+M$/.test(id)) continue;
      const language = object(list(item.languages)[0]).key;
      append(editions, [...list(item.isbn_13), ...list(item.isbn_10)], {
        title: str(item.title), author: first(likely?.author_name), publisher: first(item.publishers), date: str(item.publish_date),
        language: str(language).split("/").at(-1) || "", edition: str(item.edition_name),
        format: str(item.physical_format), sources: [url.origin + id]
      });
    }
  });

  let ndlXml: string | undefined;
  const original = query.originalTitle || query.title;
  if (/日本|\bjp(n)?\b/i.test(query.country) || /[ぁ-ヿ]/.test(original)) {
    await search("日本国立国会图书馆", async () => {
      const url = new URL("https://ndlsearch.ndl.go.jp/api/opensearch");
      const title = query.volume != null && !/\d+[\s巻卷册集部]?\s*$/.test(original) ? `${original} ${query.volume}` : original;
      url.search = new URLSearchParams({ title, cnt: "15" }).toString();
      ndlXml = await text(ndl, url);
    });
  }

  if (apiKey) await search("Google Books", async () => {
    const url = new URL("https://www.googleapis.com/books/v1/volumes");
    const phrase = (value: string) => value.replace(/"/g, "");
    const q = `intitle:"${phrase(terms)}"` + (author ? ` inauthor:"${phrase(author)}"` : "");
    url.search = new URLSearchParams({ q, maxResults: "20", printType: "books" }).toString();
    const result = object(JSON.parse(await text(google, url, apiKey)));
    for (const raw of list(result.items).map(object).slice(0, 20)) {
      const info = object(raw.volumeInfo);
      const id = str(raw.id);
      if (!/^[\w-]{1,80}$/.test(id)) continue;
      const numbers = list(info.industryIdentifiers).map(object).filter(item => /^ISBN_1[03]$/.test(str(item.type)));
      append(editions, numbers.map(item => item.identifier), {
        title: str(info.title), author: list(info.authors).map(str).filter(Boolean).join("、"),
        publisher: str(info.publisher), date: str(info.publishedDate),
        language: str(info.language), sources: ["https://books.google.com/books?id=" + id]
      });
    }
  });
  return { editions, ndlXml, notices };
}
