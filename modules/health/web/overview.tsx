import { useMemo, useState } from "react";
import { PageFrame, useRouter } from "@cortex/core";
import { dateLocale, Button, Icon } from "@cortex/ui";
import { estimateSeconds } from "../shared/plan";
import { entryTotals, formatDuration, weekday, type Workout } from "../shared/types";
import { formatKcal, Ring } from "./components";
import { BASE, today, useAppointments, useDoctors, useDoses, useMeals, useMeds, usePrefs, useSessions, useWorkouts } from "./data";
import { Heatmap, WeekDots } from "./heatmap";
import { LogActivityDialog, SessionRow } from "./history";
import { AddFoodDialog } from "./food";
import { apptWhen } from "./appointments";
import { DoseRow, dosesDue } from "./meds";
import { useHabit } from "./progress";

/* Overview: today at a glance, the habit, and what's coming up. Its cards double as Home widgets. */

/** Today's planned workouts, which are done, and a suggestion for an unplanned day. */
export function useToday() {
  const t = today();
  const workouts = useWorkouts();
  const todays = useSessions({ from: t, to: t });
  const list = workouts.data ?? [];
  const planned = list.filter((w) => w.days.includes(weekday(t)));
  const doneIds = new Set((todays.data ?? []).map((s) => s.workoutId));
  const suggestion = planned.length ? undefined : [...list].filter((w) => w.blocks.length).sort((a, b) => (a.lastDone ?? "").localeCompare(b.lastDone ?? ""))[0];
  return { planned, doneIds, suggestion, sessionsToday: todays.data ?? [], ready: workouts.isSuccess && todays.isSuccess, any: list.length > 0 };
}

function WorkoutLine({ w, done }: { w: Workout; done: boolean }) {
  const { navigate } = useRouter();
  return (
    <div className={`hl-todayw${done ? " is-done" : ""}`}>
      <button type="button" className="hl-todayw__text" onClick={() => navigate(`${BASE}/w/${w.id}`)}>
        <strong>{w.name}</strong>
        <span className="hl-muted">{done ? "Done today" : formatDuration(estimateSeconds(w))}</span>
      </button>
      {done ? (
        <span className="hl-todayw__check" aria-label="Done">
          <Icon name="check" size={16} strokeWidth={2} />
        </span>
      ) : (
        <Button size="sm" variant="primary" icon="play" onClick={() => navigate(`${BASE}/w/${w.id}/play`)}>
          Start
        </Button>
      )}
    </div>
  );
}

export function TodayWorkoutCard() {
  const { navigate } = useRouter();
  const { planned, doneIds, suggestion, sessionsToday, ready, any } = useToday();
  if (!ready) return <div className="hl-card__body" />;
  const extra = sessionsToday.filter((s) => !planned.some((w) => w.id === s.workoutId));
  return (
    <div className="hl-card__body">
      {planned.map((w) => (
        <WorkoutLine key={w.id} w={w} done={doneIds.has(w.id)} />
      ))}
      {extra.map((s) => (
        <div key={s.id} className="hl-todayw is-done">
          <button type="button" className="hl-todayw__text" onClick={() => navigate(`${BASE}/history/${s.id}`)}>
            <strong>{s.name}</strong>
            <span className="hl-muted">Done today · {formatDuration(s.durationSec)}</span>
          </button>
          <span className="hl-todayw__check" aria-label="Done">
            <Icon name="check" size={16} strokeWidth={2} />
          </span>
        </div>
      ))}
      {!planned.length && !extra.length && (
        <div className="hl-restday">
          <span className="hl-restday__title">{any ? "Nothing planned" : "No workouts yet"}</span>
          {suggestion ? (
            <>
              <span className="hl-muted hl-small">Up for it? Longest since you did:</span>
              <WorkoutLine w={suggestion} done={false} />
            </>
          ) : (
            <Button size="sm" icon="plus" onClick={() => navigate(`${BASE}/workouts`)}>
              {any ? "Plan workout days" : "Set up workouts"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function CaloriesCard({ onAdd }: { onAdd?: () => void }) {
  const t = today();
  const meals = useMeals(t);
  const { prefs } = usePrefs();
  const totals = entryTotals(meals.data ?? []);
  const target = prefs.kcalTarget;
  const left = target - totals.kcal;
  return (
    <div className="hl-card__body hl-calcard">
      <Ring value={target ? totals.kcal / target : 0} size={112} stroke={7} tone={left < 0 ? "negative" : "accent"} label={`${totals.kcal} of ${target} kcal`} className="hl-calcard__ring">
        <span className="hl-calcard__big">{formatKcal(Math.abs(left))}</span>
        <span className="hl-calcard__sub">{left < 0 ? "over" : "left"}</span>
      </Ring>
      <div className="hl-calcard__side">
        <div>
          <span className="cx-label">Eaten</span>
          <strong>
            {formatKcal(totals.kcal)} <span className="hl-muted">/ {formatKcal(target)}</span>
          </strong>
        </div>
        <div className="hl-calcard__macros hl-muted">
          P {totals.protein} · C {totals.carbs} · F {totals.fat} g
        </div>
        {onAdd && (
          <Button size="sm" icon="plus" onClick={onAdd}>
            Add food
          </Button>
        )}
      </div>
    </div>
  );
}

export function MedsDueCard({ limit = 6 }: { limit?: number }) {
  const { navigate } = useRouter();
  const t = today();
  const meds = useMeds();
  const doses = useDoses(t, t);
  const due = dosesDue(meds.data ?? [], doses.data ?? [], t);
  if (!meds.isSuccess) return <div className="hl-card__body" />;
  if (!due.length)
    return (
      <div className="hl-card__body">
        <p className="hl-muted hl-small">{meds.data.length ? "Nothing due today." : "No medication added."}</p>
        {!meds.data.length && (
          <Button size="sm" icon="plus" onClick={() => navigate(`${BASE}/meds`)}>
            Add medication
          </Button>
        )}
      </div>
    );
  const open = due.filter((d) => !d.dose);
  const shown = [...open, ...due.filter((d) => d.dose)].slice(0, limit);
  return (
    <div className="hl-card__body">
      <ul className="hl-doses hl-doses--compact">
        {shown.map((d) => (
          <DoseRow key={`${d.med.id}-${d.time}`} d={d} date={t} />
        ))}
      </ul>
      {due.length > shown.length && (
        <button type="button" className="hl-link hl-small" onClick={() => navigate(`${BASE}/meds`)}>
          {due.length - shown.length} more
        </button>
      )}
    </div>
  );
}

export function HabitCard({ weeks = 26, compact }: { weeks?: number; compact?: boolean }) {
  const { habit: h, days, today: t, prefs } = useHabit();
  const set = useMemo(() => new Set(days.keys()), [days]);
  return (
    <div className="hl-card__body hl-habitcard">
      <div className="hl-habitcard__top">
        <div>
          <span className="cx-label">This week</span>
          <span className="hl-habitcard__big">
            {h.thisWeek}
            <span className="hl-muted">/{prefs.weeklyTarget}</span>
          </span>
        </div>
        <div>
          <span className="cx-label">Streak</span>
          <span className="hl-habitcard__big">
            {h.streak}
            <span className="hl-muted"> wk</span>
          </span>
        </div>
        <WeekDots days={set} today={t} weekStart={prefs.weekStart} />
      </div>
      <Heatmap days={days} today={t} weekStart={prefs.weekStart} weeks={weeks} compact={compact} />
    </div>
  );
}

export function NextAppointmentCard() {
  const { navigate } = useRouter();
  const t = today();
  const appts = useAppointments();
  const doctors = useDoctors();
  const next = (appts.data ?? []).find((a) => a.date >= t && a.status === "scheduled");
  const doc = next?.doctorId ? doctors.data?.find((d) => d.id === next.doctorId) : undefined;
  return (
    <div className="hl-card__body">
      {next ? (
        <button type="button" className="hl-nextappt" onClick={() => navigate(`${BASE}/appointments?open=${next.id}`)}>
          <strong>{next.title}</strong>
          <span>{apptWhen(next, t)}</span>
          <span className="hl-muted">{[doc?.name, next.location || doc?.clinic].filter(Boolean).join(" · ")}</span>
        </button>
      ) : (
        <p className="hl-muted hl-small">No appointments booked.</p>
      )}
    </div>
  );
}

export function Overview() {
  const { navigate } = useRouter();
  const t = today();
  const recent = useSessions({ limit: 6 });
  const [food, setFood] = useState(false);
  const [activity, setActivity] = useState(false);
  const date = new Date(`${t}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long" });
  return (
    <PageFrame
      crumbs={["Health"]}
      actions={
        <>
          <Button size="sm" variant="ghost" icon="plus" onClick={() => setActivity(true)}>
            Log activity
          </Button>
          <Button size="sm" variant="ghost" icon="pot" onClick={() => setFood(true)}>
            Add food
          </Button>
          <Button size="sm" variant="ghost" icon="timer" onClick={() => navigate(`${BASE}/timers`)}>
            Timer
          </Button>
        </>
      }
    >
      <div className="hl-root hl-overview">
        <header className="hl-overview__head">
          <span className="cx-label">Today</span>
          <h1>{date}</h1>
        </header>
        <div className="hl-cards">
          <section className="hl-card hl-card--workout">
            <header className="hl-card__head">
              <span className="cx-label">Workout</span>
              <button type="button" className="hl-card__more" onClick={() => navigate(`${BASE}/workouts`)}>
                All workouts
              </button>
            </header>
            <TodayWorkoutCard />
          </section>
          <section className="hl-card hl-card--cal">
            <header className="hl-card__head">
              <span className="cx-label">Calories</span>
              <button type="button" className="hl-card__more" onClick={() => navigate(`${BASE}/food`)}>
                Food log
              </button>
            </header>
            <CaloriesCard onAdd={() => setFood(true)} />
          </section>
          <section className="hl-card hl-card--meds">
            <header className="hl-card__head">
              <span className="cx-label">Medication</span>
              <button type="button" className="hl-card__more" onClick={() => navigate(`${BASE}/meds`)}>
                All
              </button>
            </header>
            <MedsDueCard />
          </section>
          <section className="hl-card hl-card--habit">
            <header className="hl-card__head">
              <span className="cx-label">Workout habit</span>
              <button type="button" className="hl-card__more" onClick={() => navigate(`${BASE}/progress`)}>
                Progress
              </button>
            </header>
            <HabitCard weeks={26} />
          </section>
          <section className="hl-card hl-card--appt">
            <header className="hl-card__head">
              <span className="cx-label">Next appointment</span>
              <button type="button" className="hl-card__more" onClick={() => navigate(`${BASE}/appointments`)}>
                All
              </button>
            </header>
            <NextAppointmentCard />
          </section>
          <section className="hl-card hl-card--recent">
            <header className="hl-card__head">
              <span className="cx-label">Recent</span>
              <button type="button" className="hl-card__more" onClick={() => navigate(`${BASE}/history`)}>
                History
              </button>
            </header>
            {recent.isSuccess && !recent.data.length ? (
              <div className="hl-card__body">
                <p className="hl-muted hl-small">Finished workouts and logged activities show here.</p>
              </div>
            ) : (
              <ul className="hl-loglist hl-loglist--compact">
                {(recent.data ?? []).map((s) => (
                  <SessionRow key={s.id} s={s} t={t} />
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
      {food && <AddFoodDialog date={t} meal={mealNow()} onClose={() => setFood(false)} />}
      {activity && <LogActivityDialog onClose={() => setActivity(false)} />}
    </PageFrame>
  );
}

function mealNow(): "breakfast" | "lunch" | "dinner" | "snack" {
  const h = new Date().getHours();
  return h < 11 ? "breakfast" : h < 15 ? "lunch" : h < 21 ? "dinner" : "snack";
}

