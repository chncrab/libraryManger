import { useEffect, useState, type CSSProperties } from "react";
import type { BookRow } from "../../shared/types";
import { coverUrl } from "../api";
import { loadJson } from "../store";
import { dominantPixelColor, stablePaletteIndex } from "./appearanceAlgorithms.mjs";

const defaults = { density: "standard", preset: "standard", placeholder: "bunko", tint: "off" } as const;
const options = {
  density: ["compact", "standard", "comfortable"],
  preset: ["minimal", "standard", "rich", "custom"],
  placeholder: ["plain", "bunko", "cloth", "modern"],
  tint: ["off", "soft", "full"]
} as const;
export const shelfPresets = {
  minimal: { title: "none", author: false, state: false, score: false, volume: false, ownership: false, quick: false },
  standard: { title: "one", author: true, state: true, score: false, volume: false, ownership: false, quick: true },
  rich: { title: "two", author: true, state: true, score: true, volume: true, ownership: true, quick: true }
} as const;
type ShelfDisplay = { title: "none" | "one" | "two"; author: boolean; state: boolean; score: boolean; volume: boolean; ownership: boolean; quick: boolean };
export type CatalogAppearance = { -readonly [K in keyof typeof options]: typeof options[K][number] } & { custom: ShelfDisplay };
export const defaultCatalogAppearance = (): CatalogAppearance => ({ ...defaults, custom: { ...shelfPresets.standard } });
export function initialCatalogAppearance(): CatalogAppearance {
  const appearance = defaultCatalogAppearance();
  const raw = loadJson<Partial<CatalogAppearance> | null>("catalogAppearance", null);
  if (!raw || typeof raw !== "object") return appearance;
  if (options.density.includes(raw.density!)) appearance.density = raw.density!;
  if (options.preset.includes(raw.preset!)) appearance.preset = raw.preset!;
  if (options.placeholder.includes(raw.placeholder!)) appearance.placeholder = raw.placeholder!;
  if (options.tint.includes(raw.tint!)) appearance.tint = raw.tint!;
  const custom = raw.custom;
  if (custom && typeof custom === "object") {
    for (const key of ["author", "state", "score", "volume", "ownership", "quick"] as const) {
      if (typeof custom[key] === "boolean") appearance.custom[key] = custom[key];
    }
    if (["none", "one", "two"].includes(custom.title)) appearance.custom.title = custom.title;
  }
  return appearance;
}

export function CatalogAppearanceSettings({ value, onChange }: { value: CatalogAppearance; onChange: (next: CatalogAppearance) => void }) {
  const flags = value.preset === "custom" ? value.custom : shelfPresets[value.preset];
  const choice = <K extends keyof typeof options>(key: K, label: string, labels: readonly string[]) => <label className="settings-row">
    {label}<select aria-label={label} value={value[key]} onChange={e => onChange({ ...value, [key]: e.target.value })}>
      {options[key].map((item, i) => <option value={item} key={item}>{labels[i]}</option>)}
    </select>
  </label>;
  return <section className="settings-card catalog-appearance-settings">
    <div className="settings-card-title">书柜与详情外观</div>
    {choice("preset", "书柜展示", ["极简", "标准", "丰富", "自定义"])}
    <div className="catalog-flags">
      {([["state", "阅读状态"], ["score", "个人评分"], ["volume", "卷号"], ["ownership", "拥有方式"],
        ["author", "作者"], ["quick", "快捷操作"]] as const).map(([key, label]) => <label key={key}>
        <input type="checkbox" checked={flags[key]} onChange={e =>
          onChange({ ...value, preset: "custom", custom: { ...flags, [key]: e.target.checked } })} />{label}
      </label>)}
    </div>
    <label className="settings-row">书名<select value={flags.title} onChange={(e) =>
      onChange({ ...value, preset: "custom", custom: { ...flags, title: e.target.value as ShelfDisplay["title"] } })}>
      <option value="none">隐藏</option><option value="one">单行</option><option value="two">双行</option>
    </select></label>
    {choice("placeholder", "自动占位封面", ["纯文字", "日式文库", "经典精装", "现代简约"])}
    {choice("tint", "详情跟随封面取色", ["关闭", "轻微", "标准"])}
    {choice("density", "界面密度", ["紧凑", "标准", "舒适"])}
    <div className="catalog-appearance-preview" aria-label="外观预览" data-tint={value.tint}
      style={{ "--preview-tone": placeholderTone(previewBook) } as CSSProperties}>
      <CatalogCover book={previewBook} className="catalog-preview-cover" variant={value.placeholder} />
      <div className="catalog-preview-detail">
        <div>书目详情</div>
        <div>远山书信</div>
        <div>想读 · 书目预览</div>
      </div>
    </div>
    <button type="button" className="mini xs" onClick={() => onChange(defaultCatalogAppearance())}>恢复书柜与详情外观默认值</button>
  </section>;
}
const palette = ["#365a50", "#765343", "#475c7d", "#6b516f", "#626037", "#854c55"];
type CoverBook = Pick<BookRow, "id" | "title" | "cover" | "coverV" | "authors" | "seriesId" | "seriesName" | "seriesIndex" | "mediaType" | "originalTitle">;
const previewBook: CoverBook = { id: "appearance-preview", title: "远山书信", originalTitle: "", cover: "", coverV: "",
  authors: ["林舟"], seriesId: null, seriesName: "", seriesIndex: null, mediaType: "小说" };
export const placeholderTone = (book: CoverBook) => palette[stablePaletteIndex(book.seriesId ? "series:" + book.seriesId : book.id, palette.length)];

export function CatalogCover({ book, variant, className, onZoom, onTone }: {
  book: CoverBook; variant: CatalogAppearance["placeholder"]; className: string;
  onZoom?: () => void; onTone?: (image: HTMLImageElement) => void;
}) {
  const url = coverUrl(book.cover, book.coverV);
  const [failed, setFailed] = useState("");
  const [retry, setRetry] = useState(0);
  if (url && failed === url) return <button type="button" className={className + " catalog-cover-retry"} onClick={e => {
    e.stopPropagation(); setFailed(""); setRetry(n => n + 1);
  }}>封面加载失败<br />重试</button>;
  if (url) return <img key={url + retry} className={className + (onZoom ? " click" : "")} alt=""
    src={url + (retry ? "&retry=" + retry : "")} loading={onZoom ? undefined : "lazy"}
    title={onZoom ? "点击看大图" : undefined} onClick={onZoom} onError={() => setFailed(url)}
    onLoad={onTone ? (e) => onTone(e.currentTarget) : undefined} />;
  return <div role="img" aria-label={book.title + "，自动占位封面"} className={className + " catalog-placeholder"}
    data-variant={variant} style={{ "--book-tone": placeholderTone(book) } as CSSProperties}>
    <small>{book.seriesName || book.mediaType}{book.seriesIndex != null ? " · 卷 " + book.seriesIndex : ""}</small>
    <div><strong>{book.title}</strong>{variant !== "plain" && book.originalTitle !== book.title && <small>{book.originalTitle}</small>}</div>
    <small>{book.authors.join("、")}</small>
  </div>;
}

const toneCache = new Map<string, string | null>();
export function useCoverTint(book: CoverBook, mode: CatalogAppearance["tint"], scope: string) {
  const url = coverUrl(book.cover, book.coverV);
  const key = scope + "\n" + url;
  const cachedTone = mode !== "off" && url && toneCache.has(key) ? toneCache.get(key) ?? null : undefined;
  const [loaded, setLoaded] = useState<{ key: string; image: HTMLImageElement }>();
  const [sample, setSample] = useState<{ key: string; color: string | null }>();
  useEffect(() => {
    if (mode === "off" || !url || toneCache.has(key)) return;
    if (loaded?.key !== key) return;
    let color: string | null = null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 32; canvas.height = 44;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(loaded.image, 0, 0, canvas.width, canvas.height);
        color = dominantPixelColor(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
      }
    } catch { /* keep theme colors when the image cannot be sampled */ }
    if (toneCache.size >= 160) toneCache.delete(toneCache.keys().next().value!);
    toneCache.set(key, color);
    setSample({ key, color });
  }, [key, url, mode, loaded]);
  const tone = mode === "off" ? null : !url ? placeholderTone(book) : cachedTone !== undefined ? cachedTone : sample?.key === key ? sample.color : null;
  return { tone, onTone: (image: HTMLImageElement) => setLoaded({ key, image }) };
}
