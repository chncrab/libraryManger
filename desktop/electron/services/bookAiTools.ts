import type { BookAiEdition, BookAiSettings, BookAiToolEvent } from "../../shared/bookAi";
import { editionReference, normalizeDoubanSubject } from "../../shared/isbn";
import { normalizeIsbn } from "../../shared/isbnCore";
import { normalizePublicationDate } from "../../shared/publicationDate";
import { DEFAULT_INTERVAL_SECONDS } from "../../shared/intervalSeconds";
import { readSmallJson, readSmallText, retryAfterTime } from "../httpJson";
import { evidenceUrl, object, smallText } from "./bookAiResult";
import type { ChatTool } from "./chatToolLoop";
import { BlockedError, normIsbn, parseSubject, subjectIdOf } from "./coverFetch";
import { createRequestGate, RequestCooldownError, type RequestGate } from "./requestGate";

export type Evidence = { url: string; title: string; text: string; pageid?: number; edition?: BookAiEdition };
type Reply = Evidence[] | { error: string };
type Fetcher = typeof fetch;
const LANGS = ["ja", "zh", "en"] as const;
type Language = typeof LANGS[number];
const TWELVE_HOURS = 12 * 60 * 60_000;
const DOUBAN_COOLDOWN = 5 * 60_000;
export const BOOK_AI_DOUBAN_GAP = DEFAULT_INTERVAL_SECONDS * 1000;
const QUERY = { type: "string", maxLength: 250 };
const LANGUAGE = { type: "string", enum: LANGS };
const DOUBAN_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Referer: "https://book.douban.com/"
};
const doubanGate = createRequestGate({ gapMs: BOOK_AI_DOUBAN_GAP });
const recentDouban = new Map<string, { at: number; output: Evidence[] }>();

function extractDoubanTags(html: string): string[] {
  const seen = new Set<string>();
  const add = (raw: string) => {
    const clean = raw.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
    if (clean && clean !== "..." && clean.length <= 24 && !seen.has(clean)) seen.add(clean);
  };
  const section = html.match(/<div[^>]+id=["']db-tags-section["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
  for (const m of section.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    add(m[1]);
    if (seen.size >= 12) break;
  }
  if (!seen.size) {
    const criteria = html.match(/\bcriteria\s*=\s*['"]([^'"]+)['"]/i)?.[1] || "";
    for (const part of criteria.split("|")) {
      const m = part.match(/^\d+:(.+)$/);
      if (m) add(m[1]);
      if (seen.size >= 12) break;
    }
  }
  return [...seen];
}

function isAllowedDoubanSubjectRedirect(location: string | null): string {
  if (!location) return "";
  try {
    const target = new URL(location, "https://book.douban.com/");
    if (target.origin !== "https://book.douban.com") return "";
    if (!/^\/subject\/\d+\/?$/.test(target.pathname)) return "";
    return `https://book.douban.com${target.pathname.endsWith("/") ? target.pathname : target.pathname + "/"}`;
  } catch {
    return "";
  }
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
  options?: { gate?: RequestGate; maxDoubanCalls?: number; maxToolRuns?: number; onTool?: (event: Omit<BookAiToolEvent, "type">) => void }) {
  const links = new Set<string>();
  const evidence = new Map<string, Evidence>();
  const completed = new Map<string, Promise<Reply>>();
  const wikiPages = new Map<string, Evidence>();
  let doubanCalls = 0;
  const maxDoubanCalls = options?.maxDoubanCalls ?? 4;
  const maxToolRuns = options?.maxToolRuns ?? 10;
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
          if (toolRuns >= maxToolRuns) return { error: "本次检索次数已用完" };
          toolRuns++;
          options?.onTool?.({ phase: "call", name, args: JSON.stringify(args) });
          pending = run(args, signal).then((reply) => {
            if (Array.isArray(reply)) {
              for (const row of reply) {
                links.add(row.url);
                if ((evidence.get(row.url)?.text.length ?? -1) < row.text.length) evidence.set(row.url, row);
              }
              options?.onTool?.({
                phase: "result",
                name,
                summary: reply.length
                  ? `命中 ${reply.length} 条资料：${reply.map((r) => r.title).filter(Boolean).join(" / ")}`
                  : "无命中结果",
                urls: reply.map((r) => r.url)
              });
            } else {
              options?.onTool?.({ phase: "result", name, error: reply.error });
            }
            return reply;
          }).catch((error) => {
            options?.onTool?.({
              phase: "result",
              name,
              error: error instanceof Error ? error.message : "检索调用失败"
            });
            throw error;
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
      headers: { "User-Agent": "BookLibrary/0.3.18 (https://github.com/chncrab/libraryManger)" }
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

  const doubanIsbn = tool("douban_isbn_lookup", "Fetch exact Douban book details using an ISBN, a Douban ISBN URL, or subject:<id>/a Douban subject URL.", {
    isbn: QUERY
  }, async (args, signal) => {
    const ref = editionReference(smallText(args.isbn, 250));
    if (!ref) return { error: "请提供有效的 ISBN 或豆瓣条目" };
    const isbn = "isbn" in ref ? ref.isbn : "";
    const requestedSubject = "doubanSubject" in ref ? ref.doubanSubject : "";
    const key = isbn || "subject:" + requestedSubject;
    const saved = recentDouban.get(key);
    if (saved && Date.now() - saved.at < TWELVE_HOURS) return saved.output;
    if (doubanCalls >= maxDoubanCalls) return { error: "本次豆瓣 ISBN 查询次数已用完" };
    doubanCalls++;
    const gate = options?.gate ?? doubanGate;
    const fetchDoubanPage = async (url: string, now: number) => {
      const response = await fetcher(url, {
        headers: DOUBAN_HEADERS,
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
      });
      const cooldown = () => gate.pauseUntil(Math.max(
        now + DOUBAN_COOLDOWN,
        retryAfterTime(response.headers.get("retry-after"), now) || 0
      ));
      if ([403, 418, 429, 503].includes(response.status)) {
        cooldown();
        await response.body?.cancel().catch(() => undefined);
        throw new BlockedError(response.status);
      }
      return { response, cooldown };
    };
    try {
      const { finalUrl, text } = await gate.run(signal, async () => {
        const now = Date.now();
        const entryUrl = isbn ? `https://book.douban.com/isbn/${isbn}/` : `https://book.douban.com/subject/${requestedSubject}/`;
        let currentUrl = entryUrl;
        let { response, cooldown } = await fetchDoubanPage(entryUrl, now);
        if (response.status >= 300 && response.status < 400) {
          const nextUrl = isAllowedDoubanSubjectRedirect(response.headers.get("location"));
          await response.body?.cancel().catch(() => undefined);
          if (!nextUrl) {
            cooldown();
            throw new BlockedError(response.status);
          }
          currentUrl = nextUrl;
          ({ response, cooldown } = await fetchDoubanPage(nextUrl, now));
          if (response.status >= 300 && response.status < 400) {
            cooldown();
            await response.body?.cancel().catch(() => undefined);
            throw new BlockedError(response.status);
          }
        }
        if (response.status === 404) {
          await response.body?.cancel().catch(() => undefined);
          return { finalUrl: currentUrl, text: "" };
        }
        if (response.status !== 200) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`豆瓣 ISBN 页面返回 HTTP ${response.status}`);
        }
        const html = await readSmallText(response, 2_000_000);
        if (/<title>[^<]*(?:安全验证|访问受限|验证码)/.test(html)) {
          cooldown();
          throw new BlockedError(429);
        }
        return { finalUrl: currentUrl, text: html };
      }, settings.doubanIntervalSeconds * 1000);

      if (!text) return { error: "豆瓣未找到该藏本" };
      const subjectId = subjectIdOf(text) || normalizeDoubanSubject(finalUrl) || "";
      const subject = parseSubject(text, subjectId);
      const foundIsbn = normalizeIsbn(subject.info.ISBN || "");
      if (isbn && foundIsbn !== isbn) return { error: "豆瓣条目的 ISBN 与请求不符，请核对条目后输入 Subject" };
      if (requestedSubject && requestedSubject !== subjectId) return { error: "豆瓣条目跳转到了不同的 Subject" };
      const tags = extractDoubanTags(text);
      if (!subject.title && !Object.keys(subject.info).length) {
        return { error: "未能从豆瓣页面解析到书目详情" };
      }
      const canonicalUrl = subjectId
        ? `https://book.douban.com/subject/${subjectId}/`
        : finalUrl;
      const partCount = /^(\d{1,2})\s*(?:册|冊)?$/.exec(subject.info["册数"] || subject.info["全套册数"] || "")?.[1];
      const edition: BookAiEdition = {
        ...(foundIsbn ? { isbn: foundIsbn } : {}),
        ...(subjectId ? { doubanSubject: subjectId } : {}),
        ...(subject.publisher ? { publisher: subject.publisher } : {}),
        ...(subject.year ? { publishDate: normalizePublicationDate(subject.year) || subject.year } : {}),
        ...((subject.info["套装"] || subject.info["丛书"]) ? { boxSet: subject.info["套装"] || subject.info["丛书"] } : {}),
        ...(partCount && Number(partCount) >= 1 && Number(partCount) <= 20 ? { partCount: Number(partCount) } : {})
      };
      const output: Evidence[] = [{
        url: canonicalUrl,
        title: subject.title || (isbn ? `ISBN ${isbn}` : `豆瓣 Subject ${subjectId}`),
        edition,
        text: smallText(JSON.stringify({
          ...edition,
          title: subject.title,
          authors: subject.authors,
          publisher: subject.publisher,
          publishDate: subject.year,
          info: subject.info,
          tags
        }), 2400)
      }];
      if (recentDouban.size >= 128) recentDouban.delete(recentDouban.keys().next().value!);
      const cache = { at: Date.now(), output };
      recentDouban.set(key, cache);
      if (foundIsbn && key !== foundIsbn) recentDouban.set(foundIsbn, cache);
      if (subjectId && key !== "subject:" + subjectId) recentDouban.set("subject:" + subjectId, cache);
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
  const tools = [...(settings.wiki ? [searchWiki, readWiki] : []), ...custom, ...(settings.douban ? [doubanIsbn] : [])];
  return {
    tools,
    links,
    evidence,
    exactEdition(query: string, signal: AbortSignal) {
      return doubanIsbn.run({ isbn: query }, signal);
    },
    async fallback(query: string, signal: AbortSignal, fallbackOptions?: { editionIsbn?: string; editionIsbns?: string[] }) {
      const editionIsbns = [...new Set([
        fallbackOptions?.editionIsbn,
        ...(fallbackOptions?.editionIsbns ?? [])
      ].map((raw) => normIsbn(raw || "")).filter((v): v is string => Boolean(v)))];
      options?.onTool?.({
        phase: "fallback",
        name: "fallback_search",
        args: query || editionIsbns[0] || "",
        summary: "转为客户端自动检索"
      });
      const jobs: Promise<unknown>[] = [];
      if (query) {
        if (settings.wiki) jobs.push(...LANGS.map((lang) => searchWiki.run({ query, lang }, signal)));
        jobs.push(...custom.map((entry) => entry.run({ query }, signal)));
      }
      const results = (await Promise.allSettled(jobs)).flatMap((r) => r.status === "fulfilled" && Array.isArray(r.value) ? r.value : []);
      if (settings.douban && editionIsbns.length) {
        for (const isbn of editionIsbns.slice(0, maxDoubanCalls)) {
          const reply = await doubanIsbn.run({ isbn }, signal).catch(() => []);
          if (Array.isArray(reply)) results.push(...reply);
        }
      }
      return results;
    }
  };
}
