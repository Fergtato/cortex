import type { ScheduleSpec } from "./types";

/*
 * Schedules in the person's own zone, without a tz database: Intl does the
 * zone maths (every supported runtime ships full ICU). The server doesn't
 * know where anyone is, so each flow stores the zone its editor ran in.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const fmts = new Map<string, Intl.DateTimeFormat>();

export function isZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function fmt(tz: string) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short" });
    fmts.set(tz, f);
  }
  return f;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The wall clock in `tz` at an instant. */
export function wallAt(ms: number, tz: string): { date: string; time: string; weekday: number; y: number; m: number; d: number; h: number; min: number; s: number } {
  const parts: Record<string, string> = {};
  for (const p of fmt(tz).formatToParts(new Date(ms))) parts[p.type] = p.value;
  const y = Number(parts.year);
  const m = Number(parts.month);
  const d = Number(parts.day);
  const h = Number(parts.hour) % 24;
  const min = Number(parts.minute);
  const s = Number(parts.second);
  return { date: `${y}-${pad(m)}-${pad(d)}`, time: `${pad(h)}:${pad(min)}`, weekday: WEEKDAYS.indexOf(parts.weekday), y, m, d, h, min, s };
}

/** Offset of `tz` from UTC at an instant, in ms. */
function offsetAt(ms: number, tz: string): number {
  const w = wallAt(ms, tz);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(ms / 1000) * 1000;
}

/** The instant a wall time happens in `tz` (a time skipped by DST lands an hour later). */
export function wallToMs(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = (time || "00:00").split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const first = guess - offsetAt(guess, tz);
  const second = guess - offsetAt(first, tz);
  return second;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export const MIN_INTERVAL_MINUTES = 5;

/** The first start strictly after `after` (ms), or null when there is none (a date that passed). */
export function nextRun(spec: ScheduleSpec, tz: string, after: number): number | null {
  if (spec.mode === "interval") {
    const minutes = Math.max(MIN_INTERVAL_MINUTES, (spec.unit === "hours" ? 60 : 1) * Math.max(1, Math.floor(spec.every || 1)));
    return after + minutes * 60_000;
  }
  if (!/^\d{2}:\d{2}$/.test(spec.time)) return null;
  if (spec.mode === "once") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spec.date)) return null;
    const at = wallToMs(spec.date, spec.time, tz);
    return at > after ? at : null;
  }
  const days = spec.mode === "weekly" ? new Set(spec.days) : null;
  if (days && !days.size) return null;
  const start = wallAt(after, tz).date;
  for (let i = 0; i < 9; i++) {
    const date = addDays(start, i);
    const [y, m, d] = date.split("-").map(Number);
    if (days && !days.has(new Date(Date.UTC(y, m - 1, d)).getUTCDay())) continue;
    const at = wallToMs(date, spec.time, tz);
    if (at > after) return at;
  }
  return null;
}

/** "Every day at 09:00", "Weekdays at 18:00", "Every 15 minutes". `clock` formats HH:MM for display. */
export function describeSchedule(spec: ScheduleSpec, clock: (hhmm: string) => string = (t) => t): string {
  const at = clock(spec.time || "00:00");
  if (spec.mode === "interval") {
    const n = Math.max(1, Math.floor(spec.every || 1));
    const unit = spec.unit === "hours" ? "hour" : "minute";
    return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  }
  if (spec.mode === "once") return spec.date ? `On ${spec.date} at ${at}` : "Once (pick a date)";
  if (spec.mode === "daily") return `Every day at ${at}`;
  const days = [...new Set(spec.days)].sort();
  const key = days.join(",");
  if (key === "1,2,3,4,5") return `Weekdays at ${at}`;
  if (key === "0,6") return `Weekends at ${at}`;
  if (days.length === 7) return `Every day at ${at}`;
  if (!days.length) return "Weekly (pick days)";
  if (days.length === 1) return `Every ${DAY_NAMES[days[0]]} at ${at}`;
  return `${days.map((d) => WEEKDAYS[d]).join(", ")} at ${at}`;
}

/**
 * Resolves a date field typed by a person or filled from a token: a
 * `YYYY-MM-DD` (or the date part of an ISO time), "today", "tomorrow",
 * "yesterday", "+3d" / "in 3 days" / "-1 week". Relative words use `tz`.
 * Returns null when it isn't a date.
 */
export function resolveDate(raw: string, tz: string, now = Date.now()): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const today = wallAt(now, tz).date;
  if (s === "today") return today;
  if (s === "tomorrow") return addDays(today, 1);
  if (s === "yesterday") return addDays(today, -1);
  const rel = s.match(/^(?:in\s+)?([+-]?\d{1,4})\s*(d|days?|w|weeks?)(?:\s+ago)?$/);
  if (rel) {
    let n = Number(rel[1]) * (rel[2].startsWith("w") ? 7 : 1);
    if (s.endsWith("ago")) n = -Math.abs(n);
    return addDays(today, n);
  }
  return null;
}

/** "HH:MM" from a time field ("9:30", "09:30", "9.30pm", an ISO time), or null. */
export function resolveTime(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const iso = s.match(/t(\d{2}):(\d{2})/);
  if (iso) return `${iso[1]}:${iso[2]}`;
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${pad(h)}:${pad(min)}`;
}
