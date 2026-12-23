import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useModulePrefs, type AgendaItem } from "@cortex/core";
import type { Calendar, CalendarEvent, EditScope, Occurrence, SourceId } from "../shared/types";

/* Calendar data: TanStack queries under ["calendar", …]. */

export interface CalendarPrefs extends Record<string, unknown> {
  sources: Record<SourceId, boolean>;
  /** Show other apps' items with the app's icon instead of a dot. */
  appIcons?: boolean;
}
export const DEFAULT_PREFS: CalendarPrefs = { sources: { lists: true, recipes: true, watchlist: true, finance: true, health: true, outfits: true, projects: true }, appIcons: false };

export function usePrefs() {
  return useModulePrefs<CalendarPrefs>("calendar", DEFAULT_PREFS);
}

export function useCalendars() {
  return useQuery({ queryKey: ["calendar", "calendars"], queryFn: () => api<{ calendars: Calendar[] }>("/calendar/calendars").then((r) => r.calendars) });
}

const LIVE_MS = 5 * 60_000;

/**
 * While Calendar is open: catch up on subscriptions that are due (on open,
 * then every few minutes) and show what changed without a reload.
 */
export function useLiveSubscriptions() {
  const qc = useQueryClient();
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const r = await api<{ refreshed: number }>("/calendar/calendars/refresh-due", { method: "POST" });
        // The server job may have refreshed in the background too, so always re-read.
        if (!stop) void qc.invalidateQueries({ queryKey: ["calendar"] });
        return r;
      } catch {
        /* offline or signed out: try again next tick */
      }
    };
    void tick();
    const t = setInterval(() => void tick(), LIVE_MS);
    const onVis = () => document.visibilityState === "visible" && void tick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [qc]);
}

export interface RangeData {
  occurrences: Occurrence[];
  agenda: AgendaItem[];
}

export function useRange(from: string, to: string, today: string, sources: string[]) {
  return useQuery({
    queryKey: ["calendar", "range", from, to, sources.join(",")],
    queryFn: () => api<RangeData>(`/calendar/range?from=${from}&to=${to}&today=${today}&sources=${sources.join(",")}`),
    placeholderData: (prev) => prev,
  });
}

export type EventInput = Partial<Pick<CalendarEvent, "calendarId" | "title" | "start" | "end" | "allDay" | "rrule" | "location" | "description">>;

export function useCalendarActions() {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ["calendar"] });
  const scopeQs = (scope: EditScope, occurrence?: string) => `?scope=${scope}${occurrence ? `&occurrence=${encodeURIComponent(occurrence)}` : ""}`;
  const m = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSettled: done });
  const run = <R,>(fn: () => Promise<R>) => m.mutateAsync(fn) as Promise<R>;
  return {
    createEvent: (e: EventInput & { calendarId: string; start: string; end: string }) => run(() => api<{ event: CalendarEvent }>("/calendar/events", { method: "POST", json: e })),
    updateEvent: (id: string, patch: EventInput, scope: EditScope = "all", occurrence?: string) =>
      run(() => api<{ event: CalendarEvent }>(`/calendar/events/${id}${scopeQs(scope, occurrence)}`, { method: "PATCH", json: patch })),
    deleteEvent: (id: string, scope: EditScope = "all", occurrence?: string) => run(() => api(`/calendar/events/${id}${scopeQs(scope, occurrence)}`, { method: "DELETE" })),
    createCalendar: (c: { name: string; color: string; kind?: "local" | "subscription"; url?: string }) => run(() => api<{ calendar: Calendar }>("/calendar/calendars", { method: "POST", json: c })),
    updateCalendar: (id: string, patch: Partial<Pick<Calendar, "name" | "color" | "visible" | "position" | "refreshMinutes">>) => {
      // Show the change at once (the visibility checkbox would lag otherwise).
      qc.setQueryData<Calendar[]>(["calendar", "calendars"], (old) => old?.map((c) => (c.id === id ? { ...c, ...patch } : c)));
      return run(() => api(`/calendar/calendars/${id}`, { method: "PATCH", json: patch }));
    },
    deleteCalendar: (id: string) => run(() => api(`/calendar/calendars/${id}`, { method: "DELETE" })),
    refresh: (id: string) => run(() => api<{ calendar: Calendar }>(`/calendar/calendars/${id}/refresh`, { method: "POST" })),
    importIcs: (id: string, text: string) => run(() => api<{ imported: number }>(`/calendar/calendars/${id}/import`, { method: "POST", body: text, headers: { "content-type": "text/calendar" } })),
    /** Ticks another app's item (e.g. a list item) through the path it gave. */
    completeAgenda: async (item: AgendaItem, isDone: boolean, today: string) => {
      if (!item.complete) return;
      await run(() => api(item.complete!, { method: "POST", json: { done: isDone, today } }));
      void qc.invalidateQueries({ queryKey: ["lists"] });
    },
    moveAgenda: async (item: AgendaItem, date: string) => {
      if (!item.move) return;
      await run(() => api(item.move!, { method: "PATCH", json: { dueDate: date } }));
      void qc.invalidateQueries({ queryKey: ["lists"] });
    },
  };
}
