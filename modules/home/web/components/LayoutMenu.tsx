import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SettingNumber, SettingSegmented, SettingsSection } from "@cortex/core";
import { Button } from "@cortex/ui";
import { LazyIcon, LazyIconPicker } from "@cortex/icons/lazy";
import type { Dashboard, DashBackground, DashGap, WidgetStyle } from "../types";
import type { DashStore } from "../store";
import { MAX_COLS, MAX_ROWS, usedCols, usedRows } from "../layout";

/** A popover anchored under a button, kept on screen, portalled to <body>. */
export function Popover({ anchor, onClose, children, className }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const el = ref.current;
      if (!el) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const left = Math.max(8, Math.min(a.right - w, window.innerWidth - w - 8));
      const below = a.bottom + 6;
      const top = below + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 6) : below;
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  useLayoutEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.contains(t) || (t as Element).closest?.(".cx-dialog-scrim")) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".cx-dialog-scrim")) {
        e.preventDefault();
        onClose();
        anchor.focus();
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div ref={ref} className={`dash-pop ${className ?? ""}`} role="dialog" style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden", top: 0, left: 0 }}>
      {children}
    </div>,
    document.body,
  );
}

interface Props {
  dash: Dashboard;
  store: DashStore;
  commit: (fn: (d: Dashboard) => Dashboard, key?: string) => void;
}

/** The Layout menu in the edit toolbar: grid, spacing, background, widget style, sidebar icon. */
export function LayoutButton({ dash, store, commit }: Props) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [iconOpen, setIconOpen] = useState(false);
  const set = (p: Partial<Dashboard>, key?: string) => commit((d) => ({ ...d, ...p }), key);
  const minCols = Math.max(1, usedCols(dash.widgets));
  const minRows = Math.max(1, usedRows(dash.widgets));

  return (
    <>
      <Button size="sm" variant="ghost" icon="sliders" aria-expanded={!!anchor} aria-haspopup="dialog" onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        Layout
      </Button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => (setAnchor(null), setIconOpen(false))} className="dash-layout">
          <SettingsSection title="Grid">
            <SettingNumber label="Columns" value={dash.columns} min={minCols} max={MAX_COLS} onChange={(columns) => set({ columns }, "cols")} />
            <SettingNumber label="Rows" value={dash.rows} min={minRows} max={MAX_ROWS} onChange={(rows) => set({ rows }, "rows")} />
            <SettingSegmented
              label="Height"
              hint={dash.sizing === "fit" ? "Rows share the window height. Nothing scrolls." : "Rows have a fixed height. The page scrolls."}
              value={dash.sizing}
              options={[
                { value: "fit", label: "Fit window" },
                { value: "scroll", label: "Scroll" },
              ]}
              onChange={(v) => set({ sizing: v as Dashboard["sizing"] })}
            />
            {dash.sizing === "scroll" && <SettingNumber label="Row height" suffix="px" value={dash.rowHeight} min={48} max={240} step={8} onChange={(rowHeight) => set({ rowHeight }, "rowh")} />}
            <SettingSegmented
              label="Spacing"
              value={dash.gap ?? "m"}
              options={[
                { value: "s", label: "Tight" },
                { value: "m", label: "Normal" },
                { value: "l", label: "Roomy" },
              ]}
              onChange={(v) => set({ gap: v as DashGap })}
            />
          </SettingsSection>
          <SettingsSection title="Look">
            <SettingSegmented
              label="Background"
              value={dash.background ?? "plain"}
              options={[
                { value: "plain", label: "Plain" },
                { value: "dots", label: "Dots" },
                { value: "grid", label: "Grid" },
                { value: "glow", label: "Glow" },
              ]}
              onChange={(v) => set({ background: v as DashBackground })}
            />
            <SettingSegmented
              label="Widgets"
              hint="Each widget can choose its own in its settings."
              value={dash.widgetStyle ?? "panel"}
              options={[
                { value: "panel", label: "Panel" },
                { value: "flush", label: "Flush" },
                { value: "transparent", label: "None" },
              ]}
              onChange={(v) => set({ widgetStyle: v as WidgetStyle })}
            />
            <div className="ws-row ws-row--inline">
              <span className="ws-row__label">Sidebar icon</span>
              <span className="ws-row__control dash-icon-wrap">
                <Button size="sm" variant="secondary" onClick={() => setIconOpen((o) => !o)}>
                  {dash.icon ? <LazyIcon name={dash.icon} size={14} color={dash.iconColor} /> : "Choose"}
                </Button>
                {iconOpen && (
                  <LazyIconPicker
                    current={dash.icon}
                    currentColor={dash.iconColor}
                    onPick={(icon) => store.updateDashboard(dash.id, (d) => ({ ...d, icon }))}
                    onPickColor={(iconColor) => store.updateDashboard(dash.id, (d) => ({ ...d, iconColor }))}
                    onClose={() => setIconOpen(false)}
                  />
                )}
              </span>
            </div>
          </SettingsSection>
        </Popover>
      )}
    </>
  );
}
