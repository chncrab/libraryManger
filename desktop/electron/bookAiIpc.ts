import { app, ipcMain, safeStorage, type BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import { BOOK_AI_PUBLICATION_DATE_RULE, DEFAULT_BOOK_AI_PROMPT, type BookAiPublicSettings, type BookAiResult, type BookAiSettings } from "../shared/bookAi";
import { MAX_INTERVAL_SECONDS, MIN_INTERVAL_SECONDS, parseIntervalSeconds } from "../shared/intervalSeconds";
import { checkBookAi, fillBookAi } from "./services/bookAiClient";
import { bookAiCategories, object, smallText } from "./services/bookAiResult";
import { providerUrl } from "./services/bookAiTools";
import { readConfig, writeConfig, type AppConfig } from "./services/libraryService";
import { migratedPreference } from "../shared/migratedPreference";

const TASK_TIMEOUT = 180_000;
const PREVIOUS_V14_DEFAULT_PROMPT = `你是藏书库的书目编目助手。根据书名和可选作者确认作品和卷册。作者未提供时从来源补全。同名作品或卷册不明确时列出候选并说明区别。

查证作者、原作名、国籍、最早出版日期及分类。副标题、原作副标题、系列名、系列原名和卷号均为可选，逐项确认有依据才补充。原作名和原作副标题保留原文，国籍按作者公开可核验的国籍填写，地区分类按作品归属选择。

日本作品优先查日文维基百科和日本出版社，中文作品优先查中文网页和出版社，其他外语作品优先查英文维基百科和原出版方。填写当前作品或当前卷原语种最早可核实的出版日期。区分连载与单行本，按当前条目形式选择首次出版。${BOOK_AI_PUBLICATION_DATE_RULE}译本和再版日期仅供对照。

卷号优先使用明确记载。没有明确编号且能核实同一套正传各卷原版出版顺序时，按出版时间从第 1 卷顺推，注明为推定。资料不全或无法确认位置时留空。

选 1 个地区、0～2 个体裁、0～2 个标签，优先复用现有分类。没有合适的分类时可给出新建议供确认，无法确认地区可留空。事实字段附可核验的来源链接，区分记载和推定。缺少资料或来源冲突时留空，列出待核对事项。`;
const PREVIOUS_DEFAULT_PROMPTS = new Set([
  PREVIOUS_V14_DEFAULT_PROMPT,
  PREVIOUS_V14_DEFAULT_PROMPT.replace(BOOK_AI_PUBLICATION_DATE_RULE, "只有年份或年月时保持日期精度。"),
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
  return { settings: config(row?.settings), encrypted: smallText(row?.encrypted, 16384) || undefined };
}

function saved(): NonNullable<AppConfig["bookAi"]> {
  try {
    const current = readConfig(userData()).bookAi;
    const entry = migratedPreference(current, () => {
      try { return storedValue(JSON.parse(fs.readFileSync(path.join(userData(), "book-ai.json"), "utf8"))); }
      catch { return undefined; }
    }, store);
    if (entry) return storedValue(entry);
  } catch { /* 使用接口环境默认值，保留磁盘配置等待用户修正 */ }
  const baseUrl = environmentAddress();
  return { settings: { baseUrl, model: process.env.OPENAI_MODEL ||
    (baseUrl === "http://127.0.0.1:25754/v1" ? "group/deepseek" : ""),
  prompt: DEFAULT_BOOK_AI_PROMPT, wiki: true, douban: false, doubanIntervalSeconds: MIN_INTERVAL_SECONDS, tools: [] } };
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
    if (!store({ settings, encrypted })) throw new Error("无法写入客户端配置文件");
    return publicSettings();
  });
  handle("book-ai:test", (value, supplied) => {
    const settings = config(value);
    return checkBookAi(settings, keyFor(settings.baseUrl, supplied), AbortSignal.timeout(TASK_TIMEOUT));
  });
  handle("book-ai:fill", async (value) => {
    const request = object(value);
    const id = smallText(request?.id, 64);
    const title = smallText(request?.title);
    const firstEditionIsbn = smallText(request?.firstEditionIsbn, 60);
    const editionIsbn = smallText(request?.editionIsbn, 60);
    if (!id || (!title && !firstEditionIsbn && !editionIsbn)) throw new Error("请先输入书名或 ISBN");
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
      douban: typeof override?.doubanIsbn === "boolean" ? override.doubanIsbn : (settings.douban || Boolean(editionIsbn)),
      tools: allowedCustom ? settings.tools.filter((item) => allowedCustom.has(item.name)) : settings.tools
    };
    pending?.controller.abort();
    const controller = new AbortController();
    pending = { id, controller };
    const extraWait = runSettings.douban
      ? (runSettings.doubanIntervalSeconds - MIN_INTERVAL_SECONDS) * 1000 * (series ? 1 : 2)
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
