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

export function CatalogAppearanceSettings({
  value,
  onChange,
  motionPref,
  onChangeMotionPref
}: {
  value: CatalogAppearance;
  onChange: (next: CatalogAppearance) => void;
  motionPref?: "auto" | "1" | "0";
  onChangeMotionPref?: (m: "auto" | "1" | "0") => void;
}) {
  const flags = value.preset === "custom" ? value.custom : shelfPresets[value.preset];
  const setPreset = (preset: CatalogAppearance["preset"]) => {
    if (preset === "custom") {
      onChange({ ...value, preset: "custom", custom: { ...flags } });
      return;
    }
    onChange({ ...value, preset, custom: { ...shelfPresets[preset] } });
  };
  const placeholders: { id: CatalogAppearance["placeholder"]; label: string }[] = [
    { id: "plain", label: "纯文字" },
    { id: "bunko", label: "日式文库" },
    { id: "cloth", label: "经典精装" },
    { id: "modern", label: "现代简约" }
  ];

  return (
    <div className="catalog-appearance-settings stg-stack">
      <div className="stg-group" data-row-id="shelf-display">
        <div className="stg-group-head">
          <span>书柜卡片展示</span>
          <button
            type="button"
            className="mini xs stg-ghost-btn"
            onClick={() => onChange(defaultCatalogAppearance())}
          >
            恢复默认值
          </button>
        </div>
        <div className="stg-card">
          <div className="stg-row">
            <div className="stg-row-info">
              <div className="stg-row-title">展示预设</div>
              <div className="stg-row-desc">一键切换卡片信息密度，或点选下方要素自由组合</div>
            </div>
            <div className="stg-row-ctrl">
              <div className="seg" role="radiogroup" aria-label="书柜展示">
                {([
                  ["minimal", "极简"],
                  ["standard", "标准"],
                  ["rich", "丰富"],
                  ["custom", "自定义"]
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={value.preset === id}
                    className={value.preset === id ? "on" : ""}
                    onClick={() => setPreset(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="stg-row is-col">
            <div className="stg-row-info">
              <div className="stg-row-title">卡片显示要素</div>
            </div>
            <div className="stg-chip-row">
              {([
                ["state", "阅读状态"],
                ["score", "个人评分"],
                ["volume", "卷号"],
                ["ownership", "拥有方式"],
                ["author", "作者"],
                ["quick", "快捷操作"]
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={flags[key]}
                  className={"stg-flag-chip" + (flags[key] ? " on" : "")}
                  onClick={() => onChange({ ...value, preset: "custom", custom: { ...flags, [key]: !flags[key] } })}
                >
                  <span className="stg-flag-dot" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="stg-row">
            <div className="stg-row-info">
              <div className="stg-row-title">卡片书名行数</div>
              <div className="stg-row-desc">控制封面下方中文书名的展示方式</div>
            </div>
            <div className="stg-row-ctrl">
              <div className="seg" role="radiogroup" aria-label="书名行数">
                {([
                  ["none", "隐藏"],
                  ["one", "单行"],
                  ["two", "双行"]
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={flags.title === id}
                    className={flags.title === id ? "on" : ""}
                    onClick={() => onChange({ ...value, preset: "custom", custom: { ...flags, title: id } })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="stg-group">
        <div className="stg-group-head">
          <span>封面与阅读氛围</span>
        </div>
        <div className="stg-card">
          <div className="stg-row is-col" data-row-id="cover-placeholder">
            <div className="stg-row-info">
              <div className="stg-row-title">自动占位封面风格</div>
              <div className="stg-row-desc">未匹配真实封面的书目自动采用此装帧样式</div>
            </div>
            <div className="stg-cover-grid" role="radiogroup" aria-label="自动占位封面">
              {placeholders.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={value.placeholder === item.id}
                  data-placeholder-option={item.id}
                  className={"stg-cover-opt" + (value.placeholder === item.id ? " on" : "")}
                  onClick={() => onChange({ ...value, placeholder: item.id })}
                >
                  <CatalogCover book={previewBook} className="stg-cover-thumb" variant={item.id} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="stg-row" data-row-id="cover-tint">
            <div className="stg-row-info">
              <div className="stg-row-title">详情侧栏跟随封面取色</div>
              <div className="stg-row-desc">自动提取当前书目封面主色调，为详情抽屉铺设纸面氛围</div>
            </div>
            <div className="stg-row-ctrl">
              <div className="seg" role="radiogroup" aria-label="详情跟随封面取色">
                {([
                  ["off", "关闭"],
                  ["soft", "轻微"],
                  ["full", "标准"]
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={value.tint === id}
                    data-tint-option={id}
                    className={value.tint === id ? "on" : ""}
                    onClick={() => onChange({ ...value, tint: id })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="stg-row is-col">
            <div className="stg-row-info">
              <div className="stg-row-title">实时效果预览</div>
            </div>
            <div
              className="catalog-appearance-preview"
              aria-label="外观预览"
              data-tint={value.tint}
              style={{ "--preview-tone": placeholderTone(previewBook) } as CSSProperties}
            >
              <CatalogCover book={previewBook} className="catalog-preview-cover" variant={value.placeholder} />
              <div className="catalog-preview-detail">
                <div>书目详情 · {value.density === "compact" ? "紧凑" : value.density === "comfortable" ? "舒适" : "标准"}密度</div>
                <div>远山书信{flags.author ? " · 林舟" : ""}</div>
                <div>{flags.state ? "想读" : "书目预览"}{flags.score ? " · ★ 8.6" : ""}{flags.ownership ? " · 实体" : ""}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="stg-group" data-row-id="density-motion">
        <div className="stg-group-head">
          <span>密度与动效</span>
        </div>
        <div className="stg-card">
          <div className="stg-row">
            <div className="stg-row-info">
              <div className="stg-row-title">界面信息密度</div>
              <div className="stg-row-desc">调节表格行高、弹窗间距与详情字段留白</div>
            </div>
            <div className="stg-row-ctrl">
              <div className="seg" role="radiogroup" aria-label="界面密度">
                {([
                  ["compact", "紧凑"],
                  ["standard", "标准"],
                  ["comfortable", "舒适"]
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={value.density === id}
                    data-density-option={id}
                    className={value.density === id ? "on" : ""}
                    onClick={() => onChange({ ...value, density: id })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {motionPref && onChangeMotionPref ? (
            <div className="stg-row">
              <div className="stg-row-info">
                <div className="stg-row-title">界面过渡动效</div>
                <div className="stg-row-desc">减弱抽屉与标签切换动画可提升低配环境流畅度</div>
              </div>
              <div className="stg-row-ctrl">
                <div className="seg" role="radiogroup" aria-label="界面动效">
                  <button type="button" role="radio" aria-checked={motionPref === "auto"} className={motionPref === "auto" ? "on" : ""} onClick={() => onChangeMotionPref("auto")}>
                    跟随系统
                  </button>
                  <button type="button" role="radio" aria-checked={motionPref === "0"} className={motionPref === "0" ? "on" : ""} onClick={() => onChangeMotionPref("0")}>
                    开启全部
                  </button>
                  <button type="button" role="radio" aria-checked={motionPref === "1"} className={motionPref === "1" ? "on" : ""} onClick={() => onChangeMotionPref("1")}>
                    减弱动效
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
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
