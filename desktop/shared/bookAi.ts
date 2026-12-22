import type { SeriesVolume } from "./bookCreation";
import type { AuthorSuggestion } from "./authors";

export const BOOK_AI_GROUPS = ["地区", "题材", "细分题材", "标签"] as const;
export type BookAiGroup = typeof BOOK_AI_GROUPS[number];
export type BookAiCategory = { group: BookAiGroup; name: string };
export type BookAiSource = { field: string; url: string; note?: string };
export type BookAiTraceTool = { name: string; description: string };
export type BookAiMetaEvent = {
  type: "meta";
  model: string;
  baseUrl: string;
  query: string;
  prompt: string;
  systemMessage: string;
  userMessage: string;
  tools: BookAiTraceTool[];
};
export type BookAiToolEvent = {
  type: "tool";
  phase: "call" | "result" | "fallback";
  name: string;
  args?: string;
  summary?: string;
  urls?: string[];
  error?: string;
};
export type BookAiOutputEvent =
  | { type: "start" }
  | { type: "text" | "final"; text: string }
  | BookAiMetaEvent
  | BookAiToolEvent;

export const BOOK_AI_TEXT_FIELDS = [
  "originalTitle",
  "subtitle",
  "originalSubtitle",
  "mediaType",
  "seriesName",
  "seriesOriginal",
  "country",
  "publishDate",
  "firstEditionPublisher"
] as const;

export type BookAiEdition = {
  name?: string;
  publishDate?: string;
  publisher?: string;
  isbn?: string;
  boxSet?: string;
  partCount?: number;
  doubanSubject?: string;
};

export type BookAiCandidate = Partial<Record<typeof BOOK_AI_TEXT_FIELDS[number], string>> & {
  title: string;
  authors: string[];
  authorOriginals?: string[];
  seriesIndex?: number;
  inferredVolume?: boolean;
  firstEditionIsbn?: string;
  edition?: BookAiEdition;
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
export type BookAiToolsOverride = {
  wiki?: boolean;
  doubanIsbn?: boolean;
  customTools?: string[];
};
export type BookAiRequest = {
  id: string;
  title: string;
  author: string;
  firstEditionIsbn?: string;
  editionIsbn?: string;
  editionDoubanSubject?: string;
  editionIsbns?: string[];
  draftVolumes?: { title?: string; seriesIndex?: number | null; firstEditionIsbn?: string; editionIsbn?: string }[];
  toolsOverride?: BookAiToolsOverride;
  categories: BookAiCategory[];
  series?: { originalName: string; members: SeriesVolume[] };
};
export interface BookAiApi {
  author(input: { name: string; originalName: string; country: string; sampleTitles: string[] }): Promise<BookAiResult<AuthorSuggestion>>;
  settings(): Promise<BookAiResult<BookAiPublicSettings>>;
  save(settings: BookAiSettings, apiKey?: string): Promise<BookAiResult<BookAiPublicSettings>>;
  test(settings: BookAiSettings, apiKey?: string): Promise<BookAiResult<{ tools: boolean }>>;
  fill(request: BookAiRequest): Promise<BookAiResult<BookAiCandidate[]>>;
  onOutput(callback: (id: string, output: BookAiOutputEvent) => void): () => void;
  cancel(id: string): void;
}

export const BOOK_AI_PUBLICATION_DATE_RULE = "如果只查到年月，出版日填当月 1 日。如果只查到年份，出版日填当年 1 月 1 日。";
export const BOOK_AI_SERIES_RULE = "漫画同一系列的单行本只把作品名写入 title 和 originalTitle。把单行本封面或目录标题尾部的卷号写入 seriesIndex，例如「作品名（16）」拆为「作品名」和 16。保留书名本身的数字。seriesOriginal 填作品系列的原文名，例如日文书目的「○○シリーズ」。出版社利用的丛书名只放 edition.boxSet。小说卷号须对应这部作品及其实际所属系列，优先用作者书目或出版社明确标注的番号。不同口径或缺少依据时留空，禁止按结果顺序或丛书号猜测。";
export const BOOK_AI_EDITION_RULE = "edition.partCount 是当前藏本实际有几册，须有上下册或套装资料佐证。不要把页数、系列总卷数或当前卷号填成册数。豆瓣已核实的 subject 编号写入 edition.doubanSubject，ISBN 写入 edition.isbn。";

export const DEFAULT_BOOK_AI_PROMPT = `你是藏书库的书目编目助手。根据用户提供的书名、可选作者、可选原版/初版 ISBN 与可选藏书 ISBN，核验作品归属、初版书目资料、当前藏本版本信息与分类标签。同名作品或卷册不明确时列出候选并说明区别。

【检索策略】
1. 若输入提供了「藏书 ISBN」（editionIsbn / editionIsbns / draftVolumes 中的 editionIsbn）且工具列表包含 douban_isbn_lookup，优先按提供的各现版/藏书 ISBN 调用 douban_isbn_lookup 通过豆瓣 ISBN 直达页面（https://book.douban.com/isbn/{isbn}/）抓取各藏本的中文/译本详情，获取中文书名、副标题、原作名、作者、译者、藏本出版社/出品方、藏本出版日期、丛书/套装（boxSet）、装帧及豆瓣标签等信息，并与对应卷册的初版资料合并。
2. 原作与初版核验：日本作品优先检索日文维基百科（wiki_search / wiki_read）与日本初版书目，中文作品优先检索中文资料与初版信息，其他外语作品优先检索英文维基百科与原出版方。若输入提供了「原版 ISBN」（firstEditionIsbn），结合该号码检索并核对初版出版社、初版 ISBN 与原语种最早首次出版日期。区分连载、译本/再版与原版单行本，严禁将藏本（译本或再版）的出版日期与出版社混写入初版字段。

【字段填写规范】
- 基本信息：title（中文书名；外文作品必须填中文译名，严禁把外文原作名直接写入 title；若暂未查到正式中文译名可按通用中文译名填写并在 note 中注明，外文原名一律只填 originalTitle）、subtitle（中文副标题）、originalTitle（原作名，保留原文）、originalSubtitle（原作副标题，保留原文）、authors（作者姓名数组，作者未提供时从可靠来源补全）、authorOriginals（作者原名数组，与 authors 顺序一一对应，保留原语种写法）、mediaType（媒介，仅填「小说」或「漫画」）。
- 出版与系列：seriesName（系列名）、seriesOriginal（系列原名）、seriesIndex（卷号，优先使用明确编号；仅在完整核实同一正传各卷出版顺序时从第 1 卷顺推并标记 inferredVolume=true，不确定留空）、country（作者公开可核验的真实国籍）、publishDate（原语种最早可核实的首发/初版出版日期，${BOOK_AI_PUBLICATION_DATE_RULE}）、firstEditionPublisher（初版出版社）、firstEditionIsbn（原版/初版 ISBN，规范为 10 或 13 位纯号码）。
- 库存藏本（edition 对象）：仅在能核实具体藏本（例如查得藏书 ISBN 对应版本）时填写：publisher（藏本出版社）、publishDate（藏本出版日期，同样遵守年月补 1 日规则）、isbn（藏书 ISBN）、boxSet（丛书/套装名，如有）及可选 name（如「简体版」「台版」「精装版」等简短版本标识）。

${BOOK_AI_SERIES_RULE}
${BOOK_AI_EDITION_RULE}

【分类与标签（categories）】
优先从用户传入的 knownCategories 中匹配已有名称与对应分组：
- 「地区」（必选 0～1 个，例如：日本、中国、欧美）
- 「题材」（0～2 个，例如：推理、悬疑、科幻、奇幻、轻小说、网络文学、恋爱、爱情、历史、经典、武侠、私小说、童话）
- 「标签」或「细分题材」（按 knownCategories 中实际存在的分组名填写 0～2 个，例如：校园、体育、喜剧、励志、职场、家庭、青春、恐怖、摇滚、科普、画集、官能）
可结合作品主题与豆瓣标签准确挑选；仅当库内确无合适标签时给出少量新建议供用户勾选确认，无法确认地区时可留空。

【来源与待核对】
所有事实字段均须在 sources 中附本次检索工具实际返回的可核验 HTTPS 链接，区分直接记载与推定。缺少资料或来源冲突的字段留空，并在 note 中注明译者、版本差异或待核对事项。`;
