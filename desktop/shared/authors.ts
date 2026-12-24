import type { AuthorBook, ReadingAttempt } from "./readingFeatures";
import type { ReviewRow } from "./types";

export interface AuthorIdentity {
  id: number;
  name: string;
  originalName: string;
  country: string;
}

export interface AuthorDetails extends AuthorIdentity {
  aliases: string[];
  bio: string;
  avatar: string;
  avatarRevision: string;
  favorite: boolean;
  bookCount: number;
  averageRating?: number | null;
  lastReadDate?: string | null;
}

export type AuthorPatch = Partial<Pick<AuthorDetails, "name" | "originalName" | "country" | "aliases" | "bio">>;

export interface AuthorPageBook extends AuthorBook {
  cover: string;
  coverVersion: string;
  rating: number | null;
  coauthors: AuthorIdentity[];
}

export interface AuthorProfile extends AuthorDetails {
  books: AuthorPageBook[];
  timeline: (ReadingAttempt & { title: string })[];
  reviews: (Pick<ReviewRow, "id" | "kind" | "title" | "bookId" | "seriesId" | "rating" | "grade" | "happenedAt"> & {
    excerpt: string;
  })[];
}

export interface AuthorMergePreview {
  source: AuthorIdentity;
  target: AuthorIdentity;
  aliases: string[];
  books: number;
  series: number;
  wishConflicts: number;
  pickConflicts: number;
  favoriteConflicts: number;
}

export interface AuthorSuggestion {
  profile: AuthorPatch;
  sources: string[];
}
