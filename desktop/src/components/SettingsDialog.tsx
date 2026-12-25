import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  SETTINGS_GROUPS,
  SETTINGS_SEARCH_ITEMS,
  SETTINGS_TABS,
  type SettingsSearchItem,
  type SettingsTab
} from "./settingsSearchIndex";
import type { InstalledSkinPack } from "../../shared/skins";
import type { FieldDef } from "../../shared/types";
import type { ButtonStyle, DarkPreset, LightPreset } from "../themes";
import LegacySyncTools, { type LegacySyncOptions } from "../nas/LegacySyncTools";
import { CatalogAppearanceSettings, defaultCatalogAppearance, type CatalogAppearance } from "./CatalogAppearance";

export { DEFAULT_RATING_SCHEME, RATING_SCHEMES, TAG_SCHEMES, normalizeRatingScheme, type RatingScheme, type TagScheme };
export type { SettingsTab };
export type StartupViewPref = "home" | "all" | "firstShelf" | "last";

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

const RECT_KEY = "settingsDialogSize";

function initialRect() {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const saved = loadJson<{ w?: number; h?: number } | null>(RECT_KEY, null);
  const targetW = typeof saved?.w === "number" && Number.isFinite(saved.w) ? saved.w : 920;
  const targetH = typeof saved?.h === "number" && Number.isFinite(saved.h) ? saved.h : 670;
  const w = Math.min(vw - 24, Math.max(580, targetW));
  const h = Math.min(vh - 28, Math.max(420, targetH));
  return {
    x: Math.max(8, Math.round((vw - w) / 2)),
    y: Math.max(8, Math.round((vh - h) / 2)),
    w,
    h
  };
}

function TabIcon({ id }: { id: SettingsTab }) {
  switch (id) {
    case "general":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <line x1="4" y1="7" x2="20" y2="7" />
          <circle cx="9" cy="7" r="2" fill="var(--bg2)" />
          <line x1="4" y1="17" x2="20" y2="17" />
          <circle cx="15" cy="17" r="2" fill="var(--bg2)" />
        </svg>
      );
    case "appearance":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="13.5" cy="6.5" r=".7" fill="currentColor" />
          <circle cx="17.5" cy="10.5" r=".7" fill="currentColor" />
          <circle cx="8.5" cy="7.5" r=".7" fill="currentColor" />
          <circle cx="6.5" cy="12.5" r=".7" fill="currentColor" />
          <path d="M12 2a10 10 0 0 0 0 20 1.8 1.8 0 0 0 1.8-1.8c0-.5-.2-.9-.5-1.2a1.7 1.7 0 0 1 1.3-2.9h2.2A5.2 5.2 0 0 0 22 10.9C22 5.9 17.5 2 12 2Z" />
        </svg>
      );
    case "display":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 10h18M9 10v10" />
        </svg>
      );
    case "storage":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </svg>
      );
    case "backup":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case "ai":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8Z" />
        </svg>
      );
    case "about":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16v-4M12 8h.01" />
        </svg>
      );
  }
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
  const [appearanceSub, setAppearanceSub] = useState<"palette" | "packs">("palette");
  const [search, setSearch] = useState("");
  const [rect, setRect] = useState(initialRect);
  const paneRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef(rect);
  rectRef.current = rect;
  const dragRef = useRef<{ dir: "e" | "s" | "se"; sx: number; sy: number; sw: number; sh: number; x: number; y: number } | null>(null);
  const flashTimer = useRef<number>();

  const showBackupTab = canManageLibrary || Boolean(legacySync);

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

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
      const w = d.dir === "s" ? d.sw : Math.max(580, Math.min(maxW, Math.round(d.sw + (e.clientX - d.sx))));
      const h = d.dir === "e" ? d.sh : Math.max(400, Math.min(maxH, Math.round(d.sh + (e.clientY - d.sy))));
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

  const searchHits = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return SETTINGS_SEARCH_ITEMS.filter((item) => {
      if (item.onlyLocal && nas) return false;
      if (item.onlyNas && !nas) return false;
      if (item.needManage && !canManageLibrary) return false;
      if (item.tab === "backup" && !showBackupTab) return false;
      return (item.title + " " + item.desc + " " + item.keywords).toLowerCase().includes(q);
    });
  }, [search, nas, canManageLibrary, showBackupTab]);

  const jumpToSearchHit = (item: SettingsSearchItem) => {
    setTab(item.tab);
    if (item.tab === "appearance" && item.subTab) setAppearanceSub(item.subTab);
    setSearch("");
    window.clearTimeout(flashTimer.current);
    requestAnimationFrame(() => {
      const target = paneRef.current?.querySelector<HTMLElement>(`[data-row-id="${item.rowId}"]`);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.remove("stg-flash");
      void target.offsetWidth;
      target.classList.add("stg-flash");
      flashTimer.current = window.setTimeout(() => target.classList.remove("stg-flash"), 1200);
    });
  };

  const selectTab = (next: SettingsTab) => {
    setSearch("");
    setTab(next);
    if (paneRef.current) paneRef.current.scrollTop = 0;
  };

  const tabMeta = SETTINGS_TABS[tab];
  const queryActive = search.trim().length > 0;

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
        <div className="cad-h stg-head">
          <div className="stg-head-title">
            <h3>设置</h3>
            <span className={"stg-mode-badge" + (nas ? " is-nas" : "")}>
              {nas ? (canManageLibrary ? "NAS 联机 · 管理员" : "NAS 联机") : "本地书库"}
            </span>
          </div>
          <div className={"stg-search" + (queryActive ? " has-q" : "")}>
            <svg className="stg-search-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="text"
              aria-label="搜索设置项"
              placeholder="搜索设置项（如：豆瓣、封面、备份）"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {queryActive ? (
              <button type="button" className="stg-search-clr" aria-label="清除搜索" onClick={() => setSearch("")}>×</button>
            ) : null}
          </div>
          <button type="button" className="xbtn sm" onClick={onClose} aria-label="关闭">×</button>
        </div>

        <div className="settings-body">
          <nav className="settings-nav" aria-label="设置分类">
            {SETTINGS_GROUPS.map((group) => {
              const items = group.items.filter((id) => id !== "backup" || showBackupTab);
              if (!items.length) return null;
              return (
                <div key={group.id} className="stg-nav-group">
                  <div className="stg-nav-group-label">{group.label}</div>
                  {items.map((id) => {
                    const meta = SETTINGS_TABS[id];
                    const dot = id === "appearance"
                      ? (theme === "light" ? "浅" : "深")
                      : id === "about" && clientVersion
                        ? clientVersion
                        : "";
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-label={meta.title}
                        className={"settings-nav-item" + (!queryActive && tab === id ? " on" : "")}
                        onClick={() => selectTab(id)}
                      >
                        <TabIcon id={id} />
                        <span className="stg-nav-label">{meta.title}</span>
                        {dot ? <span className="stg-nav-dot">{dot}</span> : null}
                      </button>
                    );
                  })}
                </div>
              );
            })}
            <div className="stg-nav-foot">
              <span className="stg-ok-dot" aria-hidden="true" />
              <span>修改即时生效并自动保存</span>
            </div>
          </nav>

          <div className="settings-pane" ref={paneRef}>
            <div className="stg-pane-inner">
              {queryActive ? (
                <>
                  <div className="stg-pane-head">
                    <div>
                      <h2>搜索「{search.trim()}」</h2>
                      <p>跨全部分类匹配到 {searchHits.length} 项设置</p>
                    </div>
                  </div>
                  {searchHits.length ? (
                    <div className="stg-search-results">
                      {searchHits.map((item) => (
                        <button
                          key={`${item.tab}:${item.rowId}`}
                          type="button"
                          className="stg-sr-item"
                          onClick={() => jumpToSearchHit(item)}
                        >
                          <div className="stg-row-info">
                            <div className="stg-row-title">{item.title}</div>
                            <div className="stg-row-desc">{item.desc}</div>
                          </div>
                          <span className="stg-sr-cat">{SETTINGS_TABS[item.tab].title}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="stg-sr-empty">没有找到与「{search.trim()}」相关的设置项</div>
                  )}
                </>
              ) : (
                <>
                  <div className="stg-pane-head">
                    <div>
                      <h2>{tabMeta.title}</h2>
                      <p>{tabMeta.desc}</p>
                    </div>
                    {tab === "appearance" ? (
                      <div className="stg-sub-pills" role="tablist" aria-label="外观子页">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={appearanceSub === "palette"}
                          className={appearanceSub === "palette" ? "on" : ""}
                          onClick={() => setAppearanceSub("palette")}
                        >
                          主题与配色
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={appearanceSub === "packs"}
                          className={appearanceSub === "packs" ? "on" : ""}
                          onClick={() => setAppearanceSub("packs")}
                        >
                          外置皮肤包{skinPacks.length ? ` (${skinPacks.length})` : ""}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {tab === "general" ? (
                    <div className="stg-stack">
                      <div className="stg-group">
                        <div className="stg-group-head">
                          <span>启动与浏览</span>
                        </div>
                        <div className="stg-card">
                          <div className="stg-row" data-row-id="startup">
                            <div className="stg-row-info">
                              <div className="stg-row-title">启动默认页面</div>
                              <div className="stg-row-desc">每次启动或切换书库后默认打开的视图</div>
                            </div>
                            <div className="stg-row-ctrl">
                              <div className="seg">
                                <button type="button" className={startupView === "home" ? "on" : ""} onClick={() => onChangeStartupView("home")}>
                                  阅读首页
                                </button>
                                <button type="button" className={startupView === "all" ? "on" : ""} onClick={() => onChangeStartupView("all")}>
                                  全部书库
                                </button>
                                <button type="button" className={startupView === "firstShelf" ? "on" : ""} onClick={() => onChangeStartupView("firstShelf")}>
                                  首个书架
                                </button>
                                <button type="button" className={startupView === "last" ? "on" : ""} onClick={() => onChangeStartupView("last")}>
                                  上次位置
                                </button>
                              </div>
                            </div>
                          </div>

                          {[
                            {
                              label: "表格模式",
                              desc: "右键点击书库表格单元格时按该列值生成筛选菜单",
                              auto: true,
                              value: tableContextFilter,
                              change: onChangeTableContextFilter
                            },
                            {
                              label: "书柜模式",
                              desc: "右键点击书柜封面卡片时附带指定字段快捷筛选",
                              auto: false,
                              value: shelfContextFilter,
                              change: onChangeShelfContextFilter
                            }
                          ].map(({ label, desc, auto, value, change }, idx) => (
                            <div className="stg-row" key={label} data-row-id={idx === 0 ? "context-filter" : undefined}>
                              <div className="stg-row-info">
                                <div className="stg-row-title">{label} · 右键筛选</div>
                                <div className="stg-row-desc">{desc}</div>
                              </div>
                              <div className="stg-row-ctrl">
                                <select
                                  className="mini stg-select"
                                  aria-label={label + "右键筛选"}
                                  data-context-filter={label}
                                  value={value}
                                  onChange={(event) => change(event.target.value)}
                                >
                                  {auto ? <option value="auto">自动筛选</option> : null}
                                  {contextFilterFields.map(({ key, label: fieldLabel }) => (
                                    <option key={key} value={"field:" + key}>默认按{fieldLabel}筛选</option>
                                  ))}
                                  {value.startsWith("field:") && !contextFilterFields.some(({ key }) => value === "field:" + key) ? (
                                    <option value={value} disabled>默认筛选字段不可用</option>
                                  ) : null}
                                  <option value="off">关闭筛选</option>
                                </select>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="stg-group">
                        <div className="stg-group-head">
                          <span>安全与布局复位</span>
                        </div>
                        <div className="stg-card">
                          <div className="stg-row" data-row-id="confirm-delete">
                            <div className="stg-row-info">
                              <div className="stg-row-title">删除书目前二次确认</div>
                              <div className="stg-row-desc">删除单本或批量移入回收站前弹窗确认，减少误删风险</div>
                            </div>
                            <div className="stg-row-ctrl">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={confirmBookDelete}
                                aria-label="删除操作确认"
                                className={"stg-switch" + (confirmBookDelete ? " on" : "")}
                                onClick={() => onChangeConfirmBookDelete(!confirmBookDelete)}
                              />
                            </div>
                          </div>

                          <div className="stg-row" data-row-id="reset-layout">
                            <div className="stg-row-info">
                              <div className="stg-row-title">视图缩放与列宽记忆</div>
                              <div className="stg-row-desc">清理各页面保存的局部缩放与列宽拖拽记忆，不影响书目数据</div>
                            </div>
                            <div className="stg-row-ctrl">
                              <button type="button" className="mini" onClick={onResetZoom}>
                                重置各视图缩放比例
                              </button>
                              <button type="button" className="mini" onClick={onResetLayout}>
                                重置列宽与侧栏宽度
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : tab === "appearance" ? (
                    <SettingsSkinTab
                      subTab={appearanceSub}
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
                  ) : tab === "display" ? (
                    <CatalogAppearanceSettings
                      value={catalogAppearance}
                      onChange={onCatalogAppearance}
                      motionPref={motionPref}
                      onChangeMotionPref={onChangeMotionPref}
                    />
                  ) : tab === "storage" ? (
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
                    <div className="stg-stack">
                      {canManageLibrary ? <SettingsBackupTab onSay={onSay} onChanged={onChanged} /> : null}
                      {legacySync ? <LegacySyncTools {...legacySync} /> : null}
                    </div>
                  ) : tab === "ai" ? (
                    <SettingsBookAiTab />
                  ) : (
                    <SettingsAboutTab
                      libraryPath={libraryPath}
                      stats={stats}
                      onSay={onSay}
                      clientVersion={clientVersion}
                      serverVersion={serverVersion}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="settings-resize-e" aria-hidden="true" onPointerDown={(e) => beginResize("e", e)} />
        <div className="settings-resize-s" aria-hidden="true" onPointerDown={(e) => beginResize("s", e)} />
        <div className="settings-resize-se" title="拖动调整大小" aria-hidden="true" onPointerDown={(e) => beginResize("se", e)} />
      </div>
    </>,
    document.body
  );
}
