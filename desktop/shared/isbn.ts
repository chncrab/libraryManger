export interface IsbnEvidence {
  title: string;
  author?: string;
  publisher: string;
  date: string;
  language: string;
  edition: string;
  format: string;
  translator: string;
  sources: string[];
}

export interface EditionIsbn {
  isbn: string;
  evidence?: IsbnEvidence;
}

export interface EditionIsbnItem {
  label: string;
  isbn: string;
}

export interface BookEdition {
  id?: string;
  name: string;
  publishDate: string;
  publisher: string;
  partCount: number;
  isbns: EditionIsbnItem[];
  boxSet: string;
  shelfLocation: string;
  evidence?: IsbnEvidence;
}

export interface IsbnQuery {
  title: string;
  originalTitle: string;
  authors: string[];
  country: string;
  volume: number | null;
}

export interface IsbnMatch {
  id: string;
  title: string;
  author: string;
  volume: number | null;
  currentEditionIsbn: EditionIsbn;
}

export interface IsbnLookupResult {
  editions: EditionIsbn[];
  ndlXml?: string;
  notices: string[];
}

export interface IsbnReview {
  id: string;
  title: string;
  author: string;
  volume: number | null;
  candidates: EditionIsbn[];
}

export function isbnSourceUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
