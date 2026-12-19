/**
 * 新增图书的入参与选项。放 shared 里是因为主进程与界面共用同一套形状，
 * 逻辑只在 services/editService.ts。
 */

import type { BookPatch } from "./types";
import type { BookAiCategory } from "./bookAi";

export type NewBookMode = "series-one" | "series-many" | "series-complete" | "author" | "blank";

export type SeriesVolume = Pick<BookPatch, "originalTitle" | "subtitle" | "originalSubtitle" | "seriesIndex" |
  "publishDate" | "firstEditionPublisher" | "firstEditionIsbn" | "editions" |
  "authors" | "authorOriginals" | "country" | "isRead" | "isReading" | "wishDay" | "readStart" | "readDate" |
  "rating" | "categories" | "states" | "note" | "custom"> & { title: string };

type VolumeIdentity = Pick<SeriesVolume, "title" | "originalTitle" | "seriesIndex">;

export function isSameSeriesVolume(left: VolumeIdentity, right: VolumeIdentity): boolean {
  if (left.seriesIndex != null && right.seriesIndex != null) return left.seriesIndex === right.seriesIndex;
  const names = (item: VolumeIdentity) => [item.title, item.originalTitle].filter(Boolean)
    .map((name) => name!.normalize("NFKC").replace(/\s+/g, "").toLowerCase()).filter((name) => name && name !== "未命名");
  const known = names(left);
  return names(right).some((name) => known.includes(name));
}

/** 新建草稿：与编辑用同一套字段，系列优先按 id 精确指定 */
export interface DraftBookInput extends BookPatch {
  seriesId?: number | null;
  newCategories?: BookAiCategory[];
}

export interface NewBookInput {
  mode: NewBookMode;
  /** 系列新增时必填 */
  seriesId?: number;
  /** 按作者新增时必填 */
  authorId?: number;
  /** 系列批量新增的册数，1 到 100 */
  count?: number;
  volumes?: SeriesVolume[];
  /** 按作者或空白新增时的媒介 */
  mediaType?: "小说" | "漫画";
}

export interface NewBookOptions {
  series: { id: number; name: string; mediaType: string }[];
  authors: { id: number; name: string; originalName?: string }[];
}

export interface NewBookResult {
  ok: boolean;
  msg?: string;
  ids?: string[];
  skipped?: number;
  addedIndices?: number[];
}
