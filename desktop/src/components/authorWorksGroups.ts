import type { AuthorBook } from "../../shared/readingFeatures";

export type AuthorWorkMedia = "小说" | "漫画";

export interface AuthorWorkGroup {
  key: string;
  title: string;
  origTitle?: string;
  isSeries: boolean;
  media: AuthorWorkMedia;
  seriesId?: number;
  books: AuthorBook[];
}

function resolveMedia(book: AuthorBook): AuthorWorkMedia {
  if (book.seriesId != null) {
    return (book.seriesMediaType || book.mediaType) === "漫画" ? "漫画" : "小说";
  }
  return book.mediaType === "漫画" ? "漫画" : "小说";
}

function compareByPubTitle(a: AuthorBook, b: AuthorBook): number {
  return (a.publication || "9999").localeCompare(b.publication || "9999") ||
    a.title.localeCompare(b.title, "zh-CN");
}

function compareInSeries(a: AuthorBook, b: AuthorBook): number {
  return (a.seriesIndex ?? Infinity) - (b.seriesIndex ?? Infinity) || compareByPubTitle(a, b);
}

function earliestPublication(books: AuthorBook[]): string {
  let min = "9999";
  for (const book of books) {
    if (book.publication && book.publication < min) min = book.publication;
  }
  return min;
}

export function groupAuthorWorks(
  books: AuthorBook[],
  currentSeries?: { id?: number | null; name?: string }
): AuthorWorkGroup[] {
  const novelSeries = new Map<number, AuthorWorkGroup>();
  const mangaSeries = new Map<number, AuthorWorkGroup>();
  const novelStandalone: AuthorBook[] = [];
  const mangaStandalone: AuthorBook[] = [];

  for (const book of books) {
    const media = resolveMedia(book);
    if (book.seriesId != null) {
      const bucket = media === "漫画" ? mangaSeries : novelSeries;
      let group = bucket.get(book.seriesId);
      if (!group) {
        const title = book.seriesName ||
          (book.seriesId === currentSeries?.id && currentSeries?.name ? currentSeries.name : "未命名系列");
        const origTitle = book.seriesOriginalName && book.seriesOriginalName !== title
          ? book.seriesOriginalName
          : undefined;
        group = {
          key: `series:${media}:${book.seriesId}`,
          title,
          origTitle,
          isSeries: true,
          media,
          seriesId: book.seriesId,
          books: []
        };
        bucket.set(book.seriesId, group);
      }
      group.books.push(book);
    } else if (media === "漫画") {
      mangaStandalone.push(book);
    } else {
      novelStandalone.push(book);
    }
  }

  const sortSeriesGroups = (bucket: Map<number, AuthorWorkGroup>): AuthorWorkGroup[] => {
    const list = [...bucket.values()];
    for (const group of list) group.books.sort(compareInSeries);
    list.sort((a, b) =>
      earliestPublication(a.books).localeCompare(earliestPublication(b.books)) ||
      a.title.localeCompare(b.title, "zh-CN")
    );
    return list;
  };

  const out: AuthorWorkGroup[] = [...sortSeriesGroups(novelSeries)];
  if (novelStandalone.length) {
    novelStandalone.sort(compareByPubTitle);
    out.push({
      key: "standalone:小说",
      title: "非系列",
      isSeries: false,
      media: "小说",
      books: novelStandalone
    });
  }
  out.push(...sortSeriesGroups(mangaSeries));
  if (mangaStandalone.length) {
    mangaStandalone.sort(compareByPubTitle);
    out.push({
      key: "standalone:漫画",
      title: "非系列",
      isSeries: false,
      media: "漫画",
      books: mangaStandalone
    });
  }
  return out;
}

export function authorWorkDisplayLabel(
  book: AuthorBook,
  group: Pick<AuthorWorkGroup, "isSeries" | "media">
): string {
  if (group.isSeries && group.media === "漫画" && book.seriesIndex != null) {
    return `第 ${book.seriesIndex} 卷`;
  }
  return book.title;
}
