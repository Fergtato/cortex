/*
 * Clock times ("HH:MM" wall strings) in the person's chosen format:
 * Settings → Appearance → Time format (auto follows the browser's locale).
 * The shell sets the format from settings on every render, so plain helpers
 * can format without a hook; anything that shows times re-renders with the
 * settings query anyway.
 */

export type TimeFormat = "auto" | "12" | "24";

let current: TimeFormat = "auto";
let localeH12: boolean | undefined;

export function setTimeFormat(f: TimeFormat | undefined): void {
  current = f ?? "auto";
}

export function uses12Hour(): boolean {
  if (current !== "auto") return current === "12";
  if (localeH12 === undefined) {
    try {
      const hc = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hourCycle;
      localeH12 = hc === "h12" || hc === "h11";
    } catch {
      localeH12 = false;
    }
  }
  return localeH12;
}

/** "09:00" → "9:00" (24-hour) or "9am" / "9:30pm" (12-hour). */
export function formatClock(t: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return t;
  const h = Number(m[1]);
  if (!uses12Hour()) return `${h}:${m[2]}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m[2] === "00" ? "" : `:${m[2]}`}${h < 12 ? "am" : "pm"}`;
}

/** An hour label for time grids: "9:00" or "9am". */
export function formatHour(h: number): string {
  return formatClock(`${String(h).padStart(2, "0")}:00`);
}
