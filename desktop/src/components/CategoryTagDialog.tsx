import { useState, type CSSProperties, type FormEvent } from "react";
import { createPortal } from "react-dom";
import api from "../api";

export const CATEGORY_PRESET_COLORS = [
  { name: "松绿", value: "#4e8a52" },
  { name: "黛碧", value: "#2f8580" },
  { name: "霁青", value: "#3c79a8" },
  { name: "藤紫", value: "#8c5c9c" },
  { name: "朱陶", value: "#b6533e" },
  { name: "秋香", value: "#a67832" },
  { name: "胭脂", value: "#a85168" },
  { name: "烟灰", value: "#7a766e" }
] as const;

function mixRgb(a: [number, number, number], b: [number, number, number], weightA: number): string {
  const r = Math.round(a[0] * weightA + b[0] * (1 - weightA));
  const g = Math.round(a[1] * weightA + b[1] * (1 - weightA));
  const bl = Math.round(a[2] * weightA + b[2] * (1 - weightA));
  return `rgb(${r}, ${g}, ${bl})`;
}

export function categoryTagStyle(color?: string): CSSProperties | undefined {
  if (!color || !/^#[\da-f]{6}$/i.test(color)) return;
  const rgbVal = Number.parseInt(color.slice(1), 16);
  const rgb: [number, number, number] = [(rgbVal >> 16) & 255, (rgbVal >> 8) & 255, rgbVal & 255];
  const luminance = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000;
  return {
    "--tag-color": color,
    "--tag-ink-light": mixRgb(rgb, [26, 21, 16], luminance > 155 ? 0.44 : 0.78),
    "--tag-ink-dark": mixRgb(rgb, [244, 244, 248], luminance < 90 ? 0.36 : 0.62),
    "--tag-morandi-light-ink": luminance > 180 ? "#2b2620" : "#faf7f2"
  } as CSSProperties;
}

interface Props {
  tag: { id: number; name: string; color?: string };
  onClose: () => void;
  onSaved: () => void;
}

export default function CategoryTagDialog({ tag, onClose, onSaved }: Props) {
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState(tag.color || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = "编辑分类标签";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.renameCategory(tag.id, name, color);
      if (!result.ok) { setError(result.msg || "保存失败"); return; }
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <>
      <div className="mask on cat-tag-mask" onClick={() => { if (!busy) onClose(); }} />
      <div className="cadmin vp" role="dialog" aria-modal="true" aria-label={title} onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        if (!busy) onClose();
      }}>
        <div className="cad-h"><h3>{title}</h3></div>
        <form className="vp-form" onSubmit={submit}>
          <div className="vp-b">
            <label className="vp-row">
              <span className="vp-l">标签名称</span>
              <input className="vp-in" value={name} onChange={(e) => setName(e.target.value)} autoFocus disabled={busy} required />
            </label>
            <div className="vp-row">
              <label className="vp-l" htmlFor="category-tag-color">标签色</label>
              <input id="category-tag-color" type="color" value={color || "#4e8a52"} onChange={(e) => setColor(e.target.value)} disabled={busy} />
              <div className="tag-swatches" role="group" aria-label="推荐配色">
                {CATEGORY_PRESET_COLORS.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    className={"tag-swatch" + (color.toLowerCase() === preset.value ? " on" : "")}
                    title={preset.name}
                    aria-label={preset.name}
                    style={{ backgroundColor: preset.value }}
                    disabled={busy}
                    onClick={() => setColor(preset.value)}
                  />
                ))}
              </div>
              <button type="button" className="mini" disabled={busy || !color} onClick={() => setColor("")}>恢复默认颜色</button>
            </div>
            {error ? <div className="vp-err" role="alert">{error}</div> : null}
          </div>
          <div className="cad-foot vp-foot">
            <button type="button" className="mini" onClick={onClose} disabled={busy}>取消</button>
            <button type="submit" className="mini primary" disabled={busy}>保存</button>
          </div>
        </form>
      </div>
    </>,
    document.body
  );
}
