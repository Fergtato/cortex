/** The part of the page that can be seen, in the same coordinates as getBoundingClientRect. */
export interface View {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** What's visible now: the visual viewport, which stops at the on-screen keyboard (window.innerHeight doesn't on iOS). */
export function visibleArea(): View {
  const vv = window.visualViewport;
  return vv ? { top: vv.offsetTop, left: vv.offsetLeft, width: vv.width, height: vv.height } : { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight };
}

const GAP = 6;
const EDGE = 8;
const TALLEST = 380;
/** Under this much room below the caret, open above it if there's more there. */
const ROOM = 220;

/** Where a menu for the text at `caret` goes: beside the line, never over it, inside `view`. */
export function menuBox(caret: { top: number; bottom: number; left: number }, menu: { width: number; height: number }, view: View): { top: number; left: number; maxHeight: number; side: "top" | "bottom" } {
  const below = view.top + view.height - caret.bottom - GAP - EDGE;
  const above = caret.top - view.top - GAP - EDGE;
  const up = below < ROOM && above > below;
  const maxHeight = Math.max(0, Math.min(TALLEST, view.height - 2 * EDGE, up ? above : below));
  const height = Math.min(menu.height, maxHeight);
  // The line can itself be behind the keyboard for a moment, before iOS scrolls to it.
  const lowest = view.top + view.height - EDGE - height;
  return {
    top: Math.max(view.top + EDGE, Math.min(lowest, up ? caret.top - GAP - height : caret.bottom + GAP)),
    left: Math.max(view.left + EDGE, Math.min(caret.left - 4, view.left + view.width - menu.width - EDGE)),
    maxHeight,
    side: up ? "top" : "bottom",
  };
}
