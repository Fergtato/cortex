/** The app a path belongs to: its first segment ("/lists/l/home" → "lists"). */
const appOf = (path: string) => path.split(/[/?#]/).filter(Boolean)[0] ?? "";

/**
 * Where the phone top bar's back button goes: nowhere on an app's start page
 * (one crumb); back through history when the previous page was in the same
 * app; otherwise up to the previous crumb (a page opened from a link, a fresh
 * start, or an app reopened where it was left after switching apps).
 * `backPath` is the address history would go back to, when known.
 */
export function backTarget(
  crumbs: { label: string; to?: string }[],
  canGoBack: boolean,
  backPath?: string | null,
): "history" | string | null {
  if (crumbs.length <= 1) return null;
  const up = crumbs[crumbs.length - 2].to ?? null;
  if (!canGoBack) return up;
  const start = crumbs[0].to;
  if (backPath != null && start && appOf(backPath) !== appOf(start)) return up;
  return "history";
}
