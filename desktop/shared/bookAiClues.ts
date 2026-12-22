export function stripMangaVolume(title: string, index?: number): { title: string; volume?: number } {
  const value = title.trim();
  const explicit = /\s*(?:[（(【[]\s*(?:第\s*)?([0-9０-９]{1,3})\s*(?:[卷巻册冊集])?\s*[）)】\]]|(?:第\s*)?([0-9０-９]{1,3})\s*[卷巻册冊集])$/u.exec(value);
  const bare = index !== undefined && !explicit
    ? /(?:\s+|(?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]))([0-9０-９]{1,3})$/u.exec(value)
    : undefined;
  const match = explicit ?? bare;
  if (!match) return { title: value };
  const volume = Number((match[1] || match[2]).normalize("NFKC"));
  const name = value.slice(0, match.index).trimEnd();
  if (!name || /[0-9０-９]$/u.test(name) || volume < 1 || (index !== undefined && index !== volume)) return { title: value };
  return { title: name, volume };
}

export function explicitJapaneseSeriesRow(text: string, titles: readonly string[]): { seriesOriginal: string; seriesIndex: number } | undefined {
  const cleanTitle = (value: string) => value.normalize("NFKC").replace(/^[\s「『《]+|[\s』」》]+$/g, "");
  const expected = new Set(titles.map(cleanTitle).filter(Boolean));
  for (const line of text.split(/[\r\n]/u)) {
    const match = /^\s*(.+?)\s*(?:--?|—|–|：|:)\s*([^()（）\d]{1,100}シリーズ)\s*(?:[（(]\s*([0-9０-９]{1,4})\s*[)）]|第\s*([0-9０-９]{1,4})\s*(?:作|巻|冊))\s*[-—–]?\s*$/u.exec(line);
    if (!match || !expected.has(cleanTitle(match[1]))) continue;
    const seriesIndex = Number((match[3] || match[4]).normalize("NFKC"));
    if (seriesIndex >= 1 && seriesIndex <= 1000) return { seriesOriginal: match[2].trim(), seriesIndex };
  }
  return undefined;
}
