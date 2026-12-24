import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { loadJson, saveJson } from "../store";
import SettingsStorageTab from "./SettingsStorageTab";
import SettingsBackupTab from "./SettingsBackupTab";
import SettingsAboutTab from "./SettingsAboutTab";
import SettingsBookAiTab from "./SettingsBookAiTab";
import SettingsSkinTab, {
  DEFAULT_RATING_SCHEME,
  RATING_SCHEMES,
  TAG_SCHEMES,
  normalizeRatingScheme,
  type RatingScheme,
  type TagScheme
} from "./SettingsSkinTab";
import type { InstalledSkinPack } from "../../shared/skins";
import type { FieldDef } from "../../shared/types";
import type { ButtonStyle, DarkPreset, LightPreset } from "../themes";
import LegacySyncTools, { type LegacySyncOptions } from "../nas/LegacySyncTools";
import { CatalogAppearanceSettings, defaultCatalogAppearance, type CatalogAppearance } from "./CatalogAppearance";

export { DEFAULT_RATING_SCHEME, RATING_SCHEMES, TAG_SCHEMES, normalizeRatingScheme, type RatingScheme, type TagScheme };
export type StartupViewPref = "home" | "all" | "firstShelf" | "last";
export type SettingsTab = "general" | "library" | "backup" | "skin" | "ai" | "about";

export function normalizeTagScheme(v: string): TagScheme {
  return v === "morandi" || v === "dot" || v === "spine" ? v : "soft";
}

export function normalizeStartupView(v: string): StartupViewPref {
  return v === "home" || v === "firstShelf" || v === "last" ? v : "all";
}

interface Props {
  nas: boolean;
  canManageLibrary: boolean;
  theme: string;
  catalogAppearance: CatalogAppearance;
  onCatalogAppearance: (value: CatalogAppearance) => void;
  onChangeTheme: (t: "dark" | "light") => void;
  darkPreset: DarkPreset;
  onChangeDarkPreset: (p: DarkPreset) => void;
  lightPreset: LightPreset;
  onChangeLightPreset: (p: LightPreset) => void;
  buttonStyle: ButtonStyle;
  onChangeButtonStyle: (b: ButtonStyle) => void;
  tagScheme: TagScheme;
  onChangeTagScheme: (s: TagScheme) => void;
  ratingScheme: RatingScheme;
  onChangeRatingScheme: (s: RatingScheme) => void;
  skinPacks: InstalledSkinPack[];
  skinWarnings: string[];
  skinSafeMode: boolean;
  skinsDir: string;
  onRefreshSkins: () => Promise<unknown>;
  motionPref: "auto" | "1" | "0";
  onChangeMotionPref: (m: "auto" | "1" | "0") => void;
  startupView: StartupViewPref;
  onChangeStartupView: (v: StartupViewPref) => void;
  confirmBookDelete: boolean;
  onChangeConfirmBookDelete: (v: boolean) => void;
  contextFilterFields: FieldDef[];
  tableContextFilter: string;
  onChangeTableContextFilter: (value: string) => void;
  shelfContextFilter: string;
  onChangeShelfContextFilter: (value: string) => void;
  onResetZoom: () => void;
  onResetLayout: () => void;
  libraryPath: string;
  clientVersion?: string;
  serverVersion?: string | null;
  legacySync?: LegacySyncOptions;
  stats: { books: number; covers: number; reviews: number } | null;
  onSay: (msg: string) => void;
  onChanged: () => void;
  onOpenCats: () => void;
  onOpenFields: () => void;
  onClose: () => void;
}

const NAV_TABS: { id: SettingsTab; label: string }[] = [
  { id: "general", label: "常规" },
  { id: "library", label: "书库" },
  { id: "backup", label: "备份与迁移" },
  { id: "skin", label: "皮肤" },
  { id: "ai", label: "AI 书目补全" },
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

export default function SettingsDialog({
  nas,
  canManageLibrary,
  theme,
  catalogAppearance,
  onCatalogAppearance,
  onChangeTheme,
  darkPreset,
  onChangeDarkPreset,
  lightPreset,
  onChangeLightPreset,
  buttonStyle,
  onChangeButtonStyle,
  tagScheme,
  onChangeTagScheme,
  ratingScheme,
  onChangeRatingScheme,
  skinPacks,
  skinWarnings,
  skinSafeMode,
  skinsDir,
  onRefreshSkins,
  motionPref,
  onChangeMotionPref,
  startupView,
  onChangeStartupView,
  confirmBookDelete,
  onChangeConfirmBookDelete,
  contextFilterFields,
  tableContextFilter,
  onChangeTableContextFilter,
  shelfContextFilter,
  onChangeShelfContextFilter,
  onResetZoom,
  onResetLayout,
  libraryPath,
  clientVersion,
  serverVersion,
  legacySync,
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
        if (document.querySelector(".cfm")) return;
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
    onChangeRatingScheme(DEFAULT_RATING_SCHEME);
    onCatalogAppearance(defaultCatalogAppearance());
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
                    <button type="button" className={startupView === "home" ? "on" : ""} onClick={() => onChangeStartupView("home")}>
                      个人阅读首页
                    </button>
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
                  <div className="settings-sec-h"><b>右键筛选</b></div>
                  {[
                    { label: "表格模式", auto: true, value: tableContextFilter, change: onChangeTableContextFilter },
                    { label: "书柜模式", auto: false, value: shelfContextFilter, change: onChangeShelfContextFilter }
                  ].map(({ label, auto, value, change }) => (
                    <label className="settings-row" key={label}>
                      {label}
                      <select className="mini" value={value} onChange={(event) => change(event.target.value)}>
                        {auto ? <option value="auto">自动筛选</option> : null}
                        {contextFilterFields.map(({ key, label: fieldLabel }) => (
                          <option key={key} value={"field:" + key}>默认按{fieldLabel}筛选</option>
                        ))}
                        {value.startsWith("field:") && !contextFilterFields.some(({ key }) => value === "field:" + key) ? (
                          <option value={value} disabled>默认筛选字段不可用</option>
                        ) : null}
                        <option value="off">关闭筛选</option>
                      </select>
                    </label>
                  ))}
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
                nas={nas}
                canManageLibrary={canManageLibrary}
                libraryPath={libraryPath}
                stats={stats}
                onSay={onSay}
                onOpenCats={() => { onClose(); onOpenCats(); }}
                onOpenFields={() => { onClose(); onOpenFields(); }}
              />
            ) : tab === "backup" ? (
              <>
                {canManageLibrary ? <SettingsBackupTab onSay={onSay} onChanged={onChanged} /> : null}
                {legacySync ? <LegacySyncTools {...legacySync} /> : null}
              </>
            ) : tab === "ai" ? (
              <SettingsBookAiTab />
            ) : tab === "about" ? (
              <SettingsAboutTab libraryPath={libraryPath} stats={stats} onSay={onSay}
                clientVersion={clientVersion} serverVersion={serverVersion} />
            ) : (
              <>
              <CatalogAppearanceSettings value={catalogAppearance} onChange={onCatalogAppearance} />
              <SettingsSkinTab
                canManagePacks={canManageLibrary}
                theme={theme}
                onChangeTheme={onChangeTheme}
                darkPreset={darkPreset}
                onChangeDarkPreset={onChangeDarkPreset}
                lightPreset={lightPreset}
                onChangeLightPreset={onChangeLightPreset}
                buttonStyle={buttonStyle}
                onChangeButtonStyle={onChangeButtonStyle}
                tagScheme={tagScheme}
                onChangeTagScheme={onChangeTagScheme}
                ratingScheme={ratingScheme}
                onChangeRatingScheme={onChangeRatingScheme}
                skinPacks={skinPacks}
                skinWarnings={skinWarnings}
                skinSafeMode={skinSafeMode}
                skinsDir={skinsDir}
                onRefreshSkins={onRefreshSkins}
                onResetAppearance={resetAppearance}
                onSay={onSay}
              />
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
