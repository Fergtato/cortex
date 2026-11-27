import { useMemo } from "react";
import { useRouter } from "@cortex/core";
import "@cortex/ui/compat.css";
import "./calendar.css";
import { addDaysW } from "../shared/time";
import { CALENDAR_SOURCES } from "../shared/types";
import { useCalendars, usePrefs, useRange } from "./api";
import { dayNum, hhmm, shortMonth, shortTime, todayStr, toLocal, WEEKDAYS, weekday } from "./dates";
import { AgendaChip } from "./grids";

/** The next 7 days: events and other apps' dated things. */
export function AgendaWidget() {
  const { navigate } = useRouter();
  const today = todayStr();
  const { prefs } = usePrefs();
  const sources = CALENDAR_SOURCES.filter((s) => prefs.sources?.[s.id] !== false).map((s) => s.id);
  const calendars = useCalendars().data ?? [];
  const range = useRange(today, addDaysW(today, 6), today, sources);
  const days = useMemo(() => {
    const occs = (range.data?.occurrences ?? []).map(toLocal);
    return Array.from({ length: 7 }, (_, i) => addDaysW(today, i))
      .map((d) => ({
        d,
        occs: occs.filter((o) => o.ls.slice(0, 10) === d).sort((a, b) => a.ls.localeCompare(b.ls)),
        agenda: (range.data?.agenda ?? []).filter((a) => a.date === d),
      }))
      .filter((x) => x.occs.length || x.agenda.length);
  }, [range.data, today]);
  const color = (id: string) => calendars.find((c) => c.id === id)?.color ?? "gray";
  return (
    <div className="cal-widget" onPointerDown={(e) => e.stopPropagation()}>
      <div className="dw-dbview-head">
        <button className="dw-dbview-link" onClick={() => navigate("/calendar?view=agenda")}>
          Next 7 days ↗
        </button>
      </div>
      <div className="cal-widget__body">
        {range.isSuccess && !days.length && <p className="cal-empty">Nothing coming up.</p>}
        {days.map(({ d, occs, agenda }) => (
          <section key={d} className="cal-widget__day">
            <span className="cx-label">{d === today ? "Today" : `${WEEKDAYS[weekday(d)]} ${dayNum(d)} ${shortMonth(d)}`}</span>
            {occs.map((o) => (
              <button key={o.key} type="button" className="cal-agenda__row" style={{ ["--cal-c" as string]: `var(--sel-${color(o.calendarId)})` }} onClick={() => navigate(`/calendar?view=day&date=${d}`)}>
                <span className="cal-agenda__time">{o.allDay ? "All day" : shortTime(hhmm(o.ls))}</span>
                <span className="cal-chip__dot" />
                <span className="cal-agenda__title">{o.title || "Untitled"}</span>
              </button>
            ))}
            {agenda.map((a) => (
              <AgendaChip key={`${a.source}:${a.id}`} item={a} today={today} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
