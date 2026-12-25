import { useState, type CSSProperties, type DragEvent } from "react";
import { createPortal } from "react-dom";
import api from "../api";
import Confirm from "./Confirm";
import { categoryTagStyle } from "./CategoryTagDialog";
import { stateTagStyle } from "./stateColors";
import { collectExternalPresets } from "../skinRuntime";
import type { InstalledSkinPack, SkinInstallResult, ThemePresetMeta } from "../../shared/skins";
import {
  BUTTON_STYLES,
  DARK_PRESETS,
  LIGHT_PRESETS,
  type ButtonStyle,
  type DarkPreset,
  type LightPreset
} from "../themes";

import DetailRatingRing from "./DetailRatingRing";
import {
  DEFAULT_RATING_SCHEME,
  RATING_SCHEMES,
  RATING_TIERS,
  normalizeRatingScheme,
  type RatingScheme
} from "./ratingTiers";

export type TagScheme = "soft" | "morandi" | "dot" | "spine";
export { DEFAULT_RATING_SCHEME, RATING_SCHEMES, normalizeRatingScheme, type RatingScheme };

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

const PREVIEW_CATEGORIES: { name: string; color?: string }[] = [
  { name: "推理", color: "#4e8a52" },
  { name: "悬疑", color: "#3c79a8" },
  { name: "社会派", color: "#b6533e" },
  { name: "日常" }
];

const PREVIEW_STATES = ["实体", "私印", "电子书", "预定中"];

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

function packKindLabel(pack: InstalledSkinPack): string {
  const hasTheme = Boolean(pack.darkTheme || pack.lightTheme);
  const hasCtrl = Boolean(pack.controls);
  if (hasTheme && hasCtrl) return "主题 + 控件";
  if (hasTheme) {
    if (pack.darkTheme && pack.lightTheme) return "深浅主题";
    return pack.darkTheme ? "深色主题" : "浅色主题";
  }
  return "控件样式";
}

interface Props {
  subTab: "palette" | "packs";
  canManagePacks: boolean;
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
  ratingScheme: RatingScheme;
  onChangeRatingScheme: (s: RatingScheme) => void;
  skinPacks: InstalledSkinPack[];
  skinWarnings: string[];
  skinSafeMode: boolean;
  skinsDir: string;
  onRefreshSkins: () => Promise<unknown>;
  onResetAppearance: () => void;
  onSay: (msg: string) => void;
}

export default function SettingsSkinTab({
  subTab,
  canManagePacks,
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
  ratingScheme,
  onChangeRatingScheme,
  skinPacks,
  skinWarnings,
  skinSafeMode,
  skinsDir,
  onRefreshSkins,
  onResetAppearance,
  onSay
}: Props) {
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uninstallAsk, setUninstallAsk] = useState<InstalledSkinPack | null>(null);

  const ext = collectExternalPresets(skinPacks);
  const darkOptions: { meta: ThemePresetMeta<string>; pack?: InstalledSkinPack }[] = [
    ...DARK_PRESETS.map((meta) => ({ meta })),
    ...ext.dark.map((meta) => ({
      meta,
      pack: skinPacks.find((p) => p.id === meta.packId)
    }))
  ];
  const lightOptions: { meta: ThemePresetMeta<string>; pack?: InstalledSkinPack }[] = [
    ...LIGHT_PRESETS.map((meta) => ({ meta })),
    ...ext.light.map((meta) => ({
      meta,
      pack: skinPacks.find((p) => p.id === meta.packId)
    }))
  ];
  const controlOptions: { id: ButtonStyle; name: string; desc: string; pack?: InstalledSkinPack }[] = [
    ...BUTTON_STYLES.map((b) => ({ id: b.id, name: b.name, desc: b.desc })),
    ...ext.controls.map((c) => ({
      id: c.id,
      name: c.name,
      desc: c.desc,
      pack: skinPacks.find((p) => p.id === c.packId)
    }))
  ];

  const handleInstallResult = async (res: SkinInstallResult) => {
    if (res.canceled) return;
    if (!res.ok || !res.pack) {
      onSay(res.msg || "安装皮肤包失败");
      return;
    }
    await onRefreshSkins();
    onSay(`已安装「${res.pack.name}」（${packKindLabel(res.pack)}）`);
  };

  const installZip = async () => {
    setBusy(true);
    try {
      const res = await api.installSkinZip();
      await handleInstallResult(res);
    } finally {
      setBusy(false);
    }
  };

  const installDir = async () => {
    setBusy(true);
    try {
      const res = await api.installSkinDir();
      await handleInstallResult(res);
    } finally {
      setBusy(false);
    }
  };

  const exportTemplate = async () => {
    setBusy(true);
    try {
      const res = await api.exportSkinTemplate();
      if (res.canceled) return;
      if (res.ok && res.dir) onSay("已导出皮肤模板并打开目录");
      else onSay(res.msg || "导出模板失败");
    } finally {
      setBusy(false);
    }
  };

  const onDropSkin = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const p = api.pathForFile(files[0]);
    if (!p) {
      onSay("未能读取拖入文件路径，请改用上方安装按钮选择");
      return;
    }
    setBusy(true);
    try {
      const res = await api.installSkinPath(p);
      await handleInstallResult(res);
    } finally {
      setBusy(false);
    }
  };

  const applyPackAll = (pack: InstalledSkinPack) => {
    if (skinSafeMode) {
      onSay("安全外观模式下已暂停启用外置皮肤包");
      return;
    }
    if (pack.darkTheme) onChangeDarkPreset(pack.darkTheme.id);
    if (pack.lightTheme) onChangeLightPreset(pack.lightTheme.id);
    if (pack.darkTheme && !pack.lightTheme && theme !== "dark") onChangeTheme("dark");
    else if (pack.lightTheme && !pack.darkTheme && theme !== "light") onChangeTheme("light");
    if (pack.controls) onChangeButtonStyle(pack.controls.id);
    onSay(`已启用「${pack.name}」`);
  };

  const isPackFullyActive = (pack: InstalledSkinPack) => {
    if (skinSafeMode) return false;
    const themeMatch = pack.darkTheme || pack.lightTheme
      ? (theme === "dark" && pack.darkTheme?.id === darkPreset)
        || (theme === "light" && pack.lightTheme?.id === lightPreset)
      : true;
    const ctrlMatch = pack.controls ? buttonStyle === pack.controls.id : true;
    return themeMatch && ctrlMatch;
  };

  const confirmUninstall = async () => {
    const target = uninstallAsk;
    if (!target) return;
    setUninstallAsk(null);
    setBusy(true);
    try {
      const res = await api.uninstallSkin(target.id);
      if (!res.ok) {
        onSay(res.msg || "卸载皮肤包失败");
        return;
      }
      if (target.darkTheme && darkPreset === target.darkTheme.id) onChangeDarkPreset("obsidian");
      if (target.lightTheme && lightPreset === target.lightTheme.id) onChangeLightPreset("paper");
      if (target.controls && buttonStyle === target.controls.id) onChangeButtonStyle("raised");
      await onRefreshSkins();
      onSay(`已卸载「${target.name}」`);
    } finally {
      setBusy(false);
    }
  };

  const activePaletteOptions = theme === "dark" ? darkOptions : lightOptions;
  const activePresetId = theme === "dark" ? darkPreset : lightPreset;
  const selectPreset = (id: string) => {
    if (theme === "dark") onChangeDarkPreset(id as DarkPreset);
    else onChangeLightPreset(id as LightPreset);
  };

  return (
    <div className="stg-stack">
      {subTab === "packs" ? (
        <>
          <div className="stg-group" data-row-id="skin-packs">
            <div className="stg-group-head">
              <span>导入与开发</span>
              <button type="button" className="mini xs stg-ghost-btn" onClick={onResetAppearance}>
                恢复默认外观
              </button>
            </div>
            <div className="stg-card stg-card-pad">
              <div className="settings-actions">
                {canManagePacks ? (
                  <>
                    <button type="button" className="mini primary" disabled={busy} onClick={() => void installZip()}>
                      安装皮肤包 (.zip)…
                    </button>
                    <button type="button" className="mini" disabled={busy} onClick={() => void installDir()}>
                      导入文件夹…
                    </button>
                  </>
                ) : null}
                <button type="button" className="mini" disabled={busy} onClick={() => void exportTemplate()}>
                  导出模板…
                </button>
                {canManagePacks ? (
                  <button type="button" className="mini" disabled={busy} onClick={() => void api.openSkinsDir()}>
                    打开皮肤目录
                  </button>
                ) : null}
              </div>

              {canManagePacks ? (
                <div
                  className={"skin-dropzone" + (dragOver ? " over" : "")}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!dragOver) setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => void onDropSkin(e)}
                >
                  <span>将 .zip 皮肤包或未压缩皮肤文件夹直接拖到此处即可安装</span>
                  {skinsDir ? <span className="dim">目录：{skinsDir}</span> : null}
                </div>
              ) : null}

              {skinSafeMode ? (
                <div className="settings-warn">
                  已通过 <code>--safe-skin</code> 安全外观模式启动：当前跳过加载外置外观包，可在此卸载异常包或恢复默认设置。
                </div>
              ) : null}

              {skinWarnings.length > 0 ? (
                <div className="settings-warn">
                  {skinWarnings.map((w, i) => (
                    <div key={i}>{w}</div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="stg-group">
            <div className="stg-group-head">
              <span>已安装外观包（{skinPacks.length}）</span>
              <span className="dim">组合包可一键整套启用，也可在「主题与配色」中自由混搭</span>
            </div>
            <div className="stg-card">
              {skinPacks.length > 0 ? (
                skinPacks.map((pack) => {
                  const activeAll = isPackFullyActive(pack);
                  const hasReservedCss = Boolean(pack.reservedCss.themeDark || pack.reservedCss.themeLight || pack.reservedCss.controls);
                  return (
                    <div key={pack.id} className={"stg-list-row" + (activeAll ? " on" : "")}>
                      <div className="settings-list-main">
                        <div className="settings-list-title">
                          <b>{pack.name}</b>
                          <span className="skin-badge">{packKindLabel(pack)}</span>
                          <span className="skin-badge ext">{pack.sourceKind === "zip" ? "ZIP" : "文件夹"}</span>
                          {activeAll ? <span className="skin-badge">使用中</span> : null}
                        </div>
                        <div className="settings-list-sub">
                          v{pack.version} · {pack.author}
                          {pack.description ? ` · ${pack.description}` : ""}
                          {hasReservedCss ? " · 含预留 css 字段（当前仅应用 JSON Token）" : ""}
                        </div>
                      </div>
                      <div className="settings-list-ops">
                        <button
                          type="button"
                          className="mini xs"
                          disabled={busy || skinSafeMode}
                          onClick={() => applyPackAll(pack)}
                        >
                          {pack.darkTheme || pack.lightTheme ? (pack.controls ? "整套启用" : "启用主题") : "启用控件"}
                        </button>
                        {canManagePacks ? (
                          <button
                            type="button"
                            className="mini xs danger"
                            disabled={busy}
                            onClick={() => setUninstallAsk(pack)}
                          >
                            卸载
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="stg-empty-row">暂未安装外置外观包，可直接拖入 .zip 包或文件夹安装。</div>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="stg-group">
            <div className="stg-group-head">
              <span>主题与色板</span>
              <button type="button" className="mini xs stg-ghost-btn" onClick={onResetAppearance}>
                恢复默认外观
              </button>
            </div>
            <div className="stg-card">
              <div className="stg-row" data-row-id="theme-mode">
                <div className="stg-row-info">
                  <div className="stg-row-title">外观模式</div>
                  <div className="stg-row-desc">深浅色各自独立保存所选配色，快捷键 Ctrl+Shift+L 随时切换</div>
                </div>
                <div className="stg-row-ctrl">
                  <div className="seg">
                    <button type="button" className={theme === "dark" ? "on" : ""} onClick={() => onChangeTheme("dark")}>
                      深色模式
                    </button>
                    <button type="button" className={theme === "light" ? "on" : ""} onClick={() => onChangeTheme("light")}>
                      浅色模式
                    </button>
                  </div>
                </div>
              </div>

              <div className="stg-row is-col">
                <div className="stg-row-info">
                  <div className="stg-row-title">{theme === "dark" ? "深色配色" : "浅色配色"}</div>
                </div>
                <div className="theme-grid" role="radiogroup" aria-label={theme === "dark" ? "深色配色" : "浅色配色"}>
                  {activePaletteOptions.map(({ meta: p, pack }) => {
                    const active = activePresetId === p.id;
                    return (
                      <div
                        key={p.id}
                        role="radio"
                        tabIndex={0}
                        aria-checked={active}
                        data-dark-option={theme === "dark" ? p.id : undefined}
                        data-light-option={theme === "light" ? p.id : undefined}
                        className={"skin-card" + (active ? " on" : "")}
                        onClick={() => selectPreset(p.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            selectPreset(p.id);
                          }
                        }}
                      >
                        <div className="skin-card-head">
                          <b>{p.name}</b>
                          <span className="skin-card-badges">
                            {pack ? <span className="skin-badge ext">外置</span> : null}
                            {active ? <span className="skin-badge">使用中</span> : null}
                            {pack && canManagePacks ? (
                              <button
                                type="button"
                                className="skin-card-del"
                                title={`卸载 ${pack.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setUninstallAsk(pack);
                                }}
                              >
                                卸载
                              </button>
                            ) : null}
                          </span>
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
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="stg-row is-col" data-row-id="button-style">
                <div className="stg-row-info">
                  <div className="stg-row-title">按钮样式</div>
                  <div className="stg-row-desc">同步当前主题配色，作用于顶栏、工具栏与弹窗按钮</div>
                </div>
                <div className="skin-grid" role="radiogroup" aria-label="按钮样式">
                  {controlOptions.map((b) => {
                    const active = buttonStyle === b.id;
                    return (
                      <div
                        key={b.id}
                        role="radio"
                        tabIndex={0}
                        aria-checked={active}
                        data-btn-option={b.id}
                        className={"skin-card" + (active ? " on" : "")}
                        onClick={() => onChangeButtonStyle(b.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onChangeButtonStyle(b.id);
                          }
                        }}
                      >
                        <div className="skin-card-head">
                          <b>{b.name}</b>
                          <span className="skin-card-badges">
                            {b.pack ? <span className="skin-badge ext">外置</span> : null}
                            {active ? <span className="skin-badge">使用中</span> : null}
                            {b.pack && canManagePacks ? (
                              <button
                                type="button"
                                className="skin-card-del"
                                title={`卸载 ${b.pack.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setUninstallAsk(b.pack!);
                                }}
                              >
                                卸载
                              </button>
                            ) : null}
                          </span>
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
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className="stg-group">
            <div className="stg-group-head">
              <span>标签与评分配色</span>
            </div>
            <div className="stg-card">
              <div className="stg-row is-col" data-row-id="tag-scheme">
                <div className="stg-row-info">
                  <div className="stg-row-title">分类与拥有配色</div>
                  <div className="stg-row-desc">作用于左栏、表格、详情页与分类管理</div>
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
              </div>

              <div className="stg-row is-col" data-row-id="rating-scheme">
                <div className="stg-row-info">
                  <div className="stg-row-title">评分配色</div>
                  <div className="stg-row-desc">作用于详情栏圆环表盘与书评库四档标签（烂作 / 良作 / 佳作 / 神作）</div>
                </div>
                <div className="skin-grid" role="radiogroup" aria-label="评分配色">
                  {RATING_SCHEMES.map((s) => {
                    const active = ratingScheme === s.id;
                    const palette = theme === "light" ? s.light : s.dark;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        data-rating-option={s.id}
                        className={"skin-card" + (active ? " on" : "")}
                        onClick={() => onChangeRatingScheme(s.id)}
                      >
                        <div className="skin-card-head">
                          <b>{s.name}{s.isDefault ? "（默认）" : ""}</b>
                          {active ? <span className="skin-badge">使用中</span> : null}
                        </div>
                        <div className="skin-card-desc">{s.desc}</div>
                        <div className="skin-preview rating-scheme-preview">
                          {RATING_TIERS.map((tier) => (
                            <DetailRatingRing
                              key={tier.key}
                              rating={tier.sample}
                              size="sm"
                              colorOverride={palette[tier.key]}
                              labelOverride={tier.label}
                            />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      {uninstallAsk
        ? createPortal(
            <div className="skin-cfm-portal">
              <Confirm
                text={`卸载皮肤包「${uninstallAsk.name}」？若当前正在使用其中的主题或控件样式，将自动切回内置默认。`}
                okText="卸载"
                onOk={() => void confirmUninstall()}
                onCancel={() => setUninstallAsk(null)}
              />
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
