import { quickAdd, type QuickResult, type Repeat } from "@cortex/core/quickadd";
import { addDaysW, addMinutes } from "./time";
import { formatRule, type Rule } from "./rrule";
import type { Calendar } from "./types";

/*
 * "Lunch with Sam on fri 1-2pm @Cafe #Work every week" → an event. The words
 * are read by the shared quick-add parser (the same one Lists uses), with
 * ranges and durations on. #Name picks a calendar by name; a # that matches
 * none stays in the title. No time means all day; no end means an hour.
 * Shared by the quick-add box and the API.
 */

const FREQ: Record<Repeat["unit"], Rule["freq"]> = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" };

export function toRRule(r: Repeat | null): string | null {
  if (!r) return null;
  return formatRule({ freq: FREQ[r.unit], interval: r.every, ...(r.weekdays?.length ? { byday: r.weekdays.map((wd) => ({ wd })) } : {}) });
}

export interface ParsedEvent {
  q: QuickResult;
  calendar: Calendar | undefined;
  start: string;
  end: string;
  allDay: boolean;
  rrule: string | null;
}

export function parseEvent(text: string, today: string, calendars: Calendar[], fallbackDate: string): ParsedEvent {
  const writable = calendars.filter((c) => c.kind === "local");
  let q = quickAdd(text, today, new Set(), { events: true });
  // Labels that aren't a calendar's name go back into the title.
  const miss = q.tokens.filter((t) => t.kind === "label" && !writable.some((c) => c.name.toLowerCase() === t.text.slice(1).toLowerCase()));
  if (miss.length) q = quickAdd(text, today, new Set(miss.map((t) => t.key)), { events: true });
  const named = q.labels.map((l) => writable.find((c) => c.name.toLowerCase() === l.toLowerCase())).find(Boolean);
  const calendar = named ?? writable[0];
  const day = q.dueDate ?? fallbackDate;
  const rrule = toRRule(q.repeat);
  if (!q.dueTime) {
    const days = q.duration && q.duration >= 1440 ? Math.round(q.duration / 1440) : 1;
    return { q, calendar, start: day, end: addDaysW(day, days), allDay: true, rrule };
  }
  const start = `${day}T${q.dueTime}`;
  let end = q.endTime ? `${day}T${q.endTime}` : addMinutes(start, q.duration ?? 60);
  // 10pm-1am runs past midnight.
  if (end <= start) end = addMinutes(end, 1440);
  return { q, calendar, start, end, allDay: false, rrule };
}

