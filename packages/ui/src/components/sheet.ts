/**
 * Phone sheets: the shared overlay layer stack and the drag-to-dismiss rule.
 * Popovers, menus, modals and `useDialog` register here, so swipe back and
 * the floating bar can tell when something is open over the page.
 */

const layers: symbol[] = [];

const mirror = () => {
  if (typeof document !== "undefined") document.documentElement.toggleAttribute("data-sheet-open", layers.length > 0);
};

/** Adds an open layer; returns its removal. */
export function pushLayer(id: symbol): () => void {
  layers.push(id);
  mirror();
  return () => {
    const i = layers.lastIndexOf(id);
    if (i >= 0) layers.splice(i, 1);
    mirror();
  };
}

/** The layer that should react to Escape (the last one opened). */
export const topLayer = (): symbol | undefined => layers[layers.length - 1];

/**
 * True while any floating layer is open: one on the shared stack, or a
 * module's own popover (Lists, Notes) or the sidebar drawer, found by class.
 */
export function isLayerOpen(): boolean {
  if (layers.length > 0) return true;
  if (typeof document === "undefined") return false;
  return !!document.querySelector(".cx-dialog-scrim, .cx-pop, .cx-sheet-scrim, [data-layer-open]");
}

/**
 * Whether letting go of a sheet dragged down by `dy` px, moving at
 * `velocityPxPerMs`, should close it: past a quarter of the sheet (120px at
 * most), or a quick flick past 40px.
 */
export function shouldDismiss(dy: number, velocityPxPerMs: number, sheetHeight: number): boolean {
  if (dy <= 0) return false;
  return dy > Math.min(120, sheetHeight * 0.25) || (dy > 40 && velocityPxPerMs > 0.5);
}

/**
 * focus handler for a sheet: once the keyboard has opened (iOS animates it
 * for about 250ms), scrolls the focused field into the sheet's visible part.
 */
export function revealFocused(e: { target: EventTarget | null }): void {
  const el = e.target;
  if (!(el instanceof HTMLElement) || !el.matches("input, textarea, select, [contenteditable]")) return;
  window.setTimeout(() => el.scrollIntoView({ block: "nearest" }), 300);
}
