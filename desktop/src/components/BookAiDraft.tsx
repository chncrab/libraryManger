import { useState } from "react";
import type { DraftBookInput } from "../../shared/bookCreation";
import type { CatNode, FieldDef } from "../../shared/types";
import AiWorkbenchModal from "./AiWorkbenchModal";

export default function BookAiDraft({ draft, fields = [], cats, canCreateCategory, change }: {
  draft: DraftBookInput;
  current: () => DraftBookInput;
  fields?: FieldDef[];
  cats: CatNode[];
  canCreateCategory: boolean;
  change: (patch: DraftBookInput) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="book-ai-draft" aria-label="AI 书目补全">
      <button
        type="button"
        className="mini primary catalog-ai-cta"
        onClick={() => setOpen(true)}
      >
        AI 补全
      </button>
      {draft.newCategories?.length ? (
        <span className="dim book-ai-draft-note">
          将新建分类：{draft.newCategories.map(({ name }) => name).join("、")}{" "}
          <button type="button" className="mini xs" onClick={() => change({ newCategories: undefined })}>清除</button>
        </span>
      ) : null}
      <AiWorkbenchModal
        open={open}
        initialMode="single"
        purpose="draft"
        initialDraft={draft}
        fields={fields}
        cats={cats}
        canCreateCategory={canCreateCategory}
        onClose={() => setOpen(false)}
        onApplyDraft={(patch) => {
          const cleaned = Object.fromEntries(
            Object.entries(patch).filter(([, value]) => value !== undefined)
          ) as DraftBookInput;
          change(cleaned);
        }}
      />
    </div>
  );
}
