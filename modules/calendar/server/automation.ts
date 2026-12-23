import type { AutomationActionDef } from "@cortex/core/server";
import { eventCreate } from "../shared/schema";
import { addMinutes, addDaysW } from "../shared/time";
import { calendarService } from "./service";

/*
 * Calendar in Flows: "add a calendar event", through the same service as
 * the app. Events made here are floating (no zone), like any made in Cortex.
 */

export const calendarActions: AutomationActionDef[] = [
  {
    id: "calendar.add_event",
    label: "Add calendar event",
    phrase: "add a calendar event",
    params: [
      {
        key: "calendarId",
        label: "Calendar",
        type: "select",
        hint: "Leave empty for your first calendar.",
        choices: async (ctx, userId) =>
          (await calendarService(ctx.db, userId).listCalendars()).filter((c) => c.kind === "local").map((c) => ({ value: c.id, label: c.name })),
      },
      { key: "title", label: "Title", type: "text", required: true, placeholder: "Film night" },
      { key: "date", label: "Date", type: "date", required: true, hint: "A date, a token, today, tomorrow or +3d." },
      { key: "time", label: "Start time", type: "time", hint: "Leave empty for an all-day event." },
      { key: "duration", label: "Duration (minutes)", type: "number", default: 60 },
      { key: "allDay", label: "All day", type: "boolean", default: false },
      { key: "location", label: "Location", type: "text" },
      { key: "notes", label: "Notes", type: "longtext" },
    ],
    outputs: [
      { key: "id", label: "Event id", type: "text" },
      { key: "title", label: "Title", type: "text" },
      { key: "start", label: "Start", type: "text" },
      { key: "url", label: "Link", type: "text" },
    ],
    async run(ctx, userId, input) {
      const svc = calendarService(ctx.db, userId);
      const calendarId = input.calendarId ? String(input.calendarId) : (await svc.defaultCalendar()).id;
      const date = String(input.date ?? "");
      const allDay = !!input.allDay || !input.time;
      const minutes = Math.max(5, Math.min(7 * 1440, Math.round(Number(input.duration) || 60)));
      const start = allDay ? date : `${date}T${input.time}`;
      const end = allDay ? addDaysW(date, 1) : addMinutes(start, minutes);
      const r = eventCreate.safeParse({ calendarId, title: String(input.title ?? "").trim(), start, end, allDay, location: String(input.location ?? ""), description: String(input.notes ?? "") });
      if (!r.success) throw new Error(r.error.issues[0]?.message ?? "That event isn't valid.");
      const ev = await svc.createEvent(r.data);
      return { id: ev.id, title: ev.title, start: ev.start, url: `/calendar?view=day&date=${date}` };
    },
  },
];
