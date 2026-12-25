import { useCallback, useState, type SetStateAction } from "react";
import type { DetailReturnView } from "../components/DetailPanel";

export interface BookSelectionState {
  picked: string[];
  trail: { picked: string[]; view: DetailReturnView }[];
  forward?: { picked: string[]; view: DetailReturnView }[];
  returnView?: DetailReturnView;
}

/**
 * 书目多选与作者作品跨书跳转历史栈（前进 / 后退 / 恢复滚轴位置）。
 * 普通点击替换选中，Shift/Ctrl 点击叠加，详情抽屉始终认最后一本。
 */
export function useBookSelection(afterDetailSave: (action: () => void, closing?: boolean) => void) {
  const [bookSelection, setBookSelection] = useState<BookSelectionState>({ picked: [], trail: [] });
  const { picked } = bookSelection;

  const setPicked = useCallback(
    (update: SetStateAction<string[]>) => {
      const next = typeof update === "function" ? update(picked) : update;
      afterDetailSave(() => setBookSelection({ picked: next, trail: [] }), !next.length);
    },
    [afterDetailSave, picked]
  );

  const selected = picked.length ? picked[picked.length - 1] : null;

  const pickBook = (id: string, multi = false) => {
    if (!multi) {
      setPicked([id]);
      return;
    }
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  const pickAuthorBook = (id: string, view: DetailReturnView) => {
    afterDetailSave(() =>
      setBookSelection((current) => ({
        picked: [id],
        trail: [...current.trail, { picked: current.picked, view }]
      }))
    );
  };

  const backToBook = (view: DetailReturnView) =>
    afterDetailSave(() =>
      setBookSelection((current) => {
        const prior = current.trail.at(-1);
        return prior
          ? {
              picked: prior.picked,
              trail: current.trail.slice(0, -1),
              returnView: prior.view,
              forward: [...(current.forward || []), { picked: current.picked, view }]
            }
          : current;
      })
    );

  const forwardToBook = (view: DetailReturnView) =>
    afterDetailSave(() =>
      setBookSelection((current) => {
        const next = current.forward?.at(-1);
        return next
          ? {
              picked: next.picked,
              trail: [...current.trail, { picked: current.picked, view }],
              forward: current.forward?.slice(0, -1),
              returnView: next.view
            }
          : current;
      })
    );

  return {
    bookSelection,
    setBookSelection,
    picked,
    selected,
    setPicked,
    pickBook,
    pickAuthorBook,
    backToBook,
    forwardToBook
  };
}
