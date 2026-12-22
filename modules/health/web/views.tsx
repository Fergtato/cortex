import { PageFrame, useRouter, type ModuleViewProps } from "@cortex/core";
import { Button, Sidebar } from "@cortex/ui";
import "./health.css";
import { BASE, today, useAppointments, useMeds, useWorkouts } from "./data";
import { Overview } from "./overview";
import { WorkoutDetail, WorkoutsPage } from "./workouts";
import { WorkoutEditor } from "./editor";
import { Player } from "./player";
import { HistoryPage, SessionPage } from "./history";
import { ProgressPage } from "./progress";
import { ExercisePage, LibraryPage } from "./library";
import { TimersPage } from "./timers";
import { FoodPage } from "./food";
import { MedsPage } from "./meds";
import { AppointmentsPage } from "./appointments";
import { RecordsPage } from "./records";

export function HealthSidebar({ subpath }: ModuleViewProps) {
  const { navigate } = useRouter();
  const workouts = useWorkouts().data ?? [];
  const meds = useMeds().data ?? [];
  const t = today();
  const upcoming = (useAppointments().data ?? []).filter((a) => a.date >= t && a.status === "scheduled").length;
  const top = subpath.split("/")[1] ?? "";
  const active = top === "w" ? "/workouts" : top === "exercises" ? "/exercises" : top === "history" ? "/history" : `/${top}`;
  return (
    <Sidebar
      title="Health"
      actions={<Button size="sm" variant="ghost" icon="plus" aria-label="New workout" title="New workout" onClick={() => navigate(`${BASE}/workouts/new`)} />}
      sections={[
        { items: [{ id: "/", label: "Overview", icon: "home" }] },
        {
          label: "Fitness",
          items: [
            { id: "/workouts", label: "Workouts", icon: "dumbbell", count: workouts.length || undefined },
            { id: "/history", label: "History", icon: "list" },
            { id: "/progress", label: "Progress", icon: "flame" },
            { id: "/exercises", label: "Exercises", icon: "grid" },
            { id: "/timers", label: "Timers", icon: "timer" },
          ],
        },
        { label: "Nutrition", items: [{ id: "/food", label: "Food", icon: "pot" }] },
        {
          label: "Care",
          items: [
            { id: "/meds", label: "Medication", icon: "pill", count: meds.filter((m) => m.active).length || undefined },
            { id: "/appointments", label: "Appointments", icon: "stethoscope", count: upcoming || undefined },
            { id: "/records", label: "Records", icon: "note" },
          ],
        },
      ]}
      active={active}
      onSelect={(id) => navigate(id === "/" ? BASE : BASE + id)}
    />
  );
}

export function HealthPage({ subpath }: ModuleViewProps) {
  const w = subpath.match(/^\/w\/([\w-]+)(\/edit|\/play)?$/);
  if (w) {
    if (w[2] === "/play") return <Player id={w[1]} />;
    if (w[2] === "/edit") return <WorkoutEditor key={w[1]} id={w[1]} />;
    return <WorkoutDetail id={w[1]} />;
  }
  const ex = subpath.match(/^\/exercises\/([\w-]+)$/);
  if (ex) return <ExercisePage key={ex[1]} id={ex[1]} />;
  const s = subpath.match(/^\/history\/([\w-]+)$/);
  if (s) return <SessionPage id={s[1]} />;
  switch (subpath) {
    case "/":
      return <Overview />;
    case "/workouts":
      return <WorkoutsPage />;
    case "/workouts/new":
      return <WorkoutEditor key="new" />;
    case "/history":
      return <HistoryPage />;
    case "/progress":
      return <ProgressPage />;
    case "/exercises":
      return <LibraryPage />;
    case "/timers":
      return <TimersPage />;
    case "/food":
      return <FoodPage />;
    case "/meds":
      return <MedsPage />;
    case "/appointments":
      return <AppointmentsPage />;
    case "/records":
      return <RecordsPage />;
  }
  return (
    <PageFrame crumbs={["Health", "Not found"]}>
      <p className="hl-muted">There's nothing here.</p>
    </PageFrame>
  );
}
