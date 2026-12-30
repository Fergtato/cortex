import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, useOnRestored, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";

/*
 * Health: workouts (templates of blocks, a full-screen workout mode, logs,
 * records and a habit tracker), an exercise library, timers, a food log,
 * medication, appointments and medical records. Views, widgets and the
 * settings page are lazy chunks so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.HealthSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.HealthPage })));
const LazySettings = lazy(() => import("./settings").then((m) => ({ default: m.HealthSettings })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

type W = typeof import("./widgets");
const L = (name: keyof W) => lazy(() => import("./widgets").then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

const widgets: WidgetDef[] = [
  { type: "health.today", label: "Health today", icon: "pulse", defaultSize: { w: 6, h: 3 }, defaultConfig: {}, Component: L("TodayWidget") },
  { type: "health.streak", label: "Workout streak", icon: "flame", defaultSize: { w: 4, h: 3 }, defaultConfig: {}, Component: L("StreakWidget") },
  { type: "health.next", label: "Next workout", icon: "dumbbell", defaultSize: { w: 4, h: 3 }, defaultConfig: {}, Component: L("NextWorkoutWidget") },
  { type: "health.calories", label: "Calories today", icon: "flame", defaultSize: { w: 3, h: 3 }, defaultConfig: {}, Component: L("CaloriesWidget") },
  { type: "health.meds", label: "Medication due", icon: "pill", defaultSize: { w: 4, h: 3 }, defaultConfig: {}, Component: L("MedsWidget") },
];

type HealthBackup = Record<string, unknown[] | undefined>;

const backup: ModuleBackup = {
  useBackup: () => {
    // Its own small query (not ./data) so the main bundle stays free of Health code.
    const q = useQuery({ queryKey: ["health", "workouts", "count"], queryFn: () => api<{ workouts: unknown[] }>("/health/workouts").then((r) => r.workouts) });
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.length} workouts` : "",
      exportData: () => api<HealthBackup>("/health/backup"),
      importData: async (data, mode) => {
        await api("/health/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: ["health"] });
      },
    };
  },
  describe: (data) => {
    const d = (data ?? {}) as HealthBackup;
    const n = (k: string) => d[k]?.length ?? 0;
    return `${n("workouts")} workouts · ${n("sessions")} logged · ${n("meals")} food entries · ${n("meds")} medications · ${n("records")} records`;
  },
};

/** Refreshes Health's queries when something of its comes back from the trash. */
function Provider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  useOnRestored("health", () => void qc.invalidateQueries({ queryKey: ["health"] }));
  return <>{children}</>;
}

export const healthModule: CortexModule = {
  id: "health",
  places: [
    { to: "/health/workouts", label: "Workouts" },
    { to: "/health/history", label: "History" },
    { to: "/health/progress", label: "Progress" },
    { to: "/health/exercises", label: "Exercises" },
    { to: "/health/timers", label: "Timers" },
    { to: "/health/food", label: "Food" },
    { to: "/health/meds", label: "Medication" },
    { to: "/health/appointments", label: "Appointments" },
    { to: "/health/records", label: "Records" },
  ],
  name: "Health",
  icon: "pulse",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Health"]} />),
  widgets,
  backup,
  Provider,
  settings: [{ id: "general", label: "Health", icon: "pulse", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Health"]} />) }],
};
