import {
  parseExtSkinId,
  type BuiltInButtonStyle,
  type BuiltInDarkPreset,
  type BuiltInLightPreset,
  type ButtonStyle,
  type DarkPreset,
  type LightPreset,
  type ThemePresetMeta
} from "../shared/skins";

export type { BuiltInButtonStyle, BuiltInDarkPreset, BuiltInLightPreset, ButtonStyle, DarkPreset, LightPreset, ThemePresetMeta };

export const DARK_PRESETS: ThemePresetMeta<BuiltInDarkPreset>[] = [
  {
    id: "obsidian",
    name: "曜石纯黑",
    desc: "中性石墨灰底，封面色彩还原更准",
    bg: "#141416",
    bg2: "#1b1b1e",
    surfaceRaised: "#202024",
    surfaceSunken: "#0f0f11",
    line: "#2d2d32",
    line2: "#414148",
    fg: "#f0f0f2",
    fg2: "#a3a3ad",
    acc: "#d8624d",
    acc2: "#eb7e6a",
    accSoft: "rgba(216, 98, 77, 0.16)",
    accFg: "#fff9f7"
  },
  {
    id: "pine",
    name: "松烟墨韵",
    desc: "暖调炭墨底配象牙白字与朱砂红",
    bg: "#161615",
    bg2: "#1d1c1b",
    surfaceRaised: "#22211f",
    surfaceSunken: "#111110",
    line: "#302e2b",
    line2: "#44413c",
    fg: "#ece7de",
    fg2: "#aba498",
    acc: "#d96b52",
    acc2: "#eb876f",
    accSoft: "rgba(217, 107, 82, 0.16)",
    accFg: "#fdf8f5"
  },
  {
    id: "indigo",
    name: "深夜青黛",
    desc: "青灰夜蓝底配暖琥珀金强调色",
    bg: "#13171f",
    bg2: "#191f2a",
    surfaceRaised: "#1e2532",
    surfaceSunken: "#0e1218",
    line: "#293242",
    line2: "#3a465c",
    fg: "#e6ebf2",
    fg2: "#9ba7b8",
    acc: "#dba158",
    acc2: "#ecc082",
    accSoft: "rgba(219, 161, 88, 0.15)",
    accFg: "#19130a"
  },
  {
    id: "moss",
    name: "苔藓书斋",
    desc: "低饱和墨绿炭底配古铜金点缀",
    bg: "#131917",
    bg2: "#19211e",
    surfaceRaised: "#1d2723",
    surfaceSunken: "#0e1311",
    line: "#283630",
    line2: "#3a4d45",
    fg: "#e6ece7",
    fg2: "#9baaa2",
    acc: "#cf9f55",
    acc2: "#e2ba7a",
    accSoft: "rgba(207, 159, 85, 0.16)",
    accFg: "#18140c"
  },
  {
    id: "rosewood",
    name: "暮色紫檀",
    desc: "柔雾暮紫底配玫瑰珊瑚红",
    bg: "#16151c",
    bg2: "#1e1c26",
    surfaceRaised: "#22202c",
    surfaceSunken: "#111016",
    line: "#302c3d",
    line2: "#453f57",
    fg: "#ece8f4",
    fg2: "#a9a2ba",
    acc: "#e07a6c",
    acc2: "#f0978a",
    accSoft: "rgba(224, 122, 108, 0.16)",
    accFg: "#1c1315"
  },
  {
    id: "warmbrown",
    name: "温润暖棕",
    desc: "深咖啡暖褐底，温润纸感",
    bg: "#1d1915",
    bg2: "#241f1a",
    surfaceRaised: "#27211b",
    surfaceSunken: "#16130f",
    line: "#3b332b",
    line2: "#4f4439",
    fg: "#e8dcc6",
    fg2: "#b5a790",
    acc: "#d0694f",
    acc2: "#e2846c",
    accSoft: "rgba(208, 105, 79, 0.15)",
    accFg: "#1d1512"
  },
  {
    id: "classicgold",
    name: "经典黑金",
    desc: "玄黑炭底配鎏金点缀",
    bg: "#12100e",
    bg2: "#181613",
    surfaceRaised: "#1d1a16",
    surfaceSunken: "#0d0b0a",
    line: "#2f2b25",
    line2: "#3d3831",
    fg: "#eae6df",
    fg2: "#a8a199",
    acc: "#c9a227",
    acc2: "#e0b94a",
    accSoft: "rgba(201, 162, 39, 0.16)",
    accFg: "#181408"
  }
];

export const LIGHT_PRESETS: ThemePresetMeta<BuiltInLightPreset>[] = [
  {
    id: "paper",
    name: "宣纸朱砂",
    desc: "淡米宣纸点纹底配朱砂印泥红",
    bg: "#f4eee2",
    bg2: "#ede5d5",
    surfaceRaised: "#f8f3e8",
    surfaceSunken: "#eae1cf",
    line: "#d6cbb5",
    line2: "#bfb299",
    fg: "#2b2620",
    fg2: "#5d5449",
    acc: "#a8432f",
    acc2: "#8f3523",
    accSoft: "rgba(168, 67, 47, 0.11)",
    accFg: "#fdf9f2"
  },
  {
    id: "ivory",
    name: "素白金墨",
    desc: "清爽无纹素白底配鎏金",
    bg: "#faf8f4",
    bg2: "#f3f0e9",
    surfaceRaised: "#fdfcf9",
    surfaceSunken: "#f0ece3",
    line: "#e3ded5",
    line2: "#cfc7ba",
    fg: "#211d18",
    fg2: "#57504a",
    acc: "#a07c12",
    acc2: "#8a6a0c",
    accSoft: "rgba(160, 124, 18, 0.12)",
    accFg: "#fdf9ee"
  }
];

export const BUTTON_STYLES: { id: BuiltInButtonStyle; name: string; desc: string }[] = [
  { id: "raised", name: "纸笺轻浮", desc: "微凸质感配细边框与轻投影" },
  { id: "hairline", name: "素雅描边", desc: "半透轻底配清晰细线描边" },
  { id: "pill", name: "柔囊印记", desc: "全圆角胶囊造型，柔和亲和" },
  { id: "ghost", name: "微感扁平", desc: "无边框轻色块填充，简洁专注" }
];

export function normalizeDarkPreset(v: string, allowExternal = false): DarkPreset {
  if (DARK_PRESETS.some((x) => x.id === v)) return v as BuiltInDarkPreset;
  if (allowExternal) {
    const ext = parseExtSkinId(v);
    if (ext?.kind === "theme" && ext.mode === "dark") return v;
  }
  return "obsidian";
}

export function normalizeLightPreset(v: string, allowExternal = false): LightPreset {
  if (LIGHT_PRESETS.some((x) => x.id === v)) return v as BuiltInLightPreset;
  if (allowExternal) {
    const ext = parseExtSkinId(v);
    if (ext?.kind === "theme" && ext.mode === "light") return v;
  }
  return "paper";
}

export function normalizeButtonStyle(v: string, allowExternal = false): ButtonStyle {
  if (BUTTON_STYLES.some((x) => x.id === v)) return v as BuiltInButtonStyle;
  if (allowExternal) {
    const ext = parseExtSkinId(v);
    if (ext?.kind === "controls") return v;
  }
  return "raised";
}
