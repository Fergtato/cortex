import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useWidgetDefs, type DashboardHandle } from "@cortex/core";
import { GAP_PX, type Dashboard, type Widget } from "../types";
import { clampSize, collides, inside, MAX_ROWS, type Rect } from "../layout";
import { WidgetFrame, type ResizeEdges } from "./WidgetFrame";

/** Pointer travel (px) before a press on a widget becomes a drag. */
const DRAG_SLOP = 4;

interface Drag {
  mode: "move" | "resize";
  id: string;
  startX: number;
  startY: number;
  orig: Rect;
  /** The widget's box relative to the grid when the drag began. */
  box: { left: number; top: number; width: number; height: number };
  pitchX: number;
  pitchY: number;
  edges: ResizeEdges;
  active: boolean;
  dx: number;
  dy: number;
  ghost: Rect;
  valid: boolean;
  /** Last valid resize target: the widget live-resizes to it. */
  lastValid: Rect;
}

export interface GridProps {
  dash: Dashboard;
  handle: DashboardHandle;
  editing: boolean;
  selectedId: string | null;
  /** Phones stack widgets in one column; arranging needs a wider screen. */
  stacked: boolean;
  onSelect: (id: string | null) => void;
  onAddAt: (cell: { x: number; y: number }) => void;
  /** A tracked layout change (undo history). */
  onCommit: (fn: (d: Dashboard) => Dashboard) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onKeyDown: (e: ReactKeyboardEvent, widget: Widget) => void;
}

const area = (r: Rect) =>
  ({
    gridColumn: `${r.x + 1} / span ${r.w}`,
    gridRow: `${r.y + 1} / span ${r.h}`,
    // --dash-h / --dash-order drive the single-column phone layout (home.css).
    "--dash-h": r.h,
    "--dash-order": r.y * 100 + r.x,
  }) as CSSProperties;

/**
 * The bento grid: a columns × rows CSS grid where widgets span whole cells.
 * Editing shows every cell; press and drag a widget to move it (it lifts and
 * follows the pointer while a ghost shows where it will land), drag an edge
 * or the corner to resize (the widget reflows live), click an empty cell to
 * add there. Every change goes through `onCommit`, so it can be undone.
 */
export function DashboardGrid({ dash, handle, editing, selectedId, stacked, onSelect, onAddAt, onCommit, onRemove, onDuplicate, onKeyDown }: GridProps) {
  const defs = useWidgetDefs();
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const dashRef = useRef(dash);
  dashRef.current = dash;

  const { columns: cols, rows, rowHeight, sizing } = dash;
  const fit = sizing === "fit";
  const gap = GAP_PX[dash.gap ?? "m"];

  const begin = useCallback(
    (widget: Widget, e: ReactPointerEvent, mode: Drag["mode"], edges: ResizeEdges) => {
      if (e.button !== 0 || stacked) return;
      const grid = gridRef.current;
      const el = (e.currentTarget as HTMLElement).closest<HTMLElement>(".dash-widget");
      if (!grid || !el) return;
      if (mode === "resize") {
        e.preventDefault();
        e.stopPropagation();
      }
      const g = grid.getBoundingClientRect();
      const b = el.getBoundingClientRect();
      const cellW = (g.width - gap * (cols - 1)) / cols;
      const cellH = fit ? (g.height - gap * (rows - 1)) / rows : rowHeight;
      const rect = { x: widget.x, y: widget.y, w: widget.w, h: widget.h };
      const d: Drag = {
        mode,
        id: widget.id,
        startX: e.clientX,
        startY: e.clientY,
        orig: rect,
        box: { left: b.left - g.left, top: b.top - g.top, width: b.width, height: b.height },
        pitchX: cellW + gap,
        pitchY: cellH + gap,
        edges,
        active: mode === "resize",
        dx: 0,
        dy: 0,
        ghost: rect,
        valid: true,
        lastValid: rect,
      };
      dragRef.current = d;
      setDrag(d);
    },
    [stacked, gap, cols, rows, fit, rowHeight],
  );

  useEffect(() => {
    if (!drag) return;
    const maxRows = fit ? rows : MAX_ROWS;

    function onMove(e: PointerEvent) {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.active && Math.hypot(dx, dy) < DRAG_SLOP) return;
      const others = dashRef.current.widgets;
      const def = defs[others.find((w) => w.id === d.id)?.type ?? ""];
      let ghost: Rect;
      if (d.mode === "move") {
        ghost = {
          ...d.orig,
          x: Math.max(0, Math.min(cols - d.orig.w, Math.round((d.box.left + dx) / d.pitchX))),
          y: Math.max(0, Math.min(maxRows - d.orig.h, Math.round((d.box.top + dy) / d.pitchY))),
        };
      } else {
        // A box of n cells is n pitches minus one gap wide.
        const want = {
          w: d.edges.e ? Math.max(1, Math.round((d.box.width + dx + gap) / d.pitchX)) : d.orig.w,
          h: d.edges.s ? Math.max(1, Math.round((d.box.height + dy + gap) / d.pitchY)) : d.orig.h,
        };
        const size = clampSize(want, def, cols - d.orig.x, maxRows - d.orig.y);
        ghost = { ...d.orig, ...size };
      }
      const valid = inside(ghost, cols, maxRows) && !collides(ghost, others, d.id);
      const next: Drag = { ...d, active: true, dx, dy, ghost, valid, lastValid: valid ? ghost : d.lastValid };
      dragRef.current = next;
      setDrag(next);
    }

    function onUp() {
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!d) return;
      if (!d.active) {
        if (d.mode === "move") onSelect(d.id);
        return;
      }
      const target = d.mode === "resize" ? d.lastValid : d.valid ? d.ghost : null;
      if (!target) return;
      const same = target.x === d.orig.x && target.y === d.orig.y && target.w === d.orig.w && target.h === d.orig.h;
      if (same) return;
      onCommit((cur) => ({
        ...cur,
        rows: Math.max(cur.rows, target.y + target.h),
        widgets: cur.widgets.map((w) => (w.id === d.id ? { ...w, ...target } : w)),
      }));
    }

    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      dragRef.current = null;
      setDrag(null);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey, true);
    };
    // One listener set per drag session; the handlers read the latest drag from the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.id, drag?.mode, drag ? 1 : 0]);

  // In scroll mode a drag below the last row adds rows, so show them while dragging.
  const shownRows = drag?.active && !fit ? Math.max(rows, drag.ghost.y + drag.ghost.h) : rows;

  const cells: { x: number; y: number; free: boolean }[] = [];
  if (editing && !stacked) {
    for (let y = 0; y < shownRows; y++) {
      for (let x = 0; x < cols; x++) cells.push({ x, y, free: !collides({ x, y, w: 1, h: 1 }, dash.widgets) });
    }
  }

  const look = dash.widgetStyle ?? "panel";

  return (
    <div
      ref={gridRef}
      className={`dash-grid dash-${sizing}${editing ? " editing" : ""}${drag?.active ? " is-dragging" : ""}`}
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: fit ? `repeat(${shownRows}, minmax(0, 1fr))` : `repeat(${shownRows}, ${rowHeight}px)`,
        gap,
        ["--dash-gap" as string]: `${gap}px`,
        ["--dash-row" as string]: `${rowHeight}px`,
      }}
      onPointerDown={(e) => {
        if (editing && e.target === e.currentTarget) onSelect(null);
      }}
    >
      {cells.map((c) => (
        <div key={`${c.x}:${c.y}`} className={`dash-cell${c.free ? " is-free" : ""}`} style={area({ ...c, w: 1, h: 1 })}>
          {c.free && (
            <button type="button" className="dash-cell-add" title="Add a widget here" aria-label={`Add a widget at column ${c.x + 1}, row ${c.y + 1}`} onClick={() => onAddAt(c)} tabIndex={-1}>
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
                <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" fill="none" />
              </svg>
            </button>
          )}
        </div>
      ))}

      {dash.widgets.map((w) => {
        const mine = drag?.id === w.id && drag.active ? drag : null;
        const rect = mine?.mode === "resize" ? mine.lastValid : w;
        return (
          <WidgetFrame
            key={w.id}
            widget={w}
            def={defs[w.type]}
            dash={handle}
            editing={editing}
            selected={editing && selectedId === w.id}
            defaultStyle={look}
            lift={mine?.mode === "move" ? { dx: mine.dx, dy: mine.dy } : null}
            resizing={mine?.mode === "resize"}
            style={area(rect)}
            onPointerDown={(e) => begin(w, e, "move", { e: false, s: false })}
            onResizeStart={(e, edges) => begin(w, e, "resize", edges)}
            onSettings={() => onSelect(w.id)}
            onDuplicate={() => onDuplicate(w.id)}
            onRemove={() => onRemove(w.id)}
            onKeyDown={(e) => onKeyDown(e, w)}
          />
        );
      })}

      {drag?.active && <div className={`dash-ghost${drag.valid ? "" : " invalid"}`} style={area(drag.ghost)} aria-hidden />}
    </div>
  );
}
