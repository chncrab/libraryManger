export interface NoteTagGroup {
  label: string;
  tags: string[];
}

export const NOTE_TAG_GROUPS: NoteTagGroup[] = [
  { label: "阅读记录", tags: ["初读", "重读", "精读", "待核对"] },
  { label: "文本分析", tags: ["写法", "人物", "情节", "伏笔", "世界观", "主题", "叙事视角", "对白"] },
  { label: "摘录内容", tags: ["金句", "景物描写", "核心观点", "知识点", "分镜", "构图"] },
  { label: "个人整理", tags: ["心得", "启发", "书评素材", "年度回顾", "待引用", "想再读"] }
];

export const PRESET_NOTE_TAGS = new Set(NOTE_TAG_GROUPS.flatMap((group) => group.tags));

export interface NoteSourceLink {
  reviewId: number;
  reviewKind: "book" | "series" | "draft";
  reviewTitle: string;
  reviewFileName: string;
  quoteSnapshot: string;
  blockIndex: number;
}

export interface ReadingNoteRow {
  id: string;
  bookId: string | null;
  bookTitle: string;
  bookAuthors: string[];
  seriesId: number | null;
  seriesName: string;
  readingEntryId: number | null;
  readingEnd: string;
  readingIsRepeat: boolean;
  editionKey: string;
  editionLabel: string;
  quote: string;
  thought: string;
  markdown: string;
  location: string;
  recordedAt: string;
  tags: string[];
  sources: NoteSourceLink[];
  createdAt: string;
  updatedAt: string;
}

export interface NoteLinkInput {
  reviewId: number;
  quoteSnapshot?: string;
  blockIndex?: number;
}

export interface NoteSaveInput {
  id?: string;
  bookId?: string | null;
  seriesId?: number | null;
  readingEntryId?: number | null;
  editionKey?: string;
  editionLabel?: string;
  quote?: string;
  thought?: string;
  markdown?: string;
  location?: string;
  recordedAt: string;
  tags?: string[];
  sources?: NoteLinkInput[];
}

export interface NoteQuery {
  bookId?: string;
  seriesId?: number;
  author?: string;
  tag?: string;
  from?: string;
  to?: string;
  q?: string;
}

export interface ReviewBacklink {
  noteId: string;
  bookId: string | null;
  title: string;
  location: string;
  recordedAt: string;
  quoteSnapshot: string;
  hasQuote: boolean;
}

export interface NoteReadingRef {
  id: string;
  title: string;
  recordedAt: string;
}

export interface LinkedQuoteRef {
  reviewId: number;
  quote: string;
  blockIndex: number;
}

export function noteDisplayTitle(note: Pick<ReadingNoteRow, "bookTitle" | "seriesName" | "location">): string {
  const base = note.bookTitle || (note.seriesName ? `《${note.seriesName}》系列` : "读书笔记");
  return note.location ? `${base} · ${note.location}` : base;
}

export function formatNoteMarkdown(note: Pick<ReadingNoteRow, "quote" | "thought" | "markdown">, scaffold = false): string {
  if (note.markdown && note.markdown.trim()) return note.markdown;
  const quote = note.quote
    ? note.quote.split(/\r?\n/).map((line) => `> ${line}`).join("\n")
    : "";
  const blocks: string[] = [];
  if (quote || scaffold) blocks.push(`## 原文\n\n${quote}`);
  if (note.thought || scaffold) blocks.push(`## 个人感想\n\n${note.thought || ""}`);
  return blocks.join("\n\n").trimEnd();
}

export function parseNoteMarkdown(markdown: string): { quote: string; thought: string } {
  const quote: string[] = [];
  const thought: string[] = [];
  let target: "quote" | "thought" = "thought";
  let sawHeading = false;
  for (const line of String(markdown || "").split(/\r?\n/)) {
    if (/^##\s*原文\s*$/.test(line)) {
      target = "quote";
      sawHeading = true;
    } else if (/^##\s*个人感想\s*$/.test(line)) {
      target = "thought";
      sawHeading = true;
    } else if (target === "quote") {
      quote.push(line.replace(/^>\s?/, ""));
    } else if (!sawHeading && /^>\s?/.test(line)) {
      quote.push(line.replace(/^>\s?/, ""));
    } else {
      thought.push(line);
    }
  }
  return {
    quote: quote.join("\n").trim(),
    thought: thought.join("\n").trim()
  };
}

export function parseCustomNoteTags(raw: string): string[] {
  return [...new Set(String(raw || "").split(/[、,，;；\n]/).map((tag) => tag.trim()).filter(Boolean))];
}

export function editionOptionsForBook(editions?: { id?: string; name?: string }[] | null): { key: string; label: string }[] {
  const items = Array.isArray(editions) ? editions : [];
  return [
    { key: "electronic", label: "电子版" },
    ...items
      .filter((ed): ed is { id: string; name?: string } => typeof ed.id === "string" && ed.id.length > 0)
      .map((ed, index) => ({
        key: ed.id,
        label: ed.name?.trim() || (items.length <= 1 ? "藏本" : `藏本 ${index + 1}`)
      }))
  ];
}

export function exportNotesMarkdown(notes: ReadingNoteRow[], includeThoughts: boolean): string {
  const body = notes.map((note) => {
    const heading = note.bookTitle || (note.seriesName ? `《${note.seriesName}》系列` : "读书笔记");
    const meta = [note.recordedAt, note.location, note.editionLabel || (note.editionKey === "electronic" ? "电子版" : "")]
      .filter(Boolean)
      .join(" · ");
    const parts: string[] = [`## ${heading}`];
    if (meta) parts.push(meta);
    if (note.tags.length) parts.push(`标签：${note.tags.join("、")}`);
    if (note.quote) parts.push(note.quote.split(/\r?\n/).map((line) => `> ${line}`).join("\n"));
    if (includeThoughts && note.thought) parts.push(note.thought);
    return parts.join("\n\n");
  }).join("\n\n---\n\n");
  return `# 摘录与笔记\n\n${body}\n`;
}
