import { z } from "zod";
import { ApiError, defineOp, rowsWhere, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { parseEvent } from "../shared/quick";
import { COLOR, ID, WALL } from "../shared/schema";
import { addDaysW, addMinutes } from "../shared/time";
import type { Calendar, CalendarEvent, Occurrence } from "../shared/types";
import { calendarService, CalendarError, T } from "./service";

/*
 * Calendar for API tokens: local calendars and their events only. Subscribed
 * calendars can be read but never changed, created or pointed elsewhere (a
 * subscription address is fetched later by a job running as the owner).
 * Editing a whole series or "this and following" keeps the earlier version
 * in Trash.
 */

const svc = (call: ApiCall) => calendarService(call.ctx.db, call.userId);

async function guard<R>(fn: () => Promise<R>): Promise<R> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CalendarError) {
      if (/subscribed calendar/i.test(e.message)) throw new ApiError("forbidden", "Subscribed calendars can't be changed here");
      throw new ApiError(e.status === 404 ? "not_found" : "invalid", e.message.replace(/\.$/, ""));
    }
    throw e;
  }
}

const dayUrl = (start: string) => `/calendar?view=day&date=${start.slice(0, 10)}`;

const calOut = (c: Calendar) => ({ id: c.id, name: c.name, color: c.color, visible: c.visible, readOnly: c.kind !== "local", subscribed: c.kind !== "local" });

const eventOut = (e: CalendarEvent) => ({
  id: e.id,
  calendarId: e.calendarId,
  title: e.title,
  start: e.start,
  end: e.end,
  allDay: e.allDay,
  timeZone: e.tz,
  rrule: e.rrule,
  seriesId: e.parentId,
  occurrence: e.recurrenceId,
  location: e.location,
  notes: e.description,
  url: dayUrl(e.start),
});

const dayIn = (start: string, zone: string) =>
  start.endsWith("Z") ? new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(start)) : start.slice(0, 10);

const occOut = (o: Occurrence) => ({
  eventId: o.eventId,
  seriesId: o.seriesId,
  occurrence: o.occurrenceStart,
  calendarId: o.calendarId,
  title: o.title,
  start: o.start,
  end: o.end,
  allDay: o.allDay,
  recurring: o.recurring,
  location: o.location,
  notes: o.description,
  readOnly: o.readOnly,
  url: dayUrl(o.start),
});

async function mustLocal(call: ApiCall, id: string): Promise<Calendar> {
  const c = await guard(() => svc(call).getCalendar(id));
  if (c.kind !== "local") throw new ApiError("forbidden", "Subscribed calendars can't be changed here");
  return c;
}

const scope = z.enum(["this", "following", "all"]);

export const calendarApi: ApiOperation[] = [
  defineOp({
    id: "calendar.list_calendars",
    app: "calendar",
    access: "read",
    method: "GET",
    path: "/calendar/calendars",
    title: "List calendars",
    description: "The owner's calendars. Subscribed ones (readOnly) can be read but not changed.",
    input: z.object({}),
    async run(_i, call) {
      return { items: (await svc(call).listCalendars()).map(calOut) };
    },
  }),
  defineOp({
    id: "calendar.create_calendar",
    app: "calendar",
    access: "write",
    method: "POST",
    path: "/calendar/calendars",
    title: "Create a calendar",
    description: "A new local calendar. color is a palette name (blue, green, red, orange, yellow, purple, pink, gray…).",
    input: z.object({ name: z.string().trim().min(1).max(100), color: COLOR.default("blue") }),
    async run(i, call) {
      return calOut(await guard(() => svc(call).createCalendar({ name: i.name, color: i.color, kind: "local", refreshMinutes: 60 })));
    },
    summary: (i) => `Created calendar "${i.name}"`,
  }),
  defineOp({
    id: "calendar.update_calendar",
    app: "calendar",
    access: "write",
    method: "PATCH",
    path: "/calendar/calendars/{id}",
    title: "Update a calendar",
    description: "Rename a local calendar, change its colour or show/hide it.",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(100).optional(), color: COLOR.optional(), visible: z.boolean().optional() }),
    async run(i, call) {
      await mustLocal(call, i.id);
      const { id, ...patch } = i;
      return calOut(await guard(() => svc(call).updateCalendar(id, patch)));
    },
  }),
  defineOp({
    id: "calendar.delete_calendar",
    app: "calendar",
    access: "delete",
    method: "DELETE",
    path: "/calendar/calendars/{id}",
    title: "Delete a calendar",
    description: "Moves a local calendar and all its events to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const c = await mustLocal(call, i.id);
      if (call.hidden.size) {
        const rows = (await call.ctx.db.selectFrom(T.events).select("id").where("user_id", "=", call.userId).where("calendar_id", "=", i.id).execute()) as { id: string }[];
        if (rows.some((r) => call.hidden.has(r.id))) throw new ApiError("forbidden", "This calendar holds something hidden from AI, so only its owner can delete it");
      }
      await guard(() => svc(call).deleteCalendar(i.id));
      return { deleted: true, name: c.name };
    },
    summary: (_i, o) => `Deleted calendar "${o.name}"`,
  }),
  defineOp({
    id: "calendar.list_events",
    app: "calendar",
    access: "read",
    method: "GET",
    path: "/calendar/events",
    title: "List calendar events",
    description: "Events from `from` to `to` (YYYY-MM-DD, inclusive, at most 93 days), repeating ones expanded into occurrences. To edit one occurrence of a repeating event, pass its eventId and occurrence to update_event with scope \"this\".",
    input: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), calendarId: ID.optional() }).refine((v) => v.to >= v.from, "to must be on or after from"),
    async run(i, call) {
      const span = (Date.parse(i.to) - Date.parse(i.from)) / 86_400_000;
      if (span > 93) throw new ApiError("invalid", "Ask for at most 93 days at a time");
      const occ = await svc(call).occurrences(i.from, i.to);
      const items = occ
        .filter((o) => !i.calendarId || o.calendarId === i.calendarId)
        .filter((o) => {
          const d = dayIn(o.start, call.zone);
          const endDay = o.allDay ? addDaysW(o.end.slice(0, 10), -1) : dayIn(o.end, call.zone);
          return endDay >= i.from && d <= i.to;
        })
        .sort((a, b) => a.start.localeCompare(b.start))
        .map(occOut);
      return { items };
    },
  }),
  defineOp({
    id: "calendar.get_event",
    app: "calendar",
    access: "read",
    method: "GET",
    path: "/calendar/events/{id}",
    title: "Read a calendar event",
    description: "One event (a series for repeating events, with its rrule).",
    input: z.object({ id: ID }),
    async run(i, call) {
      return eventOut(await guard(() => svc(call).getEvent(i.id)));
    },
  }),
  defineOp({
    id: "calendar.create_event",
    app: "calendar",
    access: "write",
    method: "POST",
    path: "/calendar/events",
    title: "Create a calendar event",
    description:
      "start is YYYY-MM-DD (all day) or YYYY-MM-DDTHH:MM (local time). end defaults to an hour later (or the next day for all-day; all-day ends are exclusive). rrule is an iCalendar rule such as FREQ=WEEKLY;BYDAY=MO. With parse: true the title is read like the app's quick add (\"Lunch with Sam fri 1-2pm @Cafe #Work every week\"); #Name picks a calendar. Defaults to the first local calendar.",
    input: z.object({ title: z.string().trim().min(1).max(500), start: WALL.optional(), end: WALL.optional(), allDay: z.boolean().optional(), calendarId: ID.optional(), location: z.string().max(300).optional(), notes: z.string().max(20_000).optional(), rrule: z.string().max(500).nullable().optional(), parse: z.boolean().optional() }),
    async run(i, call) {
      const s = svc(call);
      const cals = await s.listCalendars();
      let { title, start, end, allDay, rrule, location } = i;
      let calendarId = i.calendarId;
      if (i.parse) {
        const p = parseEvent(title, call.today, cals, start?.slice(0, 10) ?? call.today);
        title = p.q.title || title;
        if (!start) {
          start = p.start;
          end ??= p.end;
          allDay ??= p.allDay;
        }
        rrule ??= p.rrule;
        location ??= p.q.location || undefined;
        calendarId ??= p.calendar?.id;
      }
      if (!start) throw new ApiError("invalid", "Give a start (YYYY-MM-DD or YYYY-MM-DDTHH:MM), or parse: true with a date in the title");
      const isDay = !start.includes("T");
      allDay ??= isDay;
      if (allDay && !isDay) start = start.slice(0, 10);
      end ??= allDay ? addDaysW(start, 1) : addMinutes(start, 60);
      if (allDay) end = end.slice(0, 10);
      if (calendarId) await mustLocal(call, calendarId);
      else calendarId = (await s.defaultCalendar()).id;
      const ev = await guard(() => s.createEvent({ calendarId: calendarId!, title, start: start!, end: end!, allDay, rrule: rrule ?? null, location: location ?? "", description: i.notes ?? "" }));
      return eventOut(ev);
    },
    summary: (_i, o) => `Created "${o.title}" on ${o.start.slice(0, 10)}`,
  }),
  defineOp({
    id: "calendar.update_event",
    app: "calendar",
    access: "write",
    method: "PATCH",
    path: "/calendar/events/{id}",
    title: "Update a calendar event",
    description:
      "Change an event. For a repeating event, scope says what changes: \"this\" (one occurrence; give its occurrence start), \"following\" (it and later ones) or \"all\" (default). Editing all, following, or the notes keeps the earlier version in Trash.",
    input: z.object({ id: ID, scope: scope.default("all"), occurrence: WALL.optional(), title: z.string().trim().min(1).max(500).optional(), start: WALL.optional(), end: WALL.optional(), allDay: z.boolean().optional(), calendarId: ID.optional(), location: z.string().max(300).optional(), notes: z.string().max(20_000).optional(), rrule: z.string().max(500).nullable().optional() }),
    async versions(i, call) {
      const ev = await guard(() => svc(call).getEvent(i.id));
      const seriesWide = !!(ev.rrule || ev.parentId) && i.scope !== "this";
      const notesChange = i.notes !== undefined && i.notes !== ev.description;
      if (!seriesWide && !notesChange) return null;
      const seriesId = ev.parentId ?? ev.id;
      const rows = [...(await rowsWhere(call.ctx.db, call.userId, T.events, "id", [seriesId])), ...(await rowsWhere(call.ctx.db, call.userId, T.events, "parent_id", [seriesId]))];
      return { title: ev.title || "Untitled", rows: { [T.events]: rows } };
    },
    async run(i, call) {
      const s = svc(call);
      const ev = await guard(() => s.getEvent(i.id));
      await mustLocal(call, ev.calendarId);
      if (i.calendarId) await mustLocal(call, i.calendarId);
      if ((ev.rrule || ev.parentId) && i.scope !== "all" && !i.occurrence) throw new ApiError("invalid", "Give the occurrence (its start in the series) for this or following");
      const patch: Record<string, unknown> = {};
      for (const k of ["title", "start", "end", "allDay", "calendarId", "location", "rrule"] as const) if (i[k] !== undefined) patch[k] = i[k];
      if (i.notes !== undefined) patch.description = i.notes;
      return eventOut(await guard(() => s.updateEvent(i.id, patch, i.scope, i.occurrence)));
    },
    summary: (_i, o) => `Updated "${o.title}"`,
  }),
  defineOp({
    id: "calendar.delete_event",
    app: "calendar",
    access: "delete",
    method: "DELETE",
    path: "/calendar/events/{id}",
    title: "Delete a calendar event",
    description: "Moves an event to Trash. For a repeating event: scope \"this\" or \"following\" with the occurrence start, or \"all\" (default).",
    input: z.object({ id: ID, scope: scope.default("all"), occurrence: WALL.optional() }),
    async run(i, call) {
      const s = svc(call);
      const ev = await guard(() => s.getEvent(i.id));
      await mustLocal(call, ev.calendarId);
      if ((ev.rrule || ev.parentId) && i.scope !== "all" && !i.occurrence) throw new ApiError("invalid", "Give the occurrence (its start in the series) for this or following");
      await guard(() => s.deleteEvent(i.id, i.scope, i.occurrence));
      return { deleted: true, title: ev.title };
    },
    summary: (_i, o) => `Deleted "${o.title}"`,
  }),
];
