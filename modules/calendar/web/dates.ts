import { formatClock } from "@cortex/core";
import { addDaysW, isDate, localWall, wallMs } from "../shared/time";
import type { Occurrence } from "../shared/types";

/* Local-calendar helpers for the views. Weeks start on Monday. */

export const todayStr = () => localWall(new Date(), true);
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const weekday = (d: string) => (new Date(wallMs(d)).getUTCDay() + 6) % 7; // 0 = Monday
export const startOfWeek = (d: string) => addDaysW(d, -weekday(d));
export const startOfMonth = (d: string) => `${d.slice(0, 8)}01`;
export function addMonths(d: string, n: number): string {
  const [y, m] = d.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(Number(d.slice(8, 10)), last);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
export const monthLabel = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
export const dayNum = (d: string) => Number(d.slice(8, 10));
export function longDate(d: string): string {
  const t = new Date(wallMs(d));
  return `${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`;
}
export const shortMonth = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3);

/** The 42 days shown for a month (Monday-first, 6 rows). */
export function monthDays(d: string): string[] {
  const first = startOfWeek(startOfMonth(d));
  return Array.from({ length: 42 }, (_, i) => addDaysW(first, i));
}

/** An occurrence in the viewer's local wall time. */
export interface LocalOcc extends Occurrence {
  ls: string;
  le: string;
}
export function toLocal(o: Occurrence): LocalOcc {
  const conv = (s: string) => (s.endsWith("Z") ? localWall(new Date(s)) : s);
  return { ...o, ls: conv(o.start), le: conv(o.end) };
}

/** Days an occurrence covers (all-day ends are exclusive; a timed event ending at midnight doesn't spill). */
export function daysCovered(o: LocalOcc): string[] {
  const first = o.ls.slice(0, 10);
  let last = o.allDay ? addDaysW(o.le.slice(0, 10), -1) : o.le.slice(0, 10);
  if (!o.allDay && !isDate(o.le) && o.le.slice(11) === "00:00" && last > first) last = addDaysW(last, -1);
  if (last < first) last = first;
  const out: string[] = [];
  for (let d = first; d <= last && out.length < 366; d = addDaysW(d, 1)) out.push(d);
  return out;
}

export const hhmm = (s: string) => s.slice(11, 16);
/** "09:00" → "9:00" or "9am", in the person's time format. */
export const shortTime = (t: string) => formatClock(t);
