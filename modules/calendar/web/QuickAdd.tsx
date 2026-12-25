import { useMemo, useState } from "react";
import { Icon, usePhone } from "@cortex/ui";
import { parseEvent, type ParsedEvent } from "../shared/quick";
import type { Calendar } from "../shared/types";
import { useCalendarActions } from "./api";
import { longDate, shortTime, todayStr } from "./dates";

/* The quick-add box; parsing lives in shared/quick.ts. */

export { parseEvent, toRRule, type ParsedEvent } from "../shared/quick";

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
  const phone = usePhone();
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
          placeholder={phone ? "Add an event: lunch fri 1-2pm" : "Quick add: Lunch with Sam on fri 1-2pm @Cafe"}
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
