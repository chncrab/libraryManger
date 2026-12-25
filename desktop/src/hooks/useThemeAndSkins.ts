import { useCallback, useEffect, useState } from "react";
import api from "../api";
import { loadStr, saveJson, saveStr } from "../store";
import {
  DARK_PRESETS,
  LIGHT_PRESETS,
  normalizeButtonStyle,
  normalizeDarkPreset,
  normalizeLightPreset,
  type ButtonStyle,
  type DarkPreset,
  type LightPreset
} from "../themes";
import { normalizeTagScheme, type TagScheme } from "../components/SettingsDialog";
import {
  DEFAULT_RATING_SCHEME,
  normalizeRatingScheme,
  type RatingScheme
} from "../components/ratingTiers";
import { initialCatalogAppearance } from "../components/CatalogAppearance";
import {
  collectExternalPresets,
  persistBootThemeSnapshot,
  syncExternalSkinStyles
} from "../skinRuntime";
import type { InstalledSkinPack } from "../../shared/skins";
import type { NasAppearance } from "../../shared/nas";

/**
 * 统一管理深浅色主题、历代子方案、按钮样式、标签配色、四档评分配色、
 * 书柜外观密度、外置皮肤包与减动效偏好，以及 DOM 属性与标题栏颜色同步。
 */
export function useThemeAndSkins(appearance?: NasAppearance) {
  const [theme, setTheme] = useState(() => loadStr("theme", appearance?.theme || "dark"));
  const [darkPreset, setDarkPreset] = useState<DarkPreset>(() =>
    normalizeDarkPreset(loadStr("darkPreset", appearance?.darkPreset || "obsidian"), true)
  );
  const [lightPreset, setLightPreset] = useState<LightPreset>(() =>
    normalizeLightPreset(loadStr("lightPreset", appearance?.lightPreset || "paper"), true)
  );
  const [catalogAppearance, setCatalogAppearance] = useState(initialCatalogAppearance);
  const [buttonStyle, setButtonStyle] = useState<ButtonStyle>(() =>
    normalizeButtonStyle(loadStr("buttonStyle", appearance?.buttonStyle || "raised"), true)
  );
  const [skinPacks, setSkinPacks] = useState<InstalledSkinPack[]>([]);
  const [skinWarnings, setSkinWarnings] = useState<string[]>([]);
  const [skinSafeMode, setSkinSafeMode] = useState(false);
  const [skinsDir, setSkinsDir] = useState("");
  const [skinsLoaded, setSkinsLoaded] = useState(false);
  const [tagScheme, setTagScheme] = useState<TagScheme>(() => normalizeTagScheme(loadStr("tagScheme", "soft")));
  const [ratingScheme, setRatingScheme] = useState<RatingScheme>(() =>
    normalizeRatingScheme(loadStr("ratingScheme", DEFAULT_RATING_SCHEME))
  );
  const [motionPref, setMotionPref] = useState<"auto" | "1" | "0">(() => {
    const v = loadStr("reduceMotion", "auto");
    return v === "1" || v === "0" ? v : "auto";
  });
  const [sysReduceMotion, setSysReduceMotion] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false
  );
  const motionReduced = motionPref === "1" || (motionPref === "auto" && sysReduceMotion);

  useEffect(() => {
    document.documentElement.dataset.catalogDensity = catalogAppearance.density;
    saveJson("catalogAppearance", catalogAppearance);
  }, [catalogAppearance]);

  const refreshSkins = useCallback(async () => {
    try {
      const res = await api.listSkins();
      setSkinPacks(res.packs || []);
      setSkinWarnings(res.warnings || []);
      setSkinSafeMode(Boolean(res.safeMode));
      setSkinsDir(res.dir || "");
      return res;
    } catch {
      setSkinPacks([]);
      setSkinWarnings([]);
      setSkinSafeMode(false);
      return null;
    } finally {
      setSkinsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshSkins();
  }, [refreshSkins]);

  useEffect(() => {
    if (!skinsLoaded) return;
    const ext = collectExternalPresets(skinPacks);
    const validDark =
      DARK_PRESETS.some((p) => p.id === darkPreset) ||
      (!skinSafeMode && ext.dark.some((p) => p.id === darkPreset));
    if (!validDark) setDarkPreset("obsidian");

    const validLight =
      LIGHT_PRESETS.some((p) => p.id === lightPreset) ||
      (!skinSafeMode && ext.light.some((p) => p.id === lightPreset));
    if (!validLight) setLightPreset("paper");

    const validCtrl =
      normalizeButtonStyle(buttonStyle, false) === buttonStyle ||
      (!skinSafeMode && ext.controls.some((c) => c.id === buttonStyle));
    if (!validCtrl) setButtonStyle("raised");
  }, [skinsLoaded, skinPacks, skinSafeMode, darkPreset, lightPreset, buttonStyle]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.darkPreset = darkPreset;
    document.documentElement.dataset.lightPreset = lightPreset;
    document.documentElement.dataset.btnStyle = buttonStyle;
    saveStr("theme", theme);
    saveStr("darkPreset", darkPreset);
    saveStr("lightPreset", lightPreset);
    saveStr("buttonStyle", buttonStyle);
    syncExternalSkinStyles({
      packs: skinPacks,
      activeDarkId: darkPreset,
      activeLightId: lightPreset,
      safeMode: skinSafeMode
    });

    const ext = skinSafeMode ? { dark: [], light: [], controls: [] } : collectExternalPresets(skinPacks);
    const mode = theme === "light" ? "light" : "dark";
    const meta =
      mode === "light"
        ? LIGHT_PRESETS.find((p) => p.id === lightPreset) || ext.light.find((p) => p.id === lightPreset)
        : DARK_PRESETS.find((p) => p.id === darkPreset) || ext.dark.find((p) => p.id === darkPreset);
    if (meta) {
      persistBootThemeSnapshot({
        theme: mode,
        preset: mode === "light" ? lightPreset : darkPreset,
        bg: meta.bg,
        bg2: meta.bg2,
        fg: meta.fg,
        line: meta.line
      });
      void api
        .setWindowTheme({
          theme: mode,
          bg: meta.bg,
          color: meta.bg2,
          symbolColor: meta.fg
        })
        .catch(() => undefined);
    } else if (skinsLoaded) {
      const fb = mode === "light" ? LIGHT_PRESETS[0] : DARK_PRESETS[0];
      void api
        .setWindowTheme({
          theme: mode,
          bg: fb.bg,
          color: fb.bg2,
          symbolColor: fb.fg
        })
        .catch(() => undefined);
    }
  }, [theme, darkPreset, lightPreset, buttonStyle, skinPacks, skinSafeMode, skinsLoaded]);

  useEffect(() => {
    document.documentElement.dataset.tagScheme = tagScheme;
    saveStr("tagScheme", tagScheme);
  }, [tagScheme]);

  useEffect(() => {
    document.documentElement.dataset.ratingScheme = ratingScheme;
    saveStr("ratingScheme", ratingScheme);
  }, [ratingScheme]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (e: MediaQueryListEvent) => setSysReduceMotion(e.matches);
    setSysReduceMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-reduce-motion", motionReduced);
    document.documentElement.dataset.motionPref = motionPref;
    saveStr("reduceMotion", motionPref);
  }, [motionPref, motionReduced]);

  return {
    theme,
    setTheme,
    darkPreset,
    setDarkPreset,
    lightPreset,
    setLightPreset,
    catalogAppearance,
    setCatalogAppearance,
    buttonStyle,
    setButtonStyle,
    skinPacks,
    skinWarnings,
    skinSafeMode,
    skinsDir,
    skinsLoaded,
    refreshSkins,
    tagScheme,
    setTagScheme,
    ratingScheme,
    setRatingScheme,
    motionPref,
    setMotionPref,
    motionReduced
  };
}
