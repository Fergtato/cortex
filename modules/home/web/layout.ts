import type { WidgetDef } from "@cortex/core";
import type { Widget } from "./types";

/*
 * Grid geometry for dashboards, kept pure so the grid, the gallery and
 * keyboard moves share one set of rules: cells are whole, widgets never
 * overlap, nothing leaves the grid.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  w: number;
  h: number;
}

export const MAX_COLS = 24;
export const MAX_ROWS = 48;

export function overlaps(a: Rect, b: Rect): boolean {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}

export function collides(rect: Rect, widgets: readonly (Rect & { id?: string })[], ignoreId: string | null = null): boolean {
  return widgets.some((w) => w.id !== ignoreId && overlaps(rect, w));
}

export function inside(rect: Rect, cols: number, rows: number): boolean {
  return rect.x >= 0 && rect.y >= 0 && rect.w >= 1 && rect.h >= 1 && rect.x + rect.w <= cols && rect.y + rect.h <= rows;
}

export function minSizeOf(def: WidgetDef | undefined): Size {
  return { w: Math.max(1, def?.minSize?.w ?? 1), h: Math.max(1, def?.minSize?.h ?? 1) };
}

export function maxSizeOf(def: WidgetDef | undefined, cols: number, rows: number): Size {
  return { w: Math.min(cols, def?.maxSize?.w ?? cols), h: Math.min(rows, def?.maxSize?.h ?? rows) };
}

/** Clamps a size to the widget's limits and the grid. */
export function clampSize(size: Size, def: WidgetDef | undefined, cols: number, rows: number): Size {
  const min = minSizeOf(def);
  const max = maxSizeOf(def, cols, rows);
  return { w: Math.max(Math.min(min.w, cols), Math.min(size.w, max.w)), h: Math.max(Math.min(min.h, rows), Math.min(size.h, max.h)) };
}

/** First free top-left spot (reading order) where `size` fits, or null. */
export function firstFit(widgets: readonly Widget[], cols: number, rows: number, size: Size): Rect | null {
  for (let y = 0; y + size.h <= rows; y++) {
    for (let x = 0; x + size.w <= cols; x++) {
      const r = { x, y, ...size };
      if (!collides(r, widgets)) return r;
    }
  }
  return null;
}

/**
 * Where a new widget goes: its preferred size in the first free spot; else
 * a smaller size down to its minimum; else (when allowed) below everything,
 * growing the grid. Returns the rect and the row count the grid needs.
 */
export function placeNew(widgets: readonly Widget[], cols: number, rows: number, def: WidgetDef | undefined, preferred?: Size): { rect: Rect; rows: number } | null {
  const want = clampSize(preferred ?? def?.defaultSize ?? { w: 3, h: 2 }, def, cols, MAX_ROWS);
  const min = minSizeOf(def);
  const hit = firstFit(widgets, cols, rows, want);
  if (hit) return { rect: hit, rows };
  // Shrink height first (widgets read better wide), then width.
  for (let h = want.h; h >= Math.min(min.h, want.h); h--) {
    for (let w = want.w; w >= Math.min(min.w, want.w); w--) {
      const r = firstFit(widgets, cols, rows, { w, h });
      if (r) return { rect: r, rows };
    }
  }
  const bottom = widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);
  if (bottom + want.h > MAX_ROWS) return null;
  return { rect: { x: 0, y: bottom, ...want }, rows: Math.max(rows, bottom + want.h) };
}

/** Places a widget at a clicked cell: as big as fits there, up to its preferred size. */
export function placeAt(widgets: readonly Widget[], cols: number, rows: number, def: WidgetDef | undefined, at: { x: number; y: number }): Rect | null {
  const want = clampSize(def?.defaultSize ?? { w: 3, h: 2 }, def, cols, rows);
  for (let h = Math.min(want.h, rows - at.y); h >= 1; h--) {
    for (let w = Math.min(want.w, cols - at.x); w >= 1; w--) {
      const r = { ...at, w, h };
      if (!collides(r, widgets)) return r;
    }
  }
  return null;
}

export interface SizePreset extends Size {
  id: string;
  label: string;
}

/** Size choices for the settings panel: small, default, large, wide, tall (deduplicated, within limits). */
export function sizePresets(def: WidgetDef | undefined, cols: number, rows: number): SizePreset[] {
  const d = def?.defaultSize ?? { w: 3, h: 2 };
  const min = minSizeOf(def);
  const raw: SizePreset[] = [
    { id: "s", label: "Small", w: Math.max(min.w, Math.ceil(d.w * 0.66)), h: Math.max(min.h, Math.ceil(d.h * 0.66)) },
    { id: "m", label: "Medium", ...d },
    { id: "l", label: "Large", w: Math.round(d.w * 1.5), h: Math.round(d.h * 1.5) },
    { id: "wide", label: "Wide", w: d.w * 2, h: d.h },
    { id: "tall", label: "Tall", w: d.w, h: d.h * 2 },
  ];
  const seen = new Set<string>();
  const out: SizePreset[] = [];
  for (const p of raw) {
    const s = clampSize(p, def, cols, Math.max(rows, MAX_ROWS));
    const k = `${s.w}x${s.h}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...p, ...s });
  }
  return out;
}

/**
 * Resizes a widget in place when it can; otherwise moves it to the first spot
 * where the new size fits. Returns the new rect and the rows the grid needs.
 */
export function resizeTo(widgets: readonly Widget[], id: string, size: Size, cols: number, rows: number, growRows: boolean): { rect: Rect; rows: number } | null {
  const me = widgets.find((w) => w.id === id);
  if (!me) return null;
  const others = widgets.filter((w) => w.id !== id);
  const inPlace = { x: Math.min(me.x, cols - size.w), y: me.y, ...size };
  const maxRows = growRows ? MAX_ROWS : rows;
  if (inPlace.x >= 0 && inPlace.y + size.h <= maxRows && !collides(inPlace, others)) return { rect: inPlace, rows: Math.max(rows, inPlace.y + size.h) };
  const hit = firstFit(others, cols, rows, size);
  if (hit) return { rect: hit, rows };
  if (!growRows) return null;
  const bottom = others.reduce((m, w) => Math.max(m, w.y + w.h), 0);
  if (bottom + size.h > MAX_ROWS) return null;
  return { rect: { x: 0, y: bottom, ...size }, rows: Math.max(rows, bottom + size.h) };
}

/** The lowest row any widget reaches. */
export function usedRows(widgets: readonly Rect[]): number {
  return widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);
}

export function usedCols(widgets: readonly Rect[]): number {
  return widgets.reduce((m, w) => Math.max(m, w.x + w.w), 0);
}
