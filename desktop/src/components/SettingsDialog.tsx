import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { categoryTagStyle } from "./CategoryTagDialog";
import { stateTagStyle } from "./stateColors";
import {
  BUTTON_STYLES,
  DARK_PRESETS,
  LIGHT_PRESETS,
  type ButtonStyle,
  type DarkPreset,
  type LightPreset,
  type ThemePresetMeta
} from "../themes";

export type TagScheme = "soft" | "morandi" | "dot" | "spine";

export const TAG_SCHEMES: {
  id: TagScheme;
  name: string;
  desc: string;
}[] = [
  { id: "soft", name: "雅致柔印", desc: "半透柔底配细边框，与工具栏高亮标签同系" },
  { id: "morandi", name: "莫兰迪矿石", desc: "低饱和实底胶囊，随深浅主题调校明度" },
  { id: "dot", name: "极简彩点", desc: "素雅底座融入主题，仅以左侧彩点区分属性" },
  { id: "spine", name: "藏书左竖条", desc: "极淡染底配左侧竖向色条，呼应左栏高亮条" }
];

export function normalizeTagScheme(v: string): TagScheme {
  return v === "morandi" || v === "dot" || v === "spine" ? v : "soft";
}

interface Props {
  theme: string;
  onChangeTheme: (t: "dark" | "light") => void;
  darkPreset: DarkPreset;
  onChangeDarkPreset: (p: DarkPreset) => void;
  lightPreset: LightPreset;
  onChangeLightPreset: (p: LightPreset) => void;
  buttonStyle: ButtonStyle;
  onChangeButtonStyle: (b: ButtonStyle) => void;
  tagScheme: TagScheme;
  onChangeTagScheme: (s: TagScheme) => void;
  motionPref: "auto" | "1" | "0";
  onChangeMotionPref: (m: "auto" | "1" | "0") => void;
  libraryPath: string;
  onClose: () => void;
}

const PREVIEW_CATEGORIES: { name: string; color?: string }[] = [
  { name: "推理", color: "#4e8a52" },
  { name: "悬疑", color: "#3c79a8" },
  { name: "社会派", color: "#b6533e" },
  { name: "日常" }
];

const PREVIEW_STATES = ["实体", "私印", "电子书", "预定中"];

function initialRect() {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const w = Math.min(860, Math.max(540, vw - 40));
  const h = Math.min(640, Math.max(400, vh - 44));
  return {
    x: Math.max(8, Math.round((vw - w) / 2)),
    y: Math.max(8, Math.round((vh - h) / 2)),
    w,
    h
  };
}

function themeSwatchVars(p: ThemePresetMeta<string>): CSSProperties {
  return {
    background: p.bg,
    color: p.fg,
    "--bg": p.bg,
    "--bg2": p.bg2,
    "--bg4": p.line,
    "--surface-raised": p.surfaceRaised,
    "--surface-sunken": p.surfaceSunken,
    "--line": p.line,
    "--line2": p.line2,
    "--fg": p.fg,
    "--fg2": p.fg2,
    "--acc": p.acc,
    "--acc2": p.acc2,
    "--acc-soft": p.accSoft,
    "--acc-fg": p.accFg
  } as CSSProperties;
}

export default function SettingsDialog({
  theme,
  onChangeTheme,
  darkPreset,
  onChangeDarkPreset,
  lightPreset,
  onChangeLightPreset,
  buttonStyle,
  onChangeButtonStyle,
  tagScheme,
  onChangeTagScheme,
  motionPref,
  onChangeMotionPref,
  libraryPath,
  onClose
}: Props) {
  const [tab, setTab] = useState<"general" | "skin">("general");
  const [rect, setRect] = useState(initialRect);
  const dragRef = useRef<{ dir: "e" | "s" | "se"; sx: number; sy: number; sw: number; sh: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const maxW = window.innerWidth - d.x - 8;
      const maxH = window.innerHeight - d.y - 8;
      const w = d.dir === "s" ? d.sw : Math.max(520, Math.min(maxW, Math.round(d.sw + (e.clientX - d.sx))));
      const h = d.dir === "e" ? d.sh : Math.max(360, Math.min(maxH, Math.round(d.sh + (e.clientY - d.sy))));
      setRect((prev) => ({ ...prev, w, h }));
    };
    const onUp = () => { dragRef.current = null; };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  const beginResize = (dir: "e" | "s" | "se", e: React.PointerEvent) => {
    e.preventDefault();
    dragRef.current = { dir, sx: e.clientX, sy: e.clientY, sw: rect.w, sh: rect.h, x: rect.x, y: rect.y };
  };

  return createPortal(
    <>
      <div className="mask on" onClick={onClose} />
      <div
        className="cadmin settings-dlg"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      >
        <div className="cad-h">
          <h3>设置</h3>
          <span className="dim">修改后立即生效并自动保存 · 拖右下角或边缘可调整窗口大小</span>
          <span className="spacer" />
          <button type="button" className="xbtn sm" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="设置分类">
            <button
              type="button"
              className={"settings-nav-item" + (tab === "general" ? " on" : "")}
              onClick={() => setTab("general")}
            >
              常规
            </button>
            <button
              type="button"
              className={"settings-nav-item" + (tab === "skin" ? " on" : "")}
              onClick={() => setTab("skin")}
            >
              皮肤
            </button>
          </nav>

          <div className="settings-pane">
            {tab === "general" ? (
              <>
                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>界面动效</b>
                    <span className="dim">关闭抽屉与标签切换动画可提升低配环境流畅度</span>
                  </div>
                  <div className="seg">
                    <button type="button" className={motionPref === "auto" ? "on" : ""} onClick={() => onChangeMotionPref("auto")}>
                      跟随系统
                    </button>
                    <button type="button" className={motionPref === "0" ? "on" : ""} onClick={() => onChangeMotionPref("0")}>
                      开启全部动效
                    </button>
                    <button type="button" className={motionPref === "1" ? "on" : ""} onClick={() => onChangeMotionPref("1")}>
                      减少动效
                    </button>
                  </div>
                </section>

                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>当前书库位置</b>
                  </div>
                  <div className="settings-note">{libraryPath || "未加载"}</div>
                </section>

                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>常用快捷键</b>
                  </div>
                  <div className="settings-note">
                    <code>/</code> 聚焦搜索 · <code>Ctrl+1</code> 第一个书架视图 · <code>Ctrl+2</code> 全部 · <code>Ctrl+3</code> 书评 · <code>Ctrl+4</code> 阅读记录 · <code>Ctrl+Shift+L</code> 切换深浅主题 · <code>Esc</code> 收起浮层
                  </div>
                </section>
              </>
            ) : (
              <>
                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>主题外观</b>
                    <span className="dim">分别保存深色与浅色所选配色，快捷键 Ctrl+Shift+L 来回切换</span>
                  </div>
                  <div className="seg">
                    <button
                      type="button"
                      className={theme === "dark" ? "on" : ""}
                      onClick={() => onChangeTheme("dark")}
                    >
                      深色模式
                    </button>
                    <button
                      type="button"
                      className={theme === "light" ? "on" : ""}
                      onClick={() => onChangeTheme("light")}
                    >
                      浅色模式
                    </button>
                  </div>
                </section>

                {theme === "dark" ? (
                  <section className="settings-sec">
                    <div className="settings-sec-h">
                      <b>深色配色</b>
                    </div>
                    <div className="theme-grid" role="radiogroup" aria-label="深色配色">
                      {DARK_PRESETS.map((p) => {
                        const active = darkPreset === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-dark-option={p.id}
                            className={"skin-card" + (active ? " on" : "")}
                            onClick={() => onChangeDarkPreset(p.id)}
                          >
                            <div className="skin-card-head">
                              <b>{p.name}</b>
                              {active ? <span className="skin-badge">使用中</span> : null}
                            </div>
                            <div className="skin-card-desc">{p.desc}</div>
                            <div className="theme-swatch-bar" style={themeSwatchVars(p)}>
                              <span className="theme-swatch-side" style={{ background: p.bg2, color: p.fg2 }}>边栏</span>
                              <span>正文</span>
                              <div className="btn-preview compact" data-btn-preview={buttonStyle}>
                                <span className="mini">普通</span>
                                <span className="mini primary">主按钮</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : (
                  <section className="settings-sec">
                    <div className="settings-sec-h">
                      <b>浅色配色</b>
                    </div>
                    <div className="theme-grid" role="radiogroup" aria-label="浅色配色">
                      {LIGHT_PRESETS.map((p) => {
                        const active = lightPreset === p.id;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-light-option={p.id}
                            className={"skin-card" + (active ? " on" : "")}
                            onClick={() => onChangeLightPreset(p.id)}
                          >
                            <div className="skin-card-head">
                              <b>{p.name}</b>
                              {active ? <span className="skin-badge">使用中</span> : null}
                            </div>
                            <div className="skin-card-desc">{p.desc}</div>
                            <div className="theme-swatch-bar" style={themeSwatchVars(p)}>
                              <span className="theme-swatch-side" style={{ background: p.bg2, color: p.fg2 }}>边栏</span>
                              <span>正文</span>
                              <div className="btn-preview compact" data-btn-preview={buttonStyle}>
                                <span className="mini">普通</span>
                                <span className="mini primary">主按钮</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>按钮样式</b>
                    <span className="dim">同步当前主题配色，作用于顶栏、工具栏与弹窗按钮</span>
                  </div>
                  <div className="skin-grid" role="radiogroup" aria-label="按钮样式">
                    {BUTTON_STYLES.map((b) => {
                      const active = buttonStyle === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          data-btn-option={b.id}
                          className={"skin-card" + (active ? " on" : "")}
                          onClick={() => onChangeButtonStyle(b.id)}
                        >
                          <div className="skin-card-head">
                            <b>{b.name}</b>
                            {active ? <span className="skin-badge">使用中</span> : null}
                          </div>
                          <div className="skin-card-desc">{b.desc}</div>
                          <div className="btn-preview" data-btn-preview={b.id}>
                            <span className="mini">普通按钮</span>
                            <span className="seg">
                              <span className="pseg-btn on">书库</span>
                              <span className="pseg-btn">书评</span>
                            </span>
                            <span className="mini primary">确认</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>分类与拥有配色</b>
                    <span className="dim">作用于左栏、表格、详情页与分类管理</span>
                  </div>
                  <div className="skin-grid" role="radiogroup" aria-label="分类与拥有配色">
                    {TAG_SCHEMES.map((s) => {
                      const active = tagScheme === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          data-skin-option={s.id}
                          className={"skin-card" + (active ? " on" : "")}
                          onClick={() => onChangeTagScheme(s.id)}
                        >
                          <div className="skin-card-head">
                            <b>{s.name}</b>
                            {active ? <span className="skin-badge">使用中</span> : null}
                          </div>
                          <div className="skin-card-desc">{s.desc}</div>
                          <div className="skin-preview" data-skin={s.id}>
                            <div className="skin-preview-row">
                              {PREVIEW_CATEGORIES.map((c) => (
                                <span key={c.name} className="skin-tag" style={categoryTagStyle(c.color)}>
                                  {c.name}
                                </span>
                              ))}
                            </div>
                            <div className="skin-preview-row">
                              {PREVIEW_STATES.map((st) => (
                                <span key={st} className="skin-tag" style={stateTagStyle(st)}>
                                  {st}
                                </span>
                              ))}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </>
            )}
          </div>
        </div>
        <div className="cad-foot vp-foot">
          <button type="button" className="mini primary" onClick={onClose}>完成</button>
        </div>
        <div className="settings-resize-e" aria-hidden="true" onPointerDown={(e) => beginResize("e", e)} />
        <div className="settings-resize-s" aria-hidden="true" onPointerDown={(e) => beginResize("s", e)} />
        <div className="settings-resize-se" title="拖动调整大小" aria-hidden="true" onPointerDown={(e) => beginResize("se", e)} />
      </div>
    </>,
    document.body
  );
}
