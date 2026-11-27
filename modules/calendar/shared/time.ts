/*
 * Wall-clock times and zones without a tz database. Times are strings:
 *   "YYYY-MM-DD"        an all-day date
 *   "YYYY-MM-DDTHH:MM"  a wall time (in the event's zone, or floating)
 * Zone maths uses Intl, which every supported runtime ships with full ICU.
 * Arithmetic on wall times treats them as UTC so DST never shifts a day.
 */

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
export const isWall = (s: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s);

/** Wall string → ms, as if it were UTC. Dates are midnight. */
export function wallMs(s: string): number {
  const [d, t = "00:00"] = s.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [h, min] = t.split(":").map(Number);
  return Date.UTC(y, m - 1, day, h, min);
}

/** ms (as UTC) → wall string. */
export function msWall(ms: number, dateOnly = false): string {
  const d = new Date(ms);
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return dateOnly ? date : `${date}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export const addMinutes = (s: string, n: number) => msWall(wallMs(s) + n * 60_000, isDate(s));
export const addDaysW = (s: string, n: number) => msWall(wallMs(s) + n * 86_400_000, isDate(s));
export const minutesBetween = (a: string, b: string) => Math.round((wallMs(b) - wallMs(a)) / 60_000);
export const dayOf = (s: string) => s.slice(0, 10);
export const timeOf = (s: string) => (isWall(s) ? s.slice(11, 16) : "");

/** A local Date → its wall string in the runtime's zone. */
export function localWall(d: Date, dateOnly = false): string {
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return dateOnly ? date : `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* --------------------------------- zones -------------------------------- */

/** Common Windows zone names (Outlook / Exchange feeds) → IANA. */
const WINDOWS: Record<string, string> = {
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "W. Europe Standard Time": "Europe/Berlin",
  "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "E. Europe Standard Time": "Europe/Chisinau",
  "FLE Standard Time": "Europe/Kiev",
  "GTB Standard Time": "Europe/Bucharest",
  "Russian Standard Time": "Europe/Moscow",
  "Eastern Standard Time": "America/New_York",
  "Central Standard Time": "America/Chicago",
  "Mountain Standard Time": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "Atlantic Standard Time": "America/Halifax",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "Tokyo Standard Time": "Asia/Tokyo",
  "China Standard Time": "Asia/Shanghai",
  "India Standard Time": "Asia/Kolkata",
  "Singapore Standard Time": "Asia/Singapore",
  "New Zealand Standard Time": "Pacific/Auckland",
  "South Africa Standard Time": "Africa/Johannesburg",
  "Arabian Standard Time": "Asia/Dubai",
  "Coordinated Universal Time": "UTC",
  "UTC": "UTC",
};

const fmtCache = new Map<string, Intl.DateTimeFormat>();

/** A usable IANA zone for a TZID, or null (then the time is treated as UTC). */
export function normalizeZone(tzid: string | null | undefined): string | null {
  if (!tzid) return null;
  const raw = WINDOWS[tzid.trim()] ?? tzid.trim().replace(/^"|"$/g, "");
  // Some feeds prefix the zone ("/mozilla.org/20050126_1/Europe/London"): try shorter tails.
  const parts = raw.split("/").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const name = parts.slice(i).join("/");
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: name });
      return name;
    } catch {
      /* try the next tail */
    }
  }
  return null;
}

function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    fmtCache.set(tz, f);
  }
  return f;
}

/** The zone's offset from UTC at an instant, in ms. */
export function zoneOffset(ms: number, tz: string): number {
  const p = Object.fromEntries(formatter(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** A wall time in `tz` → the UTC instant (ms). Gaps resolve forward, overlaps to the first. */
export function zonedToUtc(wall: string, tz: string): number {
  const guess = wallMs(wall);
  const first = guess - zoneOffset(guess, tz);
  const second = guess - zoneOffset(first, tz);
  return second;
}

/** A UTC instant → wall time in `tz`. */
export function utcToZoned(ms: number, tz: string): string {
  return msWall(ms + zoneOffset(ms, tz));
}

/** ISO instant string for a wall time in a zone ("…Z"). */
export const toIso = (wall: string, tz: string) => new Date(zonedToUtc(wall, tz)).toISOString();
