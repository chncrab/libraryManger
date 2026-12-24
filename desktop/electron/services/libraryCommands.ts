import fs from "node:fs";
import path from "node:path";
import type { DB } from "../db";
import type { DraftBookInput, NewBookInput } from "../../shared/bookCreation";
import type { CategoryDraftInput } from "../../shared/categoryDraft";
import type { BookPatch, BookQuery, FieldInput, FieldPatch, FieldType, ReviewInput, ReviewPatch, SeriesPatch, SeriesQuery } from "../../shared/types";
import { listBooks, getBook, facets, seriesAvg, suggestBookField, bookCountries } from "./bookService";
import { updateBook, deleteBook, restoreBook, copyBook, copyBooks, setRead, setRating, newBookOptions, createBooks, createDraftBook } from "./editService";
import { categoryTree, createCategory, renameCategory, setCategoryColor, setCategoryParent, removeCategory, moveCategory, saveCategoryDraft } from "./categoryService";
import { listReviews, counts } from "./reviewService";
import { prepareFinishedReview } from "./finishedReview";
import { listSeries, renameSeries, seriesBooks } from "./seriesService";
import { readReviewFile, reviewFileVersion, reconcileReviewFiles } from "./reviewFiles";
import { getIndexedReview, readIndexedReview, createFileReview, updateFileReview, moveFileReview, deleteFileReview, refreshLinkedReviewFront } from "./reviewFileEdits";
import { bulkEditReviewFiles } from "./reviewFileTools";
import { readTimeline, readStats } from "./readService";
import { readingAnalyticsCommands } from "./readingAnalyticsService";
import { noteCommands } from "./noteService";
import { readingFeatureCommands } from "./readingFeatures";
import { activityCommands } from "./activity";
import { listFields, createField, updateField, changeFieldType, removeField, restoreField, moveField, addFieldOption, renameFieldOption, removeFieldOption } from "./fieldService";
import { resetCover, setDefaultEditionCover } from "./coverService";
import { getSetting, setSetting } from "./settingsService";
import { readViews, saveViews, updateViewCategories } from "./viewService";
import { attachedReview, searchReviewText } from "./libraryReads";
import type { ReviewRuntime } from "./reviewRuntime";
import { survey, type LibraryPaths } from "./libraryService";
import { isbnMatches, legacyIsbns } from "./isbnStorage";
import { authorCommands } from "./authorService";

export function libraryCommands({ D, paths, reviewRuntime, flushReviews, notify, readingAccount, activityGrants }: {
  activityGrants?: Parameters<typeof activityCommands>[3];
  D: () => DB;
  paths: () => LibraryPaths | null;
  reviewRuntime: ReviewRuntime;
  flushReviews: (why: string) => Promise<{ ok: boolean; msg?: string }>;
  notify: (channel: string, ...args: unknown[]) => void;
  readingAccount?: string;
}) {
  const reviewDir = () => paths()?.reviewDir || "";
  const coverDir = () => paths()?.coverDir || "";
  const reviewRecoveryDir = () => path.join(paths()?.backupDir || "", "review-recovery");
  const announceReviewsChanged = () => notify("library:reviews-changed");
  const err = (error: unknown) => ({ ok: false, msg: error instanceof Error ? error.message : String(error) });
  const mdLenCache = new Map<string, number>();
  const mdLenKey = (dir: string, name: string, version: string) => dir + "\u0000" + name + "\u0000" + version;

  const commands = {
    ...readingFeatureCommands(D, readingAccount),
    ...readingAnalyticsCommands(D, readingAccount ?? "local"),
    ...noteCommands(D, readingAccount ?? "local"),
    ...authorCommands(D, readingAccount ?? "local", coverDir, reviewDir),
    "books:list": (q: BookQuery) => listBooks(D(), q || {}),
    "books:isbnMatches": (isbns: string[], id: string) => isbnMatches(D(), isbns, id),
    "books:legacyIsbns": (id: string) => typeof id === "string" ? legacyIsbns(D(), id) : [],
    "books:fieldSuggestions": (q: BookQuery, field: string, prefix: string, seriesMode: boolean) => suggestBookField(D(), q || {}, field, prefix, seriesMode === true),
    "books:get": (id: string) => {
      const db = D();
      if (!db.prepare("SELECT 1 FROM books WHERE id=? AND deleted_at IS NULL").get(id)) return null;
      const book = getBook(db, id);
      if (!book) return null;
      let review = null;
      try {
        review = attachedReview(db, reviewDir(), { bookId: id });
      } catch (e) {
        console.error("[review] 读书评失败", e);
        review = null;
      }
      return { book, review, wishDay: book.wishDay };
    },
    "books:facets": (media?: string, query?: Parameters<typeof facets>[2], unit?: Parameters<typeof facets>[3]) =>
      facets(D(), media || "", query, unit),
    "books:countries": () => bookCountries(D()),
    "series:avg": (id: number) => seriesAvg(D(), id),
    "series:list": (query?: string | SeriesQuery) => listSeries(D(), query || ""),
    "series:books": (id: number) => seriesBooks(D(), id),
    "series:review": (id: number) => {
      try {
        return attachedReview(D(), reviewDir(), { seriesId: id });
      } catch (e) {
        console.error("[review] 读系列总评失败", e);
        return null;
      }
    },
    "series:update": (id: number, patch: SeriesPatch) => {
      reviewRuntime.flushAll();
      const r = renameSeries(D(), id, patch);
      if (r.ok && r.renamed) {
        try {
          refreshLinkedReviewFront(D(), reviewDir(), reviewRecoveryDir(), { seriesId: id }, ["系列"]);
          announceReviewsChanged();
        } catch (e) {
          console.error("[review] 刷新系列总评头部失败", e);
        }
      }
      return r;
    },
    "read:timeline": (media?: string, history?: boolean) => readTimeline(D(), media || "", history === true ? readingAccount ?? "local" : undefined),
    "read:stats": (media?: string, history?: boolean) => readStats(D(), media || "", history === true ? readingAccount ?? "local" : undefined),
    "reviews:list": () => {
      const dir = reviewDir();
      const rows = listReviews(D()) as any[];
      const keep = new Set<string>();
      const list = rows.map((r) => {
        const fileName = r.fileName || "";
        const version = reviewFileVersion(D(), r.kind, r.id);
        const key = mdLenKey(dir, fileName, version);
        let length = mdLenCache.get(key);
        if (length === undefined) {
          let file: { raw: string; md: string; version: string } | null = null;
          try {
            file = fileName ? readReviewFile(dir, fileName) : null;
          } catch {
            file = null;
          }
          length = file ? file.md.length : 0;
          mdLenCache.set(key, length);
        }
        keep.add(key);
        return { ...r, md: "", fileName, fileVersion: version, length };
      });
      for (const k of mdLenCache.keys()) if (!keep.has(k)) mdLenCache.delete(k);
      return list;
    },
    "reviews:fileName": (kind: string, id: number) => getIndexedReview(D(), kind as any, id)?.fileName || "",
    "books:setRead": (id: string, read: boolean) => setRead(D(), id, read),
    "books:setRating": (id: string, rating: number | null) => {
      reviewRuntime.flushAll();
      const r = setRating(D(), id, rating);
      try {
        refreshLinkedReviewFront(D(), reviewDir(), reviewRecoveryDir(), { bookId: id }, ["评分"]);
        announceReviewsChanged();
      } catch (e) {
        console.error("[review] 刷新书评头部失败", e);
      }
      return r;
    },
    "books:update": (id: string, patch: BookPatch) => {
      reviewRuntime.flushAll();
      const nb = updateBook(D(), id, patch || {}, coverDir());
      /* 改了书名或作者，已落盘的书评头部跟着改，正文与元数据保留 */
      if (nb) {
        const p = patch || {};
        const keys: Parameters<typeof refreshLinkedReviewFront>[4] = [];
        if (Object.prototype.hasOwnProperty.call(p, "title")) keys.push("书籍");
        if (Object.prototype.hasOwnProperty.call(p, "authors")) keys.push("作者");
        if (p.isRead === true || Object.prototype.hasOwnProperty.call(p, "readDate")) keys.push("阅读时间");
        if (Object.prototype.hasOwnProperty.call(p, "rating")) keys.push("评分");
        if (Object.prototype.hasOwnProperty.call(p, "categories")) keys.push("分类");
        if (keys.length) {
          try {
            refreshLinkedReviewFront(D(), reviewDir(), reviewRecoveryDir(), { bookId: id }, keys);
            announceReviewsChanged();
          } catch (e) {
            console.error("[review] 刷新书评头部失败", e);
          }
        }
      }
      return nb;
    },
    "books:delete": (id: string) => {
      reviewRuntime.flushAll();
      const r = deleteBook(D(), id);
      /* 文件不删，只通过对账更新关联，让界面重取 */
      try {
        reconcileReviewFiles(D(), reviewDir());
        announceReviewsChanged();
      } catch (e) {
        console.error("[review] 移除书评关联失败", e);
      }
      return r;
    },
    "books:restore": (id: string) => {
      reviewRuntime.flushAll();
      const r = restoreBook(D(), id);
      try {
        reconcileReviewFiles(D(), reviewDir());
        announceReviewsChanged();
      } catch (e) {
        console.error("[review] 恢复书评关联失败", e);
      }
      return r;
    },
    "books:copy": (id: string) => copyBook(D(), id, coverDir()),
    "books:copyMany": (ids: string[]) => copyBooks(D(), ids || [], coverDir()),
    "books:newOptions": () => newBookOptions(D()),
    "books:create": (p: NewBookInput) => createBooks(D(), p),
    "books:createDraft": (p: DraftBookInput) => createDraftBook(D(), p),
    "cats:tree": () => categoryTree(D()),
    "cats:saveDraft": (input: CategoryDraftInput) => {
      const db = D();
      const result = db.transaction(() => {
        const saved = saveCategoryDraft(db, input);
        if (saved.ok && saved.changes?.length) {
          updateViewCategories(db, new Map(saved.changes.map(({ before, after }) => [before, after])));
        }
        return saved;
      })();
      if (result.ok && result.changes?.length) notify("cats:changed", result.changes);
      return result;
    },
    "cats:create": (name: string, parentId: number | null, color?: string) => createCategory(D(), name, parentId ?? null, color),
    "cats:color": (id: number, color: string) => setCategoryColor(D(), id, color),
    "cats:rename": (id: number, name: string, color?: string) => {
      const db = D();
      const rename = db.transaction(() => {
        const old = db.prepare("SELECT name FROM categories WHERE id = ?").get(id) as { name: string } | undefined;
        const result = renameCategory(db, id, name, color);
        if (result.ok && old && old.name !== name.trim()) {
          updateViewCategories(db, new Map([[old.name, name.trim()]]));
        }
        return { result, before: old?.name };
      });
      const { result, before } = rename();
      if (result.ok && before && before !== name.trim()) {
        notify("cats:changed", [{ before, after: name.trim() }]);
      }
      return result;
    },
    "cats:parent": (id: number, parentId: number | null) => setCategoryParent(D(), id, parentId ?? null),
    "cats:remove": (id: number) => removeCategory(D(), id),
    "cats:move": (id: number, dir: -1 | 1) => moveCategory(D(), id, dir),
    "fields:list": (includeDeleted?: boolean) => listFields(D(), !!includeDeleted),
    "fields:create": (p: FieldInput) => createField(D(), p || ({ label: "" } as FieldInput)),
    "fields:update": (id: number, p: FieldPatch) => updateField(D(), id, p || {}),
    "fields:type": (id: number, type: FieldType) => changeFieldType(D(), id, type),
    "fields:remove": (id: number) => removeField(D(), id),
    "fields:restore": (id: number) => restoreField(D(), id),
    "fields:move": (id: number, dir: -1 | 1) => moveField(D(), id, dir),
    "fields:addOption": (fieldId: number, name: string) => addFieldOption(D(), fieldId, name),
    "fields:renameOption": (id: number, name: string) => renameFieldOption(D(), id, name),
    "fields:removeOption": (id: number) => removeFieldOption(D(), id),
    "reviews:finish": async (bookId: string, entryId: number, day: string,
      options: { reread: boolean; selected?: { fileName: string; version: string } }) => {
      if (!options || typeof options.reread !== "boolean") return { ok: false, msg: "书评选项无效" };
      const db = D();
      const flushed = await flushReviews("finish");
      if (!flushed.ok || db !== D()) return { ok: false, msg: flushed.msg || "请先确认当前书库及书评保存状态" };
      try {
        const result = prepareFinishedReview(db, reviewDir(), reviewRecoveryDir(), readingAccount ?? "local",
          bookId, entryId, day, options.reread, options.selected);
        if (result.ok) announceReviewsChanged();
        return result;
      } catch (error) {
        return err(error);
      }
    },
    "reviews:create": (p: ReviewInput) => {
      try {
        const db = D();
        const r = createFileReview(db, reviewDir(), p || {});
        if (r.ok && r.id && r.kind !== "orphan") {
          db.prepare("INSERT OR IGNORE INTO author_review_owners VALUES (?,?)").run(r.id, readingAccount ?? "local");
        }
        if (r && r.ok) announceReviewsChanged();
        return r;
      } catch (e) {
        return err(e);
      }
    },
    "reviews:update": async (kind: string, id: number, p: ReviewPatch) => {
      const flushed = await flushReviews("update");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存好" };
      try {
        const r = updateFileReview(D(), reviewDir(), reviewRecoveryDir(), kind as any, id, p || {});
        if (r && r.ok) announceReviewsChanged();
        return r;
      } catch (e) {
        return err(e);
      }
    },
    "reviews:delete": async (kind: string, id: number) => {
      const flushed = await flushReviews("delete");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存好" };
      try {
        const r = deleteFileReview(D(), reviewDir(), kind as any, id);
        if (r && r.ok) announceReviewsChanged();
        return r;
      } catch (e) {
        return err(e);
      }
    },
    "reviews:associateOrphan": async (oid: number, bookId: string) => {
      const flushed = await flushReviews("associate");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存好" };
      try {
        const r = moveFileReview(D(), reviewDir(), reviewRecoveryDir(), "orphan", oid, { bookId });
        if (r && r.ok) announceReviewsChanged();
        return r;
      } catch (e) {
        return err(e);
      }
    },
    "reviews:move": async (kind: string, id: number, bookId: string) => {
      /* 未匹配那条的 id 与 reviews 的 id 各从 1 起，按 id 硬查会命中另一篇不相干的书评 */
      if (kind === "orphan") return { ok: false, msg: "未匹配书评请用「关联到书籍」" };
      const flushed = await flushReviews("move");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存好" };
      try {
        const r = moveFileReview(D(), reviewDir(), reviewRecoveryDir(), kind as any, id, { bookId });
        if (r && r.ok) announceReviewsChanged();
        return r;
      } catch (e) {
        return err(e);
      }
    },
    "reviews:moveToSeries": async (kind: string, id: number, seriesId: number) => {
      const flushed = await flushReviews("moveSeries");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存好" };
      try {
        const r = moveFileReview(D(), reviewDir(), reviewRecoveryDir(), kind as any, id, { seriesId });
        if (r && r.ok) announceReviewsChanged();
        return r;
      } catch (e) {
        return err(e);
      }
    },
    "reviews:moveToBook": async (kind: string, id: number, bookId: string) => {
      if (kind === "orphan") return { ok: false, msg: "未匹配书评请用「关联到书籍」" };
      const flushed = await flushReviews("moveBook");
      if (!flushed.ok) return { ok: false, msg: flushed.msg || "书评还没保存好" };
      try {
        const r = moveFileReview(D(), reviewDir(), reviewRecoveryDir(), kind as any, id, { bookId });
        if (r && r.ok) announceReviewsChanged();
        return r;
      } catch (e) {
        return err(e);
      }
    },
    "reviews:read": (kind: string, id: number) => {
      try {
        return readIndexedReview(D(), reviewDir(), kind as any, id);
      } catch (e) {
        console.error("[review] 读正文失败", e);
        return null;
      }
    },
    "reviews:search": (q: string) => searchReviewText(D(), reviewDir(), String(q || "")),
    "reviews:stage": (kind: string, id: number, p: ReviewPatch, immediate?: boolean) => {
      return reviewRuntime.stage(kind, id, p || {}, immediate === true);
    },
    "reviews:flush": () => {
      return reviewRuntime.flushAll();
    },
    "covers:reset": (bookId: string, editionId?: string) => {
      const lib = paths();
      if (!lib) return { ok: false, msg: "还没有打开书库" };
      try {
        return resetCover(D(), bookId, lib.coverDir, editionId || undefined);
      } catch (e) {
        return err(e);
      }
    },
    "covers:setDefaultEdition": (bookId: string, editionId: string) => {
      const lib = paths();
      if (!lib) return { ok: false, msg: "还没有打开书库" };
      try {
        return setDefaultEditionCover(D(), bookId, editionId, lib.coverDir);
      } catch (e) {
        return err(e);
      }
    },
    "reviews:dirInfo": () => {
      const dir = reviewDir();
      let exist = false;
      let files = 0;
      if (dir) {
        try {
          const st = fs.lstatSync(dir);
          if (st.isDirectory()) {
            exist = true;
            files = fs.readdirSync(dir).filter((f) => /\.md$/i.test(f)).length;
          }
        } catch {
          exist = false;
        }
      }
      return { dir, exist, files, auto: true };
    },
    "reviews:sync": () => {
      const lib = paths();
      if (!lib) return null;
      try {
        const r = reconcileReviewFiles(D(), reviewDir());
        if (r) announceReviewsChanged();
        return r;
      } catch (e) {
        console.error("[review] 同步失败", e);
        return null;
      }
    },
    "reviews:rename": () => {
      const lib = paths();
      if (!lib) return null;
      try {
        const flushed = reviewRuntime.flushAll();
        if (!flushed.ok || flushed.recoveryPath) return null;
        const r = bulkEditReviewFiles(D(), reviewDir(), lib.backupDir, "rename");
        if (r) announceReviewsChanged();
        return r;
      } catch (e) {
        console.error("[review] 重命名失败", e);
        return null;
      }
    },
    "reviews:fillFront": () => {
      const lib = paths();
      if (!lib) return null;
      try {
        const r = bulkEditReviewFiles(D(), reviewDir(), lib.backupDir, "fill");
        if (r) announceReviewsChanged();
        return r;
      } catch (e) {
        console.error("[review] 补标签失败", e);
        return null;
      }
    },
    "reviews:stripFront": () => {
      const lib = paths();
      if (!lib) return null;
      try {
        const r = bulkEditReviewFiles(D(), reviewDir(), lib.backupDir, "strip");
        if (r) announceReviewsChanged();
        return r;
      } catch (e) {
        console.error("[review] 撤销标签失败", e);
        return null;
      }
    },
    "settings:get": (key: string) => getSetting(D(), key, ""),
    "settings:set": (key: string, value: string) => {
      setSetting(D(), key, value);
      return true;
    },
    "views:list": () => readViews(D()),
    "views:save": (views: unknown, expectedRoot?: string) => {
      const lib = paths();
      if (expectedRoot && (!lib || expectedRoot !== lib.root)) {
        return { ok: false, msg: "书库已经切换，这次的视图没有保存" };
      }
      return saveViews(D(), views);
    },
    "data:info": () => {
      const lib = paths();
      if (!lib) return { dir: "", covers: 0, bytes: 0, books: 0, reviews: 0, orphans: 0 };
      const s = survey(lib.root);
      const totals = counts(D());
      return {
        dir: lib.root,
        covers: s.covers,
        bytes: 0,
        ...totals
      };
    }
  };
  return { ...commands, ...activityCommands(D, readingAccount ?? "local", commands["books:update"], activityGrants) };
}

export type LibraryCommands = ReturnType<typeof libraryCommands>;
