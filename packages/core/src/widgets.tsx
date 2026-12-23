import { Children, createContext, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Icon, Segmented, Toggle, cx, type IconName } from "@cortex/ui";
import type { ActionDef, EmbedDef, ShareDef, WidgetDef, WidgetFrameConfig } from "./module";
import { useRouter } from "./router";

/*
 * Every module's widgets, keyed by type. The shell fills this from the module
 * registry; Home's grid and widget picker read it. A dashboard holding a type
 * whose module isn't installed shows a placeholder instead of breaking.
 */
const WidgetRegistry = createContext<Record<string, WidgetDef>>({});

export function WidgetRegistryProvider({ defs, children }: { defs: WidgetDef[]; children: ReactNode }) {
  const map = useMemo(() => Object.fromEntries(defs.map((d) => [d.type, d])), [defs]);
  return <WidgetRegistry.Provider value={map}>{children}</WidgetRegistry.Provider>;
}

export function useWidgetDefs(): Record<string, WidgetDef> {
  return useContext(WidgetRegistry);
}

/* Embeds work the same way: modules contribute them, hosts look them up by type. */
const EmbedRegistry = createContext<Record<string, EmbedDef>>({});

export function EmbedRegistryProvider({ defs, children }: { defs: EmbedDef[]; children: ReactNode }) {
  const map = useMemo(() => Object.fromEntries(defs.map((d) => [d.type, d])), [defs]);
  return <EmbedRegistry.Provider value={map}>{children}</EmbedRegistry.Provider>;
}

/** The embed registered under `type`, or undefined when its module isn't installed. */
export function useEmbed(type: string): EmbedDef | undefined {
  return useContext(EmbedRegistry)[type];
}

/* Actions too: a module offers them, others run them without importing it. */
const ActionRegistry = createContext<Record<string, ActionDef>>({});

export function ActionRegistryProvider({ defs, children }: { defs: ActionDef[]; children: ReactNode }) {
  const map = useMemo(() => Object.fromEntries(defs.map((d) => [d.id, d])), [defs]);
  return <ActionRegistry.Provider value={map}>{children}</ActionRegistry.Provider>;
}

const noRun = () => undefined;

/**
 * Runs the action registered under `id`, or undefined when its module isn't
 * installed (hide the entry point then). Safe as a hook: the registry is fixed
 * for the app's lifetime, so the same hooks run on every render.
 */
export function useAction<I, O>(id: string): ((input: I) => Promise<O>) | undefined {
  const def = useContext(ActionRegistry)[id] as ActionDef<I, O> | undefined;
  return (def?.useRun ?? noRun)();
}


/* Shared data: a module offers a read-only value, others look it up by id. */
const ShareRegistry = createContext<Record<string, ShareDef>>({});

export function ShareRegistryProvider({ defs, children }: { defs: ShareDef[]; children: ReactNode }) {
  const map = useMemo(() => Object.fromEntries(defs.map((d) => [d.id, d])), [defs]);
  return <ShareRegistry.Provider value={map}>{children}</ShareRegistry.Provider>;
}

const noValue = () => undefined;

/**
 * The value shared under `id`, or undefined while it loads or when its module
 * isn't installed (then behave as if nothing were shared). Safe as a hook for
 * the same reason as `useAction`.
 */
export function useShared<T>(id: string): T | undefined {
  const def = useContext(ShareRegistry)[id] as ShareDef<T> | undefined;
  return (def?.useValue ?? noValue)();
}

/* ------------------------------------------------------------------------
 * Widget toolkit. Home's frame provides the chrome context (size, title
 * options); widgets use these pieces so every app's widgets look and behave
 * alike: one header, one empty state, one scroll area, one set of settings
 * controls. Styles live in Home (`home.css`, `wg-*` and `ws-*`), the only
 * place widgets render.
 * ---------------------------------------------------------------------- */

export interface WidgetChrome {
  frame: WidgetFrameConfig;
  /** The widget body's size in px (0 before the first layout). */
  width: number;
  height: number;
  /** Rendered as a gallery preview. */
  preview: boolean;
}

const ChromeContext = createContext<WidgetChrome>({ frame: {}, width: 0, height: 0, preview: false });

/** Provided by Home's widget frame. */
export const WidgetChromeProvider = ChromeContext.Provider;

export function useWidgetChrome(): WidgetChrome {
  return useContext(ChromeContext);
}

/** The widget body's size in px, for layouts CSS container queries can't express (how many rows fit). */
export function useWidgetSize(): { width: number; height: number } {
  const { width, height } = useContext(ChromeContext);
  return { width, height };
}

/** The title to show: the person's override, else `fallback`; null when they hid it. */
export function useWidgetTitle(fallback: string): string | null {
  const { frame } = useContext(ChromeContext);
  if (frame.showTitle === false) return null;
  return frame.title?.trim() || fallback;
}

/**
 * How many rows of `rowPx` fit in the body after `reservedPx` (header,
 * footer). Before the first measure it answers `fallback`.
 */
export function useFitCount(rowPx: number, reservedPx = 0, { min = 1, fallback = 5 } = {}): number {
  const { height } = useContext(ChromeContext);
  if (!height) return fallback;
  return Math.max(min, Math.floor((height - reservedPx) / rowPx));
}

/**
 * How many of `total` rows of `rowPx` to show under a header of `reservedPx`,
 * leaving room for a "+N more" line when they don't all fit. Rows sit in
 * `.wg-rows` (8px bottom padding).
 */
export function useFitRows(rowPx: number, reservedPx: number, total: number, { min = 1, fallback = 5, more = 22 } = {}): number {
  const { height } = useContext(ChromeContext);
  if (!height) return fallback;
  const avail = height - reservedPx - 8;
  const all = Math.floor(avail / rowPx);
  if (total <= all) return Math.max(min, all);
  return Math.max(min, Math.floor((avail - more) / rowPx));
}

export interface WidgetHeaderProps {
  /** The widget's own title (the person can override or hide it). */
  title: string;
  /** Short mono text on the right: a count, a total. */
  meta?: ReactNode;
  /** Opens the full page: an app path. */
  to?: string;
  /** Opens the full page another way (when the path isn't known up front). */
  onOpen?: () => void;
  /** Controls on the right (icon buttons). */
  action?: ReactNode;
}

/** The one header every widget uses: mono label, optional link, meta and actions. */
export function WidgetHeader({ title, meta, to, onOpen, action }: WidgetHeaderProps) {
  const shown = useWidgetTitle(title);
  const { navigate } = useRouter();
  const { preview } = useContext(ChromeContext);
  if (shown === null && meta == null && !action) return null;
  return (
    <header className="wg-head">
      {shown !== null &&
        ((to || onOpen) && !preview ? (
          <button type="button" className="wg-head__title wg-head__title--link" onClick={() => (onOpen ? onOpen() : navigate(to!))} title={`Open ${shown}`}>
            <span>{shown}</span>
            <Icon name="arrow-up-right" size={12} />
          </button>
        ) : (
          <span className="wg-head__title">{shown}</span>
        ))}
      {meta != null && <span className="wg-head__meta">{meta}</span>}
      {action && <span className="wg-head__action">{action}</span>}
    </header>
  );
}

export interface WidgetEmptyProps {
  icon?: IconName;
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
}

/** A considered empty or unconfigured state; drops the icon and hint when the box is small. */
export function WidgetEmpty({ icon, title, hint, action }: WidgetEmptyProps) {
  return (
    <div className="wg-empty">
      {icon && (
        <span className="wg-empty__icon" aria-hidden>
          <Icon name={icon} size={18} />
        </span>
      )}
      <span className="wg-empty__title">{title}</span>
      {hint && <span className="wg-empty__hint">{hint}</span>}
      {action && <span className="wg-empty__action">{action}</span>}
    </div>
  );
}

/** A quiet scroll area for genuinely long lists (thin scrollbar, shown on hover). */
export function WidgetScroll({ className, children }: { className?: string; children?: ReactNode }) {
  return <div className={cx("wg-scroll", className)}>{children}</div>;
}

/** A loading placeholder: a few shimmering bars sized to the box. */
export function WidgetSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="wg-skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} style={{ width: `${[72, 56, 64, 44, 60][i % 5]}%` }} />
      ))}
    </div>
  );
}

/**
 * Font size (px) that fits a one-line figure in the body: bounded by height
 * and by the text's width at ~0.6em a character. Undefined before measure.
 */
export function statFont(text: string, width: number, height: number, max = 72, reserved = 0): number | undefined {
  if (!width || !height) return undefined;
  const chars = Math.max(3, text.length);
  return Math.round(Math.max(16, Math.min(max, (height - reserved) * 0.8, (width - 32) / (chars * 0.6))));
}

export interface WidgetStatProps {
  /** Mono label above (pass `useWidgetTitle(...)` so the person can rename or hide it). */
  label?: string | null;
  value: string;
  /** Small mono text after the value (a unit). */
  unit?: string;
  /** "+12%": coloured by `good`. */
  delta?: string | null;
  good?: boolean;
  /** Quiet line under the value; hidden when the box is short. */
  foot?: ReactNode;
  /** Under everything, takes the remaining height (a sparkline). */
  children?: ReactNode;
}

/** One big figure that scales to the box. */
export function WidgetStat({ label, value, unit, delta, good, foot, children }: WidgetStatProps) {
  const { width, height } = useWidgetSize();
  const chart = Children.toArray(children).length > 0;
  // Mirror the CSS: the foot hides under 100px tall, the label under 70px.
  const reserved = (label && height >= 70 ? 22 : 0) + ((foot || delta) && height >= 100 ? 22 : 0) + (chart ? Math.min(height * 0.38, 72) : 0) + 20;
  // The unit is set at a third of the size, so it counts for a third of its length.
  const size = statFont(value + (unit ? "x".repeat(Math.ceil(unit.length * 0.35) + 1) : ""), width, height, 72, reserved);
  return (
    <div className={cx("wg-stat", chart && "wg-stat--chart")}>
      {label && <span className="wg-stat__label">{label}</span>}
      <span className="wg-stat__value" style={size ? { fontSize: size } : undefined} title={value}>
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {(foot || delta) && (
        <span className="wg-stat__foot">
          {delta && <span className={cx("wg-delta", good === true && "is-good", good === false && "is-bad")}>{delta}</span>}
          {foot && <span className="wg-stat__footText">{foot}</span>}
        </span>
      )}
      {children}
    </div>
  );
}

/** A filled line that stretches to its box; coloured by the widget accent. */
export function WidgetSparkline({ values, className, baseline }: { values: number[]; className?: string; baseline?: number }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values, baseline ?? Infinity);
  const hi = Math.max(...values, baseline ?? -Infinity);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 38 - ((v - lo) / span) * 34] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  return (
    <svg className={cx("wg-spark", className)} viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
      <path className="wg-spark__area" d={`${line} L100 40 L0 40 Z`} />
      <path className="wg-spark__line" d={line} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/* ---------------------------------------------------------- settings */

export interface SettingOption {
  value: string;
  label: string;
  /** Options with the same group sit under one heading. */
  group?: string;
}

/** A titled group in the widget settings panel. */
export function SettingsSection({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <section className="ws-section">
      {title && <h3 className="ws-section__title">{title}</h3>}
      <div className="ws-section__body">{children}</div>
    </section>
  );
}

/** One labelled setting. `inline` puts the control beside the label (toggles, steppers). */
export function SettingRow({ label, hint, inline, htmlFor, children }: { label: ReactNode; hint?: ReactNode; inline?: boolean; htmlFor?: string; children?: ReactNode }) {
  return (
    <div className={cx("ws-row", inline && "ws-row--inline")}>
      <label className="ws-row__label" htmlFor={htmlFor}>
        {label}
      </label>
      <div className="ws-row__control">{children}</div>
      {hint && <p className="ws-row__hint">{hint}</p>}
    </div>
  );
}

export function SettingSelect({ label, hint, value, options, onChange, placeholder, disabled }: { label: ReactNode; hint?: ReactNode; value: string; options: SettingOption[]; onChange: (v: string) => void; placeholder?: string; disabled?: boolean }) {
  const id = useId();
  const groups = new Map<string, SettingOption[]>();
  for (const o of options) groups.set(o.group ?? "", [...(groups.get(o.group ?? "") ?? []), o]);
  const known = options.some((o) => o.value === value);
  return (
    <SettingRow label={label} hint={hint} htmlFor={id}>
      <span className="ws-select">
        <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {!known && value !== "" && (
            <option value={value} disabled>
              Unavailable
            </option>
          )}
          {[...groups].map(([g, opts]) =>
            g ? (
              <optgroup key={g} label={g}>
                {opts.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ) : (
              opts.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))
            ),
          )}
        </select>
        <Icon name="chevron-down" size={14} />
      </span>
    </SettingRow>
  );
}

export function SettingToggle({ label, hint, checked, onChange, disabled }: { label: ReactNode; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <SettingRow label={label} hint={hint} inline>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} />
    </SettingRow>
  );
}

export function SettingSegmented({ label, hint, value, options, onChange }: { label: ReactNode; hint?: ReactNode; value: string; options: (string | { value: string; label: ReactNode })[]; onChange: (v: string) => void }) {
  return (
    <SettingRow label={label} hint={hint}>
      <Segmented className="ws-seg" size="sm" options={options} value={value} onChange={onChange} aria-label={typeof label === "string" ? label : undefined} />
    </SettingRow>
  );
}

/**
 * A text setting. Saves as you type (the dashboard debounces saves), or on
 * blur/Enter when `commitOnBlur` (for values that are only valid whole).
 */
export function SettingText({ label, hint, value, onChange, placeholder, multiline, commitOnBlur, rows = 4, maxLength }: { label: ReactNode; hint?: ReactNode; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean; commitOnBlur?: boolean; rows?: number; maxLength?: number }) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const change = (v: string) => {
    setDraft(v);
    if (!commitOnBlur) onChange(v);
  };
  const commit = () => commitOnBlur && draft !== value && onChange(draft);
  return (
    <SettingRow label={label} hint={hint} htmlFor={id}>
      {multiline ? (
        <textarea id={id} className="ws-input ws-input--area" rows={rows} value={draft} placeholder={placeholder} maxLength={maxLength} onChange={(e) => change(e.target.value)} onBlur={commit} />
      ) : (
        <input
          id={id}
          className="ws-input"
          value={draft}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => change(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
      )}
    </SettingRow>
  );
}

/** A number with − and + buttons. */
export function SettingNumber({ label, hint, value, onChange, min = 0, max = 999, step = 1, suffix }: { label: ReactNode; hint?: ReactNode; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string }) {
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    if (Number.isFinite(n)) onChange(clamp(Math.round(n / step) * step));
    else setDraft(String(value));
  };
  return (
    <SettingRow label={label} hint={hint} inline>
      <span className="ws-stepper">
        <button type="button" aria-label="Decrease" disabled={value <= min} onClick={() => onChange(clamp(value - step))}>
          <Icon name="minus" size={12} />
        </button>
        <input inputMode="numeric" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} aria-label={typeof label === "string" ? label : undefined} />
        {suffix && <span className="ws-stepper__suffix">{suffix}</span>}
        <button type="button" aria-label="Increase" disabled={value >= max} onClick={() => onChange(clamp(value + step))}>
          <Icon name="plus" size={12} />
        </button>
      </span>
    </SettingRow>
  );
}

/** Reads a number from a loosely typed widget config, with bounds. */
export function numConf(config: Record<string, unknown>, key: string, fallback: number, min = -Infinity, max = Infinity): number {
  const v = Number(config[key]);
  return Number.isFinite(v) && config[key] !== "" && config[key] != null ? Math.max(min, Math.min(max, v)) : fallback;
}

/** Reads a boolean (absent = `fallback`). */
export function boolConf(config: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = config[key];
  return typeof v === "boolean" ? v : fallback;
}

/** Reads one of a fixed set of strings (anything else = the first). */
export function oneOf<T extends string>(config: Record<string, unknown>, key: string, values: readonly T[]): T {
  const v = config[key];
  return (values as readonly unknown[]).includes(v) ? (v as T) : values[0];
}
