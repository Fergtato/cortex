/** The phone bar's Today button: the Today app, or Lists' Today page without it. */
export const PHONE_TODAY = "/today";
export const LISTS_TODAY = "/lists/today";

/** Apps whose name contains the search, in the order given (the person's app order). */
export function filterApps<T extends { label: string }>(apps: T[], q: string): T[] {
  const needle = q.trim().toLowerCase();
  return needle ? apps.filter((a) => a.label.toLowerCase().includes(needle)) : apps;
}

/**
 * Which of the bar's optional buttons to show: Today (the Today app, else Lists' Today page), Capture
 * (needs the Capture app) and, on the left, the sidebar (when the current app
 * has one; on phones it lives here, not in the top bar).
 */
export function barSlots(enabledIds: string[], hasSidebar = false): { today: string | null; capture: boolean; sidebar: boolean } {
  return { today: enabledIds.includes("today") ? PHONE_TODAY : enabledIds.includes("lists") ? LISTS_TODAY : null, capture: enabledIds.includes("capture"), sidebar: hasSidebar };
}
