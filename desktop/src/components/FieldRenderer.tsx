import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { BookPatch, BookRow, FieldDef } from "../../shared/types";
import { MultiPick, SinglePick, CountryPick, type PickItem } from "./Pickers";
import { categoryTagStyle } from "./CategoryTagDialog";
import { stateColor, stateTagStyle } from "./stateColors";
import { coverUrl } from "../api";
import { setNasDraftDirty } from "../nas/drafts";
import { localReadingDay } from "../../shared/readingFeatures";
import { normalizeOwnershipStates } from "../../shared/ownershipStates";

/**
 * 字段的取值、提交、控件三件事都在这里。
 * 表格单元格与详情行共用一套，类型一改两边同时变，不再逐个字段手写。
 */

/** 内建字段的值从 BookRow 的固定属性上取，自定义字段从 custom 里取 */
function builtinValues(f: FieldDef, b: BookRow): string[] {
  if (f.patchKey === "wishDay") return f.type === "switch" ? (b.wishDay != null ? ["1"] : []) : b.wishDay ? [b.wishDay] : [];
  const one = (v: unknown) => (v === null || v === undefined || v === "" ? [] : [String(v)]);
  switch (f.patchKey) {
    case "title":
      return one(b.title);
    case "subtitle":
      return one(b.subtitle);
    case "originalTitle":
      return one(b.originalTitle);
    case "originalSubtitle":
      return one(b.originalSubtitle);
    case "mediaType":
      return one(b.mediaType);
    case "seriesName":
      return one(b.seriesName);
    case "seriesIndex":
      return b.seriesIndex == null ? [] : [String(b.seriesIndex)];
    case "country":
      return one(b.country);
    case "publishDate":
      return one(b.publishDate);
    case "isRead":
      return b.isRead ? ["1"] : [];
    case "isReading":
      return b.isReading ? ["1"] : [];
    case "readDate":
      return one(b.readDate);
    case "readStart":
      return one(b.readStart);
    case "rating":
      return b.rating == null || b.rating === 0 ? [] : [String(b.rating)];
    case "ebookState":
      return one(b.ebookState);
    case "note":
      return one(b.note);
    case "authors":
      return b.authors;
    case "authorOriginals":
      return b.authorOriginals || [];
    case "categories":
      return b.categories;
    case "states":
      return b.states;
    default:
      return b.custom[f.key] || [];
  }
}

export function valuesOf(f: FieldDef, b: BookRow): string[] {
  return f.builtin === 0 ? b.custom[f.key] || [] : builtinValues(f, b);
}

export function draftValuesOf(field: FieldDef, draft: BookPatch): string[] {
  if (!field.builtin) return draft.custom?.[field.key] || [];
  if (field.patchKey === "wishDay" && field.type === "switch") return draft.wishDay != null ? ["1"] : [];
  const value = draft[field.patchKey as keyof BookPatch];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "boolean") return value ? ["1"] : [];
  if (typeof value === "number" || typeof value === "string") return value === "" ? [] : [String(value)];
  return [];
}

function ratingText(value: string): string {
  const n = Number(value);
  return value.trim() !== "" && Number.isFinite(n) ? n.toFixed(1) : value;
}

/** 表格与详情里显示的那一行字 */
export function valuesText(f: FieldDef, b: BookRow): string {
  const v = valuesOf(f, b);
  if (!v.length) return "";
  if (f.type === "switch") return v[0] === "1" ? "✓" : "";
  if (f.type === "rating") return ratingText(v[0]);
  if (f.type === "number") {
    const n = Number(v[0]);
    return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : v[0];
  }
  return v.join("、");
}

export function optionsOf(f: FieldDef): string[] {
  return f.options.map((o) => o.name);
}

/** 提交只需给出字段与值，内建走原有补丁键，自定义走 custom */
export function patchOf(f: FieldDef, values: string[]): BookPatch {
  const list = (values || []).filter((v) => v !== "");
  if (f.builtin === 0) return { custom: { [f.key]: list } };
  const one = list[0] ?? "";
  switch (f.patchKey) {
    case "seriesIndex":
      return { seriesIndex: one.trim() === "" ? null : Number(one) };
    case "rating":
      return { rating: one.trim() === "" ? null : Number(one) };
    case "isRead":
      return { isRead: list.length > 0 };
    case "isReading":
      return { isReading: list.length > 0 };
    case "wishDay":
      return { wishDay: f.type === "switch" ? (list.length ? localReadingDay() : null) : one || null };
    case "authors":
      return {
        authors: list
          .join("、")
          .split(/[、,，]/)
          .map((s) => s.trim())
          .filter(Boolean)
      };
    case "authorOriginals":
      return {
        authorOriginals: list
          .join("、")
          .split(/[、，]/)
          .map((s) => s.trim())
          .filter(Boolean)
      };
    case "categories":
      return { categories: list };
    case "states":
      return { states: normalizeOwnershipStates(list) };
    default:
      return { [f.patchKey]: one } as BookPatch;
  }
}

/** <input type=date> 只吃 yyyy-mm-dd，源数据里有 2020-05 这种，截前 10 位再补零 */
function toDate(v: string): string {
  const m = String(v || "").match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (!m) return "";
  return m[1] + "-" + m[2].padStart(2, "0") + "-" + (m[3] || "01").padStart(2, "0");
}

interface EditProps {
  field: FieldDef;
  values: string[];
  onCommit: (values: string[], expected?: BookRow) => void;
  nasBook?: BookRow;
  deferred?: boolean;
  /** 弹出型控件挂上之后自动展开，表格里点一下就编辑 */
  autoOpen?: boolean;
  onDismiss?: () => void;
  /** 分类这类选项来自别处的字段，把整棵树传进来，没有就用字段自带的选项 */
  pickAll?: PickItem[];
  /** 图片字段要按书落文件，详情里得把书号带进来 */
  bookId?: string;
  /** 表格单元格里的编辑态，输入框要套上格子那套样式 */
  inCell?: boolean;
  /** 弹出面板挂到 body 上，避免在弹性/自适应对话框中撑大容器 */
  portalPopover?: boolean;
}

/**
 * 某个字段的编辑器，按类型分派。
 * 文本框一类用失焦提交，日期用选择即提交，开关点一下即提交。
 */
export function FieldEditor({ field, values, onCommit: commit, autoOpen, onDismiss, pickAll, bookId, inCell, nasBook, deferred, portalPopover }: EditProps) {
  const one = field.patchKey === "authors" || field.patchKey === "authorOriginals" ? values.join("、") : values[0] ?? "";
  const [draft, setDraft] = useState(one);
  const dateRef = useRef<HTMLInputElement>(null);
  const expected = useRef<BookRow | undefined>(autoOpen ? nasBook : undefined);
  const enteredValues = useRef(values);
  const dirty = useRef({});
  const focused = useRef(false);
  const start = () => { focused.current = true; expected.current = nasBook; enteredValues.current = values; };
  const openPicker = (event: React.PointerEvent) => {
    if (event.target instanceof Element && event.target.closest(".mp-show")) start();
  };
  const track = (changed: boolean) => { if (nasBook) setNasDraftDirty(dirty.current, changed); };
  const end = () => { focused.current = false; track(false); };
  const onCommit = (next: string[]) => commit(next, expected.current || nasBook);
  const baseline = () => deferred ? enteredValues.current : expected.current ? valuesOf(field, expected.current) : values;
  useEffect(() => {
    const key = dirty.current;
    return () => { if (nasBook) setNasDraftDirty(key, false); };
  }, [!!nasBook]);
  /* 日期是一次提交一次，记下上次交出去的值，失焦时不再重复提交同一个 */
  const lastDay = useRef(field.type === "date" ? toDate(one) : "");
  useEffect(() => { if (!nasBook || !focused.current) setDraft(one); }, [one]);
  useEffect(() => {
    if (field.type !== "date") return;
    const next = toDate(one);
    if (nasBook && focused.current) return;
    lastDay.current = next;
    if (dateRef.current && document.activeElement !== dateRef.current) {
      dateRef.current.value = next;
    }
  }, [field.type, one]);

  if (field.type === "longtext") {
    return (
      <textarea
        className="fr-ta"
        rows={3}
        defaultValue={one}
        onFocus={start}
        onChange={(e) => track(e.target.value !== one)}
        onBlur={(e) => {
          const initial = baseline()[0] || "";
          if (e.target.value !== initial) onCommit([e.target.value]);
          end();
        }}
      />
    );
  }
  if (field.type === "date") {
    const readingDate = field.patchKey === "readStart" || field.patchKey === "readDate" || field.patchKey === "wishDay";
    const liveStage = !!deferred && readingDate;
    const commitOnBlur = (inCell || readingDate) && !liveStage;
    const send = (v: string) => {
      lastDay.current = v;
      onCommit(v ? [v] : []);
    };
    return (
      <input
        ref={dateRef}
        type="date"
        aria-label={field.label}
        autoFocus={autoOpen}
        defaultValue={toDate(one)}
        onFocus={start}
        onChange={(e) => {
          const v = e.target.value;
          if (liveStage) {
            track(v !== one);
            if (v !== lastDay.current && (v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v))) send(v);
          } else if (commitOnBlur) {
            track(v !== lastDay.current);
          } else {
            send(v);
          }
        }}
        onKeyDown={(e) => {
          if ((commitOnBlur || liveStage) && e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          if (e.target.value !== lastDay.current) send(e.target.value);
          end();
          onDismiss?.();
        }}
      />
    );
  }
  if (field.type === "number" || field.type === "rating") {
    const rating = field.type === "rating";
    const formatted = rating ? ratingText(one) : one;
    const initial = Number(formatted) === Number(one) ? formatted : one;
    return (
      <input
        className={(inCell ? "tc-in " : "") + "num"}
        autoFocus={autoOpen}
        type="number"
        step={rating ? "0.1" : "1"}
        min={rating ? "0" : undefined}
        max={rating ? "10" : undefined}
        defaultValue={initial}
        onFocus={start}
        onChange={(e) => track(e.target.value !== initial)}
        onBlur={(e) => {
          const raw = e.target.value;
          const prior = baseline()[0] || "";
          const formattedPrior = rating ? ratingText(prior) : prior;
          const before = Number(formattedPrior) === Number(prior) ? formattedPrior : prior;
          if (raw !== before) onCommit(raw === "" ? [] : [raw]);
          end();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    );
  }
  if (field.type === "switch") {
    const on = one === "1" || one === "是";
    return (
      <label className="chk">
        <input type="checkbox" aria-label={field.label} checked={on} onChange={(e) => onCommit(e.target.checked ? ["1"] : [])} />
        <span>{on ? "是" : "否"}</span>
      </label>
    );
  }
  if (field.type === "select") {
    if (field.patchKey === "country") {
      return (
        <div style={{ display: "contents" }} onPointerDownCapture={openPicker}>
        <CountryPick
          value={one || null}
          autoOpen={autoOpen}
          onDismiss={onDismiss}
          portal={portalPopover}
          onCommit={(v) => onCommit([v])}
        />
        </div>
      );
    }
    return (
      <div style={{ display: "contents" }} onPointerDownCapture={openPicker}>
      <SinglePick
        options={optionsOf(field)}
        value={one || null}
        autoOpen={autoOpen}
        onDismiss={onDismiss}
        portal={portalPopover}
        onCommit={(v) => onCommit([v])}
      />
      </div>
    );
  }
  if (field.type === "multiselect") {
    const isStates = field.patchKey === "states";
    const grouped = field.patchKey === "categories";
    /* 分类用整棵分类树，按父子分组；字段自带的选项是扁平列表，每一项都可勾选 */
    const all: PickItem[] = grouped && pickAll && pickAll.length
      ? pickAll
      : field.options.map((o) => ({
          id: o.id,
          name: o.name,
          parentId: null,
          color: isStates ? stateColor(o.name, o.color) : o.color
        }));
    return (
      <div style={{ display: "contents" }} onPointerDownCapture={openPicker}>
      <MultiPick
        all={all}
        picked={values}
        autoOpen={autoOpen}
        onDismiss={onDismiss}
        flat={!grouped}
        portal={portalPopover}
        onCommit={(names) => onCommit(names)}
      />
      </div>
    );
  }
  if (field.type === "image") {
    return (
      <ImageField field={field} value={one} book={bookId || ""} onCommit={(v) => onCommit(v ? [v] : [])} />
    );
  }
  /* 文本与关联都是打字，关联另外给个「去搜」入口由详情面板处理 */
  return (
    <input
      className={inCell ? "tc-in" : ""}
      autoFocus={autoOpen}
      aria-label={field.label}
      value={draft}
      placeholder={field.type === "ref" ? "名称或编号" : ""}
      onFocus={start}
      onChange={(e) => { setDraft(e.target.value); track(e.target.value !== one); }}
      onBlur={() => {
        const before = baseline();
        const initial = field.patchKey === "authors" || field.patchKey === "authorOriginals" ? before.join("、") : before[0] || "";
        if (draft !== initial) onCommit(draft === "" ? [] : [draft]);
        end();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          setDraft(one);
          track(false);
          onDismiss?.();
        }
      }}
    />
  );
}

/** 图片字段：一张图落到书库的 covers 目录里，与封面同一套显示方式 */
function ImageField({
  field,
  value,
  book,
  onCommit
}: {
  field: FieldDef;
  value: string;
  book: string | null;
  onCommit: (v: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <span className="fr-img">
      {value ? <img src={coverUrl(value)} alt="" className="fr-thumb" /> : <span className="dim">没有图</span>}
      <button
        className="mini xs"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await window.api.pickFieldImage(field.key, book || "");
            if (r && r.ok && r.name) onCommit(r.name);
          } finally {
            setBusy(false);
          }
        }}
      >
        {value ? "换图" : "选图"}
      </button>
      {value ? (
        <button className="mini xs" onClick={() => onCommit("")} title="清掉这张图">
          清
        </button>
      ) : null}
    </span>
  );
}

/** 表格单元格：平时是文字，点一下换成编辑器 */
export function FieldCell({
  field,
  row,
  pickAll,
  onPatch,
  editing,
  readOnly = false,
  onDismiss,
  nas
}: {
  field: FieldDef;
  row: BookRow;
  pickAll?: PickItem[];
  onPatch: (id: string, p: BookPatch, expected?: BookRow) => void | Promise<BookRow | null | void>;
  nas?: boolean;
  /** 当前活动格由表格统一管理，同一时间只开一个编辑器 */
  editing: boolean;
  readOnly?: boolean;
  onDismiss: () => void;
}) {
  const values = valuesOf(field, row);
  const text = valuesText(field, row);
  const [localMulti, setLocalMulti] = useState<string[] | null>(null);
  const mountedRef = useRef(true);
  const savingRef = useRef(false);
  const queuedRef = useRef<string[] | null>(null);
  const latestRowRef = useRef(row);
  if (!savingRef.current && queuedRef.current === null) latestRowRef.current = row;

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    setLocalMulti(null);
  }, [editing, row.id]);

  const commitMulti = async (next: string[]) => {
    setLocalMulti(next);
    queuedRef.current = next;
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      while (queuedRef.current !== null) {
        const batch = queuedRef.current;
        queuedRef.current = null;
        const res = await onPatch(row.id, patchOf(field, batch), nas ? latestRowRef.current : undefined);
        if (res && typeof res === "object" && "id" in res) {
          latestRowRef.current = res;
        } else if (res === null) {
          queuedRef.current = null;
          if (mountedRef.current) setLocalMulti(null);
          break;
        }
      }
    } finally {
      savingRef.current = false;
    }
  };

  if (field.type === "image") {
    return values.length ? (
      <span className="tc" title={text}>
        <img className="tc-thumb" src={coverUrl(values[0])} alt="" />
      </span>
    ) : (
      <span className="tc dim">—</span>
    );
  }

  if (field.type === "switch") {
    return (
      <span
        className={"tc tick" + (values.length ? " on" : "")}
        title={readOnly ? text : values.length ? "点一下改成否" : "点一下改成是"}
        onClick={readOnly ? undefined : () => onPatch(row.id, patchOf(field, values.length ? [] : ["1"]), nas ? row : undefined)}
      >
        {values.length ? "✓" : ""}
      </span>
    );
  }

  if (!editing || readOnly) {
    const tagStyle = (name: string) =>
      field.patchKey === "states"
        ? stateTagStyle(name, field.options.find((o) => o.name === name)?.color)
        : categoryTagStyle(pickAll?.find((item) => item.name === name)?.color);
    const tagged = ["categories", "states"].includes(field.patchKey);
    if (field.patchKey === "rating") {
      const score = Number(values[0]);
      if (Number.isFinite(score) && score > 0) {
        return (
          <span className="tc tc-rating" title={text}>
            {text}
            <span
              className="tc-rating-ring"
              aria-hidden="true"
              style={{ "--rating-fill": `${Math.min(100, score * 10)}%` } as CSSProperties}
            />
          </span>
        );
      }
    }
    return (
      <span
        className={"tc" + (values.length ? "" : " dim")}
        title={text || (readOnly ? undefined : "点一下编辑")}
      >
        {tagged && values.length ? values.map((name) => (
          <span key={name} className="mp-tag" style={tagStyle(name)} data-filter-value={name}>{name}</span>
        )) : text || "—"}
      </span>
    );
  }
  return (
    <div className={field.type === "date" ? "tc-date" : "tc-mp"}>
      <FieldEditor
        field={field}
        values={field.type === "multiselect" && localMulti !== null ? localMulti : values}
        autoOpen
        inCell
        nasBook={nas ? row : undefined}
        pickAll={pickAll}
        onDismiss={onDismiss}
        onCommit={(v, expected) => {
          if (field.type === "multiselect") {
            void commitMulti(v);
            return;
          }
          onDismiss();
          onPatch(row.id, patchOf(field, v), expected);
        }}
      />
    </div>
  );
}
