/*
 * Date order for everything Cortex shows: day first (22 Dec 2026, 22/12/2026,
 * weeks from Monday) or month first (Dec 22, 2026, 12/22/2026, weeks from
 * Sunday). Settings → Appearance → Date order; day first unless changed.
 * The shell sets it from settings on every render, like the time format,
 * so plain helpers can format without a hook.
 */

export type DateOrder = "dmy" | "mdy";

let order: DateOrder = "dmy";

export function setDateOrder(o: DateOrder | undefined): void {
  order = o === "mdy" ? "mdy" : "dmy";
}

export function dateOrder(): DateOrder {
  return order;
}

/** The locale to give `toLocaleDateString` / `Intl.DateTimeFormat` for dates. */
export function dateLocale(): string {
  return order === "mdy" ? "en-US" : "en-GB";
}

/** First day of the week for date grids: 1 = Monday (day first), 0 = Sunday. */
export function weekStartDay(): 0 | 1 {
  return order === "mdy" ? 0 : 1;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-22" → "22/12/2026" (or "12/22/2026"). Anything else comes back unchanged. */
export function formatNumericDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return order === "mdy" ? `${m[2]}/${m[3]}/${m[1]}` : `${m[3]}/${m[2]}/${m[1]}`;
}

/** The typing hint for a date field. */
export function datePlaceholder(): string {
  return order === "mdy" ? "mm/dd/yyyy" : "dd/mm/yyyy";
}

/** A real calendar day as YYYY-MM-DD, or null. */
export function isoDate(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1) return null;
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Reads a typed date: "22/12/2026", "22.12.26", "22-12", "2026-12-22",
 * "22 12 2026". Two-digit years are 20xx; a missing year is this year.
 * Follows the date order for day/month. Returns YYYY-MM-DD or null.
 */
export function parseTypedDate(text: string, today = new Date()): string | null {
  const t = text.trim();
  if (!t) return null;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const parts = t.split(/[\s/.\-,]+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  const [a, b] = parts.map(Number);
  let y = parts[2] !== undefined ? Number(parts[2]) : today.getFullYear();
  if (parts[2] !== undefined && parts[2].length <= 2) y += 2000;
  const [d, m] = order === "mdy" ? [b, a] : [a, b];
  return isoDate(y, m, d);
}
