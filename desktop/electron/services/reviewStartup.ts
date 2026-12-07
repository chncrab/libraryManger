import fs from "node:fs";
import type { DB } from "../db";
import type { LibraryPaths } from "./libraryService";
import { backupReviewLibrary } from "./reviewBackup";
import { preserveLegacyReviewGrades } from "./reviewFileEdits";
import { reconcileReviewFiles } from "./reviewFiles";
import { listReviews } from "./reviewService";
import { getSetting, setSetting } from "./settingsService";

export async function prepareReviewIndex(
  db: DB, paths: LibraryPaths, existing: boolean, mode: "desktop" | "server" = "desktop"
): Promise<void> {
  const desktop = mode === "desktop";
  const reconciled = getSetting(db, "review_files_v1", "");
  if (!reconciled) {
    const hasReviews = listReviews(db).length > 0;
    if (existing) {
      try {
        if (!fs.lstatSync(paths.reviewDir).isDirectory()) throw new Error("not a directory");
      } catch {
        if (hasReviews) throw new Error("书评目录缺失，但旧库里已有书评数据。请把原 reviews 目录移回书库根目录后再打开。");
        try {
          fs.mkdirSync(paths.reviewDir, { recursive: true });
          if (!fs.lstatSync(paths.reviewDir).isDirectory()) throw new Error("not a directory");
        } catch {
          throw new Error("书评目录不可用");
        }
      }
    }
    let hasFiles = false;
    try {
      hasFiles = fs.readdirSync(paths.reviewDir).some((name) => /\.md$/i.test(name));
    } catch (error) {
      if (!desktop) throw error;
    }
    if (hasFiles || hasReviews) {
      try {
        await backupReviewLibrary(db, paths.reviewDir, paths.backupDir, "migration");
      } catch (error) {
        throw new Error("旧书评迁移前备份失败：" + (error instanceof Error ? error.message : String(error)), { cause: error });
      }
    }
    preserveLegacyReviewGrades(db, paths.reviewDir);
  }
  try {
    reconcileReviewFiles(db, paths.reviewDir, desktop);
  } catch (error) {
    if (!reconciled || !desktop) throw error;
  }
  setSetting(db, "review_files_v1", "1");
}
