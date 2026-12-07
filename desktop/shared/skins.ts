export type BuiltInDarkPreset = "obsidian" | "pine" | "indigo" | "moss" | "rosewood" | "warmbrown" | "classicgold";
export type BuiltInLightPreset = "paper" | "ivory";
export type BuiltInButtonStyle = "raised" | "hairline" | "pill" | "ghost";

export type DarkPreset = BuiltInDarkPreset | `ext:${string}:dark` | (string & {});
export type LightPreset = BuiltInLightPreset | `ext:${string}:light` | (string & {});
export type ButtonStyle = BuiltInButtonStyle | `ext:${string}` | (string & {});

export const SKIN_SCHEMA_VERSION = 1;
export const EXT_SKIN_PREFIX = "ext:";
/**
 * 预留开关：首版仅启用声明式 JSON Token（不注入外部任意 CSS 文件），
 * 后续放开自定义 theme.css / controls.css 时只需开启本能力并对接对应读取逻辑。
 */
export const SKIN_CUSTOM_CSS_ENABLED = false;

export interface ThemePresetMeta<T extends string = string> {
  id: T;
  name: string;
  desc: string;
  bg: string;
  bg2: string;
  surfaceRaised: string;
  surfaceSunken: string;
  line: string;
  line2: string;
  fg: string;
  fg2: string;
  acc: string;
  acc2: string;
  accSoft: string;
  accFg: string;
}

export interface SkinThemeTokens {
  bg: string;
  bg2: string;
  surfaceRaised: string;
  surfaceSunken: string;
  line: string;
  line2: string;
  fg: string;
  fg2: string;
  acc: string;
  acc2: string;
  accSoft: string;
  accFg: string;
  bg3?: string;
  bg4?: string;
  fg3?: string;
  accGrad?: string;
  green?: string;
  blue?: string;
  red?: string;
  maskBg?: string;
  paperGrain?: boolean;
}

export interface SkinControlTokens {
  ctrlR?: string;
  ctrlSegR?: string;
  ctrlPadX?: string;
  ctrlChipR?: string;
  ctrlBg?: string;
  ctrlBgHover?: string;
  ctrlBorder?: string;
  ctrlBorderHover?: string;
  ctrlShadow?: string;
  ctrlShadowHover?: string;
  ctrlSegBg?: string;
  ctrlSegBorder?: string;
  ctrlSegShadow?: string;
  ctrlSegThumbShadow?: string;
  primaryBg?: string;
  primaryBgHover?: string;
  primaryBorder?: string;
  primaryBorderHover?: string;
  primaryFg?: string;
  primaryShadow?: string;
}

export interface SkinReservedCssSlot {
  themeDark?: string;
  themeLight?: string;
  controls?: string;
}

export interface SkinThemeVariantManifest {
  name?: string;
  desc?: string;
  tokens?: Partial<SkinThemeTokens>;
  /** 预留接口：后续可放开同目录下自定义 CSS 路径 */
  css?: string;
}

export interface SkinControlManifest {
  name?: string;
  desc?: string;
  tokens?: Partial<SkinControlTokens>;
  /** 预留接口：后续可放开同目录下自定义 CSS 路径 */
  css?: string;
}

export interface SkinManifest {
  schemaVersion: number;
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  minAppVersion?: string;
  provides: {
    theme?: {
      dark?: SkinThemeVariantManifest;
      light?: SkinThemeVariantManifest;
    };
    controls?: SkinControlManifest;
    /** 预留标签配色扩展槽位 */
    tags?: Record<string, unknown>;
  };
}

export interface InstalledThemePreset extends ThemePresetMeta<string> {
  mode: "dark" | "light";
  packId: string;
  packName: string;
  version: string;
  author: string;
  tokens: SkinThemeTokens;
  /** 预留槽位：首版保持未启用 */
  reservedCssPath?: string;
}

export interface InstalledControlPreset {
  id: string;
  packId: string;
  packName: string;
  name: string;
  desc: string;
  version: string;
  author: string;
  tokens: SkinControlTokens;
  /** 预留槽位：首版保持未启用 */
  reservedCssPath?: string;
}

export interface InstalledSkinPack {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  minAppVersion?: string;
  sourceKind: "zip" | "dir";
  installedAt: string;
  darkTheme?: InstalledThemePreset;
  lightTheme?: InstalledThemePreset;
  controls?: InstalledControlPreset;
  reservedCss: SkinReservedCssSlot;
  reservedTagsDeclared?: boolean;
}

export interface SkinListResult {
  packs: InstalledSkinPack[];
  warnings: string[];
  safeMode: boolean;
  dir: string;
}

export interface SkinInstallResult {
  ok: boolean;
  msg?: string;
  canceled?: boolean;
  conflict?: boolean;
  existingName?: string;
  existingVersion?: string;
  incomingName?: string;
  incomingVersion?: string;
  sourcePath?: string;
  pack?: InstalledSkinPack;
}

const BUILTIN_IDS = new Set([
  "obsidian", "pine", "indigo", "moss", "rosewood", "warmbrown", "classicgold",
  "paper", "ivory",
  "raised", "hairline", "pill", "ghost",
  "soft", "morandi", "dot", "spine"
]);

export function isValidSkinPackId(id: string): boolean {
  if (typeof id !== "string") return false;
  if (!/^[a-z0-9][a-z0-9._-]{0,47}$/i.test(id)) return false;
  if (id.endsWith(".") || id.includes("..")) return false;
  if (BUILTIN_IDS.has(id.toLowerCase())) return false;
  return true;
}

export function makeExtThemeId(packId: string, mode: "dark" | "light"): `ext:${string}:${"dark" | "light"}` {
  return `ext:${packId}:${mode}`;
}

export function makeExtControlId(packId: string): `ext:${string}` {
  return `ext:${packId}`;
}

export function isExtSkinId(id: string): boolean {
  return typeof id === "string" && id.startsWith(EXT_SKIN_PREFIX);
}

export function parseExtSkinId(id: string): { kind: "theme" | "controls"; packId: string; mode?: "dark" | "light" } | null {
  if (!isExtSkinId(id)) return null;
  const rest = id.slice(EXT_SKIN_PREFIX.length);
  const idx = rest.lastIndexOf(":");
  if (idx === -1) {
    return isValidSkinPackId(rest) ? { kind: "controls", packId: rest } : null;
  }
  const packId = rest.slice(0, idx);
  const mode = rest.slice(idx + 1);
  if (!isValidSkinPackId(packId)) return null;
  if (mode === "dark" || mode === "light") {
    return { kind: "theme", packId, mode };
  }
  return null;
}

/** 将 #rgb 扩成标准 #rrggbb；非法十六进制返回 null */
export function normalizeHex6(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const m3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (m3) {
    const [a, b, c] = m3[1];
    return `#${a}${a}${b}${b}${c}${c}`.toLowerCase();
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  return null;
}

const UNSAFE_CSS_RE = /[;{}\n\r<>\\]|\/\*|\*\/|@import|url\s*\(|expression\s*\(|javascript:|data:/i;

export function sanitizeCssValue(raw: unknown, kind: "color" | "length" | "shadow" | "paint" = "color"): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (!v || v.length > 240) return null;
  if (/[\x00-\x1f\x7f]/.test(v)) return null;
  if (UNSAFE_CSS_RE.test(v)) return null;

  if (kind === "length") {
    return /^\d+(?:\.\d+)?(?:px|rem|em)$/.test(v) ? v : null;
  }
  if (kind === "color") {
    if (v === "transparent" || /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
    if (/^(?:rgb|rgba|hsl|hsla|color-mix|var)\([^()]*(?:\([^()]*\)[^()]*)*\)$/i.test(v)) return v;
    return null;
  }
  if (kind === "paint") {
    if (v === "transparent" || v === "none") return v;
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
    if (/^(?:rgb|rgba|hsl|hsla|color-mix|linear-gradient|var)\([^()]*(?:\([^()]*\)[^()]*)*\)$/i.test(v)) return v;
    return null;
  }
  // shadow
  if (v === "none") return v;
  if (/^[0-9a-zA-Z.,#%()\s_-]+$/.test(v)) return v;
  return null;
}

function sanitizeOptionalRelCssPath(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().replace(/\\/g, "/");
  if (!s || s.startsWith("/") || s.includes("..") || /^[a-z]:/i.test(s)) return undefined;
  if (!/\.css$/i.test(s)) return undefined;
  return s;
}

function resolveThemeVariant(
  packId: string,
  packName: string,
  version: string,
  author: string,
  packDesc: string,
  mode: "dark" | "light",
  spec: SkinThemeVariantManifest
): { preset?: InstalledThemePreset; error?: string; reservedCss?: string } {
  if (!spec || typeof spec !== "object") {
    return { error: `${mode} 主题配置无效` };
  }
  const rawTokens = spec.tokens;
  if (!rawTokens || typeof rawTokens !== "object") {
    return { error: `${mode} 主题缺少 tokens 字段` };
  }
  const bg = normalizeHex6(rawTokens.bg);
  const bg2 = normalizeHex6(rawTokens.bg2);
  const fg = normalizeHex6(rawTokens.fg);
  const acc = sanitizeCssValue(rawTokens.acc, "color");
  if (!bg || !bg2 || !fg || !acc) {
    return {
      error: `${mode} 主题必须提供有效的 bg、bg2、fg（#rrggbb 十六进制颜色）与 acc 强调色`
    };
  }

  const pickColor = (v: unknown, fallback: string) => sanitizeCssValue(v, "color") || fallback;
  const pickPaint = (v: unknown, fallback: string) => sanitizeCssValue(v, "paint") || fallback;
  const isLight = mode === "light";

  const surfaceRaised = pickColor(
    rawTokens.surfaceRaised,
    isLight ? `color-mix(in srgb, #ffffff 35%, ${bg})` : `color-mix(in srgb, #ffffff 4%, ${bg2})`
  );
  const surfaceSunken = pickColor(
    rawTokens.surfaceSunken,
    isLight ? `color-mix(in srgb, ${fg} 6%, ${bg})` : `color-mix(in srgb, #000000 28%, ${bg})`
  );
  const line = pickColor(rawTokens.line, `color-mix(in srgb, ${fg} 14%, ${bg2})`);
  const line2 = pickColor(rawTokens.line2, `color-mix(in srgb, ${fg} 24%, ${bg2})`);
  const fg2 = pickColor(rawTokens.fg2, `color-mix(in srgb, ${fg} 68%, ${bg})`);
  const acc2 = pickColor(rawTokens.acc2, `color-mix(in srgb, ${acc} 82%, ${fg})`);
  const accSoft = pickColor(rawTokens.accSoft, `color-mix(in srgb, ${acc} 15%, transparent)`);
  const accFg = pickColor(rawTokens.accFg, isLight ? "#fdfaf5" : "#ffffff");

  const tokens: SkinThemeTokens = {
    bg,
    bg2,
    surfaceRaised,
    surfaceSunken,
    line,
    line2,
    fg,
    fg2,
    acc,
    acc2,
    accSoft,
    accFg,
    bg3: pickColor(rawTokens.bg3, `color-mix(in srgb, ${fg} 5%, ${bg2})`),
    bg4: pickColor(rawTokens.bg4, `color-mix(in srgb, ${fg} 10%, ${bg2})`),
    fg3: pickColor(rawTokens.fg3, `color-mix(in srgb, ${fg} 45%, ${bg})`),
    accGrad: pickPaint(rawTokens.accGrad, `linear-gradient(135deg, ${acc}, ${acc2})`),
    ...(sanitizeCssValue(rawTokens.green, "color") ? { green: sanitizeCssValue(rawTokens.green, "color")! } : {}),
    ...(sanitizeCssValue(rawTokens.blue, "color") ? { blue: sanitizeCssValue(rawTokens.blue, "color")! } : {}),
    ...(sanitizeCssValue(rawTokens.red, "color") ? { red: sanitizeCssValue(rawTokens.red, "color")! } : {}),
    ...(sanitizeCssValue(rawTokens.maskBg, "color") ? { maskBg: sanitizeCssValue(rawTokens.maskBg, "color")! } : {}),
    ...(typeof rawTokens.paperGrain === "boolean" ? { paperGrain: rawTokens.paperGrain } : {})
  };

  const name = (typeof spec.name === "string" && spec.name.trim()) || packName;
  const desc = (typeof spec.desc === "string" && spec.desc.trim()) || packDesc || "外置安装主题";
  const reservedCssPath = sanitizeOptionalRelCssPath(spec.css);

  return {
    preset: {
      id: makeExtThemeId(packId, mode),
      mode,
      packId,
      packName,
      version,
      author,
      name: name.slice(0, 32),
      desc: desc.slice(0, 80),
      bg: tokens.bg,
      bg2: tokens.bg2,
      surfaceRaised: tokens.surfaceRaised,
      surfaceSunken: tokens.surfaceSunken,
      line: tokens.line,
      line2: tokens.line2,
      fg: tokens.fg,
      fg2: tokens.fg2,
      acc: tokens.acc,
      acc2: tokens.acc2,
      accSoft: tokens.accSoft,
      accFg: tokens.accFg,
      tokens,
      ...(reservedCssPath ? { reservedCssPath } : {})
    },
    ...(reservedCssPath ? { reservedCss: reservedCssPath } : {})
  };
}

function resolveControlsSpec(
  packId: string,
  packName: string,
  version: string,
  author: string,
  packDesc: string,
  spec: SkinControlManifest
): { preset?: InstalledControlPreset; error?: string; reservedCss?: string } {
  if (!spec || typeof spec !== "object") {
    return { error: "controls 配置无效" };
  }
  const raw = spec.tokens;
  if (!raw || typeof raw !== "object") {
    return { error: "controls 缺少 tokens 字段" };
  }
  const tokens: SkinControlTokens = {};
  const mapLength = (key: "ctrlR" | "ctrlSegR" | "ctrlPadX" | "ctrlChipR") => {
    const v = sanitizeCssValue(raw[key], "length");
    if (v) tokens[key] = v;
  };
  const mapColor = (key: "ctrlBg" | "ctrlBgHover" | "ctrlBorder" | "ctrlBorderHover" | "ctrlSegBg" | "ctrlSegBorder" | "primaryFg") => {
    const v = sanitizeCssValue(raw[key], "color");
    if (v) tokens[key] = v;
  };
  const mapPaint = (key: "primaryBg" | "primaryBgHover" | "primaryBorder" | "primaryBorderHover") => {
    const v = sanitizeCssValue(raw[key], "paint");
    if (v) tokens[key] = v;
  };
  const mapShadow = (key: "ctrlShadow" | "ctrlShadowHover" | "ctrlSegShadow" | "ctrlSegThumbShadow" | "primaryShadow") => {
    const v = sanitizeCssValue(raw[key], "shadow");
    if (v) tokens[key] = v;
  };

  mapLength("ctrlR");
  mapLength("ctrlSegR");
  mapLength("ctrlPadX");
  mapLength("ctrlChipR");
  mapColor("ctrlBg");
  mapColor("ctrlBgHover");
  mapColor("ctrlBorder");
  mapColor("ctrlBorderHover");
  mapColor("ctrlSegBg");
  mapColor("ctrlSegBorder");
  mapColor("primaryFg");
  mapPaint("primaryBg");
  mapPaint("primaryBgHover");
  mapPaint("primaryBorder");
  mapPaint("primaryBorderHover");
  mapShadow("ctrlShadow");
  mapShadow("ctrlShadowHover");
  mapShadow("ctrlSegShadow");
  mapShadow("ctrlSegThumbShadow");
  mapShadow("primaryShadow");

  if (Object.keys(tokens).length === 0) {
    return { error: "controls.tokens 未包含任何有效控件样式参数" };
  }

  const name = (typeof spec.name === "string" && spec.name.trim()) || packName;
  const desc = (typeof spec.desc === "string" && spec.desc.trim()) || packDesc || "外置控件样式";
  const reservedCssPath = sanitizeOptionalRelCssPath(spec.css);

  return {
    preset: {
      id: makeExtControlId(packId),
      packId,
      packName,
      version,
      author,
      name: name.slice(0, 32),
      desc: desc.slice(0, 80),
      tokens,
      ...(reservedCssPath ? { reservedCssPath } : {})
    },
    ...(reservedCssPath ? { reservedCss: reservedCssPath } : {})
  };
}

export function parseSkinManifest(
  rawText: string,
  meta: { sourceKind: "zip" | "dir"; installedAt?: string }
): { ok: true; pack: InstalledSkinPack } | { ok: false; msg: string } {
  let raw: Partial<SkinManifest>;
  try {
    raw = JSON.parse(rawText) as Partial<SkinManifest>;
  } catch {
    return { ok: false, msg: "manifest.json 不是有效的 JSON" };
  }
  if (!raw || typeof raw !== "object") {
    return { ok: false, msg: "manifest.json 根节点必须为对象" };
  }
  if (raw.schemaVersion !== SKIN_SCHEMA_VERSION) {
    return { ok: false, msg: `不支持的清单版本 schemaVersion=${String(raw.schemaVersion)}（当前需要 ${SKIN_SCHEMA_VERSION}）` };
  }
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!isValidSkinPackId(id)) {
    return { ok: false, msg: "清单 id 不合法（仅支持 1~48 位字母、数字、点、下划线或连字符，且不能与内置名称冲突）" };
  }
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) {
    return { ok: false, msg: "清单缺少皮肤包名称 name" };
  }
  const version = typeof raw.version === "string" && raw.version.trim() ? raw.version.trim().slice(0, 24) : "1.0.0";
  const author = typeof raw.author === "string" && raw.author.trim() ? raw.author.trim().slice(0, 40) : "未知作者";
  const description = typeof raw.description === "string" ? raw.description.trim().slice(0, 120) : "";
  const minAppVersion = typeof raw.minAppVersion === "string" && raw.minAppVersion.trim() ? raw.minAppVersion.trim().slice(0, 24) : undefined;

  const provides = raw.provides;
  if (!provides || typeof provides !== "object") {
    return { ok: false, msg: "清单缺少 provides 配置段" };
  }

  let darkTheme: InstalledThemePreset | undefined;
  let lightTheme: InstalledThemePreset | undefined;
  let controls: InstalledControlPreset | undefined;
  const reservedCss: SkinReservedCssSlot = {};

  if (provides.theme) {
    if (typeof provides.theme !== "object") {
      return { ok: false, msg: "provides.theme 必须为对象" };
    }
    if (provides.theme.dark) {
      const r = resolveThemeVariant(id, name, version, author, description, "dark", provides.theme.dark);
      if (r.error) return { ok: false, msg: r.error };
      darkTheme = r.preset;
      if (r.reservedCss) reservedCss.themeDark = r.reservedCss;
    }
    if (provides.theme.light) {
      const r = resolveThemeVariant(id, name, version, author, description, "light", provides.theme.light);
      if (r.error) return { ok: false, msg: r.error };
      lightTheme = r.preset;
      if (r.reservedCss) reservedCss.themeLight = r.reservedCss;
    }
  }

  if (provides.controls) {
    const r = resolveControlsSpec(id, name, version, author, description, provides.controls);
    if (r.error) return { ok: false, msg: r.error };
    controls = r.preset;
    if (r.reservedCss) reservedCss.controls = r.reservedCss;
  }

  if (!darkTheme && !lightTheme && !controls) {
    return { ok: false, msg: "皮肤包至少需要提供 provides.theme（dark / light）或 provides.controls 之一" };
  }

  return {
    ok: true,
    pack: {
      id,
      name: name.slice(0, 40),
      version,
      author,
      description,
      ...(minAppVersion ? { minAppVersion } : {}),
      sourceKind: meta.sourceKind,
      installedAt: meta.installedAt || new Date().toISOString(),
      ...(darkTheme ? { darkTheme } : {}),
      ...(lightTheme ? { lightTheme } : {}),
      ...(controls ? { controls } : {}),
      reservedCss,
      ...(provides.tags && typeof provides.tags === "object" ? { reservedTagsDeclared: true } : {})
    }
  };
}
