import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { newId, PageFrame, useWidgetDefs, type DashboardHandle, type WidgetInstance } from "@cortex/core";
import { Button } from "@cortex/ui";
import type { Dashboard, Widget } from "../types";
import type { DashStore } from "../store";
import { clampSize, collides, inside, MAX_ROWS, placeAt, placeNew } from "../layout";
import { DashboardGrid } from "./DashboardGrid";
import { DashboardEmpty } from "./DashboardEmpty";

const edit = () => import("./edit");
const WidgetGallery = lazy(() => edit().then((m) => ({ default: m.WidgetGallery })));
const WidgetInspector = lazy(() => edit().then((m) => ({ default: m.WidgetInspector })));
const LayoutButton = lazy(() => edit().then((m) => ({ default: m.LayoutButton })));

interface Props {
  dash: Dashboard;
  store: DashStore;
  crumbs: ReactNode[];
}

/** What undo restores: the layout, never the name or icon. */
type Snapshot = Pick<Dashboard, "widgets" | "columns" | "rows" | "rowHeight" | "sizing" | "gap" | "background" | "widgetStyle">;
const snap = (d: Dashboard): Snapshot => ({ widgets: d.widgets, columns: d.columns, rows: d.rows, rowHeight: d.rowHeight, sizing: d.sizing, gap: d.gap, background: d.background, widgetStyle: d.widgetStyle });
const HISTORY = 50;

function useStacked(): boolean {
  const q = "(max-width: 639px)";
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return m;
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");

/**
 * One dashboard. View mode shows the widgets; Edit turns on the grid, the
 * gallery, the settings panel and the layout menu. Layout changes made while
 * editing go through `commit`, which keeps an undo history (Ctrl+Z / Ctrl+Shift+Z).
 * Keyboard: Tab to a widget, arrows move it, Shift+arrows resize, Enter opens
 * its settings, Delete removes, Ctrl+D duplicates, Escape steps back out.
 */
export function DashboardView({ dash, store, crumbs }: Props) {
  const defs = useWidgetDefs();
  const stacked = useStacked();
  const [editing, setEditing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [gallery, setGallery] = useState<{ at?: { x: number; y: number } } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null);
  const dashRef = useRef(dash);
  dashRef.current = dash;

  // Undo history, kept for this visit to the dashboard.
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const coalesce = useRef<{ key: string; at: number } | null>(null);
  const [, bump] = useState(0);

  const commit = useCallback(
    (fn: (d: Dashboard) => Dashboard, key?: string) => {
      const now = Date.now();
      const merge = key && coalesce.current?.key === key && now - coalesce.current.at < 1200;
      if (!merge) {
        past.current = [...past.current.slice(-(HISTORY - 1)), snap(dashRef.current)];
        future.current = [];
        bump((n) => n + 1);
      }
      coalesce.current = key ? { key, at: now } : null;
      store.updateDashboard(dash.id, fn);
    },
    [store, dash.id],
  );

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(snap(dashRef.current));
    coalesce.current = null;
    store.updateDashboard(dash.id, (d) => ({ ...d, ...prev }));
    bump((n) => n + 1);
  }, [store, dash.id]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(snap(dashRef.current));
    coalesce.current = null;
    store.updateDashboard(dash.id, (d) => ({ ...d, ...next }));
    bump((n) => n + 1);
  }, [store, dash.id]);

  // What widgets may do to this dashboard (see DashboardHandle in @cortex/core).
  const handle: DashboardHandle = useMemo(
    () => ({
      id: dash.id,
      columns: dash.columns,
      rows: dash.rows,
      widgets: dash.widgets,
      patchWidget: (widgetId, patch) =>
        store.updateDashboard(dash.id, (d) => ({ ...d, widgets: d.widgets.map((w) => (w.id === widgetId ? { ...w, config: { ...w.config, ...patch } } : w)) })),
      setWidgets: (fn) => store.updateDashboard(dash.id, (d) => ({ ...d, widgets: fn(d.widgets) })),
    }),
    [dash.id, dash.columns, dash.rows, dash.widgets, store],
  );

  const flash = useCallback((text: string, undoable = false) => setToast({ text, undo: undoable }), []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(t);
  }, [toast]);

  /** Adds a widget: at a clicked cell, else the first free spot (growing the grid when full). */
  const addWidget = useCallback(
    (type: string, opts: { at?: { x: number; y: number }; configure?: boolean } = {}) => {
      const def = defs[type];
      const d = dashRef.current;
      if (!def) return;
      let rect = opts.at ? placeAt(d.widgets, d.columns, d.rows, def, opts.at) : null;
      let rows = d.rows;
      if (!rect) {
        const placed = placeNew(d.widgets, d.columns, d.rows, def);
        if (!placed) return flash("No room left on this dashboard. Remove a widget or add columns.");
        rect = placed.rect;
        rows = placed.rows;
      }
      const widget: Widget = { id: newId(), type, ...rect, config: structuredCloneSafe(def.defaultConfig) };
      commit((cur) => ({ ...cur, rows: Math.max(cur.rows, rows), widgets: [...cur.widgets, widget] }));
      setEditing(true);
      setSelectedId(opts.configure ? widget.id : null);
      if (!opts.configure) flash(`Added ${def.label}`);
      // Bring it into view (scroll dashboards, or a long page on phones).
      requestAnimationFrame(() => document.querySelector(`[data-widget="${widget.id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    },
    [defs, commit, flash],
  );

  const removeWidget = useCallback(
    (id: string) => {
      const w = dashRef.current.widgets.find((x) => x.id === id);
      if (!w) return;
      commit((cur) => ({ ...cur, widgets: cur.widgets.filter((x) => x.id !== id) }));
      setSelectedId((s) => (s === id ? null : s));
      flash(`Removed ${w.frame?.title || defs[w.type]?.label || "widget"}`, true);
    },
    [commit, defs, flash],
  );

  const duplicateWidget = useCallback(
    (id: string) => {
      const d = dashRef.current;
      const w = d.widgets.find((x) => x.id === id);
      if (!w) return;
      // Prefer the spot right of it or below it, else anywhere.
      const size = { w: w.w, h: w.h };
      const near = [
        { x: w.x + w.w, y: w.y },
        { x: w.x, y: w.y + w.h },
      ]
        .map((p) => ({ ...p, ...size }))
        .find((r) => inside(r, d.columns, d.rows) && !collides(r, d.widgets));
      const placed = near ? { rect: near, rows: d.rows } : placeNew(d.widgets, d.columns, d.rows, defs[w.type], size);
      if (!placed) return flash("No room for a copy. Remove a widget or add columns.");
      const copy: Widget = { ...w, id: newId(), ...placed.rect, config: structuredCloneSafe(w.config), frame: w.frame ? { ...w.frame } : undefined };
      commit((cur) => ({ ...cur, rows: Math.max(cur.rows, placed.rows), widgets: [...cur.widgets, copy] }));
      setSelectedId(copy.id);
    },
    [commit, defs, flash],
  );

  /** Arrow keys on a focused widget: move (or resize with Shift) one cell. */
  const onWidgetKey = useCallback(
    (e: ReactKeyboardEvent, w: WidgetInstance) => {
      if (typing(e.target) || e.target !== e.currentTarget) return;
      const d = dashRef.current;
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] as [number, number] | undefined;
      if (step) {
        e.preventDefault();
        const maxRows = d.sizing === "fit" ? d.rows : MAX_ROWS;
        const r = e.shiftKey
          ? { x: w.x, y: w.y, ...clampSize({ w: w.w + step[0], h: w.h + step[1] }, defs[w.type], d.columns - w.x, maxRows - w.y) }
          : { x: w.x + step[0], y: w.y + step[1], w: w.w, h: w.h };
        if (!inside(r, d.columns, maxRows) || collides(r, d.widgets, w.id)) return;
        commit((cur) => ({ ...cur, rows: Math.max(cur.rows, r.y + r.h), widgets: cur.widgets.map((x) => (x.id === w.id ? { ...x, ...r } : x)) }), `key:${w.id}:${e.shiftKey ? "size" : "move"}`);
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setSelectedId(w.id);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removeWidget(w.id);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateWidget(w.id);
      }
    },
    [commit, defs, removeWidget, duplicateWidget],
  );

  // Page-level keys while editing: undo/redo, Escape steps back.
  useEffect(() => {
    if (!editing) return;
    function onKey(e: KeyboardEvent) {
      if (gallery) return; // the gallery handles its own keys
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !typing(e.target)) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y" && !typing(e.target)) {
        e.preventDefault();
        redo();
      } else if (e.key === "Escape" && !e.defaultPrevented) {
        if (document.querySelector(".cx-dialog-scrim, .icon-picker")) return;
        if (selectedId) setSelectedId(null);
        else if (!typing(e.target)) setEditing(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, gallery, selectedId, undo, redo]);

  // Leaving edit mode drops the selection; leaving the page forgets the history.
  useEffect(() => {
    if (!editing) setSelectedId(null);
  }, [editing]);

  const selected = selectedId ? dash.widgets.find((w) => w.id === selectedId) : undefined;
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null);
  }, [selectedId, selected]);

  const actions = editing ? (
    <>
      <span className="dash-history" role="group" aria-label="History">
        <Button size="sm" variant="ghost" icon="undo" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!past.current.length} onClick={undo} />
        <Button size="sm" variant="ghost" icon="redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!future.current.length} onClick={redo} />
      </span>
      <Suspense fallback={<Button size="sm" variant="ghost" icon="grid" disabled>Layout</Button>}>
        <LayoutButton dash={dash} store={store} commit={commit} />
      </Suspense>
      <Button size="sm" variant="secondary" icon="plus" onClick={() => setGallery({})}>
        Add widget
      </Button>
      <Button size="sm" variant="primary" icon="check" onClick={() => setEditing(false)}>
        Done
      </Button>
    </>
  ) : (
    <Button size="sm" variant="secondary" icon="pencil" onMouseEnter={() => void edit()} onFocus={() => void edit()} onClick={() => setEditing(true)}>
      Edit
    </Button>
  );

  const bg = dash.background ?? "plain";
  const empty = dash.widgets.length === 0;

  return (
    <PageFrame crumbs={crumbs} actions={actions} canvas="plain">
      <div className={`home-root dash-view dash-${dash.sizing}${editing ? " is-editing" : ""}${selected ? " has-inspector" : ""}`} data-bg={bg}>
        {empty && !editing ? (
          <DashboardEmpty dash={dash} commit={commit} onAdd={() => setGallery({})} />
        ) : (
          <DashboardGrid
            dash={dash}
            handle={handle}
            editing={editing}
            selectedId={selectedId}
            stacked={stacked}
            onSelect={setSelectedId}
            onAddAt={(at) => setGallery({ at })}
            onCommit={commit}
            onRemove={removeWidget}
            onDuplicate={duplicateWidget}
            onKeyDown={onWidgetKey}
          />
        )}
        {editing && empty && (
          <div className="dash-edit-hint">
            <span>Click a cell or</span>
            <Button size="sm" variant="secondary" icon="plus" onClick={() => setGallery({})}>
              Add widget
            </Button>
          </div>
        )}
      </div>

      {editing && selected && (
        <Suspense fallback={null}>
          <WidgetInspector
            key={selected.id}
            widget={selected}
            dash={dash}
            commit={commit}
            onClose={() => setSelectedId(null)}
            onRemove={() => removeWidget(selected.id)}
            onDuplicate={() => duplicateWidget(selected.id)}
          />
        </Suspense>
      )}

      {gallery && (
        <Suspense fallback={null}>
          <WidgetGallery
            onClose={() => setGallery(null)}
            onAdd={(type, configure) => {
              const at = gallery.at;
              setGallery(null);
              addWidget(type, { at, configure });
            }}
          />
        </Suspense>
      )}

      {toast && (
        <div className="cx-toast dash-toast" role="status" aria-live="polite">
          <span className="cx-toast__text">{toast.text}</span>
          {toast.undo && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                undo();
                setToast(null);
              }}
            >
              Undo
            </Button>
          )}
          <Button size="sm" variant="ghost" icon="x" aria-label="Dismiss" onClick={() => setToast(null)} />
        </div>
      )}
    </PageFrame>
  );
}

/** Widget configs are plain JSON; copy them so two widgets never share arrays. */
function structuredCloneSafe<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}
