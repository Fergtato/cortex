import type { Kysely } from "kysely";
import type { z } from "zod";
import { forUser, newId, rowsWhere, trash, type ServerContext } from "@cortex/core/server";
import { MAX_ICS_BYTES, parseIcs, toIcs, type IcsEvent } from "../shared/ics";
import { countBefore, expand, formatRule, parseRule } from "../shared/rrule";
import type { calendarCreate, calendarPatch, eventCreate, eventPatch } from "../shared/schema";
import { addDaysW, addMinutes, isDate, minutesBetween, toIso, wallMs } from "../shared/time";
import type { Calendar, CalendarEvent, EditScope, Occurrence } from "../shared/types";

/*
 * All Calendar reads and writes. Routes and the refresh job call these; a
 * future REST API calls the same functions. Repeating events are one series
 * row plus override rows (parent_id + recurrence_id) for edited occurrences;
 * deleted occurrences are the series' exdates.
 */

export const T = { calendars: "calendar_calendars", events: "calendar_events" } as const;

const now = () => new Date().toISOString();
const num = (v: unknown) => Number(v ?? 0);
const json = <V>(s: unknown, fb: V): V => {
  try {
    return typeof s === "string" && s ? (JSON.parse(s) as V) : fb;
  } catch {
    return fb;
  }
};

export class CalendarError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

const toCalendar = (r: any): Calendar => ({
  id: r.id,
  name: r.name,
  color: r.color,
  visible: !!num(r.visible),
  kind: r.kind,
  url: r.url ?? null,
  refreshMinutes: num(r.refresh_minutes) || 60,
  lastRefresh: r.last_refresh ?? null,
  lastError: r.last_error ?? null,
  position: num(r.position),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toEvent = (r: any): CalendarEvent => ({
  id: r.id,
  calendarId: r.calendar_id,
  uid: r.uid,
  title: r.title,
  start: r.start,
  end: r.end_at,
  allDay: !!num(r.all_day),
  tz: r.tz ?? null,
  rrule: r.rrule ?? null,
  exdates: json<string[]>(r.exdates, []),
  parentId: r.parent_id ?? null,
  recurrenceId: r.recurrence_id ?? null,
  location: r.location,
  description: r.description,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function eventRow(e: Omit<CalendarEvent, "createdAt" | "updatedAt">, at: string) {
  return {
    id: e.id,
    calendar_id: e.calendarId,
    uid: e.uid,
    title: e.title,
    start: e.start,
    end_at: e.end,
    all_day: e.allDay ? 1 : 0,
    tz: e.tz,
    rrule: e.rrule,
    exdates: JSON.stringify(e.exdates),
    parent_id: e.parentId,
    recurrence_id: e.recurrenceId,
    location: e.location,
    description: e.description,
    updated_at: at,
  };
}

/** Normalises start/end for the all-day flag: dates for all-day, wall times otherwise. */
function shape(start: string, end: string, allDay: boolean): { start: string; end: string } {
  if (allDay) {
    const s = start.slice(0, 10);
    let e = end.slice(0, 10);
    if (e <= s) e = addDaysW(s, 1);
    return { start: s, end: e };
  }
  const s = isDate(start) ? `${start}T09:00` : start;
  let e = isDate(end) ? `${end}T10:00` : end;
  if (wallMs(e) < wallMs(s)) e = addMinutes(s, 60);
  return { start: s, end: e };
}

/** Moves a wall string by the same offset, keeping its date-ness. */
const shift = (s: string, minutes: number) => (isDate(s) ? addDaysW(s, Math.round(minutes / 1440)) : addMinutes(s, minutes));

export function calendarService(db: Kysely<any>, userId: string) {
  const q = forUser(db, userId);

  /* ----------------------------- calendars ----------------------------- */

  async function listCalendars(): Promise<Calendar[]> {
    return (await q.selectFrom(T.calendars).selectAll().orderBy("position").orderBy("created_at").execute()).map(toCalendar);
  }

  async function getCalendar(id: string): Promise<Calendar> {
    const r = await q.selectFrom(T.calendars).selectAll().where("id", "=", id).executeTakeFirst();
    if (!r) throw new CalendarError("That calendar doesn't exist.", 404);
    return toCalendar(r);
  }

  async function createCalendar(input: z.infer<typeof calendarCreate>): Promise<Calendar> {
    if (input.kind === "subscription" && !input.url) throw new CalendarError("A subscription needs an address.");
    const id = input.id ?? newId();
    const at = now();
    const position = (await listCalendars()).reduce((m, c) => Math.max(m, c.position), -1) + 1;
    await q
      .insertInto(T.calendars, {
        id,
        name: input.name,
        color: input.color,
        visible: 1,
        kind: input.kind,
        url: input.kind === "subscription" ? input.url : null,
        refresh_minutes: input.refreshMinutes,
        last_refresh: null,
        last_error: null,
        position,
        created_at: at,
        updated_at: at,
      })
      .execute();
    return getCalendar(id);
  }

  /** The person's first local calendar, made on first use. */
  async function defaultCalendar(): Promise<Calendar> {
    const local = (await listCalendars()).find((c) => c.kind === "local");
    return local ?? createCalendar({ name: "Personal", color: "blue", kind: "local", refreshMinutes: 60 });
  }

  async function updateCalendar(id: string, p: z.infer<typeof calendarPatch>): Promise<Calendar> {
    await getCalendar(id);
    const set: Record<string, unknown> = { updated_at: now() };
    if (p.name !== undefined) set.name = p.name;
    if (p.color !== undefined) set.color = p.color;
    if (p.visible !== undefined) set.visible = p.visible ? 1 : 0;
    if (p.position !== undefined) set.position = p.position;
    if (p.refreshMinutes !== undefined) set.refresh_minutes = p.refreshMinutes;
    await q.updateTable(T.calendars).set(set).where("id", "=", id).execute();
    return getCalendar(id);
  }

  async function deleteCalendar(id: string) {
    const cal = await rowsWhere(db, userId, T.calendars, "id", [id]);
    if (cal.length) trash({ module: "calendar", kind: "calendar", title: String(cal[0].name || "Calendar"), rows: { [T.calendars]: cal, [T.events]: await rowsWhere(db, userId, T.events, "calendar_id", [id]) } });
    await q.deleteFrom(T.events).where("calendar_id", "=", id).execute();
    await q.deleteFrom(T.calendars).where("id", "=", id).execute();
  }

  /* ------------------------------- events ------------------------------ */

  async function getEvent(id: string): Promise<CalendarEvent> {
    const r = await q.selectFrom(T.events).selectAll().where("id", "=", id).executeTakeFirst();
    if (!r) throw new CalendarError("That event doesn't exist.", 404);
    return toEvent(r);
  }

  async function writable(calendarId: string): Promise<Calendar> {
    const c = await getCalendar(calendarId);
    if (c.kind !== "local") throw new CalendarError("Events from a subscribed calendar can't be changed here.");
    return c;
  }

  async function put(e: Omit<CalendarEvent, "createdAt" | "updatedAt">, at = now()) {
    const row = eventRow(e, at);
    await q
      .insertInto(T.events, { ...row, created_at: at })
      .onConflict((oc: any) => oc.columns(["user_id", "id"]).doUpdateSet(row))
      .execute();
  }

  async function createEvent(input: z.infer<typeof eventCreate>): Promise<CalendarEvent> {
    await writable(input.calendarId);
    const id = input.id ?? newId();
    const allDay = input.allDay ?? isDate(input.start);
    const { start, end } = shape(input.start, input.end, allDay);
    await put({
      id,
      calendarId: input.calendarId,
      uid: `${id}@cortex`,
      title: input.title ?? "",
      start,
      end,
      allDay,
      tz: null,
      rrule: input.rrule ? formatRule(parseRule(input.rrule)) : null,
      exdates: [],
      parentId: null,
      recurrenceId: null,
      location: input.location ?? "",
      description: input.description ?? "",
    });
    return getEvent(id);
  }

  async function overridesOf(seriesId: string): Promise<CalendarEvent[]> {
    return (await q.selectFrom(T.events).selectAll().where("parent_id", "=", seriesId).execute()).map(toEvent);
  }

  /** Applies a patch to an event row (no repeat handling). */
  function patched(e: CalendarEvent, p: z.infer<typeof eventPatch>): CalendarEvent {
    const allDay = p.allDay ?? e.allDay;
    const { start, end } = shape(p.start ?? e.start, p.end ?? e.end, allDay);
    return {
      ...e,
      calendarId: p.calendarId ?? e.calendarId,
      title: p.title ?? e.title,
      location: p.location ?? e.location,
      description: p.description ?? e.description,
      rrule: p.rrule === undefined ? e.rrule : p.rrule ? formatRule(parseRule(p.rrule)) : null,
      allDay,
      start,
      end,
    };
  }

  /**
   * Edits an event. For a repeating one, `scope` picks this occurrence, this
   * and the following ones, or all; `occurrence` is the occurrence's start in
   * its series. The patch's start/end are that occurrence's new times.
   */
  async function updateEvent(id: string, p: z.infer<typeof eventPatch>, scope: EditScope, occurrence?: string): Promise<CalendarEvent> {
    let ev = await getEvent(id);
    await writable(ev.calendarId);
    if (p.calendarId) await writable(p.calendarId);
    const at = now();

    // An override edited as "this": just that row.
    if (ev.parentId && scope === "this") {
      const next = patched(ev, { ...p, rrule: undefined });
      await put(next, at);
      return getEvent(id);
    }
    // An override edited more widely acts on its series from its slot.
    if (ev.parentId) {
      occurrence = ev.recurrenceId ?? occurrence;
      ev = await getEvent(ev.parentId);
    }
    if (!ev.rrule || scope === "all" || occurrence === undefined || (scope === "following" && occurrence === ev.start)) {
      // The whole series (or a single event): shift it by however far this occurrence moved.
      const base = occurrence ?? ev.start;
      const moved = p.start !== undefined ? minutesBetween(base, shape(p.start, p.end ?? p.start, p.allDay ?? ev.allDay).start) : 0;
      const length = p.start !== undefined && p.end !== undefined ? minutesBetween(p.start, p.end) : minutesBetween(ev.start, ev.end);
      const allDay = p.allDay ?? ev.allDay;
      const start = moved ? shift(ev.start, moved) : ev.start;
      const next = patched(ev, { ...p, start, end: allDay ? addDaysW(start.slice(0, 10), Math.max(1, Math.round(length / 1440))) : addMinutes(start, length) });
      if (ev.rrule && moved) {
        next.exdates = ev.exdates.map((x) => shift(x, moved));
        for (const o of await overridesOf(ev.id)) await put({ ...o, recurrenceId: o.recurrenceId ? shift(o.recurrenceId, moved) : null }, at);
      }
      if (p.calendarId) await q.updateTable(T.events).set({ calendar_id: p.calendarId, updated_at: at }).where("parent_id", "=", ev.id).execute();
      await put(next, at);
      return getEvent(ev.id);
    }
    if (scope === "this") {
      const existing = (await overridesOf(ev.id)).find((o) => o.recurrenceId === occurrence);
      const length = minutesBetween(ev.start, ev.end);
      const base: CalendarEvent = existing ?? {
        ...ev,
        id: newId(),
        rrule: null,
        exdates: [],
        parentId: ev.id,
        recurrenceId: occurrence,
        start: occurrence,
        end: ev.allDay ? addDaysW(occurrence, Math.max(1, Math.round(length / 1440))) : addMinutes(occurrence, length),
      };
      const next = patched(base, { ...p, rrule: undefined });
      await put(next, at);
      return getEvent(next.id);
    }
    // "following": end the series before this occurrence and start a new one here.
    const rule = parseRule(ev.rrule);
    const before = countBefore(ev.start, rule, occurrence, ev.tz);
    const old = { ...rule };
    const fresh = { ...rule };
    if (rule.count) {
      old.count = before;
      fresh.count = Math.max(1, rule.count - before);
    } else {
      delete old.count;
      old.until = isDate(occurrence) ? addDaysW(occurrence, -1) : addMinutes(occurrence, -1);
    }
    const length = minutesBetween(ev.start, ev.end);
    const newId_ = newId();
    const seed: CalendarEvent = {
      ...ev,
      id: newId_,
      uid: `${newId_}@cortex`,
      start: occurrence,
      end: ev.allDay ? addDaysW(occurrence, Math.max(1, Math.round(length / 1440))) : addMinutes(occurrence, length),
      rrule: formatRule(fresh),
      exdates: ev.exdates.filter((x) => wallMs(x) >= wallMs(occurrence)),
    };
    const next = patched(seed, p);
    const moved = minutesBetween(occurrence, next.start);
    if (moved) next.exdates = next.exdates.map((x) => shift(x, moved));
    await put({ ...ev, rrule: formatRule(old), exdates: ev.exdates.filter((x) => wallMs(x) < wallMs(occurrence)) }, at);
    await put(next, at);
    for (const o of await overridesOf(ev.id)) {
      if (o.recurrenceId && wallMs(o.recurrenceId) >= wallMs(occurrence)) await put({ ...o, parentId: next.id, recurrenceId: shift(o.recurrenceId, moved) }, at);
    }
    return getEvent(next.id);
  }

  /** Deletes an event, one occurrence, or this and the following ones. */
  async function deleteEvent(id: string, scope: EditScope, occurrence?: string) {
    let ev = await getEvent(id);
    await writable(ev.calendarId);
    // The whole series as it was (series row + overrides): restoring puts back every date.
    const root = ev.parentId ?? ev.id;
    const before = [...(await rowsWhere(db, userId, T.events, "id", [root])), ...(await rowsWhere(db, userId, T.events, "parent_id", [root]))];
    trash({ module: "calendar", kind: "event", title: `${ev.title || "Untitled"}${ev.rrule || ev.parentId ? (scope === "this" ? " (one date)" : scope === "following" ? " (and following)" : "") : ""}`, rows: { [T.events]: before } });
    const at = now();
    if (ev.parentId) {
      const series = await getEvent(ev.parentId);
      if (scope === "this") {
        await q.deleteFrom(T.events).where("id", "=", ev.id).execute();
        if (ev.recurrenceId) await put({ ...series, exdates: [...new Set([...series.exdates, ev.recurrenceId])] }, at);
        return;
      }
      occurrence = ev.recurrenceId ?? occurrence;
      ev = series;
    }
    if (!ev.rrule || scope === "all" || occurrence === undefined || (scope === "following" && occurrence === ev.start)) {
      await q.deleteFrom(T.events).where("parent_id", "=", ev.id).execute();
      await q.deleteFrom(T.events).where("id", "=", ev.id).execute();
      return;
    }
    if (scope === "this") {
      await q.deleteFrom(T.events).where("parent_id", "=", ev.id).where("recurrence_id", "=", occurrence).execute();
      await put({ ...ev, exdates: [...new Set([...ev.exdates, occurrence])] }, at);
      return;
    }
    const rule = parseRule(ev.rrule);
    if (rule.count) rule.count = Math.max(1, countBefore(ev.start, rule, occurrence, ev.tz));
    else rule.until = isDate(occurrence) ? addDaysW(occurrence, -1) : addMinutes(occurrence, -1);
    await put({ ...ev, rrule: formatRule(rule) }, at);
    for (const o of await overridesOf(ev.id)) if (o.recurrenceId && wallMs(o.recurrenceId) >= wallMs(occurrence)) await q.deleteFrom(T.events).where("id", "=", o.id).execute();
  }

  /* ----------------------------- occurrences --------------------------- */

  /** Every occurrence in visible calendars between two days (inclusive). */
  async function occurrences(from: string, to: string): Promise<Occurrence[]> {
    const cals = (await listCalendars()).filter((c) => c.visible);
    if (!cals.length) return [];
    const kind = new Map(cals.map((c) => [c.id, c.kind]));
    // A day of slack each side: zoned events can land on a neighbouring local day.
    const lo = addDaysW(from, -1);
    const hi = addDaysW(to, 2);
    const rows = (
      await q
        .selectFrom(T.events)
        .selectAll()
        .where(
          "calendar_id",
          "in",
          cals.map((c) => c.id),
        )
        .where("start", "<", hi)
        .where((eb: any) => eb.or([eb("rrule", "is not", null), eb("end_at", ">=", lo)]))
        .execute()
    ).map(toEvent);
    const overrides = new Map<string, CalendarEvent>();
    for (const r of rows) if (r.parentId && r.recurrenceId) overrides.set(`${r.parentId}@${r.recurrenceId}`, r);
    const out: Occurrence[] = [];
    const emit = (e: CalendarEvent, start: string, seriesId: string, occurrenceStart: string, recurring: boolean, rrule: string | null) => {
      const length = minutesBetween(e.start, e.end);
      const end = e.allDay ? addDaysW(start, Math.max(1, Math.round(length / 1440))) : addMinutes(start, length);
      const zoned = !e.allDay && e.tz;
      out.push({
        key: `${e.id}@${occurrenceStart}`,
        eventId: e.id,
        seriesId,
        occurrenceStart,
        calendarId: e.calendarId,
        title: e.title,
        location: e.location,
        description: e.description,
        allDay: e.allDay,
        start: zoned ? toIso(start, e.tz!) : start,
        end: zoned ? toIso(end, e.tz!) : end,
        recurring,
        rrule,
        readOnly: kind.get(e.calendarId) !== "local",
      });
    };
    for (const e of rows) {
      if (e.parentId) {
        // Overrides show on their own times (even if moved out of the window's series range).
        if (wallMs(e.end) >= wallMs(lo) && wallMs(e.start) < wallMs(hi)) emit(e, e.start, e.parentId, e.recurrenceId ?? e.start, true, null);
        continue;
      }
      if (!e.rrule) {
        emit(e, e.start, e.id, e.start, false, null);
        continue;
      }
      let rule;
      try {
        rule = parseRule(e.rrule);
      } catch {
        emit(e, e.start, e.id, e.start, false, null);
        continue;
      }
      const length = minutesBetween(e.start, e.end);
      const windowFrom = e.allDay ? addDaysW(lo, -Math.ceil(length / 1440)) : addMinutes(`${lo}T00:00`, -length);
      for (const s of expand(e.start, rule, { from: e.allDay ? windowFrom.slice(0, 10) : windowFrom, to: e.allDay ? hi : `${hi}T00:00`, exdates: e.exdates, tz: e.tz, limit: 50_000 })) {
        if (overrides.has(`${e.id}@${s}`)) continue;
        emit(e, s, e.id, s, true, e.rrule);
      }
    }
    return out;
  }

  /* ------------------------------ .ics in/out -------------------------- */

  /** Writes parsed events into a calendar. Replace drops what was there (subscriptions). */
  async function writeIcs(calendarId: string, events: IcsEvent[], replace: boolean) {
    await db.transaction().execute(async (trx) => {
      const t = forUser(trx, userId);
      const s = calendarService(trx, userId);
      if (replace) await t.deleteFrom(T.events).where("calendar_id", "=", calendarId).execute();
      const at = now();
      const seriesByUid = new Map<string, string>();
      const existing = replace ? [] : await t.selectFrom(T.events).select(["id", "uid", "parent_id"]).where("calendar_id", "=", calendarId).execute();
      const byUid = new Map(existing.filter((r: any) => !r.parent_id).map((r: any) => [r.uid, r.id as string]));
      for (const e of events.filter((x) => !x.recurrenceId && !x.cancelled)) {
        const id = byUid.get(e.uid) ?? newId();
        seriesByUid.set(e.uid, id);
        if (byUid.has(e.uid)) await t.deleteFrom(T.events).where("parent_id", "=", id).execute();
        await s.putRaw({ id, calendarId, uid: e.uid, title: e.title, start: e.start, end: e.end, allDay: e.allDay, tz: e.tz, rrule: e.rrule, exdates: e.exdates, parentId: null, recurrenceId: null, location: e.location, description: e.description }, at);
      }
      // Edited occurrences of a series (and cancellations, as exdates).
      for (const e of events.filter((x) => x.recurrenceId)) {
        const parent = seriesByUid.get(e.uid);
        if (!parent) continue;
        if (e.cancelled) {
          const p = await s.getEvent(parent);
          await s.putRaw({ ...p, exdates: [...new Set([...p.exdates, e.recurrenceId!])] }, at);
          continue;
        }
        await s.putRaw({ id: newId(), calendarId, uid: e.uid, title: e.title, start: e.start, end: e.end, allDay: e.allDay, tz: e.tz, rrule: null, exdates: [], parentId: parent, recurrenceId: e.recurrenceId, location: e.location, description: e.description }, at);
      }
    });
  }

  async function importIcs(calendarId: string, text: string): Promise<number> {
    await writable(calendarId);
    const events = parseIcs(text);
    await writeIcs(calendarId, events, false);
    return events.filter((e) => !e.recurrenceId).length;
  }

  async function exportIcs(calendarId: string): Promise<{ name: string; text: string }> {
    const cal = await getCalendar(calendarId);
    const events = (await q.selectFrom(T.events).selectAll().where("calendar_id", "=", calendarId).execute()).map(toEvent);
    return { name: cal.name, text: toIcs(cal.name, events) };
  }

  /** Fetches a subscription and replaces its events. Records the error instead of throwing. */
  async function refresh(ctx: ServerContext, calendarId: string): Promise<Calendar> {
    const cal = await getCalendar(calendarId);
    if (cal.kind !== "subscription" || !cal.url) throw new CalendarError("Only subscriptions refresh.");
    let error: string | null = null;
    try {
      const res = await ctx.outbound(cal.url, { accept: "text/calendar, text/plain;q=0.8, */*;q=0.5" }, { timeoutMs: 20_000 });
      if (res.status >= 400) throw new Error(`The calendar address answered ${res.status}.`);
      const bytes = res.bytes();
      if (bytes.length > MAX_ICS_BYTES) throw new Error("That calendar is too big (over 5 MB).");
      await writeIcs(cal.id, parseIcs(new TextDecoder().decode(bytes)), true);
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 300) : "Couldn't refresh this calendar.";
      if (/private|not allowed|blocked/i.test(error)) error = "That address isn't allowed.";
    }
    await q.updateTable(T.calendars).set({ last_refresh: now(), last_error: error, updated_at: now() }).where("id", "=", cal.id).execute();
    return getCalendar(cal.id);
  }

  /* -------------------------------- backup ----------------------------- */

  async function exportAll() {
    const cals = await listCalendars();
    const local = new Set(cals.filter((c) => c.kind === "local").map((c) => c.id));
    const events = (await q.selectFrom(T.events).selectAll().execute()).map(toEvent).filter((e) => local.has(e.calendarId));
    return { calendars: cals, events };
  }

  async function importAll(data: { calendars?: unknown[]; events?: unknown[] }, mode: "merge" | "replace") {
    await db.transaction().execute(async (trx) => {
      const t = forUser(trx, userId);
      const s = calendarService(trx, userId);
      if (mode === "replace") {
        await t.deleteFrom(T.events).execute();
        await t.deleteFrom(T.calendars).execute();
      }
      const at = now();
      for (const raw of data.calendars ?? []) {
        const c = raw as Partial<Calendar>;
        if (typeof c.id !== "string" || typeof c.name !== "string") continue;
        await t.deleteFrom(T.calendars).where("id", "=", c.id).execute();
        await t
          .insertInto(T.calendars, {
            id: c.id,
            name: c.name.slice(0, 100),
            color: /^[a-z]+$/.test(c.color ?? "") ? c.color : "blue",
            visible: c.visible === false ? 0 : 1,
            kind: c.kind === "subscription" ? "subscription" : "local",
            url: c.kind === "subscription" && typeof c.url === "string" ? c.url.slice(0, 2000) : null,
            refresh_minutes: Number(c.refreshMinutes) || 60,
            last_refresh: null,
            last_error: null,
            position: Number(c.position) || 0,
            created_at: c.createdAt ?? at,
            updated_at: at,
          })
          .execute();
      }
      for (const raw of data.events ?? []) {
        const e = raw as Partial<CalendarEvent>;
        if (typeof e.id !== "string" || typeof e.calendarId !== "string" || typeof e.start !== "string" || typeof e.end !== "string") continue;
        if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(e.start) || !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(e.end)) continue;
        let rrule: string | null = null;
        try {
          rrule = e.rrule ? formatRule(parseRule(e.rrule)) : null;
        } catch {
          rrule = null;
        }
        await s.putRaw(
          {
            id: e.id,
            calendarId: e.calendarId,
            uid: String(e.uid ?? `${e.id}@cortex`).slice(0, 255),
            title: String(e.title ?? "").slice(0, 500),
            start: e.start,
            end: e.end,
            allDay: !!e.allDay,
            tz: typeof e.tz === "string" ? e.tz : null,
            rrule,
            exdates: Array.isArray(e.exdates) ? e.exdates.filter((x): x is string => typeof x === "string").slice(0, 5000) : [],
            parentId: typeof e.parentId === "string" ? e.parentId : null,
            recurrenceId: typeof e.recurrenceId === "string" ? e.recurrenceId : null,
            location: String(e.location ?? "").slice(0, 300),
            description: String(e.description ?? "").slice(0, 20_000),
          },
          at,
        );
      }
    });
  }

  return {
    listCalendars,
    getCalendar,
    createCalendar,
    defaultCalendar,
    updateCalendar,
    deleteCalendar,
    getEvent,
    createEvent,
    updateEvent,
    deleteEvent,
    occurrences,
    importIcs,
    exportIcs,
    refresh,
    exportAll,
    importAll,
    /** Internal: writes a row as given (imports, backups). */
    putRaw: put,
  };
}
