/**
 * Swipe from the left edge to go back (an installed web app on iOS has no
 * browser gesture for it). The page follows the finger; letting go past a
 * third of the screen, or with a quick flick, goes back.
 */

export interface SwipeState {
  startX: number;
  dx: number;
  dy: number;
  ms: number;
  width: number;
  canGoBack: boolean;
  sheetOpen: boolean;
  /** The touch began inside something that uses horizontal swipes itself (Canvas). */
  ownSwipe: boolean;
}

const EDGE = 20;

export function swipeBackDecision(s: SwipeState): "back" | "cancel" | "ignore" {
  if (s.startX > EDGE || !s.canGoBack || s.sheetOpen || s.ownSwipe) return "ignore";
  if (s.dx <= 0 || Math.abs(s.dy) > s.dx / 2) return "ignore";
  if (s.dx > s.width * 0.35 || (s.dx > 50 && s.dx / Math.max(1, s.ms) > 0.6)) return "back";
  return "cancel";
}

/** True when the touch starts somewhere that owns horizontal swipes. */
function ownsSwipe(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  if (!el) return false;
  if (el.closest("[data-own-swipe], .cv-stage")) return true;
  // The Notes editor while text is selected: the drag adjusts the selection.
  if (el.closest(".ProseMirror")) {
    const sel = window.getSelection();
    return !!sel && !sel.isCollapsed;
  }
  return false;
}

/**
 * Attaches the gesture to `page` (the shell's main column). `canGoBack` and
 * `sheetOpen` are read when a touch starts. Returns a cleanup.
 */
export function attachSwipeBack(page: HTMLElement, canGoBack: () => boolean, sheetOpen: () => boolean): () => void {
  let start: { x: number; y: number; t: number; own: boolean } | null = null;
  let dragging = false;
  const root = document.documentElement;

  const reset = (animate: boolean) => {
    page.style.transition = animate ? "transform var(--dur-2) var(--ease-out)" : "";
    page.style.transform = "";
    const done = () => {
      page.style.transition = "";
      root.removeAttribute("data-swiping");
    };
    if (animate) window.setTimeout(done, 200);
    else done();
  };

  const onStart = (e: TouchEvent) => {
    const t = e.touches[0];
    start = e.touches.length === 1 && t.clientX <= EDGE ? { x: t.clientX, y: t.clientY, t: e.timeStamp, own: ownsSwipe(e.target) } : null;
    if (start && (start.own || !canGoBack() || sheetOpen())) start = null;
    dragging = false;
  };
  const onMove = (e: TouchEvent) => {
    if (!start) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!dragging) {
      if (Math.abs(dy) > Math.max(8, dx / 2)) return void (start = null); // a scroll
      if (dx < 8) return;
      dragging = true;
      root.setAttribute("data-swiping", "");
      page.style.transition = "none";
    }
    e.preventDefault();
    page.style.transform = `translateX(${Math.max(0, dx)}px)`;
  };
  const onEnd = (e: TouchEvent) => {
    if (!start) return;
    const t = e.changedTouches[0];
    const s = start;
    start = null;
    if (!dragging) return;
    dragging = false;
    const decision = swipeBackDecision({
      startX: s.x,
      dx: t.clientX - s.x,
      dy: t.clientY - s.y,
      ms: e.timeStamp - s.t,
      width: window.innerWidth,
      canGoBack: canGoBack(),
      sheetOpen: sheetOpen(),
      ownSwipe: s.own,
    });
    if (decision !== "back") return reset(true);
    page.style.transition = "transform var(--dur-2) var(--ease-out)";
    page.style.transform = "translateX(100%)";
    window.setTimeout(() => {
      window.history.back();
      // The previous page renders in place; bring the column back without a slide.
      window.setTimeout(() => reset(false), 30);
    }, 160);
  };
  const onCancel = () => {
    if (dragging) reset(true);
    start = null;
    dragging = false;
  };

  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: false });
  document.addEventListener("touchend", onEnd, { passive: true });
  document.addEventListener("touchcancel", onCancel, { passive: true });
  return () => {
    document.removeEventListener("touchstart", onStart);
    document.removeEventListener("touchmove", onMove);
    document.removeEventListener("touchend", onEnd);
    document.removeEventListener("touchcancel", onCancel);
    reset(false);
  };
}
