import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { formatHour, useDialog, useRouter, type AgendaItem } from "@cortex/core";
import { Icon, cx, usePhone, type IconName } from "hexium";
import { addDaysW, addMinutes, minutesBetween, wallMs } from "../shared/time";
import { CALENDAR_SOURCES, type Calendar, type EditScope } from "../shared/types";
import { useCalendarActions, usePrefs } from "./api";
import { daysCovered, dayNum, hhmm, longDate, monthDays, monthLabel, shortMonth, shortTime, todayStr, WEEKDAYS, weekday, type LocalOcc } from "./dates";
import type { Draft } from "./EventPanel";

/* Month, week/day and agenda views. Colours are palette names (--sel-*). */

const HOUR = 48;
const SNAP = 15;
const SOURCE_COLOR = Object.fromEntries(CALENDAR_SOURCES.map((s) => [s.id, s.color]));
const SOURCE_ICON: Record<string, IconName> = Object.fromEntries(CALENDAR_SOURCES.map((s) => [s.id, s.icon]));

/** A dot in the source colour, or the app's icon when the person chose icons. */
export function SourceMark({ item }: { item: AgendaItem }) {
  const { prefs } = usePrefs();
  if (!prefs.appIcons) return <span className="cal-chip__dot" />;
  // Watchlist episodes read "S2 E5"; films don't.
  const icon = item.source === "watchlist" && /^S\d/.test(item.meta ?? "") ? "tv" : (SOURCE_ICON[item.source] ?? "calendar");
  return <Icon name={icon} size={12} className="cal-chip__icon" />;
}

export interface ViewProps {
  date: string;
  occs: LocalOcc[];
  agenda: AgendaItem[];
  calendars: Calendar[];
  onOpen: (d: Draft) => void;
  onDay: (date: string) => void;
}

const colorOf = (calendars: Calendar[], id: string) => calendars.find((c) => c.id === id)?.color ?? "gray";
const draftOf = (o: LocalOcc): Draft => ({ occ: o, start: o.ls, end: o.le, allDay: o.allDay });

/** Asks for a scope when moving a repeating event; null = cancelled. */
function useMoveScope() {
  const dialog = useDialog();
  return async (o: LocalOcc): Promise<EditScope | null> => {
    if (!o.recurring) return "all";
    return (await dialog.choose("Move which events?", [
      { label: "This event", value: "this" },
      { label: "This and following events", value: "following" },
      { label: "All events", value: "all" },
    ])) as EditScope | null;
  };
}

/* --------------------------------- chips -------------------------------- */

export function AgendaChip({ item, today, compact, stacked }: { item: AgendaItem; today: string; compact?: boolean; stacked?: boolean }) {
  const { navigate } = useRouter();
  const actions = useCalendarActions();
  return (
    <div
      className={`cal-chip cal-chip--agenda${stacked ? " cal-chip--stacked" : ""}${item.done ? " is-done" : ""}`}
      style={{ ["--cal-c" as string]: `var(--sel-${SOURCE_COLOR[item.source] ?? "gray"})` }}
      draggable={!!item.move}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-cortex-agenda", JSON.stringify(item));
        e.dataTransfer.effectAllowed = "move";
      }}
      title={`${item.title}${item.meta ? ` · ${item.meta}` : ""}`}
    >
      {item.complete ? (
        <button
          type="button"
          className={`cal-tick${item.done ? " is-on" : ""}`}
          role="checkbox"
          aria-checked={!!item.done}
          aria-label={item.done ? `Untick ${item.title}` : `Tick ${item.title}`}
          onClick={(e) => {
            e.stopPropagation();
            void actions.completeAgenda(item, !item.done, today);
          }}
        >
          {item.done && <Icon name="check" size={10} />}
        </button>
      ) : (
        <SourceMark item={item} />
      )}
      <button type="button" className="cal-chip__label" onClick={(e) => (e.stopPropagation(), item.href && navigate(item.href))}>
        {stacked ? (
          <>
            <span className="cal-chip__title">{item.title}</span>
            {(item.time || item.meta) && <span className="cal-chip__sub">{[item.time ? shortTime(item.time) : "", item.meta ?? ""].filter(Boolean).join(" · ")}</span>}
          </>
        ) : (
          <>
            {item.time && !compact && <span className="cal-chip__time">{shortTime(item.time)}</span>}
            {item.title}
            {item.meta && !compact && <span className="cal-chip__meta"> · {item.meta}</span>}
          </>
        )}
      </button>
    </div>
  );
}

function EventChip({ o, calendars, onOpen, showTime = true }: { o: LocalOcc; calendars: Calendar[]; onOpen: (d: Draft) => void; showTime?: boolean }) {
  return (
    <button
      type="button"
      className={`cal-chip${o.allDay ? " cal-chip--allday" : ""}`}
      style={{ ["--cal-c" as string]: `var(--sel-${colorOf(calendars, o.calendarId)})` }}
      draggable={!o.readOnly}
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-cortex-occ", o.key);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={(e) => (e.stopPropagation(), onOpen(draftOf(o)))}
      title={o.title}
    >
      {!o.allDay && <span className="cal-chip__dot" />}
      {!o.allDay && showTime && <span className="cal-chip__time">{shortTime(hhmm(o.ls))}</span>}
      <span className="cal-chip__text">{o.title || "Untitled"}</span>
      {o.recurring && <Icon name="repeat" size={10} />}
    </button>
  );
}

/** Drop handling shared by month cells and the all-day row: events keep their time, list items change date. */
function useDayDrop(occs: LocalOcc[]) {
  const actions = useCalendarActions();
  const askScope = useMoveScope();
  return async (e: DragEvent, day: string) => {
    e.preventDefault();
    const key = e.dataTransfer.getData("application/x-cortex-occ");
    const agenda = e.dataTransfer.getData("application/x-cortex-agenda");
    if (agenda) {
      const item = JSON.parse(agenda) as AgendaItem;
      if (item.date !== day) await actions.moveAgenda(item, day);
      return;
    }
    const o = occs.find((x) => x.key === key);
    if (!o || o.readOnly) return;
    const delta = minutesBetween(`${o.ls.slice(0, 10)}T00:00`, `${day}T00:00`);
    if (!delta) return;
    const scope = await askScope(o);
    if (!scope) return;
    const start = o.allDay ? addDaysW(o.ls, delta / 1440) : addMinutes(o.ls, delta);
    const end = o.allDay ? addDaysW(o.le, delta / 1440) : addMinutes(o.le, delta);
    await actions.updateEvent(o.eventId, { start, end }, scope, o.occurrenceStart);
  };
}

function byDay(occs: LocalOcc[], agenda: AgendaItem[]) {
  const ev = new Map<string, LocalOcc[]>();
  for (const o of occs) for (const d of daysCovered(o)) ev.set(d, [...(ev.get(d) ?? []), o]);
  for (const list of ev.values()) list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.ls.localeCompare(b.ls) || a.title.localeCompare(b.title));
  const ag = new Map<string, AgendaItem[]>();
  for (const a of agenda) ag.set(a.date, [...(ag.get(a.date) ?? []), a]);
  for (const list of ag.values()) list.sort((a, b) => (a.time ?? "99").localeCompare(b.time ?? "99") || a.title.localeCompare(b.title));
  return { ev, ag };
}

/* --------------------------------- month -------------------------------- */

export function MonthView({ date, occs, agenda, calendars, onOpen, onDay }: ViewProps) {
  const days = monthDays(date);
  const today = todayStr();
  const month = date.slice(0, 7);
  const { ev, ag } = useMemo(() => byDay(occs, agenda), [occs, agenda]);
  const drop = useDayDrop(occs);
  const [over, setOver] = useState<string | null>(null);
  const MAX = 4;
  return (
    <div className="cal-month" role="grid" aria-label="Month">
      <div className="cal-month__head" role="row">
        {WEEKDAYS.map((w) => (
          <span key={w} role="columnheader">
            {w}
          </span>
        ))}
      </div>
      <div className="cal-month__grid">
        {days.map((d) => {
          const e = ev.get(d) ?? [];
          const a = ag.get(d) ?? [];
          const extra = e.length + a.length - MAX;
          return (
            <div
              key={d}
              role="gridcell"
              aria-label={longDate(d)}
              className={`cal-cell${d.slice(0, 7) !== month ? " is-other" : ""}${d === today ? " is-today" : ""}${over === d ? " is-over" : ""}${weekday(d) >= 5 ? " is-weekend" : ""}`}
              onClick={() => onOpen({ occ: null, start: `${d}T09:00`, end: `${d}T10:00`, allDay: false })}
              onDragOver={(ev2) => {
                ev2.preventDefault();
                if (over !== d) setOver(d);
              }}
              onDragLeave={() => over === d && setOver(null)}
              onDrop={(ev2) => {
                setOver(null);
                void drop(ev2, d);
              }}
            >
              <button type="button" className="cal-cell__num" onClick={(x) => (x.stopPropagation(), onDay(d))} aria-label={`Open ${longDate(d)}`}>
                {dayNum(d) === 1 ? `${dayNum(d)} ${shortMonth(d)}` : dayNum(d)}
              </button>
              <div className="cal-cell__items">
                {e.slice(0, MAX).map((o) => (
                  <EventChip key={o.key} o={o} calendars={calendars} onOpen={onOpen} />
                ))}
                {a.slice(0, Math.max(0, MAX - e.length)).map((it) => (
                  <AgendaChip key={`${it.source}:${it.id}`} item={it} today={today} compact />
                ))}
                {extra > 0 && (
                  <button type="button" className="cal-more" onClick={(x) => (x.stopPropagation(), onDay(d))}>
                    +{extra} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------------------- week / day grid --------------------------- */

interface Block {
  o: LocalOcc;
  top: number;
  height: number;
  col: number;
  cols: number;
}

/** Timed occurrences of one day, positioned, with overlaps side by side. */
function layout(day: string, occs: LocalOcc[]): Block[] {
  const ds = wallMs(`${day}T00:00`);
  const de = ds + 86_400_000;
  const items = occs
    .filter((o) => !o.allDay && wallMs(o.ls) < de && wallMs(o.le) > ds)
    .map((o) => {
      const s = Math.max(wallMs(o.ls), ds);
      const e = Math.max(Math.min(wallMs(o.le), de), s + 15 * 60_000);
      return { o, s, e };
    })
    .sort((a, b) => a.s - b.s || b.e - a.e);
  const out: Block[] = [];
  let cluster: { o: LocalOcc; s: number; e: number; col: number }[] = [];
  let clusterEnd = 0;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    for (const c of cluster) out.push({ o: c.o, top: ((c.s - ds) / 3_600_000) * HOUR, height: Math.max(18, ((c.e - c.s) / 3_600_000) * HOUR - 2), col: c.col, cols });
    cluster = [];
  };
  for (const it of items) {
    if (cluster.length && it.s >= clusterEnd) flush();
    const used = new Set(cluster.filter((c) => c.e > it.s).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col++;
    cluster.push({ ...it, col });
    clusterEnd = Math.max(clusterEnd, it.e);
  }
  if (cluster.length) flush();
  return out;
}

type Gesture =
  | { kind: "create"; day: string; from: number; to: number }
  | { kind: "move"; o: LocalOcc; grab: number; day: string; start: number; moved: boolean }
  | { kind: "resize"; o: LocalOcc; end: number };

/** How long a finger rests before it picks something up instead of scrolling. */
const HOLD_MS = 380;

export function TimeGrid({ date, days: count, occs, agenda, calendars, onOpen, onDay }: ViewProps & { days: 1 | 7 }) {
  const days = useMemo(() => {
    const first = count === 7 ? addDaysW(date, -weekday(date)) : date;
    return Array.from({ length: count }, (_, i) => addDaysW(first, i));
  }, [date, count]);
  const today = todayStr();
  const scroller = useRef<HTMLDivElement>(null);
  const cols = useRef<HTMLDivElement>(null);
  const [g, setG] = useState<Gesture | null>(null);
  const [now, setNow] = useState(() => new Date());
  const actions = useCalendarActions();
  const askScope = useMoveScope();
  const drop = useDayDrop(occs);
  const { ag } = useMemo(() => byDay([], agenda), [agenda]);
  const allDay = useMemo(() => occs.filter((o) => o.allDay || minutesBetween(o.ls, o.le) >= 24 * 60), [occs]);
  const timed = useMemo(() => occs.filter((o) => !o.allDay && minutesBetween(o.ls, o.le) < 24 * 60), [occs]);

  useLayoutEffect(() => {
    // Open at 7am (or an hour before now, on today).
    const h = days.includes(today) ? Math.max(0, now.getHours() - 1) : 7;
    // A little above the hour, so its label (centred on the line) isn't cut off.
    if (scroller.current) scroller.current.scrollTop = Math.max(0, h * HOUR - 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, count]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const at = (e: { clientX: number; clientY: number }) => {
    const r = cols.current!.getBoundingClientRect();
    const idx = Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - r.left) / r.width) * days.length)));
    const min = Math.max(0, Math.min(24 * 60, Math.round((((e.clientY - r.top) / HOUR) * 60) / SNAP) * SNAP));
    return { day: days[idx], min };
  };
  const wall = (day: string, min: number) => addMinutes(`${day}T00:00`, min);

  // A finger scrolls the grid. Holding it still for a moment picks up what's
  // under it (or starts a new event), and a tap opens or adds. The browser is
  // told to stop scrolling only while something is held.
  const finger = useRef<{ x: number; y: number; timer: number; held: boolean; tap: () => void } | null>(null);
  useEffect(() => {
    const el = cols.current;
    if (!el) return;
    const hold = (e: TouchEvent) => finger.current?.held && e.cancelable && e.preventDefault();
    el.addEventListener("touchmove", hold, { passive: false });
    return () => {
      el.removeEventListener("touchmove", hold);
      window.clearTimeout(finger.current?.timer);
    };
  }, []);
  const letGo = () => {
    window.clearTimeout(finger.current?.timer);
    finger.current = null;
  };

  const onDown = (e: RPointerEvent) => {
    if (e.pointerType !== "touch") return begin(e);
    if (!e.isPrimary) {
      // A second finger: not a tap or a hold.
      letGo();
      return setG(null);
    }
    const target = e.target as HTMLElement;
    const press = { button: 0, target, pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, preventDefault: () => {} };
    finger.current = {
      x: e.clientX,
      y: e.clientY,
      held: false,
      tap: () => {
        const o = timed.find((x) => x.key === target.closest<HTMLElement>("[data-occ]")?.dataset.occ);
        if (o) return onOpen(draftOf(o));
        const p = at(press);
        const from = Math.min(23 * 60, Math.floor(p.min / 30) * 30);
        onOpen({ occ: null, start: wall(p.day, from), end: wall(p.day, from + 60), allDay: false });
      },
      timer: window.setTimeout(() => {
        if (!finger.current) return;
        finger.current.held = true;
        navigator.vibrate?.(10);
        begin(press);
      }, HOLD_MS),
    };
  };
  const begin = (e: Pick<RPointerEvent, "button" | "target" | "pointerId" | "clientX" | "clientY" | "preventDefault">) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    const block = t.closest<HTMLElement>("[data-occ]");
    const p = at(e);
    if (block) {
      const o = timed.find((x) => x.key === block.dataset.occ);
      if (!o) return;
      if (o.readOnly) return onOpen(draftOf(o));
      e.preventDefault();
      cols.current!.setPointerCapture(e.pointerId);
      if (t.closest("[data-resize]")) setG({ kind: "resize", o, end: minutesBetween(`${o.ls.slice(0, 10)}T00:00`, o.le) });
      else {
        const startMin = minutesBetween(`${p.day}T00:00`, o.ls);
        setG({ kind: "move", o, grab: p.min - startMin, day: p.day, start: startMin, moved: false });
      }
      return;
    }
    e.preventDefault();
    cols.current!.setPointerCapture(e.pointerId);
    const from = Math.floor(p.min / 30) * 30;
    setG({ kind: "create", day: p.day, from, to: from + 60 });
  };
  const onMove = (e: RPointerEvent) => {
    const f = finger.current;
    if (f && !f.held && Math.hypot(e.clientX - f.x, e.clientY - f.y) > 10) letGo();
    if (!g) return;
    const p = at(e);
    if (g.kind === "create") setG({ ...g, to: Math.max(g.from + SNAP, p.min) });
    else if (g.kind === "resize") setG({ ...g, end: Math.max(minutesBetween(`${g.o.ls.slice(0, 10)}T00:00`, g.o.ls) + SNAP, p.min) });
    else {
      const start = Math.max(0, Math.min(24 * 60 - SNAP, p.min - g.grab));
      if (start !== g.start || p.day !== g.day) setG({ ...g, start, day: p.day, moved: true });
    }
  };
  const onUp = async () => {
    const f = finger.current;
    letGo();
    if (f && !f.held) return f.tap();
    const cur = g;
    setG(null);
    if (!cur) return;
    if (cur.kind === "create") return onOpen({ occ: null, start: wall(cur.day, cur.from), end: wall(cur.day, cur.to), allDay: false });
    if (cur.kind === "move" && !cur.moved) return onOpen(draftOf(cur.o));
    const o = cur.o;
    let start = o.ls;
    let end = o.le;
    if (cur.kind === "move") {
      start = wall(cur.day, cur.start);
      end = addMinutes(start, minutesBetween(o.ls, o.le));
    } else end = wall(o.ls.slice(0, 10), cur.end);
    if (start === o.ls && end === o.le) return;
    const scope = await askScope(o);
    if (!scope) return;
    await actions.updateEvent(o.eventId, { start, end }, scope, o.occurrenceStart);
  };

  // While dragging, draw the event where it would land.
  const preview = (o: LocalOcc): LocalOcc => {
    if (!g || g.kind === "create" || g.o.key !== o.key) return o;
    if (g.kind === "resize") return { ...o, le: wall(o.ls.slice(0, 10), g.end) };
    const ls = wall(g.day, g.start);
    return { ...o, ls, le: addMinutes(ls, minutesBetween(o.ls, o.le)) };
  };
  const shown = timed.map(preview);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return (
    <div className={`cal-time cal-time--${count}`}>
      <div className="cal-time__head">
        <span className="cal-time__gutter" />
        {days.map((d) => (
          <button key={d} type="button" className={`cal-time__day${d === today ? " is-today" : ""}`} onClick={() => count === 7 && onDay(d)}>
            <span className="cal-time__wd">{WEEKDAYS[weekday(d)]}</span>
            <span className="cal-time__dn">{dayNum(d)}</span>
          </button>
        ))}
      </div>
      <div className="cal-time__allday">
        <span className="cal-time__gutter cx-label">All day</span>
        {days.map((d) => (
          <div key={d} className="cal-time__allcell" onDragOver={(e) => e.preventDefault()} onDrop={(e) => void drop(e, d)} onDoubleClick={() => onOpen({ occ: null, start: d, end: addDaysW(d, 1), allDay: true })}>
            {allDay
              .filter((o) => daysCovered(o).includes(d))
              .map((o) => (
                <EventChip key={o.key} o={o} calendars={calendars} onOpen={onOpen} showTime={false} />
              ))}
            {(ag.get(d) ?? []).map((it) => (
              <AgendaChip key={`${it.source}:${it.id}`} item={it} today={today} />
            ))}
          </div>
        ))}
      </div>
      <div className="cal-time__scroll" ref={scroller}>
        <div className="cal-time__body" style={{ height: 24 * HOUR }}>
          <div className="cal-time__gutter cal-time__hours" aria-hidden>
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} style={{ top: h * HOUR }}>
                {h ? formatHour(h) : ""}
              </span>
            ))}
          </div>
          <div className="cal-time__cols" ref={cols} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => void onUp()} onPointerCancel={() => { letGo(); setG(null); }} onContextMenu={(e) => finger.current && e.preventDefault()}>
            {days.map((d) => (
              <div key={d} className={`cal-time__col${d === today ? " is-today" : ""}`}>
                {layout(d, shown).map((b) => (
                  <div
                    key={b.o.key}
                    data-occ={b.o.key}
                    className={`cal-block${b.height < 34 ? " is-short" : ""}${b.o.readOnly ? " is-readonly" : ""}${g && g.kind !== "create" && g.o.key === b.o.key ? " is-dragging" : ""}`}
                    style={{ top: b.top, height: b.height, left: `${(b.col / b.cols) * 100}%`, width: `calc(${100 / b.cols}% - 3px)`, ["--cal-c" as string]: `var(--sel-${colorOf(calendars, b.o.calendarId)})` }}
                    title={`${b.o.title} ${hhmm(b.o.ls)}–${hhmm(b.o.le)}`}
                  >
                    <span className="cal-block__title">{b.o.title || "Untitled"}</span>
                    <span className="cal-block__time">
                      {shortTime(hhmm(b.o.ls))}–{shortTime(hhmm(b.o.le))}
                      {b.o.location ? ` · ${b.o.location}` : ""}
                    </span>
                    {!b.o.readOnly && <span className="cal-block__resize" data-resize aria-hidden />}
                  </div>
                ))}
                {g?.kind === "create" && g.day === d && (
                  <div className="cal-block cal-block--draft" style={{ top: (g.from / 60) * HOUR, height: ((g.to - g.from) / 60) * HOUR - 2, left: 0, width: "calc(100% - 3px)" }}>
                    <span className="cal-block__time">
                      {shortTime(hhmm(wall(d, g.from)))}–{shortTime(hhmm(wall(d, g.to)))}
                    </span>
                  </div>
                )}
                {d === today && <div className="cal-now" style={{ top: (nowMin / 60) * HOUR }} aria-hidden />}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/* --------------------------------- agenda -------------------------------- */

/** One day's events and other apps' items. Stacked (title, then time and place) on phones. */
function DayItems({ d, ev, ag, calendars, today, onOpen, stacked }: { d: string; ev: Map<string, LocalOcc[]>; ag: Map<string, AgendaItem[]>; calendars: Calendar[]; today: string; onOpen: (d: Draft) => void; stacked: boolean }) {
  return (
    <ul className="cal-agenda__items">
      {(ev.get(d) ?? []).map((o) => {
        const when = o.allDay ? "All day" : `${shortTime(hhmm(o.ls))}–${shortTime(hhmm(o.le))}`;
        return (
          <li key={o.key}>
            {stacked ? (
              <button type="button" className="cal-agenda__row cal-agenda__row--stacked" style={{ ["--cal-c" as string]: `var(--sel-${colorOf(calendars, o.calendarId)})` }} onClick={() => onOpen(draftOf(o))}>
                <span className="cal-chip__dot" />
                <span className="cal-agenda__main">
                  <span className="cal-agenda__title">
                    {o.title || "Untitled"}
                    {o.recurring && <Icon name="repeat" size={12} />}
                  </span>
                  <span className="cal-agenda__sub">{o.location ? `${when} · ${o.location}` : when}</span>
                </span>
              </button>
            ) : (
              <button type="button" className="cal-agenda__row" style={{ ["--cal-c" as string]: `var(--sel-${colorOf(calendars, o.calendarId)})` }} onClick={() => onOpen(draftOf(o))}>
                <span className="cal-agenda__time">{when}</span>
                <span className="cal-chip__dot" />
                <span className="cal-agenda__title">{o.title || "Untitled"}</span>
                {o.location && <span className="cal-agenda__loc">{o.location}</span>}
                {o.recurring && <Icon name="repeat" size={12} />}
              </button>
            )}
          </li>
        );
      })}
      {(ag.get(d) ?? []).map((it) => (
        <li key={`${it.source}:${it.id}`} className="cal-agenda__agenda">
          {!stacked && <span className="cal-agenda__time">{it.time ? shortTime(it.time) : ""}</span>}
          <AgendaChip item={it} today={today} stacked={stacked} />
        </li>
      ))}
    </ul>
  );
}

export function AgendaView({ date, occs, agenda, calendars, onOpen, onDay }: ViewProps) {
  const today = todayStr();
  const phone = usePhone();
  const { ev, ag } = useMemo(() => byDay(occs, agenda), [occs, agenda]);
  const days = useMemo(() => Array.from({ length: 60 }, (_, i) => addDaysW(date, i)).filter((d) => ev.has(d) || ag.has(d)), [date, ev, ag]);
  if (!days.length) return <p className="cal-empty">Nothing in the next 60 days.</p>;
  return (
    <div className="cal-agenda">
      {days.map((d) => (
        <section key={d} className={`cal-agenda__day${d === today ? " is-today" : ""}`}>
          <button type="button" className="cal-agenda__date" onClick={() => onDay(d)}>
            <span className="cal-agenda__dn">{dayNum(d)}</span>
            <span className="cal-agenda__wd">{phone ? WEEKDAYS[weekday(d)] : `${WEEKDAYS[weekday(d)]} · ${shortMonth(d)}`}</span>
          </button>
          <DayItems d={d} ev={ev} ag={ag} calendars={calendars} today={today} onOpen={onOpen} stacked={phone} />
        </section>
      ))}
    </div>
  );
}

/* ------------------------------ phone month ------------------------------ */

/**
 * The month on a phone, the way iOS draws it: a compact grid with a dot per
 * thing on each day, the chosen day (the address's date) listed underneath.
 * Swipe sideways for the next or previous month.
 */
export function PhoneMonth({ date, occs, agenda, calendars, onOpen, onPick, onStep }: ViewProps & { onPick: (d: string) => void; onStep: (dir: 1 | -1) => void }) {
  const days = monthDays(date);
  const today = todayStr();
  const month = date.slice(0, 7);
  const { ev, ag } = useMemo(() => byDay(occs, agenda), [occs, agenda]);
  const start = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const count = (ev.get(date)?.length ?? 0) + (ag.get(date)?.length ?? 0);
  return (
    <div className="cal-pm">
      <div
        className="cal-pm__grid"
        role="grid"
        aria-label={monthLabel(date)}
        data-own-swipe
        onPointerDown={(e) => {
          start.current = { x: e.clientX, y: e.clientY };
          swiped.current = false;
        }}
        onPointerUp={(e) => {
          const s = start.current;
          start.current = null;
          if (!s) return;
          const dx = e.clientX - s.x;
          const dy = e.clientY - s.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            swiped.current = true;
            onStep(dx < 0 ? 1 : -1);
          }
        }}
        onPointerCancel={() => (start.current = null)}
      >
        <div className="cal-pm__head" role="row">
          {WEEKDAYS.map((w) => (
            <span key={w} role="columnheader" aria-label={w}>
              {w.slice(0, 1)}
            </span>
          ))}
        </div>
        <div className="cal-pm__days">
          {days.map((d) => {
            const dots = [...(ev.get(d) ?? []).map((o) => `var(--sel-${colorOf(calendars, o.calendarId)})`), ...(ag.get(d) ?? []).map((a) => `var(--sel-${SOURCE_COLOR[a.source] ?? "gray"})`)];
            return (
              <button
                key={d}
                type="button"
                role="gridcell"
                aria-selected={d === date}
                aria-label={dots.length ? `${longDate(d)}, ${dots.length} ${dots.length === 1 ? "item" : "items"}` : longDate(d)}
                className={cx("cal-pm__day", d.slice(0, 7) !== month && "is-other", d === today && "is-today", d === date && "is-on")}
                onClick={() => !swiped.current && onPick(d)}
              >
                <span className="cal-pm__num">{dayNum(d)}</span>
                <span className="cal-pm__dots" aria-hidden>
                  {dots.slice(0, 3).map((c, i) => (
                    <span key={i} style={{ background: c }} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <section className="cal-pm__list" aria-label={longDate(date)}>
        <h2 className="cal-pm__date">{longDate(date)}</h2>
        {count ? <DayItems d={date} ev={ev} ag={ag} calendars={calendars} today={today} onOpen={onOpen} stacked /> : <p className="cal-empty">Nothing on this day.</p>}
      </section>
    </div>
  );
}
