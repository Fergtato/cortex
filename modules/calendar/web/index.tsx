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
const LazyAgenda = lazy(() => import("./widgets").then((m) => ({ default: m.AgendaWidget as ComponentType<WidgetProps> })));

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
  name: "Calendar",
  icon: "calendar",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Calendar"]} />),
  widgets: [{ type: "calendar.agenda", label: "Agenda", icon: "calendar", defaultSize: { w: 4, h: 4 }, defaultConfig: {}, Component: LazyAgenda }],
  backup,
};
