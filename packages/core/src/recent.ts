/*
 * Recently opened pages, for search's "Recent" list. Kept per device in
 * localStorage (it's a convenience; losing it costs nothing). PageFrame
 * records every page that has a title crumb beyond the app's own name.
 */

export interface RecentVisit {
  path: string;
  title: string;
  at: number;
}

const KEY = "cortex.recent";
const MAX = 30;

export function readRecent(): RecentVisit[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.path === "string" && typeof x.title === "string") : [];
  } catch {
    return [];
  }
}

export function recordVisit(path: string, title: string): void {
  const t = title.trim();
  if (!t) return;
  try {
    const next = [{ path, title: t.slice(0, 200), at: Date.now() }, ...readRecent().filter((v) => v.path !== path)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage off: nothing to remember */
  }
}

/** Drops a page that no longer exists (search can't open it). */
export function forgetVisit(path: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(readRecent().filter((v) => v.path !== path)));
  } catch {
    /* ignore */
  }
}
