import { useEffect, useRef, type RefObject } from "react";
import api, { onBookWrite } from "../api";
import type { RecentStore } from "../recentStore";
import type { BookRow, ReviewRow } from "../../shared/types";

/**
 * 订阅浏览与写操作事件（book-opened / author-opened / review-recent / onReviewSaveState / onBookWrite），
 * 写入本地最近访问记录并在单条书目修改后弹出撤销提示。
 */
export function useRecentActivity({
  libraryScope,
  recent,
  activityAllowed,
  rows,
  reviews,
  viewIdRef,
  scrollRef,
  onResetPanel,
  onShowUndo
}: {
  libraryScope: string;
  recent: RecentStore;
  activityAllowed: boolean;
  rows: BookRow[];
  reviews: ReviewRow[];
  viewIdRef: RefObject<string>;
  scrollRef: RefObject<HTMLDivElement | null>;
  onResetPanel: () => void;
  onShowUndo: (action: string) => void;
}) {
  const activityRows = useRef(rows);
  activityRows.current = rows;
  const reviewRows = useRef(reviews);
  reviewRows.current = reviews;
  const resetRef = useRef(onResetPanel);
  resetRef.current = onResetPanel;
  const undoRef = useRef(onShowUndo);
  undoRef.current = onShowUndo;

  useEffect(() => {
    resetRef.current();
    if (!libraryScope) return;
    const location = () => ({ view: viewIdRef.current || "", top: scrollRef.current?.scrollTop ?? 0 });
    const opened = (event: Event) => {
      const book = (event as CustomEvent<BookRow>).detail;
      recent.add("browse", {
        kind: "book",
        id: book.id,
        title: book.title,
        detail: book.authors.join("、"),
        time: Date.now(),
        ...location()
      });
    };
    const author = (event: Event) => {
      const name = (event as CustomEvent<string>).detail;
      recent.add("browse", { kind: "author", id: name, title: name, detail: "作品", time: Date.now() });
    };
    const review = (event: Event) => {
      const { id, title, action, position } = (event as CustomEvent).detail;
      const row = reviewRows.current.find((r) => r.kind + ":" + r.id === id);
      recent.add(action ? "edit" : "browse", {
        kind: "review",
        id,
        title: title || row?.title || "书评",
        detail: action || row?.author || "",
        time: Date.now(),
        position
      });
    };
    const offReview = api.onReviewSaveState((kind, id, result) => {
      if (!result.ok) return;
      const area = document.querySelector<HTMLElement>(".rv-src-ta, .rve, .rvm-body");
      review(new CustomEvent("review-recent", { detail: { id: kind + ":" + id, action: "修改书评", position: area?.scrollTop } }));
    });
    const off = onBookWrite((id, action, title, batch) => {
      if (!batch && activityAllowed) undoRef.current(action);
      const prior = recent.list("browse").find((x) => x.kind === "book" && x.id === id);
      const name = title || activityRows.current.find((row) => row.id === id)?.title || prior?.title;
      if (name) recent.add("edit", { kind: "book", id, title: name, detail: action, time: Date.now(), ...location() });
    });
    window.addEventListener("book-opened", opened);
    window.addEventListener("author-opened", author);
    window.addEventListener("review-recent", review);
    return () => {
      off();
      offReview();
      window.removeEventListener("book-opened", opened);
      window.removeEventListener("author-opened", author);
      window.removeEventListener("review-recent", review);
    };
  }, [libraryScope, recent, activityAllowed, viewIdRef, scrollRef]);
}
