import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { newId, PageFrame, useDialog, useSettings, type UserSettings } from "@cortex/core";
import {
  ACCENT_PRESETS,
  Badge,
  BUILTIN_THEMES,
  Button,
  checkContrast,
  cx,
  DENSITIES,
  familyOf,
  FONTS,
  Grid,
  groupFamilies,
  ICON_STYLES,
  Meter,
  Panel,
  parseTheme,
  pickThemeId,
  resolveTheme,
  Segmented,
  SHAPES,
  Stat,
  ThemeScope,
  themeColors,
  Toggle,
  type Theme,
} from "@cortex/ui";
import { useAvailableThemes } from "../ThemeApplier";

/*
 * Appearance: pick a theme family (one card each), then its variant, light
 * and dark pairing and accent; fine-tune shape, font, icons, density and
 * retro effects; import or export theme files under Advanced.
 */

type Prefs = UserSettings["theme"];
const DEFAULT = "__theme";
type Filter = "all" | "dark" | "light" | "retro";

const LABEL: Record<string, string> = {
  geist: "Geist", plex: "Plex", system: "System", serif: "Serif", terminal: "Terminal", pixel: "Pixel",
  square: "Square", machined: "Machined", soft: "Soft", rounded: "Rounded", bold: "Bold",
  compact: "Compact", default: "Default", comfy: "Comfy",
};
const isRetro = (t: Theme) => !!t.look && Object.values(t.look).some((v) => v && v !== "line" && v !== "none");

/** Offers the file to the viewer as a download (works on plain-http LAN installs too). */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function useSystemDark() {
  const [dark, setDark] = useState(() => window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return dark;
}

export function AppearanceSettings() {
  const { settings, update } = useSettings();
  const dialog = useDialog();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadErrors, setUploadErrors] = useState<string[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const prefs = settings.theme;
  const { themes, ready } = useAvailableThemes(settings);
  const systemDark = useSystemDark();
  const activeId = pickThemeId(themes, prefs, systemDark);
  const current = themes[activeId] ?? BUILTIN_THEMES.dark;
  const resolved = useMemo(() => resolveTheme(current, prefs), [current, prefs]);
  const issues = useMemo(() => checkContrast(resolved.vars), [resolved]);
  const families = useMemo(() => groupFamilies(themes), [themes]);
  const activeFamily = familyOf(current);
  const members = families.find((f) => f.family === activeFamily)?.ids ?? [activeId];
  const hasBoth = members.some((id) => themes[id].mode === "dark") && members.some((id) => themes[id].mode === "light");

  const setPrefs = (patch: Partial<Prefs>) => update({ theme: { ...prefs, ...patch } });
  /** Segmented value for an optional override: unset shows as "Theme". */
  const choose = <K extends "shape" | "font" | "icons" | "density" | "effects">(key: K) => ({
    value: prefs[key] ?? DEFAULT,
    onChange: (v: string) => setPrefs({ [key]: v === DEFAULT ? undefined : v } as Partial<Prefs>),
  });

  /** A new family keeps the light/dark you're in where it can, and drops an accent picked for the old one. */
  const pickFamily = (ids: string[]) => {
    const mode = current.mode;
    const id = ids.find((i) => themes[i].mode === mode) ?? ids[0];
    setPrefs({ themeId: id, pair: undefined, accent: undefined });
  };
  const pickVariant = (id: string) => {
    if (prefs.follow) setPrefs({ themeId: id, pair: { ...prefs.pair, [themes[id].mode]: id } });
    else setPrefs({ themeId: id });
  };

  const onUpload = async (file: File) => {
    const r = parseTheme(await file.text());
    if (!r.ok) {
      setUploadErrors(r.errors);
      return;
    }
    setUploadErrors(null);
    const id = `custom-${newId()}`;
    update({ customThemes: { ...settings.customThemes, [id]: r.theme }, theme: { ...prefs, themeId: id, pair: undefined } });
  };

  const removeTheme = async (id: string, name: string) => {
    if (!(await dialog.confirm(`Remove the theme "${name}"?`, { confirmLabel: "Remove", danger: true }))) return;
    const { [id]: _gone, ...rest } = settings.customThemes;
    update({ customThemes: rest, theme: prefs.themeId === id ? { ...prefs, themeId: "dark", pair: undefined } : prefs });
  };

  const exportCurrent = () => {
    const file: Theme = { ...current, colors: { ...current.colors, ...themeColors(current) } };
    download(`${current.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.cortex-theme.json`, JSON.stringify(file, null, 2));
  };

  const shown = families.filter(({ ids }) => {
    const ts = ids.map((i) => themes[i]);
    if (filter === "dark") return ts.some((t) => t.mode === "dark");
    if (filter === "light") return ts.some((t) => t.mode === "light");
    if (filter === "retro") return ts.some(isRetro);
    return true;
  });
  /** The variant a card previews: the active one, else one matching the filter or your current mode. */
  const previewOf = (ids: string[]) => {
    if (ids.includes(activeId)) return activeId;
    const mode = filter === "dark" || filter === "light" ? filter : current.mode;
    return ids.find((i) => themes[i].mode === mode) ?? ids[0];
  };

  const variantLabel = (id: string) => themes[id].variant ?? (themes[id].mode === "dark" ? "Dark" : "Light");
  const variantsOf = (mode?: "light" | "dark") => members.filter((id) => !mode || themes[id].mode === mode).map((id) => ({ value: id, label: variantLabel(id) }));
  const accents = current.accents?.length ? current.accents : Object.values(ACCENT_PRESETS);

  return (
    <PageFrame crumbs={["Settings", "Appearance"]} title="Appearance" subtitle="Choose a theme, then fine-tune it. Changes apply straight away.">
      <input
        ref={fileRef}
        type="file"
        accept=".json,.txt,application/json,text/plain"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void onUpload(f);
        }}
      />
      <Grid>
        {uploadErrors && (
          <Panel span={12} label="Theme file not loaded" tone="sunken" action={<Button size="sm" variant="ghost" icon="x" aria-label="Dismiss" onClick={() => setUploadErrors(null)} />}>
            <ul className="settings-errors">
              {uploadErrors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Panel>
        )}

        <Panel
          span={12}
          label="Theme"
          meta={ready ? `${families.length} themes · ${Object.keys(themes).length} variants` : "Loading themes…"}
          action={
            <Segmented
              size="sm"
              aria-label="Show"
              value={filter}
              onChange={(v) => setFilter(v as Filter)}
              options={[{ value: "all", label: "All" }, { value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "retro", label: "Retro" }]}
            />
          }
        >
          <div className="theme-cards">
            {shown.map(({ family, ids }) => {
              const pid = previewOf(ids);
              const custom = ids.find((i) => i.startsWith("custom-"));
              return (
                <ThemeCard
                  key={family}
                  name={family}
                  theme={themes[pid]}
                  variants={ids.map((i) => themes[i])}
                  selected={family === activeFamily}
                  onSelect={() => pickFamily(ids)}
                  badge={custom ? "Custom" : isRetro(themes[pid]) ? "Retro" : undefined}
                  onRemove={custom ? () => removeTheme(custom, themes[custom].name) : undefined}
                />
              );
            })}
          </div>
        </Panel>

        <Panel span={12} label={activeFamily} meta={current.credit ? `Palette: ${current.credit}` : undefined}>
          <div className="appearance-rows">
            {members.length > 1 && !prefs.follow && (
              <Row label="Variant">
                <Segmented size="sm" aria-label="Variant" value={activeId} onChange={pickVariant} options={variantsOf()} />
              </Row>
            )}
            {hasBoth && (
              <Row label="Light and dark" hint={prefs.follow ? `Switches with your system. It's ${systemDark ? "dark" : "light"} right now.` : "Switch between the light and dark variants with your system."}>
                <Toggle checked={!!prefs.follow} onChange={(on) => setPrefs({ follow: on, pair: on ? { [current.mode]: activeId } : undefined })} label="Follow system" />
              </Row>
            )}
            {prefs.follow && hasBoth && (
              <>
                {variantsOf("light").length > 1 && (
                  <Row label="In light mode">
                    <Segmented size="sm" aria-label="Light variant" value={pickThemeId(themes, prefs, false)} onChange={pickVariant} options={variantsOf("light")} />
                  </Row>
                )}
                {variantsOf("dark").length > 1 && (
                  <Row label="In dark mode">
                    <Segmented size="sm" aria-label="Dark variant" value={pickThemeId(themes, prefs, true)} onChange={pickVariant} options={variantsOf("dark")} />
                  </Row>
                )}
              </>
            )}
            <Row label="Accent" hint={prefs.accent ? undefined : "Using the theme's accent."}>
              <AccentPicker theme={current} value={prefs.accent} options={accents} onChange={(accent) => setPrefs({ accent })} />
            </Row>
          </div>
        </Panel>

        <Panel span={12} label="Fine-tune" meta="Theme = what the theme chose">
          <div className="appearance-rows">
            <Row label="Shape">
              <Segmented size="sm" aria-label="Shape" options={[{ value: DEFAULT, label: "Theme" }, ...SHAPES.map((v) => ({ value: v, label: LABEL[v] }))]} {...choose("shape")} />
            </Row>
            <Row label="Font">
              <Segmented size="sm" aria-label="Font" options={[{ value: DEFAULT, label: "Theme" }, ...FONTS.map((v) => ({ value: v, label: LABEL[v] }))]} {...choose("font")} />
            </Row>
            <Row label="Icons">
              <Segmented size="sm" aria-label="Icons" options={[{ value: DEFAULT, label: "Theme" }, ...ICON_STYLES.map((v) => ({ value: v, label: LABEL[v] }))]} {...choose("icons")} />
            </Row>
            <Row label="Density">
              <Segmented size="sm" aria-label="Density" options={[{ value: DEFAULT, label: "Theme" }, ...DENSITIES.map((v) => ({ value: v, label: LABEL[v] }))]} {...choose("density")} />
            </Row>
            <Row label="Time format" hint="Auto follows your browser's language.">
              <Segmented
                size="sm"
                aria-label="Time format"
                options={[{ value: "auto", label: "Auto" }, { value: "12", label: "12-hour" }, { value: "24", label: "24-hour" }]}
                value={settings.timeFormat ?? "auto"}
                onChange={(v) => update({ timeFormat: v === "auto" ? undefined : (v as "12" | "24") })}
              />
            </Row>
            <Row label="Date order" hint="Dates and date fields across every app.">
              <Segmented
                size="sm"
                aria-label="Date order"
                options={[{ value: "dmy", label: "Day first · 22/12" }, { value: "mdy", label: "Month first · 12/22" }]}
                value={settings.dateOrder ?? "dmy"}
                onChange={(v) => update({ dateOrder: v === "mdy" ? "mdy" : undefined })}
              />
            </Row>
            <Row label="Retro effects" hint="CRT glow and scanlines, on themes that have them.">
              <Segmented size="sm" aria-label="Retro effects" options={[{ value: DEFAULT, label: "Theme" }, { value: "off", label: "Off" }]} {...choose("effects")} />
            </Row>
          </div>
        </Panel>

        <Panel span={12} label="Contrast" meta={issues.length ? `${issues.length} below target` : "All pairs pass"}>
          {issues.length === 0 ? (
            <p className="settings-muted">Text meets 4.5:1 and edges and accent meet 3:1 on every surface.</p>
          ) : (
            <ul className="settings-errors">
              {issues.map((i) => (
                <li key={`${i.fg}-${i.bg}`}>
                  <code>{i.fg}</code> on <code>{i.bg}</code>: {i.ratio}:1, needs {i.min}:1
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel span={12} label="Theme files">
          <div className="appearance-files">
            <Button variant="secondary" size="sm" icon="plus" onClick={() => fileRef.current?.click()}>
              Upload theme
            </Button>
            <Button variant="ghost" size="sm" icon="arrow-down" onClick={exportCurrent}>
              Download current
            </Button>
          </div>
          <details className="appearance-details">
            <summary>Theme file format</summary>
            <ThemeFormatHelp />
          </details>
        </Panel>
      </Grid>
    </PageFrame>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="appearance-row">
      <span className="cx-label appearance-row__label">{label}</span>
      <div className="appearance-row__body">
        {children}
        {hint && <p className="settings-muted">{hint}</p>}
      </div>
    </div>
  );
}

/** The theme's own accent, its suggested accents, and any colour you like. */
function AccentPicker({ theme, value, options, onChange }: { theme: Theme; value?: string; options: string[]; onChange: (v: string | undefined) => void }) {
  const own = themeColors(theme).accent;
  const [hex, setHex] = useState(value ?? own);
  useEffect(() => setHex(value ?? own), [value, own]);
  const picker = useRef<HTMLInputElement>(null);
  // The native picker reports every drag step; save only the final pick.
  useEffect(() => {
    const el = picker.current;
    if (!el) return;
    const done = () => onChange(el.value.toLowerCase());
    el.addEventListener("change", done);
    return () => el.removeEventListener("change", done);
  }, [onChange]);
  const commit = () => (/^#[0-9a-f]{6}$/i.test(hex) ? onChange(hex.toLowerCase()) : setHex(value ?? own));
  const custom = !!value && !options.some((o) => o.toLowerCase() === value.toLowerCase());
  return (
    <div className="accent-picker" role="radiogroup" aria-label="Accent">
      <button type="button" role="radio" aria-checked={!value} className={cx("accent-swatch accent-swatch--theme", !value && "is-on")} style={{ background: own }} title="Theme accent" aria-label="Theme accent" onClick={() => onChange(undefined)}>
        <span>T</span>
      </button>
      {options.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value?.toLowerCase() === c.toLowerCase()} className={cx("accent-swatch", value?.toLowerCase() === c.toLowerCase() && "is-on")} style={{ background: c }} title={c} aria-label={c} onClick={() => onChange(c)} />
      ))}
      <span className={cx("accent-custom", custom && "is-on")}>
        <input ref={picker} type="color" aria-label="Custom accent" defaultValue={value ?? own} key={value ?? own} onInput={(e) => setHex(e.currentTarget.value)} />
        <input className="accent-custom__hex" aria-label="Accent hex" spellCheck={false} maxLength={7} value={hex} onChange={(e) => setHex(e.target.value.trim())} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      </span>
    </div>
  );
}

function ThemeCard({
  name,
  theme,
  variants,
  selected,
  onSelect,
  badge,
  onRemove,
}: {
  name: string;
  theme: Theme;
  variants: Theme[];
  selected: boolean;
  onSelect: () => void;
  badge?: ReactNode;
  onRemove?: () => void;
}) {
  return (
    <div className={cx("theme-card", selected && "is-selected")}>
      <button type="button" className="theme-card__hit" aria-pressed={selected} aria-label={`${name} theme`} onClick={onSelect}>
        <ThemeScope theme={theme} className="theme-card__preview">
          <span className="theme-card__rail" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          <Panel label="Spend">
            <Stat size="sm" value="£1,284" delta="-4.2%" good />
            <Meter value={62} segments={14} tone="accent" height={8} />
            <span className="theme-card__btns">
              <span className="cx-btn cx-btn--primary cx-btn--sm">
                <span className="cx-btn__label">Save</span>
              </span>
              <span className="cx-btn cx-btn--secondary cx-btn--sm">
                <span className="cx-btn__label">Cancel</span>
              </span>
            </span>
          </Panel>
        </ThemeScope>
      </button>
      <div className="theme-card__foot">
        <span>{name}</span>
        {variants.length > 1 && (
          <span className="theme-card__variants" title={variants.map((v) => v.variant ?? v.name).join(", ")} aria-label={`${variants.length} variants`}>
            {variants.map((v, i) => {
              const c = themeColors(v);
              return <i key={i} style={{ background: c["bg-200"], borderColor: c.accent }} />;
            })}
          </span>
        )}
        {badge && <Badge>{badge}</Badge>}
        {selected && <Badge tone="accent">Active</Badge>}
        {onRemove && <Button size="sm" variant="ghost" icon="x" aria-label={`Remove ${name}`} onClick={onRemove} />}
      </div>
    </div>
  );
}

function ThemeFormatHelp() {
  return (
    <div className="settings-stack">
      <p className="settings-muted">
        A theme is a JSON file (<code>.json</code> or <code>.txt</code>). Every key but <code>name</code> is optional; missing colours
        come from the built-in Dark or Light palette, depending on <code>mode</code>. Use "Download current" for a complete starting point.
        Files that share a <code>family</code> show as one card with their variants.
      </p>
      <pre className="settings-code">{`{
  "format": 1,
  "name": "Harbour Night",
  "family": "Harbour", "variant": "Night",
  "mode": "dark",
  "colors": { "bg-300": "#0f1419", "ink-100": "#e6edf3", "accent": "#ffb454" },
  "accents": ["#ffb454", "#59c2ff"],   // offered under Accent
  "shape": "machined",            // square | machined | soft | {"radius-xs":"2px","radius-sm":"6px"}
  "fonts": "geist",               // geist | plex | system | serif | terminal | pixel | {"sans":"…","mono":"…","display":"…"}
  "icons": "square",              // square | rounded | bold
  "density": "default",           // compact | default | comfy
  "look": {                       // all optional
    "borders": "line",            // line | bevel | thick  (bevel uses colors "bevel-hi" / "bevel-lo")
    "glow": false, "scanlines": false, "caps": false,
    "texture": "none"             // none | dither | grid | dots
  }
}`}</pre>
    </div>
  );
}
