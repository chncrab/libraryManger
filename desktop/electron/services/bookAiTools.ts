import Database from "better-sqlite3";
import type { BookAiSettings } from "../../shared/bookAi";
import { MIN_INTERVAL_SECONDS } from "../../shared/intervalSeconds";
import { readSmallJson, readSmallText, retryAfterTime } from "../httpJson";
import { evidenceUrl, object, smallText } from "./bookAiResult";
import type { ChatTool } from "./chatToolLoop";
import { BlockedError, detailOf, searchKeyword, searchPageError, type Http } from "./coverFetch";
import { createRequestGate, RequestCooldownError, type RequestGate } from "./requestGate";

export type Evidence = { url: string; title: string; text: string; pageid?: number };
type Reply = Evidence[] | { error: string };
type Fetcher = typeof fetch;
const LANGS = ["ja", "zh", "en"] as const;
type Language = typeof LANGS[number];
const TWELVE_HOURS = 12 * 60 * 60_000;
const DOUBAN_COOLDOWN = 15 * 60_000;
export const BOOK_AI_DOUBAN_GAP = MIN_INTERVAL_SECONDS * 1000;
const QUERY = { type: "string", maxLength: 250 };
const LANGUAGE = { type: "string", enum: LANGS };
let doubanCache: Database.Database | undefined;
const doubanGate = createRequestGate({ gapMs: BOOK_AI_DOUBAN_GAP });
const recentDouban = new Map<string, { at: number; output: Evidence[] }>();

function doubanDb() {
  if (!doubanCache) {
    doubanCache = new Database(":memory:");
    doubanCache.exec("CREATE TABLE cover_cache (kind TEXT, q TEXT, payload TEXT, fetched_at TEXT, PRIMARY KEY (kind,q))");
  }
  return doubanCache;
}

export function providerUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error("请输入有效的接口地址"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("接口地址须使用 HTTPS 或本机回环 HTTP");
  }
  return url;
}

export function lookupTools(settings: Pick<BookAiSettings, "wiki" | "douban" | "doubanIntervalSeconds" | "tools">, fetcher: Fetcher = fetch,
  options?: { seriesQuery?: string; gate?: RequestGate }) {
  const links = new Set<string>();
  const evidence = new Map<string, Evidence>();
  const completed = new Map<string, Promise<Reply>>();
  const wikiPages = new Map<string, Evidence>();
  let didDouban = false;
  let didReadWiki = 0;
  let toolRuns = 0;

  function tool(name: string, description: string, properties: Record<string, unknown>,
    run: (args: Record<string, unknown>, signal: AbortSignal) => Promise<Reply>): ChatTool {
    return {
      name, description,
      parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
      async run(value, signal) {
        const args = object(value);
        if (!args || Object.keys(args).some((key) => !Object.hasOwn(properties, key))) return { error: "参数无效" };
        const key = JSON.stringify([name, ...Object.keys(properties).map((field) => args[field])]);
        let pending = completed.get(key);
        if (!pending) {
          if (toolRuns >= 7) return { error: "本次检索次数已用完" };
          toolRuns++;
          pending = run(args, signal).then((reply) => {
            if (Array.isArray(reply)) for (const row of reply) {
              links.add(row.url);
              if ((evidence.get(row.url)?.text.length ?? -1) < row.text.length) evidence.set(row.url, row);
            }
            return reply;
          });
          completed.set(key, pending);
        }
        return pending;
      }
    };
  }

  async function wiki(lang: Language, params: Record<string, string>, signal: AbortSignal) {
    const query = new URLSearchParams({ ...params, format: "json", formatversion: "2" });
    const response = await fetcher(`https://${lang}.wikipedia.org/w/api.php?${query}`, {
      redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      headers: { "User-Agent": "BookLibrary/0.3.13 (https://github.com/chncrab/libraryManger)" }
    });
    if (!response.ok) throw new Error("维基百科查询暂不可用");
    return object(await readSmallJson(response, 1_500_000));
  }

  const searchWiki = tool("wiki_search", "Search original-language Wikipedia for a work and its author.", { query: QUERY, lang: LANGUAGE }, async (args, signal) => {
    const lang = LANGS.find((v) => v === args.lang);
    const query = smallText(args.query, 250);
    if (!query || !lang) return { error: "请填写书名及检索语言" };
    const result = await wiki(lang, {
      action: "query", generator: "search", gsrsearch: query, gsrlimit: "3", gsrnamespace: "0",
      prop: "info|extracts", inprop: "url", exintro: "1", explaintext: "1", exsentences: "5"
    }, signal);
    const pages = object(result?.query)?.pages;
    if (!Array.isArray(pages)) return [];
    return pages.slice(0, 3).flatMap((row) => {
      const url = evidenceUrl(object(row)?.fullurl);
      if (!url || new URL(url).hostname !== lang + ".wikipedia.org" || !Number.isSafeInteger(row.pageid)) return [];
      const page: Evidence = { url, title: smallText(row.title), text: smallText(row.extract, 1600), pageid: row.pageid };
      wikiPages.set(lang + ":" + row.pageid, page);
      return [page];
    });
  });

  const readWiki = tool("wiki_read", "Read a pageid returned by wiki_search, including publication tables.", {
    pageid: { type: "integer", minimum: 1 }, lang: LANGUAGE
  }, async (args, signal) => {
    const lang = LANGS.find((v) => v === args.lang);
    const page = wikiPages.get(lang + ":" + args.pageid);
    if (!lang || !page || didReadWiki >= 2) return { error: "请选择已查到的维基页面" };
    didReadWiki++;
    const result = await wiki(lang, { action: "parse", pageid: String(args.pageid), prop: "wikitext" }, signal);
    return [{ ...page, text: smallText(object(result?.parse)?.wikitext, 12_000) || page.text }];
  });

  const douban = tool("douban_lookup", "Look up one title and optional author on Douban for edition evidence.", {
    query: QUERY
  }, async (args, signal) => {
    const query = smallText(options?.seriesQuery || args.query, 250);
    if (!query || didDouban) return { error: "本次豆瓣查询次数已用完" };
    didDouban = true;
    const key = query.normalize("NFKC").replace(/\s+/g, " ").toLowerCase();
    const saved = recentDouban.get(key);
    if (saved && Date.now() - saved.at < TWELVE_HOURS) return saved.output;
    const gate = options?.gate ?? doubanGate;
    const http: Http = {
      async text(url, headers) {
        return gate.run(signal, async () => {
          const response = await fetcher(url, {
            headers, redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
          });
          const now = Date.now();
          const cooldown = () => gate.pauseUntil(Math.max(now + DOUBAN_COOLDOWN,
            retryAfterTime(response.headers.get("retry-after"), now) || 0));
          if ([403, 418, 429, 503].includes(response.status) || (response.status >= 300 && response.status < 400)) {
            cooldown();
            await response.body?.cancel().catch(() => undefined);
            throw new BlockedError(response.status);
          }
          const text = await readSmallText(response, 2_000_000);
          if (/<title>[^<]*(?:安全验证|访问受限|验证码)/.test(text) || searchPageError(text)) {
            cooldown();
            throw new BlockedError(429);
          }
          return { status: response.status, url, text };
        }, settings.doubanIntervalSeconds * 1000);
      },
      async bytes() { throw new Error("书目补全无需下载封面"); }
    };
    try {
      const db = doubanDb();
      const match = await searchKeyword(db, http, query, "site");
      const found = match.list.filter((item) => /^\d+$/.test(item.id)).slice(0, 3);
      const first = found[0];
      // Only read a detail page if the search identifies a single candidate.
      const detail = !options?.seriesQuery && found.length === 1 && first ? await detailOf(db, http, first.id) : null;
      const output = found.map((item) => ({
        url: "https://book.douban.com/subject/" + item.id + "/", title: item.title,
        text: smallText(JSON.stringify({ authors: item.authors, year: item.year, publisher: item.publisher,
          edition: detail?.id === item.id ? detail.info : undefined }), 1600)
      }));
      if (recentDouban.size >= 128) recentDouban.delete(recentDouban.keys().next().value!);
      recentDouban.set(key, { at: Date.now(), output });
      return output;
    } catch (error) {
      if (error instanceof RequestCooldownError) return { error: "豆瓣正在冷却，请使用其他来源" };
      if (!(error instanceof BlockedError)) throw error;
      return { error: "豆瓣暂时限制访问，请使用其他来源" };
    }
  });

  const custom = settings.tools.map((item) => tool(item.name, "User-configured public book search.", { query: QUERY }, async (args, signal) => {
    const query = smallText(args.query, 250);
    if (!query) return { error: "请填写检索词" };
    const response = await fetcher(providerUrl(item.url), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query }),
      redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)])
    });
    if (!response.ok) throw new Error("书目检索工具返回错误");
    const body = await readSmallJson(response, 100_000);
    const rows = Array.isArray(body) ? body : object(body)?.results;
    if (!Array.isArray(rows)) return [];
    return rows.slice(0, 5).flatMap((row) => {
      const url = evidenceUrl(object(row)?.url);
      return url ? [{ url, title: smallText(row.title), text: smallText(row.text, 1600) }] : [];
    });
  }));
  const tools = [...(settings.wiki ? [searchWiki, readWiki] : []), ...custom, ...(settings.douban ? [douban] : [])];
  return { tools, links, evidence, async fallback(query: string, signal: AbortSignal) {
    const jobs = [...(settings.wiki ? LANGS.map((lang) => searchWiki.run({ query, lang }, signal)) : []),
      ...custom.map((entry) => entry.run({ query }, signal))];
    const results = (await Promise.allSettled(jobs)).flatMap((r) => r.status === "fulfilled" && Array.isArray(r.value) ? r.value : []);
    if (results.length === 0 && settings.douban) {
      const found = await douban.run({ query }, signal).catch(() => null);
      if (Array.isArray(found)) return found;
    }
    return results;
  } };
}
