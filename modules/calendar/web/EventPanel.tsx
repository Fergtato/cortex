import { useEffect, useMemo, useState } from "react";
import { DateInput, Button, Icon, Toggle } from "hexium";
import { useDialog, useHideFromAi } from "@cortex/core";
import { describeRule, formatRule, parseRule, weekOfMonth, DAY_NAMES, ORD, type Rule } from "../shared/rrule";
import { addDaysW, addMinutes, isDate, minutesBetween } from "../shared/time";
import type { Calendar, EditScope } from "../shared/types";
import { useCalendarActions } from "./api";
import { longDate, type LocalOcc } from "./dates";

/*
 * Create or edit an event in a side panel (a sheet on phones). Repeating
 * events ask whether a change applies to this one, the following ones or all.
 */

export interface Draft {
  occ: LocalOcc | null;
  start: string;
  end: string;
  allDay: boolean;
  calendarId?: string;
}

type Mode = "none" | "daily" | "weekdays" | "weekly" | "monthly" | "yearly" | "custom";
type Unit = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
interface RepeatState {
  mode: Mode;
  every: number;
  unit: Unit;
  weekdays: number[];
  monthBy: "day" | "nth" | "last";
  ends: "never" | "on" | "after";
  until: string;
  count: number;
}

function fromRule(src: string | null, start: string): RepeatState {
  const base: RepeatState = { mode: "none", every: 1, unit: "WEEKLY", weekdays: [], monthBy: "day", ends: "never", until: addDaysW(start.slice(0, 10), 90), count: 10 };
  if (!src) return base;
  let r: Rule;
  try {
    r = parseRule(src);
  } catch {
    return base;
  }
  const s: RepeatState = {
    ...base,
    every: r.interval,
    unit: r.freq,
    weekdays: r.byday?.filter((d) => d.n === undefined).map((d) => d.wd) ?? [],
    monthBy: r.byday?.[0]?.n === -1 ? "last" : r.byday?.[0]?.n !== undefined ? "nth" : "day",
    ends: r.count ? "after" : r.until ? "on" : "never",
    until: r.until ? r.until.slice(0, 10) : base.until,
    count: r.count ?? base.count,
  };
  const wk = s.weekdays.slice().sort().join();
  if (r.interval === 1 && !r.count && !r.until) {
    if (r.freq === "DAILY" && !r.byday) s.mode = "daily";
    else if (r.freq === "WEEKLY" && wk === "1,2,3,4,5") s.mode = "weekdays";
    else if (r.freq === "WEEKLY" && s.weekdays.length <= 1) s.mode = "weekly";
    else if (r.freq === "MONTHLY" && s.monthBy === "day" && !r.bymonthday) s.mode = "monthly";
    else if (r.freq === "YEARLY" && !r.byday && !r.bymonthday) s.mode = "yearly";
    else s.mode = "custom";
  } else s.mode = "custom";
  return s;
}

function toRule(s: RepeatState, start: string): string | null {
  const day = start.slice(0, 10);
  const wom = weekOfMonth(day);
  let r: Rule;
  switch (s.mode) {
    case "none":
      return null;
    case "daily":
      r = { freq: "DAILY", interval: 1 };
      break;
    case "weekdays":
      r = { freq: "WEEKLY", interval: 1, byday: [1, 2, 3, 4, 5].map((wd) => ({ wd })) };
      break;
    case "weekly":
      r = { freq: "WEEKLY", interval: 1 };
      break;
    case "monthly":
      r = { freq: "MONTHLY", interval: 1 };
      break;
    case "yearly":
      r = { freq: "YEARLY", interval: 1 };
      break;
    case "custom":
      r = { freq: s.unit, interval: Math.max(1, s.every) };
      if (s.unit === "WEEKLY" && s.weekdays.length) r.byday = s.weekdays.map((wd) => ({ wd }));
      if (s.unit === "MONTHLY" && s.monthBy !== "day") r.byday = [{ n: s.monthBy === "last" ? -1 : wom.n, wd: wom.wd }];
      if (s.ends === "after") r.count = Math.max(1, s.count);
      else if (s.ends === "on") r.until = s.until;
      break;
  }
  return formatRule(r);
}

export function EventPanel({ draft, calendars, onClose }: { draft: Draft; calendars: Calendar[]; onClose: () => void }) {
  const dialog = useDialog();
  const actions = useCalendarActions();
  const occ = draft.occ;
  const local = calendars.filter((c) => c.kind === "local");
  const priv = useHideFromAi("calendar", occ ? (occ.seriesId ?? occ.eventId) : null);
  const cal = occ ? calendars.find((c) => c.id === occ.calendarId) : undefined;
  const readOnly = !!occ?.readOnly;
  const [title, setTitle] = useState(occ?.title ?? "");
  const [calendarId, setCalendarId] = useState(occ?.calendarId ?? draft.calendarId ?? local[0]?.id ?? "");
  const [allDay, setAllDay] = useState(draft.allDay);
  const [start, setStart] = useState(draft.start);
  const [end, setEnd] = useState(draft.end);
  const [location, setLocation] = useState(occ?.location ?? "");
  const [description, setDescription] = useState(occ?.description ?? "");
  const initialRule = occ?.rrule ?? null;
  const [rep, setRep] = useState<RepeatState>(() => fromRule(initialRule, draft.start));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);

  const sDay = start.slice(0, 10);
  const sTime = isDate(start) ? "09:00" : start.slice(11, 16);
  const eDay = allDay ? addDaysW(end.slice(0, 10), -1) : end.slice(0, 10);
  const eTime = isDate(end) ? "10:00" : end.slice(11, 16);
  const rule = useMemo(() => toRule(rep, start), [rep, start]);
  const wom = weekOfMonth(sDay);

  const setStartKeep = (ns: string) => {
    // Moving the start keeps the length.
    const len = minutesBetween(start, end);
    setStart(ns);
    setEnd(isDate(ns) ? addDaysW(ns, Math.max(1, Math.round(len / 1440))) : addMinutes(ns, len));
  };
  const toggleAllDay = (v: boolean) => {
    setAllDay(v);
    if (v) {
      setStart(sDay);
      setEnd(addDaysW(eDay < sDay ? sDay : eDay, 1));
    } else {
      setStart(`${sDay}T${sTime}`);
      setEnd(`${sDay}T${eTime > sTime ? eTime : addMinutes(`${sDay}T${sTime}`, 60).slice(11)}`);
    }
  };

  async function pickScope(allowThis: boolean): Promise<EditScope | null> {
    if (!occ?.recurring) return "all";
    const choice = await dialog.choose("This is a repeating event.", [
      ...(allowThis ? [{ label: "This event", value: "this" }] : []),
      { label: "This and following events", value: "following" },
      { label: "All events", value: "all" },
    ]);
    return choice as EditScope | null;
  }

  async function save() {
    if (readOnly) return onClose();
    if (!calendarId) return setError("Make a calendar first.");
    const payload = { calendarId, title: title.trim() || "Untitled", start, end, allDay, location, description, rrule: rule };
    setBusy(true);
    setError(null);
    try {
      if (!occ) await actions.createEvent(payload);
      else {
        const ruleChanged = rule !== initialRule;
        const scope = await pickScope(!ruleChanged);
        if (!scope) return;
        const patch = scope === "this" ? { ...payload, rrule: undefined } : payload;
        await actions.updateEvent(occ.eventId, patch, scope, occ.occurrenceStart);
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!occ) return onClose();
    const scope = occ.recurring ? await pickScope(true) : (await dialog.confirm(`Delete "${occ.title || "Untitled"}"?`, { confirmLabel: "Delete", danger: true })) ? "all" : null;
    if (!scope) return;
    await actions.deleteEvent(occ.eventId, scope, occ.occurrenceStart);
    onClose();
  }

  return (
    <>
      <div className="cal-backdrop" onClick={onClose} />
      <aside className="cal-panel" aria-label={occ ? "Event" : "New event"}>
        <header className="cal-panel__head">
          <input
            className="cal-panel__title"
            value={title}
            autoFocus={!occ}
            readOnly={readOnly}
            placeholder="Add title"
            aria-label="Title"
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void save()}
          />
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
        </header>
        {readOnly && (
          <p className="cal-panel__note">
            <Icon name="lock" size={12} /> From {cal?.name ?? "a subscribed calendar"}. Read-only here.
          </p>
        )}
        <div className="cal-panel__body">
          <label className="cal-field">
            <span className="cx-label">Calendar</span>
            <select className="cx-input" value={calendarId} disabled={readOnly} onChange={(e) => setCalendarId(e.target.value)}>
              {(readOnly && cal ? [cal] : local).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="cal-field">
            <Toggle checked={allDay} disabled={readOnly} onChange={toggleAllDay} label="All day" />
            <div className="cal-field__row">
              <span className="cal-field__lbl">Starts</span>
              <DateInput className="cx-input" aria-label="Start date" value={sDay} disabled={readOnly} required onChange={(v) => v && setStartKeep(allDay ? v : `${v}T${sTime}`)} />
              {!allDay && <input className="cx-input" type="time" aria-label="Start time" value={sTime} disabled={readOnly} onChange={(e) => e.target.value && setStartKeep(`${sDay}T${e.target.value}`)} />}
            </div>
            <div className="cal-field__row">
              <span className="cal-field__lbl">Ends</span>
              <DateInput className="cx-input" aria-label="End date" value={eDay} min={sDay} disabled={readOnly} required onChange={(v) => v && setEnd(allDay ? addDaysW(v, 1) : `${v}T${eTime}`)} />
              {!allDay && <input className="cx-input" type="time" aria-label="End time" value={eTime} disabled={readOnly} onChange={(e) => e.target.value && setEnd(`${eDay}T${e.target.value}`)} />}
            </div>
          </div>
          <div className="cal-field">
            <span className="cx-label">Repeat</span>
            <select className="cx-input" aria-label="Repeat" value={rep.mode} disabled={readOnly || (!!occ && occ.eventId !== occ.seriesId)} onChange={(e) => setRep({ ...rep, mode: e.target.value as Mode, ...(e.target.value === "custom" ? { weekdays: rep.weekdays.length ? rep.weekdays : [weekOfMonth(sDay).wd] } : {}) })}>
              <option value="none">Never</option>
              <option value="daily">Every day</option>
              <option value="weekdays">Every weekday</option>
              <option value="weekly">Every week on {DAY_NAMES[wom.wd]}</option>
              <option value="monthly">Every month on day {Number(sDay.slice(8))}</option>
              <option value="yearly">Every year</option>
              <option value="custom">Custom…</option>
            </select>
            {rep.mode === "custom" && !readOnly && (
              <div className="cal-repeat">
                <div className="cal-field__row">
                  <span>Every</span>
                  <input className="cx-input cal-repeat__n" type="number" min={1} max={999} aria-label="Interval" value={rep.every} onChange={(e) => setRep({ ...rep, every: Math.max(1, Number(e.target.value) || 1) })} />
                  <select className="cx-input" aria-label="Unit" value={rep.unit} onChange={(e) => setRep({ ...rep, unit: e.target.value as Unit })}>
                    {(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const).map((u) => (
                      <option key={u} value={u}>
                        {{ DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[u]}
                        {rep.every === 1 ? "" : "s"}
                      </option>
                    ))}
                  </select>
                </div>
                {rep.unit === "WEEKLY" && (
                  <div className="cal-weekdays" role="group" aria-label="On">
                    {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                      const on = rep.weekdays.includes(d);
                      return (
                        <button key={d} type="button" aria-pressed={on} className={`cal-weekday${on ? " is-on" : ""}`} onClick={() => setRep({ ...rep, weekdays: on ? rep.weekdays.filter((x) => x !== d) : [...rep.weekdays, d] })}>
                          {DAY_NAMES[d].slice(0, 2)}
                        </button>
                      );
                    })}
                  </div>
                )}
                {rep.unit === "MONTHLY" && (
                  <select className="cx-input" aria-label="Monthly on" value={rep.monthBy} onChange={(e) => setRep({ ...rep, monthBy: e.target.value as RepeatState["monthBy"] })}>
                    <option value="day">On day {Number(sDay.slice(8))}</option>
                    <option value="nth">
                      On the {ORD[wom.n] ?? `${wom.n}th`} {DAY_NAMES[wom.wd]}
                    </option>
                    {wom.last && <option value="last">On the last {DAY_NAMES[wom.wd]}</option>}
                  </select>
                )}
                <div className="cal-field__row">
                  <span>Ends</span>
                  <select className="cx-input" aria-label="Ends" value={rep.ends} onChange={(e) => setRep({ ...rep, ends: e.target.value as RepeatState["ends"] })}>
                    <option value="never">Never</option>
                    <option value="on">On a date</option>
                    <option value="after">After a number of times</option>
                  </select>
                  {rep.ends === "on" && <DateInput className="cx-input" aria-label="Until" value={rep.until} min={sDay} onChange={(until) => setRep({ ...rep, until })} />}
                  {rep.ends === "after" && <input className="cx-input cal-repeat__n" type="number" min={1} max={9999} aria-label="Times" value={rep.count} onChange={(e) => setRep({ ...rep, count: Math.max(1, Number(e.target.value) || 1) })} />}
                </div>
              </div>
            )}
            {rule && <p className="cal-hint">{describeRule(rule, sDay)}</p>}
          </div>
          <label className="cal-field">
            <span className="cx-label">Location</span>
            <input className="cx-input" value={location} readOnly={readOnly} placeholder="Place or address" onChange={(e) => setLocation(e.target.value)} />
          </label>
          <label className="cal-field">
            <span className="cx-label">Notes</span>
            <textarea className="cx-input cal-field__area" value={description} readOnly={readOnly} rows={4} onChange={(e) => setDescription(e.target.value)} />
          </label>
          {error && <p className="cal-error">{error}</p>}
        </div>
        <footer className="cal-panel__foot">
          {priv.ready ? (
            <Button size="sm" variant="ghost" icon="eye-off" aria-pressed={priv.hidden} title={occ?.recurring ? `${priv.label} (every repeat)` : priv.label} onClick={() => void priv.toggle()}>
              {priv.hidden ? "Hidden from AI" : "Hide from AI"}
            </Button>
          ) : (
            <span className="cal-hint">{longDate(sDay)}</span>
          )}
          <span className="cal-panel__btns">
            {occ && !readOnly && (
              <Button size="sm" variant="danger" icon="trash" onClick={() => void remove()}>
                Delete
              </Button>
            )}
            {!readOnly && (
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void save()}>
                {occ ? "Save" : "Add event"}
              </Button>
            )}
          </span>
        </footer>
      </aside>
    </>
  );
}
