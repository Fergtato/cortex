import { useMemo, useState } from "react";
import { quickAdd, type QuickResult, type Repeat } from "@cortex/core/quickadd";
import { Icon } from "@cortex/ui";
import { addDaysW, addMinutes } from "../shared/time";
import { formatRule, type Rule } from "../shared/rrule";
import type { Calendar } from "../shared/types";
import { useCalendarActions } from "./api";
import { longDate, shortTime, todayStr } from "./dates";

/*
 * "Lunch with Sam on fri 1-2pm @Cafe #Work every week" → an event. The words
 * are read by the shared quick-add parser (the same one Lists uses), with
 * ranges and durations on. #Name picks a calendar by name; a # that matches
 * none stays in the title. No time means all day; no end means an hour.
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

function summary(p: ParsedEvent): string {
  const bits = [longDate(p.start.slice(0, 10))];
  if (p.allDay) bits.push("All day");
  else bits.push(`${shortTime(p.start.slice(11))}–${shortTime(p.end.slice(11))}`);
  if (p.q.repeat) bits.push(`repeats every ${p.q.repeat.every > 1 ? `${p.q.repeat.every} ` : ""}${p.q.repeat.unit}${p.q.repeat.every > 1 ? "s" : ""}`);
  if (p.q.location) bits.push(`@ ${p.q.location}`);
  if (p.calendar) bits.push(p.calendar.name);
  return bits.join(" · ");
}

export function QuickAddEvent({ calendars, date, onCreated }: { calendars: Calendar[]; date: string; onCreated?: (start: string) => void }) {
  const actions = useCalendarActions();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const today = todayStr();
  const parsed = useMemo(() => (text.trim() ? parseEvent(text, today, calendars, date < today ? today : date) : null), [text, today, calendars, date]);

  const submit = async () => {
    if (!parsed || !parsed.calendar || busy) return;
    setBusy(true);
    try {
      await actions.createEvent({
        calendarId: parsed.calendar.id,
        title: parsed.q.title || "Untitled",
        start: parsed.start,
        end: parsed.end,
        allDay: parsed.allDay,
        location: parsed.q.location,
        rrule: parsed.rrule,
      });
      setText("");
      onCreated?.(parsed.start);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cal-quick">
      <label className="cal-quick__field">
        <Icon name="plus" size={14} />
        <input
          className="cal-quick__input"
          value={text}
          placeholder="Quick add: Lunch with Sam on fri 1-2pm @Cafe"
          aria-label="Quick add event"
          aria-describedby="cal-quick-hint"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
            if (e.key === "Escape") (setText(""), (e.target as HTMLInputElement).blur());
          }}
        />
      </label>
      {parsed && (
        <p className="cal-quick__hint" id="cal-quick-hint" aria-live="polite">
          <strong>{parsed.q.title || "Untitled"}</strong> · {summary(parsed)}
          {!parsed.calendar && " · no calendar to add to"}
        </p>
      )}
    </div>
  );
}
