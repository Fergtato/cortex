import { useEffect, useState } from "react";
import { uses12Hour } from "@cortex/core";

/* One ticking clock for every widget on the page, aligned to the second. */
const subs = new Set<() => void>();
let timer = 0;
function tick() {
  subs.forEach((f) => f());
  timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
}

/** The current time, re-rendering every second or at each new minute. */
export function useNow(unit: "second" | "minute" = "second"): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const on = () =>
      setNow((prev) => {
        const n = new Date();
        return unit === "minute" && n.getMinutes() === prev.getMinutes() && n.getHours() === prev.getHours() ? prev : n;
      });
    subs.add(on);
    if (subs.size === 1) tick();
    return () => {
      subs.delete(on);
      if (!subs.size) window.clearTimeout(timer);
    };
  }, [unit]);
  return now;
}

export type ClockFormat = "auto" | "12" | "24";

/** 12-hour clock? "auto" follows Settings → Appearance → Time format. */
export const is12 = (f: ClockFormat) => (f === "auto" ? uses12Hour() : f === "12");

/** Wall-clock parts of `d` in a time zone ("" = this device's). */
export function zoned(d: Date, tz: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz || undefined, hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", weekday: "short" }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return { h: Number(get("hour")) % 24, m: Number(get("minute")), s: Number(get("second")), y: Number(get("year")), mo: Number(get("month")), d: Number(get("day")) };
  } catch {
    return { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds(), y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate() };
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "09:41", "9:41", with optional seconds; the am/pm suffix separately. */
export function timeParts(h: number, m: number, s: number, twelve: boolean, seconds: boolean): { time: string; suffix: string } {
  const hh = twelve ? String(h % 12 || 12) : pad(h);
  return { time: `${hh}:${pad(m)}${seconds ? `:${pad(s)}` : ""}`, suffix: twelve ? (h < 12 ? "AM" : "PM") : "" };
}

/** Minutes the zone is ahead of this device right now. */
export function offsetMinutes(tz: string, at = new Date()): number {
  const z = zoned(at, tz);
  const local = zoned(at, "");
  const a = Date.UTC(z.y, z.mo - 1, z.d, z.h, z.m);
  const b = Date.UTC(local.y, local.mo - 1, local.d, local.h, local.m);
  return Math.round((a - b) / 60000);
}

export function offsetLabel(mins: number): string {
  if (!mins) return "Same time";
  const sign = mins > 0 ? "+" : "−";
  const h = Math.floor(Math.abs(mins) / 60);
  const m = Math.abs(mins) % 60;
  return `${sign}${h}${m ? `:${pad(m)}` : ""}h`;
}

/** "London" from "Europe/London", "New York" from "America/New_York". */
export const cityOf = (tz: string) => (tz.split("/").pop() ?? tz).replace(/_/g, " ");

let zonesCache: string[] | null = null;
export function allZones(): string[] {
  if (zonesCache) return zonesCache;
  try {
    zonesCache = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
  } catch {
    zonesCache = ["UTC", "Europe/London", "Europe/Paris", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Sao_Paulo", "Asia/Dubai", "Asia/Kolkata", "Asia/Singapore", "Asia/Shanghai", "Asia/Tokyo", "Australia/Sydney", "Pacific/Auckland"];
  }
  return zonesCache;
}

export const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};
