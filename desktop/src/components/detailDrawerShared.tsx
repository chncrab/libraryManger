import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { FieldDef } from "../../shared/types";
import { loadJson, saveJson } from "../store";
import { normalizeFieldOrder } from "./useFieldOrder";

export interface DetailLayout {
  width?: number;
  pinned?: boolean;
  order?: string[];
  groups?: Record<string, string>;
  sections?: Record<string, boolean>;
  sectionOrder?: string[];
  tagOrder?: string[];
}

export const editableFieldGroups = ["publication", "basic", "history"];
export const defaultSectionOrder = [
  "basic",
  "publication",
  "inventory",
  "tags",
  "history",
  "readingAxis",
  "authorWorks",
  "notes",
  "review"
];

/** 中国作者且中/原名完全一致时默认折叠进空字段；港台繁中异形或外国作者正常展开 */
export function isFoldedAuthorOriginal(country: string, authors: string[], originals: string[]): boolean {
  if (!country.trim().startsWith("中国")) return false;
  if (!authors.length || authors.length !== originals.length) return false;
  return authors.every((name, idx) => name.trim() === (originals[idx] || "").trim());
}

function fitTitleFont(width: number, min: number, max: number, measure: (fontSize: number) => number): number {
  if (!Number.isFinite(width) || width <= 0 || measure(max) <= width) return max;
  if (measure(min) > width) return min;
  let low = min;
  let high = max;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(middle) <= width) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function DetailTitle({ title }: { title: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [size, setSize] = useState(26);
  useLayoutEffect(() => {
    const element = heading.current;
    const context = document.createElement("canvas").getContext("2d");
    if (!element || !context) return;
    let active = true;
    const fit = () => {
      if (!active || element.clientWidth <= 0) return;
      const { fontWeight, fontFamily } = getComputedStyle(element);
      const next = fitTitleFont(element.clientWidth, 16, 26, (pixels) => {
        context.font = `${fontWeight} ${pixels}px ${fontFamily}`;
        return context.measureText(title).width;
      });
      setSize((prev) => (prev === next ? prev : next));
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(element);
    void document.fonts.ready.then(fit);
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      active = false;
      resize.disconnect();
      document.fonts.removeEventListener("loadingdone", fit);
    };
  }, [title]);
  return <h3 ref={heading} style={{ fontSize: size }}>{title}</h3>;
}

/** 详情抽屉与新增书目抽屉共用的宽度持久化与 CSS 变量同步 */
export function useDetailDrawerWidth(scope: string) {
  const [layouts, setLayouts] = useState(() => loadJson<Record<string, DetailLayout>>("detailLayouts", {}));
  const layout = layouts[scope] || {};
  const [screen, setScreen] = useState(() => window.innerWidth);
  const [dragWidth, setDragWidth] = useState<number>();
  const width = Math.min(Math.max(300, screen * 0.92), Math.max(320, dragWidth ?? layout.width ?? 460));

  function saveLayout(next: DetailLayout) {
    const updated = { ...layouts, [scope]: next };
    setLayouts(updated);
    saveJson("detailLayouts", updated);
  }

  useEffect(() => {
    const onResize = () => setScreen(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    document.documentElement.style.setProperty("--catalog-detail-width", width + "px");
    return () => {
      document.documentElement.style.removeProperty("--catalog-detail-width");
    };
  }, [width]);

  return { layouts, layout, saveLayout, screen, width, dragWidth, setDragWidth };
}

export function DetailResizeHandle({
  layout,
  width,
  screen,
  setDragWidth,
  saveLayout
}: {
  layout: DetailLayout;
  width: number;
  screen: number;
  setDragWidth: (value: number | undefined) => void;
  saveLayout: (next: DetailLayout) => void;
}) {
  return (
    <div
      className="catalog-detail-resize"
      role="separator"
      aria-label="调整详情宽度"
      aria-orientation="vertical"
      tabIndex={0}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDragWidth(window.innerWidth - e.clientX); }}
      onPointerUp={() => { saveLayout({ ...layout, width }); setDragWidth(undefined); }}
      onPointerCancel={() => setDragWidth(undefined)}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        saveLayout({ ...layout, width: Math.max(320, Math.min(screen * 0.92, width + (e.key === "ArrowLeft" ? 16 : -16))) });
      }}
    />
  );
}

export interface DetailFieldDndState {
  usable: FieldDef[];
  byKey: Map<string, FieldDef>;
  keys: string[];
  order: string[];
  sectionOf: (key: string) => string;
  move: (source: string, target: string) => void;
  moveToGroup: (key: string, group: string) => void;
  moveSection: (source: string, target: string) => void;
  moveTag: (orderedTags: string[], source: string, target: string) => void;
  sectionOrder: string[];
  dragKind: RefObject<"section" | "field" | "tag" | null> & { current: "section" | "field" | "tag" | null };
  dragField: RefObject<string | null> & { current: string | null };
  dragSection: RefObject<string | null> & { current: string | null };
  overField: string | null;
  setOverField: React.Dispatch<React.SetStateAction<string | null>>;
  overSection: string | null;
  setOverSection: React.Dispatch<React.SetStateAction<string | null>>;
}

/** 详情抽屉与新增书目抽屉共用的字段分组、拖拽排序与编辑焦点逻辑 */
export function useDetailFieldLayout({
  fields,
  layout,
  saveLayout,
  readingFeatures,
  excludeImage = false,
  editingKey,
  scrollBody
}: {
  fields: FieldDef[];
  layout: DetailLayout;
  saveLayout: (next: DetailLayout) => void;
  readingFeatures?: boolean;
  excludeImage?: boolean;
  editingKey?: string;
  scrollBody: RefObject<HTMLDivElement | null>;
}): DetailFieldDndState {
  const dragKind = useRef<"section" | "field" | "tag" | null>(null);
  const dragField = useRef<string | null>(null);
  const dragSection = useRef<string | null>(null);
  const [overField, setOverField] = useState<string | null>(null);
  const [overSection, setOverSection] = useState<string | null>(null);

  const usable = fields.filter((field) =>
    !field.deletedAt &&
    field.builtin !== 3 &&
    (!excludeImage || field.type !== "image") &&
    (field.patchKey !== "wishDay" || readingFeatures)
  );
  const byKey = new Map(usable.map((field) => [field.key, field]));
  const keys = usable
    .filter(
      (field) =>
        !["categories", "states", "ebookState"].includes(field.patchKey) &&
        !(field.type === "switch" && (field.patchKey === "wishDay" || field.patchKey === "isReading" || field.patchKey === "isRead"))
    )
    .flatMap((field) => (field.key === "series" ? [field.key, "series-original"] : [field.key]));
  const order = normalizeFieldOrder(keys, layout.order ?? loadJson<string[]>("detailFieldOrder", []));

  function sectionOf(key: string): string {
    const savedGroup = layout.groups?.[key];
    if (savedGroup && editableFieldGroups.includes(savedGroup)) return savedGroup;
    const patchKey = byKey.get(key)?.patchKey;
    if (key === "series-original" || ["seriesName", "seriesIndex", "publishYear", "publishDate", "country"].includes(patchKey || "")) {
      return "publication";
    }
    if (["isRead", "isReading", "wishDay", "readStart", "readDate", "rating"].includes(patchKey || "")) {
      return "history";
    }
    return "basic";
  }

  function move(source: string, target: string) {
    const next = order.filter((key) => key !== source);
    next.splice(order.indexOf(target), 0, source);
    saveLayout({ ...layout, order: next, groups: { ...layout.groups, [source]: sectionOf(target) } });
  }

  function moveToGroup(key: string, group: string) {
    saveLayout({ ...layout, order, groups: { ...layout.groups, [key]: group } });
  }

  const sectionOrder = normalizeFieldOrder(defaultSectionOrder, layout.sectionOrder || []);

  function moveSection(source: string, target: string) {
    const next = sectionOrder.filter((item) => item !== source);
    next.splice(sectionOrder.indexOf(target), 0, source);
    saveLayout({ ...layout, sectionOrder: next });
  }

  function moveTag(orderedTags: string[], source: string, target: string) {
    const a = orderedTags.indexOf(source);
    const bIdx = orderedTags.indexOf(target);
    if (a < 0 || bIdx < 0 || a === bIdx) return;
    const nextLocal = [...orderedTags];
    const [moved] = nextLocal.splice(a, 1);
    nextLocal.splice(bIdx, 0, moved);
    const rest = (layout.tagOrder || []).filter((item) => !orderedTags.includes(item));
    saveLayout({ ...layout, tagOrder: [...nextLocal, ...rest] });
  }

  useLayoutEffect(() => {
    if (!editingKey) return;
    const field = [...(scrollBody.current?.querySelectorAll<HTMLElement>("[data-field-key]") || [])]
      .find((node) => node.dataset.fieldKey === editingKey);
    const input = field?.querySelector<HTMLElement>("input, textarea, select, .mp-show, button:not(.catalog-field-display)");
    input?.focus();
  }, [editingKey, scrollBody]);

  return {
    usable,
    byKey,
    keys,
    order,
    sectionOf,
    move,
    moveToGroup,
    moveSection,
    moveTag,
    sectionOrder,
    dragKind,
    dragField,
    dragSection,
    overField,
    setOverField,
    overSection,
    setOverSection
  };
}

export function isHoverDateField(field: FieldDef | undefined): boolean {
  return !!field && field.type === "date" &&
    (field.patchKey === "wishDay" || field.patchKey === "readStart" || field.patchKey === "readDate");
}

export function EmptyFieldsToggleButton({
  group,
  hiddenCount,
  showing,
  onToggle
}: {
  group: string;
  hiddenCount: number;
  showing: boolean;
  onToggle: (group: string) => void;
}) {
  if (!hiddenCount) return null;
  return (
    <button
      type="button"
      className="catalog-ghost-action catalog-empty-toggle"
      aria-expanded={showing}
      onClick={(e) => {
        e.currentTarget.blur();
        onToggle(group);
      }}
    >
      {showing ? "隐藏空字段" : "显示空字段 · " + hiddenCount}
    </button>
  );
}

export function DetailFieldRow({
  fieldKey,
  field,
  dnd,
  dismissOnBlur,
  onFocusEdit,
  onBlurEdit,
  children
}: {
  fieldKey: string;
  field: FieldDef | undefined;
  dnd: DetailFieldDndState;
  dismissOnBlur: boolean;
  onFocusEdit: (key: string) => void;
  onBlurEdit: (key: string, dismiss: boolean) => void;
  children: ReactNode;
}) {
  return (
    <div
      data-field-key={fieldKey}
      className={"detail-row" + (dnd.overField === fieldKey ? " detail-over" : "")}
      onDragOver={(event) => {
        if (dnd.dragKind.current !== "field" || !dnd.dragField.current || dnd.dragField.current === fieldKey) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "move";
        dnd.setOverField(fieldKey);
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        dnd.setOverField((current) => (current === fieldKey ? null : current));
      }}
      onDrop={(event) => {
        const source = dnd.dragField.current;
        if (dnd.dragKind.current !== "field" || !source) return;
        event.preventDefault();
        event.stopPropagation();
        dnd.move(source, fieldKey);
        dnd.dragField.current = null;
        dnd.dragKind.current = null;
        dnd.setOverField(null);
      }}
    >
      <span>{field?.patchKey === "isReading" && field.label === "正在阅读" ? "在读" : field?.label || "系列原名"}</span>
      <span
        className="ctl"
        onFocusCapture={(event) => {
          if (event.target instanceof Element && event.target.matches("input, textarea, [contenteditable=true]")) {
            onFocusEdit(fieldKey);
          }
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) {
            onBlurEdit(fieldKey, dismissOnBlur);
          }
        }}
      >
        {children}
      </span>
      <span
        className="detail-grip"
        draggable
        role="button"
        tabIndex={0}
        aria-label="调整字段顺序"
        title="拖动调整位置。Alt 加上下键排序，Alt 加左右键移动分组。"
        onKeyDown={(event) => {
          if (!event.altKey) return;
          const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
          if (direction) {
            event.preventDefault();
            const peers = dnd.order.filter((item) => dnd.sectionOf(item) === dnd.sectionOf(fieldKey));
            const target = peers[peers.indexOf(fieldKey) + direction];
            if (target) dnd.move(fieldKey, target);
          }
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            const target = editableFieldGroups[editableFieldGroups.indexOf(dnd.sectionOf(fieldKey)) + (event.key === "ArrowLeft" ? -1 : 1)];
            if (target) dnd.moveToGroup(fieldKey, target);
          }
        }}
        onDragStart={(event) => {
          dnd.dragKind.current = "field";
          dnd.dragField.current = fieldKey;
          event.stopPropagation();
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", fieldKey);
        }}
        onDragEnd={() => {
          dnd.dragField.current = null;
          if (dnd.dragKind.current === "field") dnd.dragKind.current = null;
          dnd.setOverField(null);
        }}
      />
    </div>
  );
}

export function DetailSectionCard({
  id,
  title,
  hint,
  expanded,
  onToggle,
  dnd,
  keyboardOrder,
  suppressedGhost,
  onClearSuppressedGhost,
  className,
  headerAction,
  keepMounted,
  children
}: {
  id: string;
  title: string;
  hint: string;
  expanded: boolean;
  onToggle: () => void;
  dnd: DetailFieldDndState;
  keyboardOrder: string[];
  suppressedGhost: string | null;
  onClearSuppressedGhost: (id: string) => void;
  className?: string;
  headerAction?: ReactNode;
  keepMounted?: boolean;
  children: ReactNode;
}) {
  const receivesField = editableFieldGroups.includes(id);
  return (
    <section
      className={
        "catalog-section" +
        (className ? " " + className : "") +
        (dnd.overSection === id ? " section-over" : "") +
        (suppressedGhost === id ? " ghost-suppressed" : "")
      }
      data-section={id}
      onMouseLeave={() => onClearSuppressedGhost(id)}
      onDragOver={(e) => {
        if (dnd.dragKind.current === "section" && dnd.dragSection.current && dnd.dragSection.current !== id) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          dnd.setOverSection(id);
        } else if (receivesField && dnd.dragKind.current === "field" && dnd.dragField.current) {
          e.preventDefault();
        }
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        dnd.setOverSection((current) => (current === id ? null : current));
      }}
      onDrop={(e) => {
        if (dnd.dragKind.current === "section" && dnd.dragSection.current) {
          const source = dnd.dragSection.current;
          e.preventDefault();
          dnd.dragSection.current = null;
          dnd.dragKind.current = null;
          dnd.setOverSection(null);
          if (source !== id) dnd.moveSection(source, id);
          return;
        }
        const source = dnd.dragField.current;
        if (!receivesField || dnd.dragKind.current !== "field" || !source || e.defaultPrevented) return;
        e.preventDefault();
        dnd.dragField.current = null;
        dnd.dragKind.current = null;
        dnd.setOverField(null);
        dnd.moveToGroup(source, id);
      }}
    >
      <div className="catalog-section-header">
        <span
          className="detail-grip section-grip"
          draggable
          role="button"
          tabIndex={0}
          aria-label={"调整分组顺序 " + title}
          title="拖动调整分组顺序。Alt 加上下键排序。"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(event) => {
            if (!event.altKey) return;
            const dir = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
            if (!dir) return;
            event.preventDefault();
            const target = keyboardOrder[keyboardOrder.indexOf(id) + dir];
            if (target) dnd.moveSection(id, target);
          }}
          onDragStart={(event) => {
            dnd.dragKind.current = "section";
            dnd.dragSection.current = id;
            event.stopPropagation();
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", id);
          }}
          onDragEnd={() => {
            dnd.dragSection.current = null;
            if (dnd.dragKind.current === "section") dnd.dragKind.current = null;
            dnd.setOverSection(null);
          }}
        />
        <button
          type="button"
          className="catalog-section-heading"
          aria-label={title}
          title={hint ? `${title}：${hint}` : undefined}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          <span>{title}</span>
        </button>
        {expanded ? headerAction : null}
        {hint ? <small className="catalog-section-hint" onClick={onToggle}>{hint}</small> : null}
        <button type="button" className="catalog-section-chevron" tabIndex={-1} aria-hidden="true" onClick={onToggle}>
          {expanded ? "⌄" : "›"}
        </button>
      </div>
      {keepMounted ? (
        <div className="catalog-section-body" hidden={!expanded}>{children}</div>
      ) : expanded ? (
        <div className="catalog-section-body">{children}</div>
      ) : null}
    </section>
  );
}
