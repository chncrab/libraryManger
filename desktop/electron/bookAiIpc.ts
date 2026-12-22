import { app, ipcMain, safeStorage, type BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import { BOOK_AI_PUBLICATION_DATE_RULE, DEFAULT_BOOK_AI_PROMPT, type BookAiPublicSettings, type BookAiResult, type BookAiSettings } from "../shared/bookAi";
import { DEFAULT_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS, parseIntervalSeconds } from "../shared/intervalSeconds";
import { checkBookAi, fillBookAi, suggestAuthorAi } from "./services/bookAiClient";
import { bookAiCategories, object, smallText } from "./services/bookAiResult";
import { providerUrl } from "./services/bookAiTools";
import { readConfig, writeConfig, type AppConfig } from "./services/libraryService";
import { migratedPreference } from "../shared/migratedPreference";
import { editionReference, normalizeDoubanSubject } from "../shared/isbn";

const TASK_TIMEOUT = 180_000;
const PREVIOUS_V14_DEFAULT_PROMPT = `你是藏书库的书目编目助手。根据书名和可选作者确认作品和卷册。作者未提供时从来源补全。同名作品或卷册不明确时列出候选并说明区别。

查证作者、原作名、国籍、最早出版日期及分类。副标题、原作副标题、系列名、系列原名和卷号均为可选，逐项确认有依据才补充。原作名和原作副标题保留原文，国籍按作者公开可核验的国籍填写，地区分类按作品归属选择。

日本作品优先查日文维基百科和日本出版社，中文作品优先查中文网页和出版社，其他外语作品优先查英文维基百科和原出版方。填写当前作品或当前卷原语种最早可核实的出版日期。区分连载与单行本，按当前条目形式选择首次出版。${BOOK_AI_PUBLICATION_DATE_RULE}译本和再版日期仅供对照。

卷号优先使用明确记载。没有明确编号且能核实同一套正传各卷原版出版顺序时，按出版时间从第 1 卷顺推，注明为推定。资料不全或无法确认位置时留空。

选 1 个地区、0～2 个体裁、0～2 个标签，优先复用现有分类。没有合适的分类时可给出新建议供确认，无法确认地区可留空。事实字段附可核验的来源链接，区分记载和推定。缺少资料或来源冲突时留空，列出待核对事项。`;
const PREVIOUS_V18_DEFAULT_PROMPT = `你是藏书库的书目编目助手。根据用户提供的书名、可选作者、可选原版/初版 ISBN 与可选藏书 ISBN，核验作品归属、初版书目资料、当前藏本版本信息与分类标签。同名作品或卷册不明确时列出候选并说明区别。

【检索策略】
1. 若输入提供了「藏书 ISBN」（editionIsbn）且工具列表包含 douban_isbn_lookup，优先调用 douban_isbn_lookup 通过豆瓣 ISBN 直达页面（https://book.douban.com/isbn/{isbn}/）抓取该藏本的中文/译本详情，获取书名、副标题、原作名、作者、译者、藏本出版社/出品方、藏本出版日期、丛书/套装（boxSet）、装帧及豆瓣标签等信息。
2. 原作与初版核验：日本作品优先检索日文维基百科（wiki_search / wiki_read）与日本初版书目，中文作品优先检索中文资料与初版信息，其他外语作品优先检索英文维基百科与原出版方。若输入提供了「原版 ISBN」（firstEditionIsbn），结合该号码检索并核对初版出版社、初版 ISBN 与原语种最早首次出版日期。区分连载、译本/再版与原版单行本，严禁将藏本（译本或再版）的出版日期与出版社混写入初版字段。

【字段填写规范】
- 基本信息：title（书名）、subtitle（副标题）、originalTitle（原作名，保留原文）、originalSubtitle（原作副标题，保留原文）、authors（作者姓名数组，作者未提供时从可靠来源补全）、mediaType（媒介，仅填「小说」或「漫画」）。
- 出版与系列：seriesName（系列名）、seriesOriginal（系列原名）、seriesIndex（卷号，优先使用明确编号；仅在完整核实同一正传各卷出版顺序时从第 1 卷顺推并标记 inferredVolume=true，不确定留空）、country（作者公开可核验的真实国籍）、publishDate（原语种最早可核实的首发/初版出版日期，${BOOK_AI_PUBLICATION_DATE_RULE}）、firstEditionPublisher（初版出版社）、firstEditionIsbn（原版/初版 ISBN，规范为 10 或 13 位纯号码）。
- 库存藏本（edition 对象）：仅在能核实具体藏本（例如查得藏书 ISBN 对应版本）时填写：publisher（藏本出版社）、publishDate（藏本出版日期，同样遵守年月补 1 日规则）、isbn（藏书 ISBN）、boxSet（丛书/套装名，如有）及可选 name（如「简体版」「台版」「精装版」等简短版本标识）。

【分类与标签（categories）】
优先从用户传入的 knownCategories 中匹配已有名称与对应分组：
- 「地区」（必选 0～1 个，例如：日本、中国、欧美）
- 「题材」（0～2 个，例如：推理、悬疑、科幻、奇幻、轻小说、网络文学、恋爱、爱情、历史、经典、武侠、私小说、童话）
- 「标签」或「细分题材」（按 knownCategories 中实际存在的分组名填写 0～2 个，例如：校园、体育、喜剧、励志、职场、家庭、青春、恐怖、摇滚、科普、画集、官能）
可结合作品主题与豆瓣标签准确挑选；仅当库内确无合适标签时给出少量新建议供用户勾选确认，无法确认地区时可留空。

【来源与待核对】
所有事实字段均须在 sources 中附本次检索工具实际返回的可核验 HTTPS 链接，区分直接记载与推定。缺少资料或来源冲突的字段留空，并在 note 中注明译者、版本差异或待核对事项。`;
const PREVIOUS_V19_DEFAULT_PROMPT = `你是藏书库的书目编目助手。根据用户提供的书名、可选作者、可选原版/初版 ISBN 与可选藏书 ISBN，核验作品归属、初版书目资料、当前藏本版本信息与分类标签。同名作品或卷册不明确时列出候选并说明区别。

【检索策略】
1. 若输入提供了「藏书 ISBN」（editionIsbn / editionIsbns / draftVolumes 中的 editionIsbn）且工具列表包含 douban_isbn_lookup，优先按提供的各现版/藏书 ISBN 调用 douban_isbn_lookup 通过豆瓣 ISBN 直达页面（https://book.douban.com/isbn/{isbn}/）抓取各藏本的中文/译本详情，获取中文书名、副标题、原作名、作者、译者、藏本出版社/出品方、藏本出版日期、丛书/套装（boxSet）、装帧及豆瓣标签等信息，并与对应卷册的初版资料合并。
2. 原作与初版核验：日本作品优先检索日文维基百科（wiki_search / wiki_read）与日本初版书目，中文作品优先检索中文资料与初版信息，其他外语作品优先检索英文维基百科与原出版方。若输入提供了「原版 ISBN」（firstEditionIsbn），结合该号码检索并核对初版出版社、初版 ISBN 与原语种最早首次出版日期。区分连载、译本/再版与原版单行本，严禁将藏本（译本或再版）的出版日期与出版社混写入初版字段。

【字段填写规范】
- 基本信息：title（中文书名；外文作品必须填中文译名，严禁把外文原作名直接写入 title；若暂未查到正式中文译名可按通用中文译名填写并在 note 中注明，外文原名一律只填 originalTitle）、subtitle（中文副标题）、originalTitle（原作名，保留原文）、originalSubtitle（原作副标题，保留原文）、authors（作者姓名数组，作者未提供时从可靠来源补全）、mediaType（媒介，仅填「小说」或「漫画」）。
- 出版与系列：seriesName（系列名）、seriesOriginal（系列原名）、seriesIndex（卷号，优先使用明确编号；仅在完整核实同一正传各卷出版顺序时从第 1 卷顺推并标记 inferredVolume=true，不确定留空）、country（作者公开可核验的真实国籍）、publishDate（原语种最早可核实的首发/初版出版日期，${BOOK_AI_PUBLICATION_DATE_RULE}）、firstEditionPublisher（初版出版社）、firstEditionIsbn（原版/初版 ISBN，规范为 10 或 13 位纯号码）。
- 库存藏本（edition 对象）：仅在能核实具体藏本（例如查得藏书 ISBN 对应版本）时填写：publisher（藏本出版社）、publishDate（藏本出版日期，同样遵守年月补 1 日规则）、isbn（藏书 ISBN）、boxSet（丛书/套装名，如有）及可选 name（如「简体版」「台版」「精装版」等简短版本标识）。

【分类与标签（categories）】
优先从用户传入的 knownCategories 中匹配已有名称与对应分组：
- 「地区」（必选 0～1 个，例如：日本、中国、欧美）
- 「题材」（0～2 个，例如：推理、悬疑、科幻、奇幻、轻小说、网络文学、恋爱、爱情、历史、经典、武侠、私小说、童话）
- 「标签」或「细分题材」（按 knownCategories 中实际存在的分组名填写 0～2 个，例如：校园、体育、喜剧、励志、职场、家庭、青春、恐怖、摇滚、科普、画集、官能）
可结合作品主题与豆瓣标签准确挑选；仅当库内确无合适标签时给出少量新建议供用户勾选确认，无法确认地区时可留空。

【来源与待核对】
所有事实字段均须在 sources 中附本次检索工具实际返回的可核验 HTTPS 链接，区分直接记载与推定。缺少资料或来源冲突的字段留空，并在 note 中注明译者、版本差异或待核对事项。`;
const PREVIOUS_DEFAULT_PROMPTS = new Set([
  PREVIOUS_V14_DEFAULT_PROMPT,
  PREVIOUS_V14_DEFAULT_PROMPT.replace(BOOK_AI_PUBLICATION_DATE_RULE, "只有年份或年月时保持日期精度。"),
  PREVIOUS_V18_DEFAULT_PROMPT,
  PREVIOUS_V18_DEFAULT_PROMPT.replace(BOOK_AI_PUBLICATION_DATE_RULE, "只有年份或年月时保持日期精度。"),
  PREVIOUS_V19_DEFAULT_PROMPT,
  DEFAULT_BOOK_AI_PROMPT.replace(BOOK_AI_PUBLICATION_DATE_RULE, "只有年份或年月时保持日期精度。")
]);
const userData = () => app.getPath("userData");

function address(value: unknown): string {
  const input = smallText(value, 512);
  return providerUrl(input).href.replace(/\/+$/, "");
}

function config(value: unknown): BookAiSettings {
  const row = object(value);
  const baseUrl = address(row?.baseUrl);
  const model = smallText(row?.model, 128);
  if (!model) throw new Error("请输入模型名称");
  const doubanIntervalSeconds = parseIntervalSeconds(row?.doubanIntervalSeconds);
  if (doubanIntervalSeconds === undefined) {
    throw new Error(`豆瓣请求间隔须为 ${MIN_INTERVAL_SECONDS}～${MAX_INTERVAL_SECONDS} 秒的整数`);
  }
  const names = new Set(["wiki_search", "wiki_read", "douban_lookup", "douban_isbn_lookup", "check_fixture"]);
  const tools = (Array.isArray(row?.tools) ? row.tools.slice(0, 3) : []).map((value: unknown) => {
    const item = object(value);
    const name = smallText(item?.name, 40);
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(name) || names.has(name)) throw new Error("检索工具名称无效或已存在");
    names.add(name);
    return { name, url: providerUrl(smallText(item?.url, 512)).href };
  });
  const prompt = smallText(row?.prompt, 12000);
  return { baseUrl, model, prompt: !prompt || PREVIOUS_DEFAULT_PROMPTS.has(prompt) ? DEFAULT_BOOK_AI_PROMPT : prompt,
    wiki: row?.wiki !== false, douban: row?.douban === true, doubanIntervalSeconds, tools };
}

function environmentAddress(): string {
  try { return address(process.env.OPENAI_BASE_URL); }
  catch { return ""; }
}

function store(value: NonNullable<AppConfig["bookAi"]>): boolean {
  const root = userData();
  return writeConfig(root, { ...readConfig(root), bookAi: value });
}

function storedValue(value: unknown): NonNullable<AppConfig["bookAi"]> {
  const row = object(value);
  return {
    settings: config(row?.settings),
    encrypted: smallText(row?.encrypted, 16384) || undefined,
    ...(row?.doubanIntervalMigrated === true ? { doubanIntervalMigrated: true } : {})
  };
}

function saved(): NonNullable<AppConfig["bookAi"]> {
  try {
    const current = readConfig(userData()).bookAi;
    const entry = migratedPreference(current, () => {
      try { return storedValue(JSON.parse(fs.readFileSync(path.join(userData(), "book-ai.json"), "utf8"))); }
      catch { return undefined; }
    }, store);
    if (entry) {
      const parsed = storedValue(entry);
      if (!parsed.doubanIntervalMigrated && parsed.settings.doubanIntervalSeconds === 60) {
        const migrated: NonNullable<AppConfig["bookAi"]> = {
          ...parsed,
          settings: { ...parsed.settings, doubanIntervalSeconds: DEFAULT_INTERVAL_SECONDS },
          doubanIntervalMigrated: true
        };
        store(migrated);
        return migrated;
      }
      return parsed;
    }
  } catch { /* 使用接口环境默认值，保留磁盘配置等待用户修正 */ }
  const baseUrl = environmentAddress();
  return { settings: { baseUrl, model: process.env.OPENAI_MODEL ||
    (baseUrl === "http://127.0.0.1:25754/v1" ? "group/deepseek" : ""),
  prompt: DEFAULT_BOOK_AI_PROMPT, wiki: true, douban: false, doubanIntervalSeconds: DEFAULT_INTERVAL_SECONDS, tools: [] }, doubanIntervalMigrated: true };
}

function keyFor(baseUrl: string, supplied?: unknown): string {
  if (supplied !== undefined) {
    if (typeof supplied !== "string" || supplied.length > 4096 || /[\r\n\0]/.test(supplied)) throw new Error("API Key 格式无效");
    return supplied.trim();
  }
  const current = saved();
  if (current.settings.baseUrl === baseUrl && current.encrypted) {
    try { return safeStorage.decryptString(Buffer.from(current.encrypted, "base64")); }
    catch { throw new Error("无法读取保存的 API Key，请重新输入"); }
  }
  return baseUrl === environmentAddress() ? process.env.OPENAI_API_KEY || "" : "";
}

function publicSettings(): BookAiPublicSettings {
  const { settings, encrypted } = saved();
  return { ...settings, hasKey: Boolean(encrypted || (settings.baseUrl && settings.baseUrl === environmentAddress() && process.env.OPENAI_API_KEY)) };
}

export function registerBookAiIpc(window: () => BrowserWindow | null) {
  let pending: { id: string; controller: AbortController } | undefined;
  const valid = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    event.sender === window()?.webContents && event.senderFrame?.parent === null;
  function handle<T>(channel: string, run: (...args: unknown[]) => T | Promise<T>) {
    ipcMain.handle(channel, async (event, ...args): Promise<BookAiResult<T>> => {
      if (!valid(event)) return { ok: false, message: "当前窗口无法使用 AI 书目补全" };
      try { return { ok: true, value: await run(...args) }; }
      catch (error) {
        const message = error instanceof Error && /[\u3400-\u9fff]/.test(error.message)
          ? error.message
          : "AI 书目请求失败，请检查连接和模型设置后重试";
        return { ok: false, message };
      }
    });
  }
  handle("book-ai:settings", publicSettings);
  handle("book-ai:save", (value, supplied) => {
    const settings = config(value);
    const previous = saved();
    let encrypted = previous.settings.baseUrl === settings.baseUrl ? previous.encrypted : undefined;
    if (supplied !== undefined || (!encrypted && settings.baseUrl === environmentAddress() && process.env.OPENAI_API_KEY)) {
      const key = keyFor(settings.baseUrl, supplied);
      if (key && !safeStorage.isEncryptionAvailable()) throw new Error("系统加密不可用，请从环境变量提供 API Key");
      encrypted = key ? safeStorage.encryptString(key).toString("base64") : undefined;
    }
    if (!store({ settings, encrypted, doubanIntervalMigrated: true })) throw new Error("无法写入客户端配置文件");
    return publicSettings();
  });
  handle("book-ai:test", (value, supplied) => {
    const settings = config(value);
    return checkBookAi(settings, keyFor(settings.baseUrl, supplied), AbortSignal.timeout(TASK_TIMEOUT));
  });
  handle("book-ai:author", (value) => {
    const input = object(value);
    const name = smallText(input?.name, 256);
    if (!name) throw new Error("请选择作者");
    const { settings } = saved();
    if (!settings.baseUrl || !settings.model) throw new Error("请先在设置中填写 AI 接口地址和模型名");
    const sampleTitles = Array.isArray(input?.sampleTitles)
      ? input.sampleTitles.slice(0, 3).map((title) => smallText(title, 256)).filter(Boolean) : [];
    return suggestAuthorAi(settings, keyFor(settings.baseUrl), {
      name, originalName: smallText(input?.originalName, 256), country: smallText(input?.country, 80), sampleTitles
    }, AbortSignal.timeout(TASK_TIMEOUT));
  });
  handle("book-ai:fill", async (value) => {
    const request = object(value);
    const id = smallText(request?.id, 64);
    const title = smallText(request?.title);
    const firstEditionIsbn = smallText(request?.firstEditionIsbn, 60);
    const editionClue = editionReference(smallText(request?.editionIsbn, 300));
    const editionIsbn = editionClue && "isbn" in editionClue ? editionClue.isbn : "";
    const editionDoubanSubject = normalizeDoubanSubject(smallText(request?.editionDoubanSubject, 300)) ||
      (editionClue && "doubanSubject" in editionClue ? editionClue.doubanSubject : "");
    const editionIsbns = Array.isArray(request?.editionIsbns)
      ? [...new Set(request.editionIsbns.slice(0, 50).map((item) => smallText(item, 60)).filter(Boolean))]
      : [];
    const draftVolumes = Array.isArray(request?.draftVolumes)
      ? request.draftVolumes.slice(0, 50).flatMap((entry) => {
          const item = object(entry);
          if (!item) return [];
          const volTitle = smallText(item.title);
          const volFirst = smallText(item.firstEditionIsbn, 60);
          const volEdition = smallText(item.editionIsbn, 60);
          const seriesIndex = typeof item.seriesIndex === "number" && Number.isFinite(item.seriesIndex) ? item.seriesIndex : null;
          if (!volTitle && seriesIndex === null && !volFirst && !volEdition) return [];
          return [{
            ...(volTitle ? { title: volTitle } : {}),
            ...(seriesIndex !== null ? { seriesIndex } : {}),
            ...(volFirst ? { firstEditionIsbn: volFirst } : {}),
            ...(volEdition ? { editionIsbn: volEdition } : {})
          }];
        })
      : [];
    if (!id || (!title && !firstEditionIsbn && !editionIsbn && !editionDoubanSubject && !editionIsbns.length)) throw new Error("请先输入书名、ISBN 或豆瓣条目");
    const inputSeries = object(request?.series);
    const series = inputSeries && Array.isArray(inputSeries.members) ? {
      originalName: smallText(inputSeries.originalName),
      members: inputSeries.members.slice(0, 500).flatMap((entry) => {
        const item = object(entry);
        const title = smallText(item?.title);
        if (!title) return [];
        const seriesIndex = typeof item?.seriesIndex === "number" && Number.isFinite(item.seriesIndex) ? item.seriesIndex : null;
        return [{ title, originalTitle: smallText(item?.originalTitle), seriesIndex }];
      })
    } : undefined;
    const { settings } = saved();
    if (!settings.baseUrl || !settings.model) throw new Error("请先在设置的「AI 书目补全」中填写接口地址和模型名");
    const override = object(request?.toolsOverride);
    const allowedCustom = Array.isArray(override?.customTools)
      ? new Set(override.customTools.filter((item): item is string => typeof item === "string"))
      : undefined;
    const runSettings: BookAiSettings = {
      ...settings,
      wiki: typeof override?.wiki === "boolean" ? override.wiki : settings.wiki,
      douban: typeof override?.doubanIsbn === "boolean" ? override.doubanIsbn : (settings.douban || Boolean(editionIsbn || editionDoubanSubject) || editionIsbns.length > 0),
      tools: allowedCustom ? settings.tools.filter((item) => allowedCustom.has(item.name)) : settings.tools
    };
    pending?.controller.abort();
    const controller = new AbortController();
    pending = { id, controller };
    const isbnCount = new Set([editionIsbn, editionDoubanSubject, ...editionIsbns, ...draftVolumes.map((v) => v.editionIsbn || "")].filter(Boolean)).size;
    const extraWait = runSettings.douban
      ? Math.min(300_000, runSettings.doubanIntervalSeconds * 1000 * Math.max(2, Math.min(50, isbnCount || (series ? 15 : 4))))
      : 0;
    const deadline = AbortSignal.timeout(TASK_TIMEOUT + extraWait);
    let outgoing = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const send = (event: import("../shared/bookAi").BookAiOutputEvent) => {
      const contents = window()?.webContents;
      if (pending?.controller === controller && contents && !contents.isDestroyed()) contents.send("book-ai:output", id, event);
    };
    try {
      return await fillBookAi(runSettings, keyFor(runSettings.baseUrl), {
        id,
        title,
        author: smallText(request?.author),
        ...(firstEditionIsbn ? { firstEditionIsbn } : {}),
        ...(editionIsbn ? { editionIsbn } : {}),
        ...(editionDoubanSubject ? { editionDoubanSubject } : {}),
        ...(editionIsbns.length ? { editionIsbns } : {}),
        ...(draftVolumes.length ? { draftVolumes } : {}),
        categories: bookAiCategories(request?.categories),
        series
      }, AbortSignal.any([controller.signal, deadline]), fetch, (event) => {
        if (event.type === "meta" || event.type === "tool") {
          clearTimeout(timer);
          timer = undefined;
          if (outgoing) {
            send({ type: "text", text: outgoing });
            outgoing = "";
          }
          send(event);
          return;
        }
        if (event.type !== "text") {
          clearTimeout(timer);
          timer = undefined;
          outgoing = "";
          send(event);
          return;
        }
        outgoing += event.text;
        timer ??= setTimeout(() => {
          send({ type: "text", text: outgoing });
          outgoing = "";
          timer = undefined;
        }, 50);
      });
    } catch (error) {
      if (deadline.aborted) throw new Error("模型或资料检索等待超时，请稍后重试");
      if (controller.signal.aborted) throw new Error("已取消 AI 补全");
      throw error;
    } finally {
      clearTimeout(timer);
      if (outgoing && !controller.signal.aborted) send({ type: "text", text: outgoing });
      if (pending?.controller === controller) pending = undefined;
    }
  });
  ipcMain.on("book-ai:cancel", (event, id: unknown) => {
    if (valid(event) && pending && id === pending.id) pending.controller.abort();
  });
}
