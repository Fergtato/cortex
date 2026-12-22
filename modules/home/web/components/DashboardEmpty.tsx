import { newId, useWidgetDefs } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import type { Dashboard, Widget } from "../types";
import { useAvailableDefs } from "../available";
import { TEMPLATES, type DashTemplate } from "../templates";

/** Widgets of a template whose apps are on, with fresh ids and each widget's default config. */
export function useTemplateWidgets(): (t: DashTemplate) => Widget[] {
  const defs = useWidgetDefs();
  const available = new Set(useAvailableDefs().map((d) => d.type));
  return (t) =>
    t.widgets
      .filter((w) => available.has(w.type))
      .map((w) => ({ id: newId(), type: w.type, x: w.x, y: w.y, w: w.w, h: w.h, config: { ...JSON.parse(JSON.stringify(defs[w.type].defaultConfig ?? {})), ...w.config } }));
}

/** Template cards (plus Blank): shared by an empty dashboard and the first-run page. */
export function TemplatePicker({ onPick, onBlank, blankHint = "Pick widgets from the gallery." }: { onPick: (t: DashTemplate, widgets: Widget[]) => void; onBlank: () => void; blankHint?: string }) {
  const build = useTemplateWidgets();
  const usable = TEMPLATES.map((t) => ({ t, widgets: build(t) })).filter((x) => x.widgets.length >= 2);
  return (
    <div className="dash-start__grid">
      <button type="button" className="dash-template dash-template--blank" onClick={onBlank}>
        <span className="dash-template__art dash-template__art--blank" aria-hidden>
          <Icon name="plus" size={20} />
        </span>
        <span className="dash-template__name">Blank</span>
        <span className="dash-template__desc">{blankHint}</span>
      </button>
      {usable.map(({ t, widgets }) => (
        <button key={t.id} type="button" className="dash-template" onClick={() => onPick(t, widgets)}>
          <span className="dash-template__art" aria-hidden>
            {widgets.map((w) => (
              <span key={w.id} style={{ gridColumn: `${w.x + 1} / span ${w.w}`, gridRow: `${w.y + 1} / span ${w.h}` }} />
            ))}
          </span>
          <span className="dash-template__name">
            <Icon name={t.icon} size={14} />
            {t.name}
          </span>
          <span className="dash-template__desc">{t.description}</span>
        </button>
      ))}
    </div>
  );
}

/** An empty dashboard: start from a template or add widgets one at a time. */
export function DashboardEmpty({ commit, onAdd }: { commit: (fn: (d: Dashboard) => Dashboard) => void; onAdd: () => void }) {
  return (
    <div className="dash-start">
      <div className="dash-start__head">
        <span className="cx-label">Empty dashboard</span>
        <h2>Start from a template, or build your own</h2>
        <p>Templates are a starting point. Move, resize and swap any widget afterwards.</p>
      </div>
      <TemplatePicker onBlank={onAdd} onPick={(t, widgets) => commit((d) => ({ ...d, columns: 12, rows: 8, sizing: "fit", widgets, icon: d.icon ?? t.icon }))} />
      <div className="dash-start__foot">
        <Button variant="ghost" icon="plus" onClick={onAdd}>
          Add widgets one by one
        </Button>
      </div>
    </div>
  );
}
