import { Suspense, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { SettingNumber, SettingSegmented, SettingsSection, SettingText, SettingToggle, useWidgetDefs, WidgetSkeleton, type DashboardHandle, type WidgetFrameConfig } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { SELECT_COLORS } from "@cortex/icons/colors";
import type { Dashboard, Widget } from "../types";
import { categoryOf } from "../available";
import { clampSize, MAX_ROWS, resizeTo, sizePresets } from "../layout";

interface Props {
  widget: Widget;
  dash: Dashboard;
  commit: (fn: (d: Dashboard) => Dashboard, key?: string) => void;
  onClose: () => void;
  onRemove: () => void;
  onDuplicate: () => void;
}

/**
 * The settings panel for the selected widget, docked on the right while
 * editing. One layout for every widget: its own options first (the module's
 * ConfigForm, built from the shared setting controls), then appearance
 * (title, style, accent) and size. Changes apply live and can be undone.
 */
export function WidgetInspector({ widget, dash, commit, onClose, onRemove, onDuplicate }: Props) {
  const defs = useWidgetDefs();
  const def = defs[widget.type];
  const ConfigForm = def?.ConfigForm;
  const frame = widget.frame ?? {};
  const panel = useRef<HTMLElement>(null);

  // A handle whose config patches are tracked (undo) and merged while typing.
  const handle: DashboardHandle = useMemo(
    () => ({
      id: dash.id,
      columns: dash.columns,
      rows: dash.rows,
      widgets: dash.widgets,
      patchWidget: (id, patch) =>
        commit((d) => ({ ...d, widgets: d.widgets.map((w) => (w.id === id ? { ...w, config: { ...w.config, ...patch } } : w)) }), `cfg:${id}:${Object.keys(patch).sort().join(",")}`),
      setWidgets: (fn) => commit((d) => ({ ...d, widgets: fn(d.widgets) })),
    }),
    [dash.id, dash.columns, dash.rows, dash.widgets, commit],
  );

  const setFrame = (patch: Partial<WidgetFrameConfig>) =>
    commit(
      (d) => ({ ...d, widgets: d.widgets.map((w) => (w.id === widget.id ? { ...w, frame: { ...w.frame, ...patch } } : w)) }),
      `frame:${widget.id}:${Object.keys(patch).join(",")}`,
    );

  const growRows = dash.sizing === "scroll";
  const setSize = (size: { w: number; h: number }) => {
    const s = clampSize(size, def, dash.columns, growRows ? MAX_ROWS : dash.rows);
    const placed = resizeTo(dash.widgets, widget.id, s, dash.columns, dash.rows, true);
    if (!placed) return;
    commit((d) => ({ ...d, rows: Math.max(d.rows, placed.rows), widgets: d.widgets.map((w) => (w.id === widget.id ? { ...w, ...placed.rect } : w)) }), `size:${widget.id}`);
  };
  const presets = sizePresets(def, dash.columns, dash.rows);

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);

  return createPortal(
    <aside ref={panel} className="wg-inspector" aria-label={`${def?.label ?? "Widget"} settings`} tabIndex={-1}>
      <header className="wg-inspector__head">
        <span className="wg-inspector__icon" aria-hidden>
          <Icon name={def?.icon ?? "grid"} size={16} />
        </span>
        <span className="wg-inspector__titles">
          <span className="wg-inspector__title">{def?.label ?? widget.type}</span>
          <span className="wg-inspector__sub">{def ? categoryOf(def) : "Unavailable"}</span>
        </span>
        <Button size="sm" variant="ghost" icon="x" aria-label="Close settings" title="Close (Esc)" onClick={onClose} />
      </header>

      <div className="wg-inspector__body">
        {def?.description && <p className="wg-inspector__desc">{def.description}</p>}

        {ConfigForm && (
          <SettingsSection title="Content">
            <Suspense fallback={<WidgetSkeleton rows={3} />}>
              <div className="ws-form">
                <ConfigForm widget={widget} dash={handle} editing />
              </div>
            </Suspense>
          </SettingsSection>
        )}

        <SettingsSection title="Appearance">
          <SettingText label="Title" value={frame.title ?? ""} placeholder={def?.label ?? "Title"} maxLength={60} onChange={(title) => setFrame({ title: title || undefined })} />
          <SettingToggle label="Show title" checked={frame.showTitle !== false} onChange={(v) => setFrame({ showTitle: v ? undefined : false })} />
          <SettingSegmented
            label="Style"
            value={frame.style ?? "default"}
            options={[
              { value: "default", label: "Default" },
              { value: "panel", label: "Panel" },
              { value: "flush", label: "Flush" },
              { value: "transparent", label: "None" },
            ]}
            onChange={(v) => setFrame({ style: v === "default" ? undefined : (v as WidgetFrameConfig["style"]) })}
          />
          <div className="ws-row">
            <span className="ws-row__label">Accent</span>
            <div className="ws-swatches" role="radiogroup" aria-label="Accent colour">
              <button type="button" role="radio" aria-checked={!frame.accent} className="ws-swatch ws-swatch--theme" title="Theme accent" onClick={() => setFrame({ accent: undefined })} />
              {SELECT_COLORS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={frame.accent === c} className="ws-swatch" style={{ background: `var(--sel-${c})` }} title={c[0].toUpperCase() + c.slice(1)} onClick={() => setFrame({ accent: c })} />
              ))}
            </div>
          </div>
        </SettingsSection>

        <SettingsSection title="Size">
          <div className="ws-sizes" role="group" aria-label="Size presets">
            {presets.map((p) => (
              <button key={p.id} type="button" className="ws-size" aria-pressed={p.w === widget.w && p.h === widget.h} onClick={() => setSize(p)}>
                <span className="ws-size__shape" aria-hidden>
                  <span style={{ width: `${(p.w / Math.max(...presets.map((x) => x.w))) * 100}%`, height: `${(p.h / Math.max(...presets.map((x) => x.h))) * 100}%` }} />
                </span>
                <span className="ws-size__label">{p.label}</span>
                <span className="ws-size__dims">
                  {p.w}×{p.h}
                </span>
              </button>
            ))}
          </div>
          <SettingNumber label="Width" suffix="col" value={widget.w} min={def?.minSize?.w ?? 1} max={dash.columns} onChange={(w) => setSize({ w, h: widget.h })} />
          <SettingNumber label="Height" suffix="row" value={widget.h} min={def?.minSize?.h ?? 1} max={growRows ? MAX_ROWS : dash.rows} onChange={(h) => setSize({ w: widget.w, h })} />
        </SettingsSection>
      </div>

      <footer className="wg-inspector__foot">
        <Button size="sm" variant="ghost" icon="copy" onClick={onDuplicate}>
          Duplicate
        </Button>
        <Button size="sm" variant="ghost" icon="trash" className="wg-inspector__remove" onClick={onRemove}>
          Remove
        </Button>
      </footer>
    </aside>,
    document.body,
  );
}
