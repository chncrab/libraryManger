import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { categoryTagStyle } from "./CategoryTagDialog";
import { stateTagStyle } from "./stateColors";
import { loadJson, saveJson } from "../store";
import SettingsStorageTab from "./SettingsStorageTab";
import SettingsBackupTab from "./SettingsBackupTab";
import SettingsAboutTab from "./SettingsAboutTab";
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
export type StartupViewPref = "all" | "firstShelf" | "last";
export type SettingsTab = "general" | "library" | "backup" | "skin" | "about";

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

export function normalizeStartupView(v: string): StartupViewPref {
  return v === "firstShelf" || v === "last" ? v : "all";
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
  startupView: StartupViewPref;
  onChangeStartupView: (v: StartupViewPref) => void;
  confirmBookDelete: boolean;
  onChangeConfirmBookDelete: (v: boolean) => void;
  onResetZoom: () => void;
  onResetLayout: () => void;
  libraryPath: string;
  stats: { books: number; covers: number; reviews: number } | null;
  onSay: (msg: string) => void;
  onChanged: () => void;
  onOpenCats: () => void;
  onOpenFields: () => void;
  onClose: () => void;
}

const PREVIEW_CATEGORIES: { name: string; color?: string }[] = [
  { name: "推理", color: "#4e8a52" },
  { name: "悬疑", color: "#3c79a8" },
  { name: "社会派", color: "#b6533e" },
  { name: "日常" }
];

const PREVIEW_STATES = ["实体", "私印", "电子书", "预定中"];

const NAV_TABS: { id: SettingsTab; label: string }[] = [
  { id: "general", label: "常规" },
  { id: "library", label: "书库" },
  { id: "backup", label: "备份与同步" },
  { id: "skin", label: "皮肤" },
  { id: "about", label: "快捷键与关于" }
];

const RECT_KEY = "settingsDialogSize";

function initialRect() {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const saved = loadJson<{ w?: number; h?: number } | null>(RECT_KEY, null);
  const targetW = typeof saved?.w === "number" && Number.isFinite(saved.w) ? saved.w : 880;
  const targetH = typeof saved?.h === "number" && Number.isFinite(saved.h) ? saved.h : 650;
  const w = Math.min(vw - 24, Math.max(540, targetW));
  const h = Math.min(vh - 28, Math.max(400, targetH));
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
  startupView,
  onChangeStartupView,
  confirmBookDelete,
  onChangeConfirmBookDelete,
  onResetZoom,
  onResetLayout,
  libraryPath,
  stats,
  onSay,
  onChanged,
  onOpenCats,
  onOpenFields,
  onClose
}: Props) {
  const [tab, setTab] = useState<SettingsTab>("general");
  const [rect, setRect] = useState(initialRect);
  const rectRef = useRef(rect);
  rectRef.current = rect;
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
      const w = d.dir === "s" ? d.sw : Math.max(540, Math.min(maxW, Math.round(d.sw + (e.clientX - d.sx))));
      const h = d.dir === "e" ? d.sh : Math.max(380, Math.min(maxH, Math.round(d.sh + (e.clientY - d.sy))));
      setRect((prev) => ({ ...prev, w, h }));
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      saveJson(RECT_KEY, { w: rectRef.current.w, h: rectRef.current.h });
    };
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

  const resetAppearance = () => {
    onChangeTheme("dark");
    onChangeDarkPreset("obsidian");
    onChangeLightPreset("paper");
    onChangeButtonStyle("raised");
    onChangeTagScheme("soft");
    onSay("已恢复默认外观方案");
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
          <span className="dim">修改后即时生效并自动保存 · 拖拽右下角或边缘可调整窗口尺寸</span>
          <span className="spacer" />
          <button type="button" className="xbtn sm" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="设置分类">
            {NAV_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={"settings-nav-item" + (tab === t.id ? " on" : "")}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="settings-pane">
            {tab === "general" ? (
              <>
                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>界面动效</b>
                    <span className="dim">减弱抽屉与标签切换动画可提升低配环境流畅度</span>
                  </div>
                  <div className="seg">
                    <button type="button" className={motionPref === "auto" ? "on" : ""} onClick={() => onChangeMotionPref("auto")}>
                      跟随系统
                    </button>
                    <button type="button" className={motionPref === "0" ? "on" : ""} onClick={() => onChangeMotionPref("0")}>
                      开启全部动效
                    </button>
                    <button type="button" className={motionPref === "1" ? "on" : ""} onClick={() => onChangeMotionPref("1")}>
                      减弱界面动效
                    </button>
                  </div>
                </section>

                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>启动默认页面</b>
                    <span className="dim">每次启动或切换书库后默认打开的视图</span>
                  </div>
                  <div className="seg">
                    <button type="button" className={startupView === "all" ? "on" : ""} onClick={() => onChangeStartupView("all")}>
                      打开「全部」
                    </button>
                    <button type="button" className={startupView === "firstShelf" ? "on" : ""} onClick={() => onChangeStartupView("firstShelf")}>
                      首个书架视图
                    </button>
                    <button type="button" className={startupView === "last" ? "on" : ""} onClick={() => onChangeStartupView("last")}>
                      记住上次位置
                    </button>
                  </div>
                </section>

                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>删除操作确认</b>
                    <span className="dim">删除书目或批量删除前弹窗确认，减少误删风险</span>
                  </div>
                  <div className="seg">
                    <button type="button" className={confirmBookDelete ? "on" : ""} onClick={() => onChangeConfirmBookDelete(true)}>
                      总是确认
                    </button>
                    <button type="button" className={!confirmBookDelete ? "on" : ""} onClick={() => onChangeConfirmBookDelete(false)}>
                      直接删除
                    </button>
                  </div>
                </section>

                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>视图布局复位</b>
                    <span className="dim">清理各页面保存的局部缩放与列宽拖拽记忆</span>
                  </div>
                  <div className="settings-actions">
                    <button type="button" className="mini" onClick={onResetZoom}>
                      重置各视图缩放比例
                    </button>
                    <button type="button" className="mini" onClick={onResetLayout}>
                      重置列宽与侧栏宽度
                    </button>
                  </div>
                </section>
              </>
            ) : tab === "library" ? (
              <SettingsStorageTab
                libraryPath={libraryPath}
                stats={stats}
                onSay={onSay}
                onOpenCats={() => { onClose(); onOpenCats(); }}
                onOpenFields={() => { onClose(); onOpenFields(); }}
              />
            ) : tab === "backup" ? (
              <SettingsBackupTab onSay={onSay} onChanged={onChanged} />
            ) : tab === "about" ? (
              <SettingsAboutTab libraryPath={libraryPath} stats={stats} onSay={onSay} />
            ) : (
              <>
                <section className="settings-sec">
                  <div className="settings-sec-h">
                    <b>主题外观</b>
                    <span className="dim">分别保存深色与浅色所选配色，快捷键 Ctrl+Shift+L 来回切换</span>
                    <span className="spacer" />
                    <button type="button" className="mini xs" onClick={resetAppearance}>
                      恢复默认外观
                    </button>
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
