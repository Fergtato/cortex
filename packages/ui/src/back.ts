/**
 * Where the phone top bar's back button goes: nowhere on an app's start page
 * (one crumb), back through history when the app has some, otherwise up to
 * the previous crumb (a page opened from a link or a fresh start).
 */
export function backTarget(crumbs: { label: string; to?: string }[], canGoBack: boolean): "history" | string | null {
  if (crumbs.length <= 1) return null;
  if (canGoBack) return "history";
  return crumbs[crumbs.length - 2].to ?? null;
}
