import { calendarApi } from "./api";
import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, textMatch, type AppEnv, type CortexServerModule, type ServerContext } from "@cortex/core/server";
import type { AgendaItem, AgendaRange, SearchHit } from "@cortex/core/server";
import { addDaysW, utcToZoned } from "../shared/time";
import { describeRule } from "../shared/rrule";
import { calendarCreate, calendarPatch, DAY, eventCreate, eventPatch, ID, scopeSchema } from "../shared/schema";
import { CALENDAR_SOURCES } from "../shared/types";
import { MAX_ICS_BYTES } from "../shared/ics";
import { CalendarError, calendarService, T } from "./service";
import { calendarActions } from "./automation";

/*
 * Calendar: calendars (local, or read-only .ics subscriptions refreshed by a
 * job) and events with repeats. /range also returns other modules' dated
 * things through ctx.agenda, so Calendar never imports them. Portable SQL.
 */

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.calendars)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("color", "text", (c) => c.notNull())
        .addColumn("visible", "integer", (c) => c.notNull().defaultTo(1))
        .addColumn("kind", "text", (c) => c.notNull())
        .addColumn("url", "text")
        .addColumn("refresh_minutes", "integer", (c) => c.notNull().defaultTo(60))
        .addColumn("last_refresh", "text")
        .addColumn("last_error", "text")
        .addColumn("position", "real", (c) => c.notNull().defaultTo(0))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.calendars}_pk`, ["user_id", "id"])
        .execute();
      await db.schema
        .createTable(T.events)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("calendar_id", "text", (c) => c.notNull())
        .addColumn("uid", "text", (c) => c.notNull())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("start", "text", (c) => c.notNull())
        .addColumn("end_at", "text", (c) => c.notNull())
        .addColumn("all_day", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("tz", "text")
        .addColumn("rrule", "text")
        .addColumn("exdates", "text", (c) => c.notNull())
        .addColumn("parent_id", "text")
        .addColumn("recurrence_id", "text")
        .addColumn("location", "text", (c) => c.notNull())
        .addColumn("description", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.events}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.events}_cal_idx`).on(T.events).columns(["user_id", "calendar_id"]).execute();
      await db.schema.createIndex(`${T.events}_start_idx`).on(T.events).columns(["user_id", "start"]).execute();
    },
  },
};

const SOURCE_IDS = new Set<string>(CALENDAR_SOURCES.map((s) => s.id));

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const svc = (c: Context<AppEnv>) => calendarService(ctx.db, c.get("userId"));
  const body = async <S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<z.infer<S>> => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new CalendarError("Invalid JSON");
    }
    const r = schema.safeParse(raw);
    if (!r.success) throw new CalendarError(r.error.issues[0]?.message ?? "Invalid request");
    return r.data;
  };
  const param = (c: Context<AppEnv>) => {
    const r = ID.safeParse(c.req.param("id"));
    if (!r.success) throw new CalendarError("Not found", 404);
    return r.data;
  };
  const scope = (c: Context<AppEnv>) => scopeSchema.parse({ scope: c.req.query("scope") || undefined, occurrence: c.req.query("occurrence") || undefined });

  app.onError((err, c) => {
    if (err instanceof CalendarError) return c.json({ error: err.message }, err.status);
    if (err instanceof z.ZodError) return c.json({ error: "Invalid request" }, 400);
    throw err;
  });

  /* calendars */
  app.get("/calendars", async (c) => {
    const s = svc(c);
    await s.defaultCalendar();
    return c.json({ calendars: await s.listCalendars() });
  });
  app.post("/calendars", async (c) => {
    const s = svc(c);
    const cal = await s.createCalendar(await body(c, calendarCreate));
    return c.json({ calendar: cal.kind === "subscription" ? await s.refresh(ctx, cal.id) : cal });
  });
  app.patch("/calendars/:id", async (c) => c.json({ calendar: await svc(c).updateCalendar(param(c), await body(c, calendarPatch)) }));
  app.delete("/calendars/:id", async (c) => {
    await svc(c).deleteCalendar(param(c));
    return c.json({ ok: true });
  });
  // Opening Calendar (and an open page, every few minutes) catches up on due subscriptions.
  app.post("/calendars/refresh-due", async (c) => c.json({ refreshed: await refreshDue(ctx, c.get("userId")) }));
  app.post("/calendars/:id/refresh", async (c) => c.json({ calendar: await svc(c).refresh(ctx, param(c)) }));
  app.post("/calendars/:id/import", async (c) => {
    const text = await c.req.text();
    if (text.length > MAX_ICS_BYTES) throw new CalendarError("That file is too big (over 5 MB).");
    return c.json({ imported: await svc(c).importIcs(param(c), text) });
  });
  app.get("/calendars/:id/export.ics", async (c) => {
    const { name, text } = await svc(c).exportIcs(param(c));
    const file = (name.replace(/[^\w.-]+/g, "_").slice(0, 60) || "calendar") + ".ics";
    return c.body(text, 200, { "content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="${file}"` });
  });

  /* events */
  app.post("/events", async (c) => {
    const input = await body(c, eventCreate);
    return c.json({ event: await svc(c).createEvent(input) });
  });
  app.get("/events/:id", async (c) => c.json({ event: await svc(c).getEvent(param(c)) }));
  app.patch("/events/:id", async (c) => {
    const s = scope(c);
    return c.json({ event: await svc(c).updateEvent(param(c), await body(c, eventPatch), s.scope, s.occurrence) });
  });
  app.delete("/events/:id", async (c) => {
    const s = scope(c);
    await svc(c).deleteEvent(param(c), s.scope, s.occurrence);
    return c.json({ ok: true });
  });

  /* a range: occurrences plus other modules' dated things */
  app.get("/range", async (c) => {
    const from = DAY.parse(c.req.query("from"));
    const to = DAY.parse(c.req.query("to"));
    const today = DAY.parse(c.req.query("today") ?? from);
    if (to < from) throw new CalendarError("The range ends before it starts.");
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (days > 400) throw new CalendarError("That range is too long.");
    const sources = (c.req.query("sources") ?? "").split(",").filter((s) => SOURCE_IDS.has(s));
    const uid = c.get("userId");
    const [occurrences, agenda] = await Promise.all([
      svc(c).occurrences(from, to),
      sources.length ? ctx.agenda(uid, { from, to, today, sources }) : Promise.resolve([]),
    ]);
    return c.json({ occurrences, agenda: agenda.filter((a) => sources.includes(a.source)) });
  });

  /* backup */
  app.get("/backup", async (c) => c.json(await svc(c).exportAll()));
  app.post("/backup", async (c) => {
    const { data, mode } = await body(c, z.object({ data: z.object({ calendars: z.array(z.unknown()).max(1000).optional(), events: z.array(z.unknown()).max(200_000).optional() }), mode: z.enum(["merge", "replace"]) }));
    await svc(c).importAll(data, mode);
    return c.json({ ok: true });
  });

  return app;
}

/** Refreshes every subscription that's due (one person's, or everyone's). Returns how many it fetched. */
async function refreshDue(ctx: ServerContext, userId?: string) {
  let q = ctx.db.selectFrom(T.calendars).select(["user_id", "id", "refresh_minutes", "last_refresh"]).where("kind", "=", "subscription");
  if (userId) q = q.where("user_id", "=", userId);
  const rows = (await q.execute()) as any[];
  let n = 0;
  for (const r of rows) {
    const due = !r.last_refresh || Date.now() - Date.parse(r.last_refresh) >= (Number(r.refresh_minutes) || 60) * 60_000;
    if (!due) continue;
    try {
      await ctx.asUser(r.user_id, () => calendarService(ctx.db, r.user_id).refresh(ctx, r.id));
      n++;
    } catch (e) {
      console.error("[calendar] refresh failed:", e instanceof Error ? e.message : e);
    }
  }
  return n;
}

/** Global search: event titles and places. Overrides of a repeating event are left out (the series stands for them). */
async function search(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const rows = (await forUser(ctx.db, userId)
    .selectFrom(T.events)
    .select(["id", "title", "location", "start", "rrule", "calendar_id"])
    .where("parent_id", "is", null)
    .where((eb) => eb.or([textMatch("title", q), textMatch("location", q)]))
    .orderBy("start", "desc")
    .limit(limit)
    .execute()) as { id: string; title: string; location: string; start: string; rrule: string | null }[];
  const ql = q.toLowerCase();
  return rows.map((r) => {
    const day = r.start.slice(0, 10);
    let when = r.start.length > 10 ? `${day} ${r.start.slice(11, 16)}` : day;
    if (r.rrule) {
      try {
        when = describeRule(r.rrule, r.start);
      } catch {
        when = "Repeats";
      }
    }
    return {
      source: "calendar",
      id: r.id,
      title: r.title || "Untitled",
      snippet: [when, r.location].filter(Boolean).join(" · "),
      href: r.rrule ? `/calendar?view=agenda` : `/calendar?view=day&date=${day}`,
      icon: "calendar",
      score: (r.title ?? "").toLowerCase().includes(ql) ? 2 : 1,
    };
  });
}

const SERVER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * Calendar's own events as agenda items (Today asks for them; Calendar's
 * range view never does). Zoned events move to the viewer's zone; an event
 * covering several days shows on each, with its time only on the first.
 */
async function agenda(ctx: ServerContext, userId: string, range: AgendaRange): Promise<AgendaItem[]> {
  const svc = calendarService(ctx.db, userId);
  const [occ, cals] = await Promise.all([svc.occurrences(range.from, range.to), svc.listCalendars()]);
  const names = new Map(cals.map((c) => [c.id, c.name]));
  const tz = range.tz || SERVER_ZONE;
  const local = (s: string) => (s.endsWith("Z") ? utcToZoned(Date.parse(s), tz) : s);
  const out: AgendaItem[] = [];
  for (const o of occ) {
    const start = local(o.start);
    const end = local(o.end);
    const first = start.slice(0, 10);
    // All-day ends are exclusive; a timed event ending at midnight doesn't cover that day.
    const endDay = o.allDay || end.slice(11, 16) === "00:00" ? addDaysW(end.slice(0, 10), -1) : end.slice(0, 10);
    const lastIncl = endDay < first ? first : endDay;
    for (let d = first < range.from ? range.from : first; d <= lastIncl && d <= range.to; d = addDaysW(d, 1)) {
      out.push({
        source: "calendar",
        id: `${o.key}#${d}`,
        title: o.title || "Untitled event",
        date: d,
        time: !o.allDay && d === first ? start.slice(11, 16) : null,
        // A timed event's later days say it carries on, so it doesn't read as new that day.
        meta: [!o.allDay && d > first ? (d === addDaysW(first, 1) ? "Continues from yesterday" : "Continues") : "", o.location || names.get(o.calendarId) || ""].filter(Boolean).join(" · "),
        href: `/calendar?view=day&date=${d}`,
      });
    }
  }
  return out;
}

export const calendarServer: CortexServerModule = {
  id: "calendar",
  // A repeating event's changed days are rows of their own.
  hiddenWith: async (ctx, userId, hidden) => {
    const rows = (await ctx.db.selectFrom(T.events).select(["id", "parent_id"]).where("user_id", "=", userId).where("parent_id", "is not", null).execute()) as { id: string; parent_id: string }[];
    return rows.filter((r) => hidden.has(r.parent_id)).map((r) => r.id);
  },
  api: calendarApi,
  migrations,
  routes,
  search,
  agenda,
  jobs: [{ id: "refresh", everyMinutes: 15, run: (ctx) => refreshDue(ctx).then(() => undefined) }],
  automationActions: calendarActions,
};
