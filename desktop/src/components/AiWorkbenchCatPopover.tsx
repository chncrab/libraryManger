import type { CatNode } from "../../shared/types";
import { categoryTagStyle } from "./CategoryTagDialog";

export interface CatGroupBucket {
  id: number;
  name: string;
  color?: string;
  items: CatNode[];
}

export interface ProposedNewCat {
  group: string;
  name: string;
  checked: boolean;
}

export default function AiWorkbenchCatPopover({
  scope,
  left,
  top,
  catGroups,
  newCats,
  selected,
  onToggle,
  onClose
}: {
  scope: string;
  left: number;
  top: number;
  catGroups: CatGroupBucket[];
  newCats: ProposedNewCat[];
  selected: string[];
  onToggle: (name: string) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="aiwb-cat-portal"
      data-aiwb-cat-portal
      style={{ left, top }}
    >
      <div className="aiwb-cat-pop-head">
        <span>{scope === "shared" ? "选择系列共享分类（可连续点选）" : "选择分类（可连续点选）"}</span>
        <button type="button" className="xbtn sm" onClick={onClose} aria-label="关闭">×</button>
      </div>
      {catGroups.map((g) => (
        <div key={g.id}>
          <div className="aiwb-cat-group-title">{g.name}</div>
          <div className="aiwb-cat-group-pills">
            {g.items.map((item) => {
              const picked = selected.includes(item.name);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={"aiwb-cat-pick" + (picked ? " picked" : "")}
                  style={categoryTagStyle(item.color || g.color)}
                  onClick={() => onToggle(item.name)}
                >
                  {item.name}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {newCats.some((n) => n.checked) ? (
        <div>
          <div className="aiwb-cat-group-title">已勾选新建</div>
          <div className="aiwb-cat-group-pills">
            {newCats.filter((n) => n.checked).map((n) => {
              const picked = selected.includes(n.name);
              return (
                <button
                  key={n.group + n.name}
                  type="button"
                  className={"aiwb-cat-pick" + (picked ? " picked" : "")}
                  onClick={() => onToggle(n.name)}
                >
                  {n.name}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
