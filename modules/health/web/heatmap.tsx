import { addDays, WEEKDAYS_LETTER, WEEKDAYS_SHORT, weekday, weekStartOf } from "../shared/types";
import { dateLocale } from "@cortex/ui";

/*
 * Activity heatmap: one column per week, one row per weekday, the cell's
 * strength from the minutes (or count) that day. The accent is the only
 * colour, mixed down for lighter days, so it works in every theme.
 */

export function Heatmap({ days, today, weekStart, weeks = 26, label = "Activity", compact }: { days: Map<string, { count: number; minutes: number }>; today: string; weekStart: number; weeks?: number; label?: string; compact?: boolean }) {
  const first = addDays(weekStartOf(today, weekStart), -7 * (weeks - 1));
  const level = (d: string) => {
    const v = days.get(d);
    if (!v || !v.count) return 0;
    if (v.minutes >= 60 || v.count >= 3) return 4;
    if (v.minutes >= 35 || v.count >= 2) return 3;
    if (v.minutes >= 15) return 2;
    return 1;
  };
  const cols = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(first, w * 7 + d)));
  const active = [...days.keys()].filter((d) => d >= first && d <= today).length;
  return (
    <div className={`hl-heat${compact ? " hl-heat--compact" : ""}`} role="img" aria-label={`${label}: ${active} active days in the last ${weeks} weeks`}>
      {!compact && (
        <div className="hl-heat__days" aria-hidden>
          {cols[0].map((d, i) => (
            <span key={d}>{i % 2 === 1 ? WEEKDAYS_LETTER[weekday(d)] : ""}</span>
          ))}
        </div>
      )}
      <div className="hl-heat__grid" style={{ gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {cols.map((col, w) => (
          <div key={w} className="hl-heat__col">
            {!compact && <span className="hl-heat__month">{new Date(`${col[0]}T12:00:00`).getDate() <= 7 ? new Date(`${col[0]}T12:00:00`).toLocaleDateString(dateLocale(), { month: "short" }) : ""}</span>}
            {col.map((d) => {
              const v = days.get(d);
              const future = d > today;
              return (
                <span
                  key={d}
                  className={`hl-heat__cell lv-${future ? "x" : level(d)}${d === today ? " is-today" : ""}`}
                  title={future ? undefined : `${WEEKDAYS_SHORT[weekday(d)]} ${new Date(`${d}T12:00:00`).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" })}: ${v?.count ? `${v.count} ${v.count === 1 ? "session" : "sessions"}, ${v.minutes} min` : "nothing logged"}`}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** This week's days as dots: filled where something was logged. */
export function WeekDots({ days, today, weekStart }: { days: Set<string>; today: string; weekStart: number }) {
  const start = weekStartOf(today, weekStart);
  return (
    <div className="hl-weekdots" aria-label="This week">
      {Array.from({ length: 7 }, (_, i) => {
        const d = addDays(start, i);
        return (
          <span key={d} className={`hl-weekdot${days.has(d) ? " is-on" : ""}${d === today ? " is-today" : ""}${d > today ? " is-future" : ""}`} title={`${WEEKDAYS_SHORT[weekday(d)]}${days.has(d) ? ": active" : ""}`}>
            <span className="hl-weekdot__dot" />
            <span className="hl-weekdot__l">{WEEKDAYS_LETTER[weekday(d)]}</span>
          </span>
        );
      })}
    </div>
  );
}

/** Day → { count, minutes } from session summaries. */
export function dayMap(sessions: { date: string; durationSec: number }[]): Map<string, { count: number; minutes: number }> {
  const m = new Map<string, { count: number; minutes: number }>();
  for (const s of sessions) {
    const v = m.get(s.date) ?? { count: 0, minutes: 0 };
    v.count++;
    v.minutes += Math.round(s.durationSec / 60);
    m.set(s.date, v);
  }
  return m;
}
