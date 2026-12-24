/**
 * The on-screen keyboard. iOS doesn't resize the page when the keyboard opens;
 * it shrinks the visual viewport. Sheets and the floating bar use `--kb` (the
 * keyboard's height) to sit above it, and `data-kb` on <html> while it's open.
 */

/** Below this, a change in the visual viewport is a toolbar or the address bar, not the keyboard. */
const MIN_KEYBOARD = 80;

/** Height the keyboard covers: the layout height minus what's visible above it (and any scroll under it). */
export function keyboardInset(layoutHeight: number, viewportHeight: number, viewportOffsetTop: number): number {
  const inset = Math.round(layoutHeight - viewportHeight - viewportOffsetTop);
  return inset < MIN_KEYBOARD ? 0 : inset;
}

/**
 * Whether the keyboard is up. Read from the viewport's height alone: iOS pans
 * the visual viewport to reveal a low field, which shrinks the inset above
 * but leaves the keyboard open.
 */
export function keyboardOpen(layoutHeight: number, viewportHeight: number): boolean {
  return layoutHeight - viewportHeight >= MIN_KEYBOARD;
}

/** Keeps `--kb` and `data-kb` on <html> current. Call once at startup; returns a cleanup. */
export function installKeyboardInset(): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  const root = document.documentElement;
  const update = () => {
    const kb = keyboardInset(window.innerHeight, vv.height, vv.offsetTop);
    root.style.setProperty("--kb", `${kb}px`);
    root.toggleAttribute("data-kb", keyboardOpen(window.innerHeight, vv.height));
  };
  update();
  vv.addEventListener("resize", update);
  vv.addEventListener("scroll", update);
  window.addEventListener("orientationchange", update);
  return () => {
    vv.removeEventListener("resize", update);
    vv.removeEventListener("scroll", update);
    window.removeEventListener("orientationchange", update);
  };
}
