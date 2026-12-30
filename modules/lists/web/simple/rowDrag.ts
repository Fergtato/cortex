import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/*
 * Dragging list items by their grip, with pointer events so a finger works
 * like a mouse. The row itself is never `draggable`: a title input inside a
 * draggable element can't place its caret or select text (Firefox sends the
 * caret to the end, Chromium starts a drag instead of a selection).
 */

export type DropZone = "before" | "after";
export type Nest = "in" | "out" | null;

/** Where a dragged row would land: by another row, or at the end of a section. */
export type DropTarget = { row: string; zone: DropZone; nest: Nest } | { section: string | null };

export interface RowBox {
  top: number;
  height: number;
  left: number;
}

/** Right of the tick box under a top-level item nests; the left edge under a subtask lifts out. */
export function dropAt(box: RowBox, x: number, y: number, can: { nestIn: boolean; nestOut: boolean }): { zone: DropZone; nest: Nest } {
  const zone = y - box.top < box.height / 2 ? "before" : "after";
  const left = x - box.left;
  const nest = zone === "after" && can.nestIn && left > 64 ? "in" : zone === "after" && can.nestOut && left < 28 ? "out" : null;
  return { zone, nest };
}

/** How far to scroll per frame when the pointer is near an edge (0 in the middle). */
export function edgeScroll(y: number, top: number, bottom: number, edge = 72, max = 14): number {
  if (y < top + edge) return -Math.ceil(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.ceil(max * Math.min(1, (y - (bottom - edge)) / edge));
  return 0;
}

function scrollerOf(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement as HTMLElement;
}

const same = (a: DropTarget | null, b: DropTarget | null) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `can` says what nesting is allowed for a dragged row over another; `onDrop`
 * runs once, on release over a target. Rows carry `data-item`, sections
 * `data-section` (empty for the items above the first one).
 */
export function useRowDrag(can: (dragged: string, over: string) => { nestIn: boolean; nestOut: boolean }, onDrop: (dragged: string, target: DropTarget) => void) {
  const [drag, setDrag] = useState<{ id: string; target: DropTarget | null } | null>(null);
  const latest = useRef({ can, onDrop });
  latest.current = { can, onDrop };
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const start = (id: string, e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary || stop.current) return;
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
    const pointer = e.pointerId;
    const from = { x: e.clientX, y: e.clientY };
    let at = from;
    let moving = false;
    let target: DropTarget | null = null;
    let frame = 0;
    const scroller = scrollerOf(e.currentTarget);

    const aim = () => {
      const el = document.elementFromPoint(at.x, at.y);
      const row = el?.closest<HTMLElement>("[data-item]");
      const section = el?.closest<HTMLElement>("[data-section]");
      let next: DropTarget | null = null;
      if (row) {
        const over = row.dataset.item!;
        if (over !== id) next = { row: over, ...dropAt(row.getBoundingClientRect(), at.x, at.y, latest.current.can(id, over)) };
      } else if (section) next = { section: section.dataset.section || null };
      if (same(next, target)) return;
      target = next;
      setDrag({ id, target });
    };
    const tick = () => {
      const page = scroller === document.scrollingElement;
      const box = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      const by = edgeScroll(at.y, Math.max(0, box.top), Math.min(window.innerHeight, box.bottom));
      if (by) {
        scroller.scrollTop += by;
        aim();
      }
      frame = requestAnimationFrame(tick);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      at = { x: ev.clientX, y: ev.clientY };
      if (!moving) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < 4) return;
        moving = true;
        setDrag({ id, target: null });
        frame = requestAnimationFrame(tick);
      }
      aim();
    };
    const end = (drop: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      cancelAnimationFrame(frame);
      stop.current = null;
      setDrag(null);
      if (drop && moving && target) latest.current.onDrop(id, target);
    };
    const up = (ev: PointerEvent) => ev.pointerId === pointer && end(true);
    const cancel = (ev: PointerEvent) => ev.pointerId === pointer && end(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = () => end(false);
  };

  return { drag, start };
}
