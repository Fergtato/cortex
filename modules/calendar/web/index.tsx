import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetProps } from "@cortex/core";

/*
 * Calendar: your own calendars and repeating events, read-only .ics
 * subscriptions, and dated things from other apps (list items, meals,
 * releases) through the server's agenda hook. Views load on first visit.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.CalendarSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.CalendarPage })));
type W = typeof import("./widgets");
const L = (name: keyof W) => lazy(() => import("./widgets").then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

interface CalendarBackup {
  calendars?: unknown[];
  events?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => ({
    ready: true,
    summary: "Calendars and events",
    exportData: () => api<CalendarBackup>("/calendar/backup"),
    importData: async (data, mode) => {
      await api("/calendar/backup", { method: "POST", json: { data, mode } });
    },
  }),
  describe: (data) => {
    const d = data as CalendarBackup;
    return `${d?.calendars?.length ?? 0} calendars · ${d?.events?.length ?? 0} events`;
  },
};

export const calendarModule: CortexModule = {
  id: "calendar",
  places: [
    { to: "/calendar?view=month", label: "Month" },
    { to: "/calendar?view=week", label: "Week" },
    { to: "/calendar?view=agenda", label: "Agenda" },
  ],
  name: "Calendar",
  icon: "calendar",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Calendar"]} />),
  widgets: [
    { type: "calendar.agenda", label: "Agenda", description: "Coming events and other apps' dated things, day by day.", keywords: ["events", "schedule", "upcoming", "today"], icon: "calendar", defaultSize: { w: 4, h: 4 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: {}, Component: L("AgendaWidget"), ConfigForm: L("AgendaConfig") },
    { type: "calendar.next", label: "Next up", description: "Your next event and how long until it starts.", keywords: ["event", "meeting", "countdown"], icon: "clock", defaultSize: { w: 3, h: 2 }, minSize: { w: 2, h: 1 }, preview: "live", defaultConfig: {}, Component: L("NextWidget"), ConfigForm: L("NextConfig") },
    { type: "calendar.month", label: "Month", description: "This month at a glance, with dots on busy days.", keywords: ["calendar", "grid", "dates"], icon: "calendar", defaultSize: { w: 3, h: 3 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: {}, Component: L("MonthWidget"), ConfigForm: L("MonthConfig") },
  ],
  backup,
};
