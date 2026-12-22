import { useEffect, useMemo, useState } from "react";
import { boolConf, numConf, SettingSegmented, SettingSelect, SettingToggle, strConf, useRouter, useWidgetChrome, useWidgetSize, useWidgetTitle, WidgetEmpty, WidgetHeader, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import type { AgendaItem } from "@cortex/core";
import "@cortex/ui/compat.css";
import "./widgets.css";
import { addDaysW } from "../shared/time";
import { CALENDAR_SOURCES } from "../shared/types";
import { useCalendars, usePrefs, useRange } from "./api";
import { dayNum, daysCovered, hhmm, monthDays, monthLabel, shortMonth, shortTime, startOfMonth, todayStr, toLocal, WEEKDAYS, weekday, type LocalOcc } from "./dates";

/*
 * Calendar widgets for Home dashboards: an agenda that shows as many rows as
 * fit, the next event, and a month at a glance. Other apps' dated things
 * (tasks, meals, releases, payments) join in unless turned off.
 */

const SOURCE_COLOR: Record<string, string> = Object.fromEntries(CALENDAR_SOURCES.map((s) => [s.id, s.color]));

/** The local wall clock now, as "YYYY-MM-DDTHH:MM". */
function nowWall(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function useMinute(): string {
  const [now, setNow] = useState(nowWall);
  useEffect(() => {
    const t = setInterval(() => setNow(nowWall()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** Events and agenda items for `days` days from today, filtered by the widget's settings. */
function useWindow(widget: WidgetProps["widget"], days: number) {
  const today = todayStr();
  const { prefs } = usePrefs();
  const others = boolConf(widget.config, "others", true);
  const calendarId = strConf(widget.config, "calendarId");
  const sources = others ? CALENDAR_SOURCES.filter((s) => prefs.sources?.[s.id] !== false).map((s) => s.id) : [];
  const calendars = useCalendars();
  const range = useRange(today, addDaysW(today, days - 1), today, sources);
  const occs = useMemo(() => (range.data?.occurrences ?? []).map(toLocal).filter((o) => !calendarId || o.calendarId === calendarId), [range.data, calendarId]);
  const color = (id: string) => calendars.data?.find((c) => c.id === id)?.color ?? "gray";
  return { today, occs, agenda: range.data?.agenda ?? [], ready: range.isSuccess, color, calendars: calendars.data ?? [] };
}

function CalendarSettings({ widget, dash, days = true }: WidgetProps & { days?: boolean }) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  const calendars = useCalendars().data ?? [];
  return (
    <>
      {days && <SettingSegmented label="Days" value={String(numConf(widget.config, "days", 7, 1, 31))} onChange={(v) => set({ days: Number(v) })} options={[{ value: "1", label: "Today" }, { value: "3", label: "3" }, { value: "7", label: "7" }, { value: "14", label: "14" }]} />}
      <SettingSelect label="Calendar" value={strConf(widget.config, "calendarId")} onChange={(v) => set({ calendarId: v })} options={[{ value: "", label: "All calendars" }, ...calendars.map((c) => ({ value: c.id, label: c.name }))]} />
      <SettingToggle label="From other apps" hint="Tasks, meals, releases and payments with a date." checked={boolConf(widget.config, "others", true)} onChange={(v) => set({ others: v })} />
    </>
  );
}

/* --------------------------------------------------------------- Agenda */

type Row = { kind: "day"; d: string } | { kind: "occ"; d: string; o: LocalOcc } | { kind: "item"; d: string; a: AgendaItem };

const DAY_H = 26;
const ROW_H = 30;

export function AgendaWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const days = numConf(widget.config, "days", 7, 1, 31);
  const hideDone = boolConf(widget.config, "hideEnded", true);
  const { today, occs, agenda, ready, color } = useWindow(widget, days);
  const now = useMinute();
  const { height } = useWidgetSize();
  const showHead = useWidgetTitle("x") !== null;
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDaysW(today, i);
      const dayOccs = occs
        .filter((o) => daysCovered(o).includes(d))
        .filter((o) => !hideDone || d !== today || o.allDay || o.le > now)
        .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.ls.localeCompare(b.ls));
      const items = agenda.filter((a) => a.date === d && !(hideDone && a.done)).sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
      if (!dayOccs.length && !items.length) continue;
      if (days > 1) out.push({ kind: "day", d });
      for (const o of dayOccs) out.push({ kind: "occ", d, o });
      for (const a of items) out.push({ kind: "item", d, a });
    }
    return out;
  }, [occs, agenda, days, today, hideDone, now]);
  if (!ready) return <WidgetSkeleton />;
  const title = days === 1 ? "Today" : `Next ${days} days`;
  // Fill the height; never end on a lone day heading.
  let budget = (height || 300) - (showHead ? 36 : 8) - 18;
  const shown: Row[] = [];
  for (const r of rows) {
    const h = r.kind === "day" ? DAY_H : ROW_H;
    if (budget < h) break;
    budget -= h;
    shown.push(r);
  }
  while (shown.length && shown[shown.length - 1]!.kind === "day") shown.pop();
  const hidden = rows.filter((r) => r.kind !== "day").length - shown.filter((r) => r.kind !== "day").length;
  const go = (path: string) => !preview && navigate(path);
  return (
    <>
      <WidgetHeader title={title} to="/calendar?view=agenda" />
      {rows.length === 0 ? (
        <WidgetEmpty icon="calendar" title="Nothing coming up" hint={days === 1 ? "Your day is clear." : `Nothing in the next ${days} days.`} />
      ) : (
        <div className="wg-rows calw-rows">
          {shown.map((r) =>
            r.kind === "day" ? (
              <div key={`d${r.d}`} className="calw-day">
                <span>{r.d === today ? "Today" : r.d === addDaysW(today, 1) ? "Tomorrow" : `${WEEKDAYS[weekday(r.d)]} ${dayNum(r.d)} ${shortMonth(r.d)}`}</span>
              </div>
            ) : r.kind === "occ" ? (
              <button key={`${r.d}${r.o.key}`} type="button" className={`wg-row calw-row${r.d === today && !r.o.allDay && r.o.ls <= now && r.o.le > now ? " is-now" : ""}`} style={{ ["--calw-c" as string]: `var(--sel-${color(r.o.calendarId)})` }} onClick={() => go(`/calendar?view=day&date=${r.d}`)}>
                <span className="calw-time">{r.o.allDay || r.o.ls.slice(0, 10) !== r.d ? "All day" : shortTime(hhmm(r.o.ls))}</span>
                <span className="calw-bar" />
                <span className="wg-row__main">{r.o.title || "Untitled"}</span>
                {r.o.location && <span className="wg-row__sub calw-loc">{r.o.location}</span>}
              </button>
            ) : (
              <button key={`${r.d}${r.a.source}${r.a.id}`} type="button" className={`wg-row calw-row calw-row--item${r.a.done ? " is-done" : ""}`} style={{ ["--calw-c" as string]: `var(--sel-${SOURCE_COLOR[r.a.source] ?? "gray"})` }} onClick={() => go(r.a.href ?? `/calendar?view=day&date=${r.d}`)}>
                <span className="calw-time">{r.a.time ? shortTime(r.a.time) : ""}</span>
                <span className="calw-dot" />
                <span className="wg-row__main">{r.a.title}</span>
                {r.a.meta && <span className="wg-row__sub">{r.a.meta}</span>}
              </button>
            ),
          )}
          {hidden > 0 && <span className="wg-more">+{hidden} more</span>}
        </div>
      )}
    </>
  );
}

export function AgendaConfig(props: WidgetProps) {
  const { widget, dash } = props;
  return (
    <>
      <CalendarSettings {...props} />
      <SettingToggle label="Hide what's over" hint="Today's ended events and ticked tasks." checked={boolConf(widget.config, "hideEnded", true)} onChange={(v) => dash.patchWidget(widget.id, { hideEnded: v })} />
    </>
  );
}

/* ------------------------------------------------------------- Next up */

function until(fromWall: string, toWall: string): string {
  const ms = new Date(toWall).getTime() - new Date(fromWall).getTime();
  const min = Math.round(ms / 60_000);
  if (min <= 0) return "Now";
  if (min < 60) return `In ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24 && toWall.slice(0, 10) === fromWall.slice(0, 10)) return `In ${h} h ${min % 60 ? `${min % 60} min` : ""}`.trim();
  return "";
}

export function NextWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const { today, occs, ready, color } = useWindow({ ...widget, config: { ...widget.config, others: false } }, 14);
  const now = useMinute();
  const label = useWidgetTitle("Next up");
  const includeAllDay = boolConf(widget.config, "allDay", false);
  if (!ready) return <WidgetSkeleton rows={2} />;
  const next = occs
    .filter((o) => (includeAllDay ? true : !o.allDay))
    .filter((o) => (o.allDay ? o.le.slice(0, 10) > today : o.le > now))
    .sort((a, b) => a.ls.localeCompare(b.ls))[0];
  if (!next) return <WidgetEmpty icon="calendar" title="Nothing scheduled" hint="No events in the next two weeks." />;
  const d = next.ls.slice(0, 10);
  const live = !next.allDay && next.ls <= now;
  const when = next.allDay ? "All day" : `${shortTime(hhmm(next.ls))} – ${shortTime(hhmm(next.le))}`;
  const day = d === today ? "Today" : d === addDaysW(today, 1) ? "Tomorrow" : `${WEEKDAYS[weekday(d)]} ${dayNum(d)} ${shortMonth(d)}`;
  const rel = live ? "Happening now" : next.allDay ? "" : until(now, next.ls);
  return (
    <button type="button" className="calw-next" style={{ ["--calw-c" as string]: `var(--sel-${color(next.calendarId)})` }} onClick={() => !preview && navigate(`/calendar?view=day&date=${d}`)}>
      {label && <span className="calw-next__label">{label}</span>}
      <span className="calw-next__title">{next.title || "Untitled"}</span>
      <span className="calw-next__when">
        <span className="calw-bar" />
        {day} · {when}
      </span>
      {(rel || next.location) && (
        <span className="calw-next__foot">
          {rel && <span className={live ? "is-live" : undefined}>{rel}</span>}
          {next.location && <span className="calw-next__loc">{next.location}</span>}
        </span>
      )}
    </button>
  );
}

export function NextConfig(props: WidgetProps) {
  const { widget, dash } = props;
  const calendars = useCalendars().data ?? [];
  return (
    <>
      <SettingSelect label="Calendar" value={strConf(widget.config, "calendarId")} onChange={(v) => dash.patchWidget(widget.id, { calendarId: v })} options={[{ value: "", label: "All calendars" }, ...calendars.map((c) => ({ value: c.id, label: c.name }))]} />
      <SettingToggle label="Include all-day events" checked={boolConf(widget.config, "allDay", false)} onChange={(v) => dash.patchWidget(widget.id, { allDay: v })} />
    </>
  );
}

/* ---------------------------------------------------------------- Month */

export function MonthWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const today = todayStr();
  const first = startOfMonth(today);
  const grid = monthDays(today);
  const { prefs } = usePrefs();
  const others = boolConf(widget.config, "others", true);
  const calendarId = strConf(widget.config, "calendarId");
  const sources = others ? CALENDAR_SOURCES.filter((s) => prefs.sources?.[s.id] !== false).map((s) => s.id) : [];
  const range = useRange(grid[0]!, grid[grid.length - 1]!, today, sources);
  const calendars = useCalendars().data ?? [];
  const busy = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const o of (range.data?.occurrences ?? []).map(toLocal)) {
      if (calendarId && o.calendarId !== calendarId) continue;
      const c = calendars.find((x) => x.id === o.calendarId)?.color ?? "gray";
      for (const d of daysCovered(o)) m.set(d, [...(m.get(d) ?? []), c]);
    }
    for (const a of range.data?.agenda ?? []) m.set(a.date, [...(m.get(a.date) ?? []), SOURCE_COLOR[a.source] ?? "gray"]);
    return m;
  }, [range.data, calendars, calendarId]);
  const { height } = useWidgetSize();
  const showHead = useWidgetTitle("x") !== null;
  const weeks = grid.length / 7;
  const cellH = ((height || 260) - (showHead ? 36 : 8) - 24 - 12) / weeks;
  return (
    <>
      <WidgetHeader title={monthLabel(today)} to="/calendar?view=month" />
      <div className={`calw-month${cellH < 26 ? " is-tight" : ""}`}>
        {WEEKDAYS.map((w) => (
          <span key={w} className="calw-month__wd">
            {w.slice(0, cellH < 26 ? 1 : 2)}
          </span>
        ))}
        {grid.map((d) => {
          const dots = busy.get(d) ?? [];
          return (
            <button key={d} type="button" className={`calw-month__day${d === today ? " is-today" : ""}${d.slice(0, 7) !== first.slice(0, 7) ? " is-out" : ""}${d < today ? " is-past" : ""}`} onClick={() => !preview && navigate(`/calendar?view=day&date=${d}`)} aria-label={`${d}${dots.length ? `, ${dots.length} item${dots.length === 1 ? "" : "s"}` : ""}`}>
              <span className="calw-month__num">{dayNum(d)}</span>
              {dots.length > 0 && (
                <span className="calw-month__dots">
                  {[...new Set(dots)].slice(0, 3).map((c) => (
                    <span key={c} style={{ background: `var(--sel-${c})` }} />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

export function MonthConfig(props: WidgetProps) {
  return <CalendarSettings {...props} days={false} />;
}

