import type { SeriesVolume } from "./bookCreation";

export const BOOK_AI_GROUPS = ["地区", "题材", "细分题材"] as const;
export type BookAiGroup = typeof BOOK_AI_GROUPS[number];
export type BookAiCategory = { group: BookAiGroup; name: string };
export type BookAiSource = { field: string; url: string; note?: string };
export type BookAiOutputEvent = { type: "start" } | { type: "text" | "final"; text: string };

export const BOOK_AI_TEXT_FIELDS = [
  "originalTitle", "subtitle", "originalSubtitle", "seriesName", "seriesOriginal", "country", "publishDate"
] as const;
export type BookAiCandidate = Partial<Record<typeof BOOK_AI_TEXT_FIELDS[number], string>> & {
  title: string;
  authors: string[];
  seriesIndex?: number;
  inferredVolume?: boolean;
  categories: BookAiCategory[];
  sources: BookAiSource[];
  note?: string;
};

export type BookAiTool = { name: string; url: string };
export type BookAiSettings = {
  baseUrl: string;
  model: string;
  prompt: string;
  wiki: boolean;
  douban: boolean;
  doubanIntervalSeconds: number;
  tools: BookAiTool[];
};
export type BookAiPublicSettings = BookAiSettings & { hasKey: boolean };
export type BookAiResult<T> = { ok: true; value: T } | { ok: false; message: string };
export type BookAiRequest = {
  id: string;
  title: string;
  author: string;
  categories: BookAiCategory[];
  series?: { originalName: string; members: SeriesVolume[] };
};
export interface BookAiApi {
  settings(): Promise<BookAiResult<BookAiPublicSettings>>;
  save(settings: BookAiSettings, apiKey?: string): Promise<BookAiResult<BookAiPublicSettings>>;
  test(settings: BookAiSettings, apiKey?: string): Promise<BookAiResult<{ tools: boolean }>>;
  fill(request: BookAiRequest): Promise<BookAiResult<BookAiCandidate[]>>;
  onOutput(callback: (id: string, output: BookAiOutputEvent) => void): () => void;
  cancel(id: string): void;
}

export const BOOK_AI_PUBLICATION_DATE_RULE = "如果只查到年月，出版日填当月 1 日。如果只查到年份，出版日填当年 1 月 1 日。";

export const DEFAULT_BOOK_AI_PROMPT = `你是藏书库的书目编目助手。根据书名和可选作者确认作品和卷册。作者未提供时从来源补全。同名作品或卷册不明确时列出候选并说明区别。

查证作者、原作名、国籍、最早出版日期及分类。副标题、原作副标题、系列名、系列原名和卷号均为可选，逐项确认有依据才补充。原作名和原作副标题保留原文，国籍按作者公开可核验的国籍填写，地区分类按作品归属选择。

日本作品优先查日文维基百科和日本出版社，中文作品优先查中文网页和出版社，其他外语作品优先查英文维基百科和原出版方。填写当前作品或当前卷原语种最早可核实的出版日期。区分连载与单行本，按当前条目形式选择首次出版。${BOOK_AI_PUBLICATION_DATE_RULE}译本和再版日期仅供对照。

卷号优先使用明确记载。没有明确编号且能核实同一套正传各卷原版出版顺序时，按出版时间从第 1 卷顺推，注明为推定。资料不全或无法确认位置时留空。

选 1 个地区、0～2 个体裁、0～2 个标签，优先复用现有分类。没有合适的分类时可给出新建议供确认，无法确认地区可留空。事实字段附可核验的来源链接，区分记载和推定。缺少资料或来源冲突时留空，列出待核对事项。`;
