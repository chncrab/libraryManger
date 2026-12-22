import { useState, type ReactNode } from "react";
import type { Facets, ViewUnit } from "../../shared/types";
import { catalogFacetKey, READING_FACETS, type CatalogFacetJoins, type CatalogFacetKind, type CatalogFacetRule } from "../../shared/catalogFacets";
import { loadJson, saveJson } from "../store";
import { categoryTagStyle } from "./CategoryTagDialog";
import CtxMenu from "./CtxMenu";
import { quickSelection, type QuickSelectionAction } from "./quickSelection";
import { SHIPPING_STATE } from "../../shared/ownershipStates";

const headings = { reading: "阅读状态", states: "拥有", categories: "分类", media: "媒介", cover: "封面", decades: "出版年代", series: "系列（按册数）" };
type Section = keyof typeof headings;
const sections = Object.keys(headings) as Section[];
const joinKindOf: Partial<Record<Section, CatalogFacetKind>> = {
  reading: "read",
  states: "state",
  categories: "category"
};
interface Layout { order: Section[]; hidden: Section[]; folded: string[] }
const defaultLayout = (): Layout => ({ order: sections, hidden: [], folded: [] });
interface Props {
  facets: Facets | null;
  pending: boolean;
  rules: CatalogFacetRule[];
  joins?: CatalogFacetJoins;
  onToggleJoin?: (kind: CatalogFacetKind) => void;
  unit: ViewUnit;
  scope: string;
  view: string;
  onChange: (rules: CatalogFacetRule[]) => void;
  onManageCats?: () => void;
}

export function quickFacetLabel(rule: CatalogFacetRule, facets?: Facets | null): string {
  if (rule.kind === "read") return READING_FACETS[rule.value as keyof typeof READING_FACETS] || rule.value;
  if (rule.kind === "decade") return rule.value + " 年代";
  if (rule.kind === "cover") return rule.value === "yes" ? "有封面" : "无封面";
  if (rule.kind === "series") return facets?.series.find(s => String(s.id) === rule.value)?.name || "系列";
  return rule.value;
}

export const facetRuleActions = (rule?: CatalogFacetRule) => [
  { key: "include", label: "包含" },
  { key: "exclude", label: "排除" },
  ...(rule ? [{ key: rule.paused ? "restore" : "pause", label: rule.paused ? "恢复" : "暂停" },
    { key: "remove", label: "移除" }] : [])
];

export function applyFacetAction(rules: CatalogFacetRule[], rule: CatalogFacetRule, action: string, additive = true): CatalogFacetRule[] {
  return quickSelection(rules, rule, action as QuickSelectionAction, additive);
}

export default function QuickSidebar({ facets, pending, rules, joins, onToggleJoin, unit, scope, view, onChange, onManageCats }: Props) {
  const [saved, setSaved] = useState(() => loadJson<Record<string, Layout>>("facetLayouts", {}));
  const [managing, setManaging] = useState(false);
  const [suppressedCatAction, setSuppressedCatAction] = useState(false);
  const [dragged, setDragged] = useState<Section>();
  const [menu, setMenu] = useState<{ x: number; y: number; rule: CatalogFacetRule; additive: boolean }>();
  const [allSeries, setAllSeries] = useState(false);
  const key = JSON.stringify([scope, view]);
  const layout = saved[key] && Array.isArray(saved[key].order) && Array.isArray(saved[key].hidden) && Array.isArray(saved[key].folded)
    ? saved[key] : defaultLayout();
  function persist(next: Layout) {
    const data = { ...saved, [key]: next };
    setSaved(data);
    saveJson("facetLayouts", data);
  }
  function toggleFold(id: string) {
    persist({ ...layout, folded: layout.folded.includes(id) ? layout.folded.filter(x => x !== id) : [...layout.folded, id] });
  }
  const order = [...new Set([...layout.order.filter(x => sections.includes(x)), ...sections])];
  function move(from: Section, to: Section) {
    if (from === to) return;
    const next = [...order];
    next.splice(next.indexOf(from), 1);
    next.splice(order.indexOf(to), 0, from);
    persist({ ...layout, order: next });
  }
  function item(rule: CatalogFacetRule, label?: ReactNode, description?: string) {
    const k = catalogFacetKey(rule);
    const active = rules.find(r => catalogFacetKey(r) === k);
    const count = facets?.quickCounts?.[k];
    return <button key={k} type="button" className={"facet quick-facet" + (active ? " on" : "")}
      data-paused={active?.paused || undefined} aria-pressed={!!active}
      title={(description || quickFacetLabel(rule, facets)) + " · 计数受其他筛选条件影响"}
      onClick={(e) => {
        onChange(applyFacetAction(rules, rule, "toggle", e.ctrlKey || e.metaKey));
      }} onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, rule, additive: !!active || e.ctrlKey || e.metaKey });
      }}>
      <span>{active?.excluded ? "排除 · " : ""}{label ?? quickFacetLabel(rule, facets)}</span>
      <span className="n">{count ?? "—"}</span>
    </button>;
  }
  function allItem(kind: CatalogFacetRule["kind"], label = "全部") {
    return <button type="button" className="facet quick-facet" aria-pressed={!rules.some(r => r.kind === kind)}
      onClick={() => onChange(rules.filter(rule => rule.kind !== kind))}>
      <span>{label}</span><span className="n">{facets?.quickCounts?.[kind + ":all"] ?? "—"}</span>
    </button>;
  }
  const cats = facets?.categories || [];
  const countries = facets?.countries || [];
  const countryExpanded = !layout.folded.includes("cat:country");
  const catGroup = (parent: typeof cats[number]) => {
    const children = cats.filter(c => c.parentId === parent.id);
    const fold = "cat:" + parent.id;
    const expanded = !layout.folded.includes(fold);
    return <div key={parent.id}>
      <button type="button" className="facet quick-facet quick-branch" aria-expanded={expanded} onClick={() => toggleFold(fold)}>
        {expanded ? "⌄" : "›"} {parent.name}
      </button>
      {expanded && <div className="quick-leaves">{children.map(c => item({ kind: "category", value: c.name },
        <span className={c.color ? "mp-tag" : undefined} style={categoryTagStyle(c.color)}>{c.name}</span>))}</div>}
    </div>;
  };
  const render: Record<Section, ReactNode> = {
    reading: <>{allItem("read")}{Object.entries(READING_FACETS).map(([value, label]) => item({ kind: "read", value }, label,
      value === "read" ? "至少读完一次" : value === "reread" ? "曾读完且在读，或读完两次以上" : undefined))}</>,
    states: ["已拥有", "实体", "电子书", "私印", "预定中", "购物车", SHIPPING_STATE, "无"].map(value => item({ kind: "state", value })),
    categories: <>
      <div>
        <button type="button" className="facet quick-facet quick-branch" aria-expanded={countryExpanded} onClick={() => toggleFold("cat:country")}>
          {countryExpanded ? "⌄" : "›"} 国籍
        </button>
        {countryExpanded && <div className="quick-leaves">
          {countries.length
            ? countries.map(c => item({ kind: "country", value: c.name }))
            : <div className="dim quick-empty-leaf">暂无国籍</div>}
        </div>}
      </div>
      {cats.filter(c => c.parentId == null).map(c => (["地区", "题材", "细分题材"].includes(c.name) || cats.some(x => x.parentId === c.id))
        ? catGroup(c) : item({ kind: "category", value: c.name }))}
    </>,
    media: <>{allItem("media")}{(facets?.media || []).map(({ name: value }) => item({ kind: "media", value }))}</>,
    cover: <>{allItem("cover", "不限")}{["yes", "no"].map(value => item({ kind: "cover", value }))}</>,
    decades: (facets?.decades || []).map(({ name }) => item({ kind: "decade", value: String(name) })),
    series: <>{(facets?.series || []).slice(0, allSeries ? undefined : 24).map(s => item({ kind: "series", value: String(s.id) }, s.name))}
      {(facets?.series.length || 0) > 24 && <button type="button" className="facet quick-facet" onClick={() => setAllSeries(x => !x)}>
        {allSeries ? "收起" : "展开全部"}</button>}</>
  };
  return <aside className="side quick-sidebar" aria-busy={pending}>
    {order.filter(id => !layout.hidden.includes(id) && !(unit === "series" && (id === "cover" || id === "series"))).map(id => {
      const expanded = !layout.folded.includes(id);
      const joinKind = joinKindOf[id];
      const isAnd = joinKind ? joins?.[joinKind] === "and" : false;
      return <section key={id} className="quick-section"
        onMouseLeave={id === "categories" ? () => setSuppressedCatAction(false) : undefined}
        onDragOver={e => { if (dragged && dragged !== id) e.preventDefault(); }}
        onDrop={e => { e.preventDefault(); if (dragged) move(dragged, id); setDragged(undefined); }}>
        <div className={"quick-heading" + (id === "categories" && suppressedCatAction ? " ghost-suppressed" : "")}>
          {managing ? <span className="quick-grip" draggable role="button" tabIndex={0} aria-label={"调整分组顺序 " + headings[id]} title="拖动调整分组"
            onDragStart={e => { e.dataTransfer.setData("text/plain", id); setDragged(id); }} onDragEnd={() => setDragged(undefined)} /> : null}
          <button type="button" className="quick-heading-btn" aria-expanded={expanded} onClick={() => toggleFold(id)}>{headings[id]}</button>
          {joinKind && onToggleJoin ? (
            <button
              type="button"
              className={"quick-ghost-action quick-join-toggle" + (isAnd ? " is-and" : "")}
              aria-pressed={isAnd}
              title={isAnd ? "当前多选关系：且（同时满足），点击切换为「或」" : "当前多选关系：或（满足任一），点击切换为「且」"}
              onClick={() => onToggleJoin(joinKind)}
            >
              {isAnd ? "且" : "或"}
            </button>
          ) : null}
          {id === "categories" && onManageCats ? (
            <button
              type="button"
              className="quick-ghost-action"
              onClick={(e) => {
                e.currentTarget.blur();
                setSuppressedCatAction(true);
                onManageCats();
              }}
            >
              管理分类
            </button>
          ) : null}
          <button type="button" className="quick-heading-chevron" tabIndex={-1} aria-hidden="true" onClick={() => toggleFold(id)}>
            {expanded ? "⌄" : "›"}
          </button>
        </div>
        {expanded && render[id]}
      </section>;
    })}
    <div className="quick-side-footer">
      {managing && <div className="quick-side-settings">{order.map((id, i) => <div key={id}>
        <label><input type="checkbox" checked={!layout.hidden.includes(id)} onChange={e => persist({ ...layout,
          hidden: e.target.checked ? layout.hidden.filter(x => x !== id) : [...layout.hidden, id] })} />{headings[id]}</label>
        <button type="button" className="mini xs" aria-label={"上移" + headings[id]} disabled={!i} onClick={() => move(id, order[i - 1])}>↑</button>
        <button type="button" className="mini xs" aria-label={"下移" + headings[id]} disabled={i === order.length - 1} onClick={() => move(id, order[i + 1])}>↓</button>
      </div>)}<button type="button" className="mini xs" onClick={() => persist(defaultLayout())}>恢复默认</button></div>}
      <button type="button" className="mini xs" onClick={() => setManaging(x => !x)} aria-expanded={managing}>{managing ? "完成管理" : "管理分组"}</button>
    </div>
    {menu && <CtxMenu x={menu.x} y={menu.y} items={facetRuleActions(rules.find(rule => catalogFacetKey(rule) === catalogFacetKey(menu.rule)))}
      onClose={() => setMenu(undefined)} onPick={action => onChange(applyFacetAction(rules, menu.rule, action, menu.additive))} />}
  </aside>;
}
