import {
  SKIN_CUSTOM_CSS_ENABLED,
  type InstalledControlPreset,
  type InstalledSkinPack,
  type InstalledThemePreset,
  type SkinControlTokens,
  type SkinThemeTokens
} from "../shared/skins";

const THEME_STYLE_ID = "booklib-ext-theme";
const CONTROLS_STYLE_ID = "booklib-ext-controls";
const RESERVED_CSS_STYLE_ID = "booklib-ext-reserved-css";
const BOOT_THEME_STORAGE_KEY = "booklib.bootTheme";

export interface BootThemeSnapshot {
  theme: "light" | "dark";
  preset: string;
  bg: string;
  bg2: string;
  fg: string;
  line: string;
}

/**
 * 预留扩展槽位接口：当未来开放自由 CSS（theme.css / controls.css）时，
 * 主进程返回校验后的安全样式文本，由这里统一挂入与卸载。
 */
export interface ReservedCustomCssPayload {
  themeCss?: string;
  controlsCss?: string;
}

function ensureStyleTag(id: string, css: string): void {
  if (typeof document === "undefined") return;
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!css) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement("style");
    el.id = id;
    document.head.appendChild(el);
  }
  if (el.textContent !== css) {
    el.textContent = css;
  }
}

function buildThemeTokenLines(t: SkinThemeTokens): string[] {
  const lines = [
    `--bg: ${t.bg};`,
    `--bg2: ${t.bg2};`,
    `--surface-raised: ${t.surfaceRaised};`,
    `--surface-sunken: ${t.surfaceSunken};`,
    `--line: ${t.line};`,
    `--line2: ${t.line2};`,
    `--fg: ${t.fg};`,
    `--fg2: ${t.fg2};`,
    `--acc: ${t.acc};`,
    `--acc2: ${t.acc2};`,
    `--acc-soft: ${t.accSoft};`,
    `--acc-fg: ${t.accFg};`,
    `--ctrl-bg: var(--surface-raised);`,
    `--ctrl-bg-hover: var(--bg3);`,
    `--ctrl-border: var(--line2);`
  ];
  if (t.bg3) lines.push(`--bg3: ${t.bg3};`);
  if (t.bg4) lines.push(`--bg4: ${t.bg4};`);
  if (t.fg3) lines.push(`--fg3: ${t.fg3};`);
  if (t.accGrad) lines.push(`--acc-grad: ${t.accGrad};`);
  if (t.green) lines.push(`--green: ${t.green};`);
  if (t.blue) lines.push(`--blue: ${t.blue};`);
  if (t.red) lines.push(`--red: ${t.red};`);
  if (t.maskBg) lines.push(`--mask-bg: ${t.maskBg};`);
  return lines;
}

export function buildExternalThemeCss(
  packs: InstalledSkinPack[],
  activeDarkId: string,
  activeLightId: string,
  safeMode: boolean
): string {
  if (safeMode || !packs.length) return "";
  const blocks: string[] = [];

  for (const pack of packs) {
    if (pack.darkTheme && pack.darkTheme.id === activeDarkId) {
      const p = pack.darkTheme;
      blocks.push(
        `:root:not([data-theme="light"])[data-dark-preset="${p.id}"] {\n  ${buildThemeTokenLines(p.tokens).join("\n  ")}\n}`
      );
    }
    if (pack.lightTheme && pack.lightTheme.id === activeLightId) {
      const p = pack.lightTheme;
      blocks.push(
        `[data-theme="light"][data-light-preset="${p.id}"] {\n  ${buildThemeTokenLines(p.tokens).join("\n  ")}\n}`
      );
      if (!p.tokens.paperGrain) {
        blocks.push(
          `[data-theme="light"][data-light-preset="${p.id}"] body,\n[data-theme="light"][data-light-preset="${p.id}"] .scroll {\n  background-image: none;\n}`
        );
      }
    }
  }

  return blocks.join("\n\n");
}

function buildControlVarDecls(t: SkinControlTokens): string[] {
  const vars: string[] = [];
  if (t.ctrlR) vars.push(`--ctrl-r: ${t.ctrlR};`);
  if (t.ctrlSegR) vars.push(`--ctrl-seg-r: ${t.ctrlSegR};`);
  if (t.ctrlBg) vars.push(`--ctrl-bg: ${t.ctrlBg};`);
  if (t.ctrlBgHover) vars.push(`--ctrl-bg-hover: ${t.ctrlBgHover};`);
  if (t.ctrlBorder) vars.push(`--ctrl-border: ${t.ctrlBorder};`);
  if (t.ctrlBorderHover) vars.push(`--ctrl-border-hover: ${t.ctrlBorderHover};`);
  if (t.ctrlShadow) vars.push(`--ctrl-shadow: ${t.ctrlShadow};`);
  if (t.ctrlShadowHover) vars.push(`--ctrl-shadow-hover: ${t.ctrlShadowHover};`);
  if (t.ctrlSegShadow) vars.push(`--ctrl-seg-shadow: ${t.ctrlSegShadow};`);
  if (t.ctrlSegThumbShadow) vars.push(`--ctrl-seg-thumb-shadow: ${t.ctrlSegThumbShadow};`);
  return vars;
}

function buildSingleControlCss(c: InstalledControlPreset): string {
  const blocks: string[] = [];
  const rootSel = `:root[data-theme][data-btn-style="${c.id}"]`;
  const previewSel = `.btn-preview[data-btn-preview="${c.id}"]`;
  const scopePrefix = `[data-btn-style="${c.id}"]`;
  const t = c.tokens;

  const varLines = buildControlVarDecls(t);
  if (varLines.length) {
    blocks.push(`${rootSel},\n${previewSel} {\n  ${varLines.join("\n  ")}\n}`);
  }

  const miniPreviewDecls: string[] = [];
  if (t.ctrlBorder) miniPreviewDecls.push(`border-color: var(--ctrl-border);`);
  if (t.ctrlBg) miniPreviewDecls.push(`background: var(--ctrl-bg);`);
  if (t.ctrlShadow) miniPreviewDecls.push(`box-shadow: var(--ctrl-shadow);`);
  if (miniPreviewDecls.length) {
    blocks.push(`${previewSel} .mini:not(.primary) {\n  ${miniPreviewDecls.join("\n  ")}\n}`);
  }

  if (t.ctrlPadX) {
    blocks.push(`${scopePrefix} .mini,\n${previewSel} .mini {\n  padding: 0 ${t.ctrlPadX};\n}`);
    blocks.push(`${scopePrefix} .mini.xs { padding: 0 10px; }`);
    blocks.push(`${scopePrefix} .mini.icon-sq { width: 28px; padding: 0; }`);
  }

  const chipRadius = t.ctrlChipR || t.ctrlR;
  if (chipRadius) {
    blocks.push(`${scopePrefix} .chip,\n${previewSel} .chip {\n  border-radius: ${chipRadius};\n}`);
  }

  const segDecls: string[] = [];
  if (t.ctrlSegBg) segDecls.push(`background: ${t.ctrlSegBg};`);
  if (t.ctrlSegBorder) segDecls.push(`border-color: ${t.ctrlSegBorder};`);
  if (segDecls.length) {
    blocks.push(`${scopePrefix} .seg,\n${previewSel} .seg {\n  ${segDecls.join("\n  ")}\n}`);
  }

  const priDecls: string[] = [];
  if (t.primaryBg) priDecls.push(`background: ${t.primaryBg};`);
  if (t.primaryBorder) priDecls.push(`border-color: ${t.primaryBorder};`);
  if (t.primaryFg) priDecls.push(`color: ${t.primaryFg};`);
  if (t.primaryShadow) priDecls.push(`box-shadow: ${t.primaryShadow};`);
  if (priDecls.length) {
    blocks.push(`${scopePrefix} .mini.primary,\n${previewSel} .mini.primary {\n  ${priDecls.join("\n  ")}\n}`);
  }

  const priHoverDecls: string[] = [];
  if (t.primaryBgHover) priHoverDecls.push(`background: ${t.primaryBgHover};`);
  if (t.primaryBorderHover) priHoverDecls.push(`border-color: ${t.primaryBorderHover};`);
  if (priHoverDecls.length) {
    blocks.push(
      `${scopePrefix} .mini.primary:hover:not(:disabled),\n${previewSel} .mini.primary:hover:not(:disabled) {\n  ${priHoverDecls.join("\n  ")}\n}`
    );
  }

  return blocks.join("\n");
}

export function buildExternalControlsCss(packs: InstalledSkinPack[], safeMode: boolean): string {
  if (safeMode || !packs.length) return "";
  return packs
    .map((p) => p.controls)
    .filter((c): c is InstalledControlPreset => Boolean(c))
    .map(buildSingleControlCss)
    .filter(Boolean)
    .join("\n\n");
}

export function applyReservedCustomCssSlot(payload?: ReservedCustomCssPayload): void {
  if (!SKIN_CUSTOM_CSS_ENABLED || !payload) {
    ensureStyleTag(RESERVED_CSS_STYLE_ID, "");
    return;
  }
  const chunks = [payload.themeCss, payload.controlsCss].filter(Boolean).join("\n");
  ensureStyleTag(RESERVED_CSS_STYLE_ID, chunks);
}

export function syncExternalSkinStyles(params: {
  packs: InstalledSkinPack[];
  activeDarkId: string;
  activeLightId: string;
  safeMode: boolean;
}): void {
  const { packs, activeDarkId, activeLightId, safeMode } = params;
  ensureStyleTag(THEME_STYLE_ID, buildExternalThemeCss(packs, activeDarkId, activeLightId, safeMode));
  ensureStyleTag(CONTROLS_STYLE_ID, buildExternalControlsCss(packs, safeMode));
  applyReservedCustomCssSlot();
}

export function collectExternalPresets(packs: InstalledSkinPack[]): {
  dark: InstalledThemePreset[];
  light: InstalledThemePreset[];
  controls: InstalledControlPreset[];
} {
  const dark: InstalledThemePreset[] = [];
  const light: InstalledThemePreset[] = [];
  const controls: InstalledControlPreset[] = [];
  for (const p of packs) {
    if (p.darkTheme) dark.push(p.darkTheme);
    if (p.lightTheme) light.push(p.lightTheme);
    if (p.controls) controls.push(p.controls);
  }
  return { dark, light, controls };
}

export function persistBootThemeSnapshot(snap: BootThemeSnapshot): void {
  try {
    window.localStorage.setItem(BOOT_THEME_STORAGE_KEY, JSON.stringify(snap));
  } catch {
    /* 忽略隐私/存储受限时的写入失败 */
  }
}
