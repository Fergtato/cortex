/** The phone bar's Today button opens Lists' Today page (project 3 replaces it with its own). */
export const PHONE_TODAY = "/lists/today";

/** Apps whose name contains the search, in the order given (the person's app order). */
export function filterApps<T extends { label: string }>(apps: T[], q: string): T[] {
  const needle = q.trim().toLowerCase();
  return needle ? apps.filter((a) => a.label.toLowerCase().includes(needle)) : apps;
}

/** Which of the bar's optional buttons to show for the enabled apps. */
export function barSlots(enabledIds: string[]): { today: string | null; capture: boolean } {
  return { today: enabledIds.includes("lists") ? PHONE_TODAY : null, capture: enabledIds.includes("capture") };
}
