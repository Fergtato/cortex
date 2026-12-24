import { useEffect, useMemo, useState } from "react";
import { useSettings, type UserSettings } from "@cortex/core";
import { applyTheme, BUILTIN_THEMES, loadThemeCatalog, pickThemeId, resolveTheme, themeSchema, type ResolvedTheme, type Theme } from "@cortex/ui";

/** The person's uploaded themes (invalid ones skipped). */
function customThemes(settings: UserSettings): Record<string, Theme> {
  const out: Record<string, Theme> = {};
  for (const [id, raw] of Object.entries(settings.customThemes)) {
    const r = themeSchema.safeParse(raw);
    if (r.success) out[id] = r.data;
  }
  return out;
}

/**
 * Every theme the person can pick: the core built-ins until the catalogue
 * chunk has loaded, then all built-ins, then their uploaded ones.
 */
export function useAvailableThemes(settings: UserSettings): { themes: Record<string, Theme>; ready: boolean } {
  const [all, setAll] = useState<Record<string, Theme> | null>(null);
  useEffect(() => {
    let live = true;
    void loadThemeCatalog().then((c) => live && setAll(c));
    return () => {
      live = false;
    };
  }, []);
  const themes = useMemo(() => ({ ...(all ?? BUILTIN_THEMES), ...customThemes(settings) }), [all, settings]);
  return { themes, ready: all !== null };
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia?.(DARK_QUERY).matches ?? true);
  useEffect(() => {
    const mq = window.matchMedia?.(DARK_QUERY);
    if (!mq) return;
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

/** What the pre-paint script in index.html reads: one look, or both when following the system. */
type Cached = ResolvedTheme | { follow: true; light: ResolvedTheme; dark: ResolvedTheme };

/** Applies the signed-in person's theme to <html> and caches it for the pre-paint script. */
export function ThemeApplier() {
  const { settings, loaded } = useSettings();
  const { themes, ready } = useAvailableThemes(settings);
  const systemDark = useSystemDark();
  const prefs = settings.theme;
  // A catalogue theme is not known until its chunk loads; until then the
  // pre-paint cache keeps showing it rather than flashing the default.
  const known = (id?: string) => !id || !!themes[id];
  const waiting = !ready && (!known(prefs.themeId) || !known(prefs.pair?.light) || !known(prefs.pair?.dark));

  const resolved = useMemo(() => {
    const at = (dark: boolean) => resolveTheme(themes[pickThemeId(themes, prefs, dark)] ?? BUILTIN_THEMES.dark, prefs);
    return { now: at(systemDark), cache: (prefs.follow ? { follow: true, light: at(false), dark: at(true) } : at(systemDark)) as Cached };
  }, [themes, prefs, systemDark]);

  useEffect(() => {
    if (!loaded || waiting) return;
    applyTheme(resolved.now);
    // The phone's status bar and app switcher take this colour.
    const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg-200").trim();
    if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
    try {
      localStorage.setItem("cortex.theme", JSON.stringify(resolved.cache));
    } catch {
      /* storage unavailable: only the pre-paint cache is lost */
    }
  }, [resolved, loaded, waiting]);

  return null;
}
