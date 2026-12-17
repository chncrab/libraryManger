import { isbnSourceUrl, type EditionIsbn } from "../../shared/isbn";
import { classifyIsbnLanguage, normalizeIsbn } from "../../shared/isbnCore";

export function ndlIsbnEditions(xml?: string): EditionIsbn[] {
  if (!xml || /<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) return [];
  return [...doc.getElementsByTagName("item")].slice(0, 20).flatMap(item => {
    const parts = [...item.children];
    const value = (name: string) => parts.find(child => child.localName === name)?.textContent?.trim() || "";
    const link = value("link");
    if (!isbnSourceUrl(link) || new URL(link).hostname !== "ndlsearch.ndl.go.jp") return [];
    const categories = parts.filter(child => child.localName === "category").map(child => child.textContent?.trim());
    if (categories.some(name => /録音|音声|映像|DAISY/i.test(name || "")) && !categories.includes("紙")) return [];
    return parts.flatMap(child => {
      const kind = child.getAttributeNS("http://www.w3.org/2001/XMLSchema-instance", "type") || "";
      if (child.localName !== "identifier" || !/(^|:)ISBN(?:13|10)?$/i.test(kind)) return [];
      const isbn = normalizeIsbn(child.textContent || "");
      if (!isbn) return [];
      return [{ isbn, evidence: {
        title: value("title"), author: value("creator") || value("author"), publisher: value("publisher"), date: value("issued") || value("date"),
        language: value("language"), edition: value("edition"),
        format: value("format") || (categories.includes("紙") ? "纸书" : ""),
        translator: "", sources: [link]
      } }];
    });
  });
}

export function combineIsbnEditions(rows: EditionIsbn[]): EditionIsbn[] {
  const results = new Map<string, EditionIsbn>();
  for (const row of rows) {
    const existing = results.get(row.isbn);
    if (!existing?.evidence || !row.evidence) {
      results.set(row.isbn, row.evidence || !existing ? row : existing);
      continue;
    }
    const old = existing.evidence;
    const fresh = row.evidence;
    const oldLang = classifyIsbnLanguage(old.language);
    const newLang = classifyIsbnLanguage(fresh.language);
    const language = oldLang === "unknown" ? fresh.language || old.language
      : oldLang !== newLang && newLang !== "unknown" ? "中文（语种待核对）" : old.language;
    results.set(row.isbn, { isbn: row.isbn, evidence: {
      title: old.title || fresh.title, author: old.author || fresh.author, publisher: old.publisher || fresh.publisher, date: old.date || fresh.date,
      edition: old.edition || fresh.edition, format: old.format || fresh.format, translator: old.translator || fresh.translator,
      language, sources: [...new Set([...old.sources, ...fresh.sources])].slice(0, 6)
    } });
  }
  return [...results.values()];
}

export function sortFirstEditions(rows: EditionIsbn[], originalTitle: string): EditionIsbn[] {
  const key = (title: string) => title.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]/gu, "");
  const original = key(originalTitle);
  const exact = (row: EditionIsbn) => {
    const title = key(row.evidence?.title || "");
    return !!original && (title === original || (original.length >= 4 && title.startsWith(original)));
  };
  const sortDate = (value?: string) => {
    const parts = value?.match(/\d+/g) || [];
    if (parts[0]?.length === 4) return [parts[0], parts[1]?.padStart(2, "0") || "00", parts[2]?.padStart(2, "0") || "00"].join("-");
    return (value?.match(/\b\d{4}\b/)?.[0] || "9999") + "-00-00";
  };
  return [...rows].sort((a, b) => Number(exact(b)) - Number(exact(a)) ||
    sortDate(a.evidence?.date).localeCompare(sortDate(b.evidence?.date)));
}
