import { useEffect, useMemo, useRef, useState } from "react";
import { PageFrame, useDialog, useRouter, type ModuleViewProps } from "@cortex/core";
import { Button, Icon, Menu, MenuItem, MenuSeparator, Segmented, Sidebar, Toggle, usePhone } from "@cortex/ui";
import { SELECT_COLORS } from "@cortex/icons/colors";
import "@cortex/ui/compat.css";
import "./calendar.css";
import { addDaysW } from "../shared/time";
import { CALENDAR_SOURCES, type Calendar, type SourceId } from "../shared/types";
import { useCalendarActions, useCalendars, useLiveSubscriptions, usePrefs, useRange } from "./api";
import { addMonths, dayNum, longDate, monthDays, monthLabel, shortMonth, startOfWeek, todayStr, toLocal, WEEKDAYS, type LocalOcc } from "./dates";
import { EventPanel, type Draft } from "./EventPanel";
import { QuickAddEvent } from "./QuickAdd";
import { AgendaView, MonthView, TimeGrid } from "./grids";
import type { IconName } from "@cortex/ui";

/*
 * Calendar views. The address holds the view and date (?view=week&date=…),
 * so a reload or the back button returns to the same place.
 */

const BASE = "/calendar";
type View = "month" | "week" | "day" | "agenda";
const VIEWS: View[] = ["month", "week", "day", "agenda"];
const narrow = () => typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;

function useNav() {
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const view = (VIEWS.includes(params.get("view") as View) ? params.get("view") : narrow() ? "agenda" : "month") as View;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : todayStr();
  const go = (next: { view?: View; date?: string }) => navigate(`${BASE}?view=${next.view ?? view}&date=${next.date ?? date}`, { replace: true });
  return { view, date, go };
}

/** The days a view needs. */
function rangeOf(view: View, date: string): [string, string] {
  if (view === "month") {
    const d = monthDays(date);
    return [d[0], d[41]];
  }
  if (view === "week") {
    const s = startOfWeek(date);
    return [s, addDaysW(s, 6)];
  }
  if (view === "day") return [date, date];
  return [date, addDaysW(date, 59)];
}

function useSources() {
  const { prefs } = usePrefs();
  return CALENDAR_SOURCES.filter((s) => prefs.sources?.[s.id] !== false).map((s) => s.id);
}

export function CalendarPage(_props: ModuleViewProps) {
  const { view, date, go } = useNav();
  const today = todayStr();
  const calendars = useCalendars().data ?? [];
  const sources = useSources();
  const [from, to] = rangeOf(view, date);
  const range = useRange(from, to, today, sources);
  useLiveSubscriptions();
  const occs = useMemo(() => (range.data?.occurrences ?? []).map(toLocal), [range.data]);
  const [draft, setDraft] = useState<Draft | null>(null);

  const step = (dir: 1 | -1) => {
    if (view === "month") go({ date: addMonths(date, dir) });
    else if (view === "week") go({ date: addDaysW(date, 7 * dir) });
    else if (view === "agenda") go({ date: addDaysW(date, 30 * dir) });
    else go({ date: addDaysW(date, dir) });
  };
  const newEvent = () => setDraft({ occ: null, start: `${date}T09:00`, end: `${date}T10:00`, allDay: false });

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (draft || e.metaKey || e.ctrlKey || e.altKey || t.closest("input, textarea, select, [contenteditable]")) return;
      const map: Record<string, () => void> = {
        t: () => go({ date: today }),
        j: () => step(1),
        k: () => step(-1),
        ArrowRight: () => step(1),
        ArrowLeft: () => step(-1),
        m: () => go({ view: "month" }),
        w: () => go({ view: "week" }),
        d: () => go({ view: "day" }),
        a: () => go({ view: "agenda" }),
        n: newEvent,
      };
      const fn = map[e.key];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const title =
    view === "month"
      ? monthLabel(date)
      : view === "week"
        ? (() => {
            const s = startOfWeek(date);
            const e = addDaysW(s, 6);
            return s.slice(5, 7) === e.slice(5, 7) ? `${dayNum(s)}–${dayNum(e)} ${monthLabel(s)}` : `${dayNum(s)} ${shortMonth(s)} – ${dayNum(e)} ${shortMonth(e)} ${e.slice(0, 4)}`;
          })()
        : view === "day"
          ? `${longDate(date)} ${date.slice(0, 4)}`
          : `From ${longDate(date)}`;

  const phone = usePhone();
  // Phones: the view switch sits in its own row under the title, so the top bar keeps its title.
  const viewSwitch = (
    <Segmented size={phone ? undefined : "sm"} aria-label="View" value={view} onChange={(v) => go({ view: v as View })} options={VIEWS.map((v) => ({
              value: v,
              label: (
                <>
                  <span className="cal-long">{v[0].toUpperCase() + v.slice(1)}</span>
                  <span className="cal-short" aria-hidden>
                    {v[0].toUpperCase()}
                  </span>
                </>
              ),
            }))}
          />
  );

  const props = { date, occs, agenda: range.data?.agenda ?? [], calendars, onOpen: setDraft, onDay: (d: string) => go({ view: "day", date: d }) };

  return (
    <PageFrame
      crumbs={["Calendar"]}
      actions={
        <span className="cal-top">
          <Button size="sm" variant="ghost" onClick={() => go({ date: today })} title="Today (T)">
            Today
          </Button>
          <Button size="sm" variant="ghost" icon="chevron-left" aria-label="Previous" title="Previous (K)" onClick={() => step(-1)} />
          <Button size="sm" variant="ghost" icon="chevron-right" aria-label="Next" title="Next (J)" onClick={() => step(1)} />
          {!phone && viewSwitch}
          <Button size="sm" variant="primary" icon="plus" onClick={newEvent} title="New event (N)" aria-label="New event">
            <span className="cal-long">Event</span>
          </Button>
        </span>
      }
    >
      <div className={`cal-page cal-page--${view}`}>
        <div className="cal-head">
          <h1 className="cal-title" aria-live="polite">
            {title}
          </h1>
          {phone && <div className="cal-phone-views">{viewSwitch}</div>}
          <QuickAddEvent calendars={calendars} date={date} onCreated={(start) => (start.slice(0, 10) < from || start.slice(0, 10) > to) && go({ date: start.slice(0, 10) })} />
        </div>
        {view === "month" && <MonthView {...props} />}
        {view === "week" && <TimeGrid {...props} days={7} />}
        {view === "day" && <TimeGrid {...props} days={1} />}
        {view === "agenda" && <AgendaView {...props} />}
      </div>
      {draft && <EventPanel draft={draft} calendars={calendars} onClose={() => setDraft(null)} />}
    </PageFrame>
  );
}

/* -------------------------------- sidebar -------------------------------- */

function MiniMonth({ date, onPick }: { date: string; onPick: (d: string) => void }) {
  const [shown, setShown] = useState(date.slice(0, 7) + "-01");
  useEffect(() => setShown(date.slice(0, 7) + "-01"), [date]);
  const days = monthDays(shown);
  const today = todayStr();
  const sources = useSources();
  const range = useRange(days[0], days[41], today, sources);
  const busy = useMemo(() => {
    const s = new Set<string>();
    for (const o of (range.data?.occurrences ?? []).map(toLocal)) s.add(o.ls.slice(0, 10));
    for (const a of range.data?.agenda ?? []) s.add(a.date);
    return s;
  }, [range.data]);
  return (
    <div className="cal-mini">
      <div className="cal-mini__head">
        <button type="button" className="cal-mini__nav" aria-label="Previous month" onClick={() => setShown(addMonths(shown, -1))}>
          <Icon name="chevron-left" size={14} />
        </button>
        <span className="cal-mini__label">{monthLabel(shown)}</span>
        <button type="button" className="cal-mini__nav" aria-label="Next month" onClick={() => setShown(addMonths(shown, 1))}>
          <Icon name="chevron-right" size={14} />
        </button>
      </div>
      <div className="cal-mini__grid">
        {WEEKDAYS.map((w) => (
          <span key={w} className="cal-mini__wd">
            {w[0]}
          </span>
        ))}
        {days.map((d) => (
          <button
            key={d}
            type="button"
            className={`cal-mini__day${d.slice(0, 7) !== shown.slice(0, 7) ? " is-other" : ""}${d === today ? " is-today" : ""}${d === date ? " is-sel" : ""}${busy.has(d) ? " is-busy" : ""}`}
            aria-label={longDate(d)}
            aria-current={d === date ? "date" : undefined}
            onClick={() => onPick(d)}
          >
            {dayNum(d)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A calendar's show/hide box; local state so it flips at once. */
function VisibleCheck({ color, visible, onChange }: { color: string; visible: boolean; onChange: (v: boolean) => void }) {
  const [on, setOn] = useState(visible);
  useEffect(() => setOn(visible), [visible]);
  return (
    <input
      type="checkbox"
      className="cal-cals__check"
      style={{ ["--cal-c" as string]: `var(--sel-${color})` }}
      checked={on}
      onChange={(e) => {
        setOn(e.target.checked);
        onChange(e.target.checked);
      }}
    />
  );
}

const REFRESH_CHOICES: [number, string][] = [
  [15, "Every 15 min"],
  [60, "Hourly"],
  [360, "Every 6 hours"],
  [1440, "Daily"],
];

function updatedAgo(iso: string | null): string {
  if (!iso) return "Not updated yet";
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 1) return "Updated just now";
  if (min < 60) return `Updated ${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `Updated ${h} h ago`;
  return `Updated ${Math.round(h / 24)} d ago`;
}

export function CalendarSidebar(_props: ModuleViewProps) {
  const { date, go } = useNav();
  const dialog = useDialog();
  const calendars = useCalendars().data ?? [];
  const actions = useCalendarActions();
  const { prefs, setPrefs, loaded } = usePrefs();
  const fileRef = useRef<HTMLInputElement>(null);
  const [importTo, setImportTo] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; el: HTMLElement } | null>(null);

  const nextColor = () => SELECT_COLORS[(calendars.length + 2) % SELECT_COLORS.length];
  const addMenu = async () => {
    const choice = await dialog.choose("Add a calendar", [
      { label: "New calendar", value: "new" },
      { label: "Subscribe to a calendar address (.ics)", value: "sub" },
      { label: "Import a .ics file", value: "import" },
    ]);
    if (choice === "new") {
      const name = await dialog.prompt("Calendar name");
      if (name?.trim()) await actions.createCalendar({ name: name.trim(), color: nextColor() });
    } else if (choice === "sub") {
      const url = await dialog.prompt("Calendar address (https:// or webcal://)");
      if (!url?.trim()) return;
      const name = (await dialog.prompt("Name it", "Subscribed")) || "Subscribed";
      try {
        const r = await actions.createCalendar({ name, color: nextColor(), kind: "subscription", url: url.trim() });
        if (r.calendar.lastError) await dialog.confirm(`Added, but it couldn't be read yet: ${r.calendar.lastError}`, { confirmLabel: "OK" });
      } catch (e) {
        await dialog.confirm(e instanceof Error ? e.message : "Couldn't add that calendar.", { confirmLabel: "OK" });
      }
    } else if (choice === "import") {
      const local = calendars.filter((c) => c.kind === "local");
      const target = local.length === 1 ? local[0].id : await dialog.choose("Import into", local.map((c) => ({ label: c.name, value: c.id })));
      if (!target) return;
      setImportTo(target);
      fileRef.current?.click();
    }
  };

  const calMenu = async (c: Calendar, action: string) => {
    setMenu(null);
    if (action === "rename") {
      const name = await dialog.prompt("Rename calendar", c.name);
      if (name?.trim()) await actions.updateCalendar(c.id, { name: name.trim() });
    } else if (action === "refresh") {
      const r = await actions.refresh(c.id);
      if (r.calendar.lastError) await dialog.confirm(r.calendar.lastError, { confirmLabel: "OK" });
    } else if (action === "export") {
      window.location.href = `/api/calendar/calendars/${c.id}/export.ics`;
    } else if (action === "delete") {
      if (await dialog.confirm(`Delete "${c.name}" and its events?`, { confirmLabel: "Delete", danger: true })) await actions.deleteCalendar(c.id);
    }
  };

  return (
    <Sidebar title="Calendar" className="cal-side" actions={<Button size="sm" variant="ghost" icon="plus" aria-label="Add calendar" title="Add calendar" onClick={() => void addMenu()} />}>
      <input
        ref={fileRef}
        type="file"
        accept=".ics,text/calendar"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f || !importTo) return;
          try {
            const r = await actions.importIcs(importTo, await f.text());
            await dialog.confirm(`Imported ${r.imported} event${r.imported === 1 ? "" : "s"}.`, { confirmLabel: "OK" });
          } catch (err) {
            await dialog.confirm(err instanceof Error ? err.message : "Import failed.", { confirmLabel: "OK" });
          }
        }}
      />
      <MiniMonth date={date} onPick={(d) => go({ date: d })} />
      <div className="notes-side-head">
        <span className="cx-label">Calendars</span>
        <span className="notes-side-actions">
          <Button size="sm" variant="ghost" icon="plus" aria-label="Add calendar" onClick={() => void addMenu()} />
        </span>
      </div>
      <ul className="cal-cals">
        {calendars.map((c) => (
          <li key={c.id} className="cal-cals__row">
            <label className="cal-cals__label">
              <VisibleCheck color={c.color} visible={c.visible} onChange={(v) => void actions.updateCalendar(c.id, { visible: v })} />
              <span className="cal-cals__name">{c.name}</span>
              {c.kind === "subscription" && <Icon name={c.lastError ? "x" : "link"} size={12} />}
            </label>
            <span className="cal-cals__menu">
              <Button
                size="sm"
                variant="ghost"
                icon="more"
                aria-label={`${c.name} menu`}
                aria-haspopup="menu"
                aria-expanded={menu?.id === c.id}
                onClick={(e) => setMenu(menu?.id === c.id ? null : { id: c.id, el: e.currentTarget })}
              />
              <Menu open={menu?.id === c.id} anchor={menu?.el} placement="bottom-end" onClose={() => setMenu(null)} aria-label={`${c.name} menu`}>
                <div className="cal-swatches" role="radiogroup" aria-label="Colour">
                  {SELECT_COLORS.map((x) => (
                    <button
                      key={x}
                      type="button"
                      role="radio"
                      aria-checked={c.color === x}
                      aria-label={x[0].toUpperCase() + x.slice(1)}
                      title={x[0].toUpperCase() + x.slice(1)}
                      className={`cal-swatch${c.color === x ? " is-on" : ""}`}
                      style={{ ["--cal-c" as string]: `var(--sel-${x})` }}
                      onClick={() => void actions.updateCalendar(c.id, { color: x })}
                    >
                      {c.color === x && <Icon name="check" size={10} />}
                    </button>
                  ))}
                </div>
                {c.kind === "subscription" && (
                  <label className="cal-menu__field">
                    <span>Refresh</span>
                    <select className="cx-select" value={c.refreshMinutes} onChange={(e) => void actions.updateCalendar(c.id, { refreshMinutes: Number(e.target.value) })}>
                      {REFRESH_CHOICES.some(([m]) => m === c.refreshMinutes) ? null : <option value={c.refreshMinutes}>Every {c.refreshMinutes} min</option>}
                      {REFRESH_CHOICES.map(([m, l]) => (
                        <option key={m} value={m}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <MenuSeparator />
                <MenuItem icon="pencil" onClick={() => void calMenu(c, "rename")}>
                  Rename
                </MenuItem>
                {c.kind === "subscription" && (
                  <MenuItem icon="repeat" onClick={() => void calMenu(c, "refresh")}>
                    Refresh now
                  </MenuItem>
                )}
                <MenuItem icon="download" onClick={() => void calMenu(c, "export")}>
                  Export .ics
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon="trash" danger onClick={() => void calMenu(c, "delete")}>
                  Delete
                </MenuItem>
              </Menu>
            </span>
            {c.kind === "subscription" && (c.lastError ? <p className="cal-cals__err">{c.lastError}</p> : <p className="cal-cals__sub">{updatedAgo(c.lastRefresh)}</p>)}
          </li>
        ))}
      </ul>
      <div className="notes-side-head">
        <span className="cx-label">From other apps</span>
      </div>
      <div className="cal-sources">
        {CALENDAR_SOURCES.map((s) => (
          <Toggle
            key={s.id}
            checked={prefs.sources?.[s.id] !== false}
            disabled={!loaded}
            onChange={(v) => setPrefs({ sources: { ...prefs.sources, [s.id]: v } as Record<SourceId, boolean> })}
            label={
              <span className="cal-sources__label" style={{ ["--cal-c" as string]: `var(--sel-${s.color})` }}>
                {prefs.appIcons ? <Icon name={s.icon as IconName} size={12} className="cal-chip__icon" /> : <span className="cal-chip__dot" />}
                {s.label}
              </span>
            }
          />
        ))}
        <Toggle checked={!!prefs.appIcons} disabled={!loaded} onChange={(v) => setPrefs({ appIcons: v })} label="Show app icons" />
      </div>
    </Sidebar>
  );
}

export type { LocalOcc };
