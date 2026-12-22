import { useRouter, type WidgetProps } from "@cortex/core";
import { Button } from "@cortex/ui";
import "./health.css";
import { estimateSeconds } from "../shared/plan";
import { formatDuration } from "../shared/types";
import { BASE } from "./data";
import { CaloriesCard, HabitCard, MedsDueCard, TodayWorkoutCard, useToday } from "./overview";

/*
 * Home widgets. Each sits in a size container (the dashboard's widget body),
 * so the CSS scales them with container queries instead of overflowing.
 */

export function TodayWidget(_: WidgetProps) {
  return (
    <div className="hl-w hl-w--today">
      <div className="hl-w__col">
        <span className="cx-label">Workout</span>
        <TodayWorkoutCard />
      </div>
      <div className="hl-w__col hl-w__col--cal">
        <span className="cx-label">Calories</span>
        <CaloriesCard />
      </div>
      <div className="hl-w__col hl-w__col--meds">
        <span className="cx-label">Medication</span>
        <MedsDueCard limit={3} />
      </div>
    </div>
  );
}

export function StreakWidget(_: WidgetProps) {
  return (
    <div className="hl-w hl-w--streak">
      <HabitCard weeks={20} compact />
    </div>
  );
}

export function NextWorkoutWidget(_: WidgetProps) {
  const { navigate } = useRouter();
  const { planned, doneIds, suggestion, ready } = useToday();
  const next = planned.find((w) => !doneIds.has(w.id)) ?? suggestion;
  if (!ready) return null;
  if (!next)
    return (
      <div className="hl-w hl-w--next">
        <p className="hl-muted hl-small">{planned.length ? "Today's workouts are done." : "No workouts yet."}</p>
        <Button size="sm" onClick={() => navigate(`${BASE}/workouts`)}>
          Workouts
        </Button>
      </div>
    );
  return (
    <div className="hl-w hl-w--next">
      <span className="cx-label">{planned.some((w) => w.id === next.id) ? "Planned today" : "Up next"}</span>
      <button type="button" className="hl-w__title" onClick={() => navigate(`${BASE}/w/${next.id}`)}>
        {next.name}
      </button>
      <span className="hl-muted hl-small">{formatDuration(estimateSeconds(next))}</span>
      <Button variant="primary" icon="play" className="hl-w__start" onClick={() => navigate(`${BASE}/w/${next.id}/play`)}>
        Start
      </Button>
    </div>
  );
}

export function CaloriesWidget(_: WidgetProps) {
  return (
    <div className="hl-w hl-w--cal">
      <CaloriesCard />
    </div>
  );
}

export function MedsWidget(_: WidgetProps) {
  return (
    <div className="hl-w hl-w--meds">
      <MedsDueCard limit={6} />
    </div>
  );
}
