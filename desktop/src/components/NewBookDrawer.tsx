import { useEffect, useRef, useState } from "react";
import { setNasDraftDirty } from "../nas/drafts";
import type { DraftBookInput } from "../../shared/bookCreation";
import type { BookPatch, BookRow, CatNode, FieldDef } from "../../shared/types";
import { localReadingDay } from "../../shared/readingFeatures";
import BookAiDraft from "./BookAiDraft";
import BookEditionsSection, { countEmptyEditionFields } from "./BookEditionsSection";
import BookIsbnFields from "./BookIsbnFields";
import { CatalogCover, defaultCatalogAppearance, type CatalogAppearance } from "./CatalogAppearance";
import { CoverReadingBadge } from "./CoverReadingBadge";
import { DetailCategories, InventoryRail } from "./DetailCatalogControls";
import {
  DetailFieldRow,
  DetailResizeHandle,
  DetailSectionCard,
  DetailTitle,
  EmptyFieldsToggleButton,
  isFoldedAuthorOriginal,
  isHoverDateField,
  useDetailDrawerWidth,
  useDetailFieldLayout
} from "./detailDrawerShared";
import { draftValuesOf, FieldEditor, patchOf } from "./FieldRenderer";
import SideDrawer from "./SideDrawer";
import "./fieldOrder.css";

interface Props {
  initial: DraftBookInput;
  fields: FieldDef[];
  cats: CatNode[];
  onSave: (draft: DraftBookInput) => Promise<{ ok: boolean; msg?: string }>;
  onClose: () => void;
  nas?: boolean;
  canCreateCategory?: boolean;
  appearance?: CatalogAppearance;
  scope?: string;
  modern?: boolean;
  readingFeatures?: boolean;
  canRecordReading?: boolean;
  canEditField?: (field: FieldDef) => boolean;
}

const newBookSections = new Set(["basic", "publication", "inventory", "tags", "history"]);

function draftValuesText(field: FieldDef, draft: DraftBookInput): string {
  const values = draftValuesOf(field, draft);
  if (!values.length) return "";
  if (field.type === "switch") return values[0] === "1" ? "✓" : "";
  if (field.type === "rating") {
    const n = Number(values[0]);
    return values[0].trim() !== "" && Number.isFinite(n) ? n.toFixed(1) : values[0];
  }
  if (field.type === "number") {
    const n = Number(values[0]);
    return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : values[0];
  }
  return values.join("、");
}

function previewRow(draft: DraftBookInput): BookRow {
  const matchYear = String(draft.publishDate || "").match(/^(\d{4})/);
  return {
    id: "__new__",
    title: draft.title?.trim() || "未命名书目",
    subtitle: draft.subtitle || "",
    originalTitle: draft.originalTitle || "",
    originalSubtitle: draft.originalSubtitle || "",
    mediaType: draft.mediaType || "小说",
    seriesId: draft.seriesId ?? null,
    seriesName: draft.seriesName || "",
    seriesOriginal: draft.seriesOriginal || "",
    seriesIndex: draft.seriesIndex ?? null,
    country: draft.country || "",
    isMystery: false,
    publishDate: draft.publishDate || "",
    publishYear: matchYear ? Number(matchYear[1]) : null,
    firstEditionPublisher: draft.firstEditionPublisher ?? "",
    firstEditionIsbn: draft.firstEditionIsbn ?? null,
    currentEditionIsbn: draft.currentEditionIsbn ?? null,
    editions: draft.editions || [],
    isRead: !!draft.isRead,
    isReading: !!draft.isReading,
    wishDay: draft.wishDay ?? null,
    readDate: draft.readDate || "",
    readStart: draft.readStart || "",
    rating: draft.rating ?? null,
    ebookState: draft.ebookState || "",
    note: draft.note || "",
    cover: draft.coverFile || "",
    coverV: "",
    authors: draft.authors || [],
    authorOriginals: draft.authorOriginals || [],
    categories: draft.categories || [],
    states: draft.states || [],
    reviewGrade: null,
    custom: draft.custom || {}
  };
}

export default function NewBookDrawer({
  initial,
  fields,
  cats,
  onSave,
  onClose,
  nas,
  canCreateCategory = true,
  appearance = defaultCatalogAppearance(),
  scope = "local",
  modern = true,
  readingFeatures = true,
  canRecordReading = true,
  canEditField
}: Props) {
  const [draft, setDraft] = useState<DraftBookInput>(() => ({ mediaType: "小说", ...initial }));
  const current = useRef(draft);
  const saving = useRef(false);
  const drawer = useRef<HTMLElement>(null);
  const scrollBody = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { layout, saveLayout, screen, width, setDragWidth } = useDetailDrawerWidth(scope);
  const [editingKey, setEditingKey] = useState<string | undefined>("title");
  const [focusedEdit, setFocusedEdit] = useState<string>();
  const [showEmpty, setShowEmpty] = useState<string[]>(() => ["basic", "publication"]);
  const [addingTags, setAddingTags] = useState(false);
  const [suppressedGhost, setSuppressedGhost] = useState<string | null>(null);
  const [editingEditionIndex, setEditingEditionIndex] = useState<number | null>(null);
  const [reordering, setReordering] = useState(false);

  useEffect(() => {
    if (!nas) return;
    setNasDraftDirty(current, true);
    return () => setNasDraftDirty(current, false);
  }, [nas]);

  const change = (patch: DraftBookInput) => {
    if (saving.current) return;
    const previous = current.current;
    const next: DraftBookInput = { ...previous, ...patch };
    if (patch.custom) next.custom = { ...previous.custom, ...patch.custom };
    if (patch.seriesName !== undefined && patch.seriesName !== previous.seriesName) next.seriesId = undefined;
    if (patch.mediaType && patch.mediaType !== previous.mediaType && next.seriesId) {
      next.seriesId = undefined;
      next.seriesName = "";
    }
    if (patch.isRead === true) next.isReading = false;
    else if (patch.isReading === true) next.isRead = false;
    current.current = next;
    setDraft(next);
    setError("");
  };

  const commitFieldPatch = (field: FieldDef, values: string[]) => {
    const patch = patchOf(field, values);
    if (field.patchKey === "readDate") {
      const val = values[0]?.trim() || "";
      change({ ...patch, ...(val ? { isRead: true, isReading: false } : { isRead: false }) });
      return;
    }
    if (field.patchKey === "readStart") {
      const val = values[0]?.trim() || "";
      change({
        ...patch,
        ...(val && !current.current.readDate?.trim()
          ? { isReading: true, isRead: false }
          : !val ? { isReading: false } : {})
      });
      return;
    }
    change(patch);
  };

  const save = async () => {
    if (saving.current) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && drawer.current?.contains(active)) active.blur();
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await onSave(current.current);
      if (!result.ok) setError(result.msg || "保存失败");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const cancel = () => { if (!saving.current) onClose(); };

  const book = previewRow(draft);
  const dnd = useDetailFieldLayout({
    fields,
    layout,
    saveLayout,
    readingFeatures,
    excludeImage: true,
    editingKey,
    scrollBody
  });
  const sectionOrder = dnd.sectionOrder.filter((id) => newBookSections.has(id) && (id !== "history" || canRecordReading));

  const row = (key: string) => {
    const field = dnd.byKey.get(key);
    const editable = !field || !canEditField || canEditField(field);
    const isHoverDate = isHoverDateField(field);

    const body = () => {
      if (editingKey !== key) {
        const value = field ? draftValuesText(field, draft) : (draft.seriesOriginal || "");
        const empty = value === "—" || !value;
        return editable ? (
          <button
            type="button"
            className={"catalog-field-display" + (empty && isHoverDate ? " hover-placeholder" : "")}
            aria-label={"编辑 " + (field?.label || "系列原名")}
            onClick={() => setEditingKey(key)}
          >
            {empty ? (isHoverDate ? <span className="hover-placeholder-text">点击填写</span> : "点击填写") : value}
          </button>
        ) : (
          <span>{value || "—"}</span>
        );
      }
      if (!field) {
        return (
          <input
            aria-label="系列原名"
            value={draft.seriesOriginal || ""}
            placeholder="点击填写"
            onChange={(event) => change({ seriesOriginal: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
            }}
          />
        );
      }
      if (!editable && focusedEdit !== key) {
        return <span>{draftValuesText(field, draft) || "—"}</span>;
      }
      if (field.patchKey === "publishDate") {
        return (
          <input
            aria-label="出版日期"
            value={draft.publishDate || ""}
            placeholder="YYYY、YYYY-MM 或 YYYY-MM-DD"
            onChange={(event) => change({ publishDate: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
            }}
          />
        );
      }
      return (
        <FieldEditor
          key={field.key}
          field={field}
          values={draftValuesOf(field, draft)}
          deferred
          autoOpen={field.type === "select" || field.type === "multiselect"}
          pickAll={field.patchKey === "categories" ? cats : undefined}
          onCommit={(values) => commitFieldPatch(field, values)}
        />
      );
    };

    return (
      <DetailFieldRow
        key={key}
        fieldKey={key}
        field={field}
        dnd={dnd}
        dismissOnBlur={!field || ["text", "longtext", "date", "number", "rating"].includes(field.type)}
        onFocusEdit={setFocusedEdit}
        onBlurEdit={(k, dismiss) => {
          setFocusedEdit((currentFocused) => (currentFocused === k ? undefined : currentFocused));
          if (dismiss) setEditingKey((currentEditing) => (currentEditing === k ? undefined : currentEditing));
        }}
      >
        {body()}
      </DetailFieldRow>
    );
  };

  const toggleEmptyGroup = (group: string) => {
    setSuppressedGhost(group);
    setShowEmpty((values) => values.includes(group) ? values.filter((key) => key !== group) : [...values, group]);
  };

  const fieldGroup = (group: string) => {
    const list = dnd.order.filter((key) => dnd.sectionOf(key) === group && (key !== "series-original" || !!(draft.seriesId || draft.seriesName?.trim())));
    const isEmpty = (key: string) => {
      if (key === "title") return false;
      const field = dnd.byKey.get(key);
      if (!field) return !draft.seriesOriginal;
      if (field.type === "switch") return false;
      if (field.patchKey === "wishDay" || field.patchKey === "readStart" || field.patchKey === "readDate") return false;
      if (field.patchKey === "authorOriginals" &&
          isFoldedAuthorOriginal(draft.country || "", draft.authors || [], draft.authorOriginals || [])) {
        return true;
      }
      return !draftValuesOf(field, draft).some(Boolean);
    };
    const hidden = list.filter((key) => isEmpty(key) && key !== editingKey);
    const content = (
      <div className="kv edit">
        {list.filter((key) => showEmpty.includes(group) || !hidden.includes(key)).map(row)}
      </div>
    );
    const headerAction = hidden.length ? (
      <EmptyFieldsToggleButton
        group={group}
        hiddenCount={hidden.length}
        showing={showEmpty.includes(group)}
        onToggle={toggleEmptyGroup}
      />
    ) : undefined;
    return { content, headerAction };
  };

  const section = (
    id: string,
    title: string,
    hint: string,
    initialExpanded: boolean,
    content: React.ReactNode,
    options?: { className?: string; headerAction?: React.ReactNode }
  ) => {
    const expanded = layout.sections?.[id] ?? initialExpanded;
    return (
      <DetailSectionCard
        key={id}
        id={id}
        title={title}
        hint={hint}
        expanded={expanded}
        onToggle={() => {
          const focused = document.activeElement;
          if (focused instanceof HTMLElement && scrollBody.current?.contains(focused)) focused.blur();
          saveLayout({ ...layout, sections: { ...layout.sections, [id]: !expanded } });
        }}
        dnd={dnd}
        keyboardOrder={sectionOrder}
        suppressedGhost={suppressedGhost}
        onClearSuppressedGhost={(target) => setSuppressedGhost((currentGhost) => (currentGhost === target ? null : currentGhost))}
        className={options?.className}
        headerAction={options?.headerAction}
      >
        {content}
      </DetailSectionCard>
    );
  };

  const renderSection = (id: string) => {
    switch (id) {
      case "basic": {
        const g = fieldGroup("basic");
        return section("basic", "基本信息", "", true, g.content, { headerAction: g.headerAction });
      }
      case "publication": {
        const g = fieldGroup("publication");
        return section("publication", "出版与系列", book.seriesName || "非系列书籍", true, <>
          {g.content}
          <BookIsbnFields book={book} editable={!busy} onChange={(patch: BookPatch) => change(patch)} />
        </>, { headerAction: g.headerAction });
      }
      case "inventory": {
        const editions = book.editions || [];
        const count = editions.length;
        const emptyCount = countEmptyEditionFields(editions);
        const showingEmpty = showEmpty.includes("inventory");
        const canEditInventory = !busy;
        const headerAction = (emptyCount > 0 || (canEditInventory && editingEditionIndex === null)) ? (
          <span className="catalog-header-actions">
            {emptyCount > 0 ? (
              <button
                type="button"
                className="catalog-ghost-action catalog-empty-toggle"
                aria-expanded={showingEmpty}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSuppressedGhost("inventory");
                  setShowEmpty((values) =>
                    values.includes("inventory")
                      ? values.filter((key) => key !== "inventory")
                      : [...values, "inventory"]
                  );
                }}
              >
                {showingEmpty ? "隐藏空字段" : "显示空字段 · " + emptyCount}
              </button>
            ) : null}
            {canEditInventory && editingEditionIndex === null ? (
              <button
                type="button"
                className="catalog-ghost-action catalog-edition-add"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSuppressedGhost("inventory");
                  setEditingEditionIndex(editions.length);
                }}
              >
                ＋ 添加藏本版本
              </button>
            ) : null}
          </span>
        ) : undefined;
        return section(
          "inventory",
          "库存",
          count ? `${count} 个藏本版本` : "暂无藏本",
          true,
          <BookEditionsSection
            editions={editions}
            editable={canEditInventory}
            editingIndex={editingEditionIndex}
            onEditingIndexChange={setEditingEditionIndex}
            showEmpty={showingEmpty}
            onChange={(patch: BookPatch) => change(patch)}
          />,
          { headerAction }
        );
      }
      case "tags":
        return section(
          "tags",
          "分类与标签",
          "",
          true,
          <DetailCategories
            names={book.categories}
            cats={cats}
            created={draft.catalogTags?.create || []}
            removing={new Set()}
            editable={!busy}
            canCreate={canCreateCategory && modern}
            tagOrder={layout.tagOrder}
            onMoveTag={!busy ? dnd.moveTag : undefined}
            dragKind={dnd.dragKind}
            adding={addingTags}
            onAddingChange={setAddingTags}
            onAdd={(name, create) => change({
              categories: [...new Set([...(draft.categories || []), name])],
              ...(create ? { catalogTags: { create: [...(draft.catalogTags?.create || []), create] } } : {})
            })}
            onRemove={(name) => change({
              categories: (draft.categories || []).filter((item) => item !== name),
              ...(draft.catalogTags?.create?.length
                ? { catalogTags: { create: draft.catalogTags.create.filter((item) => item.name !== name) } }
                : {})
            })}
          />,
          {
            headerAction: (
              <button
                type="button"
                className="catalog-ghost-action catalog-tag-add"
                aria-expanded={addingTags}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setSuppressedGhost("tags");
                  setAddingTags((x) => !x);
                }}
              >
                {addingTags ? "完成" : "＋ 添加分类或标签"}
              </button>
            )
          }
        );
      case "history": {
        const g = fieldGroup("history");
        return section("history", "阅读状态", "", false, g.content, { headerAction: g.headerAction });
      }
      default:
        return null;
    }
  };

  return (
    <SideDrawer
      ref={drawer}
      open
      onClose={cancel}
      drawerClassName="catalog-detail new-book-drawer"
      role="dialog"
      ariaModal
      ariaLabel="新增书目"
      onKeyDown={(event) => {
        const t = event.target instanceof HTMLElement ? event.target : null;
        if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest("dialog[open]"))) return;
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (document.querySelector(".ctx, dialog[open], .aiwb-mask")) return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }}
    >
      <DetailResizeHandle
        layout={layout}
        width={width}
        screen={screen}
        setDragWidth={setDragWidth}
        saveLayout={saveLayout}
      />
        <div className={"dwrap" + (reordering ? " reordering" : "")}>
          <div className="dh">
            <h2>新增书目</h2>
            <button className="xbtn" type="button" onClick={cancel} aria-label="关闭" disabled={busy}>×</button>
          </div>
          <div
            className="db"
            ref={scrollBody}
            onMouseDown={(event) => {
              const active = document.activeElement;
              if (!(active instanceof HTMLElement) || !event.currentTarget.contains(active)) return;
              if (event.target instanceof Element && event.target.closest("input, textarea, select, button, label, [role=button]")) return;
              if (event.target !== active) active.blur();
            }}
          >
            <div className="dtop">
              <div className="dcwrap">
                <CatalogCover book={book} variant={appearance.placeholder} className="dc" />
                <CoverReadingBadge book={book} />
              </div>
              <div className="catalog-summary">
                <div className="catalog-summary-info">
                  <DetailTitle title={book.title} />
                  {book.authors.length ? <p>{book.authors.join("、")}</p> : null}
                  {book.country || book.publishYear || book.seriesIndex != null ? (
                    <p>{[book.country, book.publishYear, book.seriesIndex != null ? "卷 " + book.seriesIndex : ""].filter(Boolean).join(" · ")}</p>
                  ) : null}
                  {book.rating != null && book.rating > 0 ? <p>★ {book.rating.toFixed(1)}</p> : null}
                </div>
                <div className="catalog-actions">
                  {readingFeatures && canRecordReading ? (
                    <button
                      type="button"
                      className="mini catalog-wish-cta"
                      aria-pressed={draft.wishDay != null}
                      disabled={busy}
                      title={draft.wishDay != null ? "移出待读清单" : "加入待读清单"}
                      onClick={() => change({ wishDay: draft.wishDay != null ? null : localReadingDay() })}
                    >
                      {draft.wishDay != null ? "待读" : "想读"}
                    </button>
                  ) : null}
                  <BookAiDraft
                    draft={draft}
                    current={() => current.current}
                    fields={fields}
                    cats={cats}
                    canCreateCategory={canCreateCategory}
                    change={change}
                  />
                </div>
              </div>
              <InventoryRail book={book} editable={!busy} onChange={(states) => change({ states })} />
            </div>

            <fieldset className="detail-fields" disabled={busy}>
              {sectionOrder.map(renderSection)}
            </fieldset>
          </div>
          <div className="catalog-detail-footer new-book-actions">
            {error ? <span className="dcol-err" role="alert">{error}</span> : <span className="dim">填写后点击保存入库</span>}
            <span className="catalog-footer-actions">
              <button
                type="button"
                className={"mini xs catalog-reorder-btn" + (reordering ? " active" : "")}
                disabled={busy}
                onClick={() => setReordering((v) => !v)}
              >
                {reordering ? "完成调整" : "调整顺序"}
              </button>
              <button className="mini" type="button" onClick={cancel} disabled={busy}>取消</button>
              <button className="mini primary" type="button" onClick={() => void save()} disabled={busy}>保存</button>
            </span>
          </div>
        </div>
    </SideDrawer>
  );
}
