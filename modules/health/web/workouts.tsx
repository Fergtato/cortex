import { useState } from "react";
import { PageFrame, useDialog, useRouter } from "@cortex/core";
import { Badge, Button, Icon } from "@cortex/ui";
import { countSets, estimateSeconds } from "../shared/plan";
import { INTERVAL_STYLES, titleCase, WEEKDAYS_SHORT, workoutExerciseIds, type Block, type Exercise, type Workout } from "../shared/types";
import { dayLabel, Empty, ExerciseThumb, SectionHead } from "./components";
import { BASE, today, useExercises, usePrefs, useSessions, useWorkouts, useWrite } from "./data";
import { formatDuration, formatVolume, targetText } from "../shared/types";
import { STARTERS } from "./starters";

/* Workouts: your templates as cards, and one workout's page. */

export function musclesOf(w: Pick<Workout, "blocks">, byId: Map<string, Exercise>, max = 4): string[] {
  const count = new Map<string, number>();
  for (const id of workoutExerciseIds(w)) for (const m of byId.get(id)?.primary ?? []) count.set(m, (count.get(m) ?? 0) + 1);
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([m]) => titleCase(m));
}

export function blockTitle(b: Block, byId: Map<string, Exercise>): string {
  if (b.kind === "sets") return byId.get(b.exerciseId)?.name ?? "Exercise";
  if (b.kind === "rest") return "Rest";
  if (b.kind === "circuit") return `Circuit · ${b.rounds} ${b.rounds === 1 ? "round" : "rounds"}`;
  const style = INTERVAL_STYLES.find((s) => s.id === b.style)?.label ?? "Intervals";
  if (b.style === "amrap") return `${style} · ${Math.round(b.workSec / 60)} min`;
  if (b.style === "emom") return `${style} · ${b.rounds} × ${b.workSec === 60 ? "1 min" : `${b.workSec} s`}`;
  return `${style} · ${b.workSec}/${b.restSec} s × ${b.rounds}`;
}

/** Planned weekdays as text ("Mon, Wed, Fri"), Monday-first when the week starts Monday. */
export function daysText(days: number[], weekStart: number) {
  if (days.length === 7) return "Every day";
  return [...days].sort((a, b) => ((a - weekStart + 7) % 7) - ((b - weekStart + 7) % 7)).map((d) => WEEKDAYS_SHORT[d]).join(", ");
}

/** "today", "yesterday", "3 days ago", "14 Dec". */
export function lastDoneText(d: string, t: string): string {
  const days = Math.round((Date.parse(`${t}T12:00:00`) - Date.parse(`${d}T12:00:00`)) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return dayLabel(d, t, { weekday: false });
}

function useStartPlay() {
  const { navigate } = useRouter();
  return (id: string) => navigate(`${BASE}/w/${id}/play`);
}

function WorkoutCard({ w, byId }: { w: Workout; byId: Map<string, Exercise> }) {
  const { navigate } = useRouter();
  const play = useStartPlay();
  const { prefs } = usePrefs();
  const ids = workoutExerciseIds(w);
  const t = today();
  return (
    <article className="hl-wcard" onClick={() => navigate(`${BASE}/w/${w.id}`)}>
      <div className="hl-wcard__thumbs" aria-hidden>
        {ids.slice(0, 4).map((id) => (
          <ExerciseThumb key={id} exercise={byId.get(id)} size="fill" />
        ))}
        {!ids.length && (
          <span className="hl-wcard__blank">
            <Icon name="dumbbell" size={22} />
          </span>
        )}
      </div>
      <div className="hl-wcard__body">
        <div className="hl-wcard__title">
          <h3>{w.name}</h3>
          {w.favourite && <Icon name="star" size={12} className="hl-fav" />}
        </div>
        <p className="hl-wcard__meta">
          {formatDuration(estimateSeconds(w))} · {ids.length} {ids.length === 1 ? "exercise" : "exercises"} · {countSets(w)} {countSets(w) === 1 ? "set" : "sets"}
        </p>
        <div className="hl-tags">
          {musclesOf(w, byId, 3).map((m) => (
            <span key={m} className="hl-tag">
              {m}
            </span>
          ))}
        </div>
        <div className="hl-wcard__foot">
          <span className="hl-muted hl-small">{w.lastDone ? `Last done ${lastDoneText(w.lastDone, t)}` : w.days.length ? daysText(w.days, prefs.weekStart) : "Not done yet"}</span>
          <Button
            size="sm"
            variant="primary"
            icon="play"
            onClick={(e) => {
              e.stopPropagation();
              play(w.id);
            }}
          >
            Start
          </Button>
        </div>
      </div>
    </article>
  );
}

export function WorkoutsPage() {
  const { navigate } = useRouter();
  const q = useWorkouts();
  const { byId } = useExercises();
  const write = useWrite();
  const [adding, setAdding] = useState(false);
  const list = [...(q.data ?? [])].sort((a, b) => Number(b.favourite) - Number(a.favourite) || (b.lastDone ?? "").localeCompare(a.lastDone ?? "") || a.name.localeCompare(b.name));
  const addStarters = async () => {
    setAdding(true);
    try {
      for (const s of STARTERS()) await write.run("POST", "/workouts", { ...s, days: [], favourite: false }, ["workouts"]);
    } finally {
      setAdding(false);
    }
  };
  return (
    <PageFrame
      crumbs={["Health", "Workouts"]}
      actions={
        <Button size="sm" variant="primary" icon="plus" onClick={() => navigate(`${BASE}/workouts/new`)}>
          New workout
        </Button>
      }
    >
      <div className="hl-root">
        {q.isSuccess && !list.length ? (
          <Empty
            icon="dumbbell"
            title="No workouts yet"
            action={
              <div className="hl-row">
                <Button variant="primary" icon="plus" onClick={() => navigate(`${BASE}/workouts/new`)}>
                  New workout
                </Button>
                <Button icon="sparkle" disabled={adding} onClick={addStarters}>
                  {adding ? "Adding…" : "Add starter workouts"}
                </Button>
              </div>
            }
          >
            Build workouts from sets, circuits, intervals (HIIT, Tabata, EMOM, AMRAP) and rests, then run them in workout mode with rest timers. Or start from nine ready-made ones.
          </Empty>
        ) : (
          <div className="hl-wgrid">
            {list.map((w) => (
              <WorkoutCard key={w.id} w={w} byId={byId} />
            ))}
          </div>
        )}
      </div>
    </PageFrame>
  );
}

/** One block as a readable row: what to do, with thumbnails. */
export function BlockView({ b, n, byId }: { b: Block; n: number; byId: Map<string, Exercise> }) {
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const u = prefs.units;
  const ex = (id: string) => byId.get(id);
  const open = (id: string) => navigate(`${BASE}/exercises/${id}`);
  if (b.kind === "rest")
    return (
      <li className="hl-block hl-block--rest">
        <span className="hl-block__n">
          <Icon name="clock" size={14} />
        </span>
        <span className="hl-muted">Rest {formatDuration(b.seconds)}</span>
      </li>
    );
  if (b.kind === "sets") {
    const same = b.sets.every((s) => s.reps === b.sets[0].reps && s.seconds === b.sets[0].seconds && s.weight === b.sets[0].weight);
    return (
      <li className="hl-block">
        <span className="hl-block__n">{n}</span>
        <button type="button" className="hl-block__ex" onClick={() => open(b.exerciseId)}>
          <ExerciseThumb exercise={ex(b.exerciseId)} size="md" />
          <span className="hl-block__text">
            <strong>{ex(b.exerciseId)?.name ?? "Unknown exercise"}</strong>
            <span className="hl-muted">
              {same ? `${b.sets.length} × ${targetText(b.sets[0], u) || "—"}` : b.sets.map((s) => targetText(s, u) || "—").join(" / ")}
              {b.restSec ? ` · rest ${formatDuration(b.restSec)}` : ""}
            </span>
          </span>
        </button>
      </li>
    );
  }
  return (
    <li className="hl-block hl-block--group">
      <span className="hl-block__n">{n}</span>
      <div className="hl-block__group">
        <span className="cx-label">{blockTitle(b, byId)}</span>
        <ul>
          {b.items.map((it, i) => (
            <li key={i}>
              <button type="button" className="hl-block__ex" onClick={() => open(it.exerciseId)}>
                <ExerciseThumb exercise={ex(it.exerciseId)} size="sm" />
                <span className="hl-block__text">
                  <strong>{ex(it.exerciseId)?.name ?? "Unknown exercise"}</strong>
                  {targetText(it, u) && <span className="hl-muted">{targetText(it, u)}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {b.kind === "circuit" && (b.restItemSec || b.restRoundSec) ? (
          <span className="hl-muted hl-small">
            Rest {formatDuration(b.restItemSec)} between exercises, {formatDuration(b.restRoundSec)} between rounds
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function WorkoutDetail({ id }: { id: string }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const q = useWorkouts();
  const { byId } = useExercises();
  const { prefs } = usePrefs();
  const write = useWrite();
  const sessions = useSessions({ workoutId: id, limit: 12 });
  const w = q.data?.find((x) => x.id === id);
  const t = today();
  if (!w)
    return (
      <PageFrame crumbs={["Health", { label: "Workouts", to: `${BASE}/workouts` }, q.isPending ? "…" : "Not found"]}>
        {!q.isPending && <p className="hl-muted">This workout doesn't exist any more.</p>}
      </PageFrame>
    );
  const ids = workoutExerciseIds(w);
  const remove = async () => {
    if (!(await dialog.confirm(`Delete “${w.name}”? Its logged sessions stay in your history.`, { confirmLabel: "Delete", danger: true }))) return;
    await write.run("DELETE", `/workouts/${w.id}`, undefined, ["workouts"]);
    navigate(`${BASE}/workouts`, { replace: true });
  };
  const duplicate = async () => {
    const copy = await write.run<Workout>("POST", `/workouts/${w.id}/duplicate`, undefined, ["workouts"]);
    navigate(`${BASE}/w/${copy.id}/edit`);
  };
  return (
    <PageFrame
      crumbs={["Health", { label: "Workouts", to: `${BASE}/workouts` }, w.name]}
      actions={
        <>
          <Button size="sm" variant="ghost" icon="star" aria-pressed={w.favourite} aria-label={w.favourite ? "Remove from favourites" : "Favourite"} title={w.favourite ? "Favourite" : "Add to favourites"} className={w.favourite ? "hl-on" : ""} onClick={() => write.run("PATCH", `/workouts/${w.id}`, { favourite: !w.favourite }, ["workouts"])} />
          <Button size="sm" variant="ghost" icon="copy" aria-label="Duplicate" title="Duplicate" onClick={duplicate} />
          <Button size="sm" variant="ghost" icon="trash" aria-label="Delete" title="Delete" onClick={remove} />
          <Button size="sm" variant="ghost" icon="pencil" onClick={() => navigate(`${BASE}/w/${w.id}/edit`)}>
            Edit
          </Button>
        </>
      }
    >
      <div className="hl-root hl-detail">
        <header className="hl-hero">
          <div className="hl-hero__text">
            <span className="cx-label">Workout</span>
            <h1>{w.name}</h1>
            {w.notes && <p className="hl-hero__notes">{w.notes}</p>}
            <div className="hl-tags">
              {musclesOf(w, byId, 6).map((m) => (
                <span key={m} className="hl-tag">
                  {m}
                </span>
              ))}
            </div>
          </div>
          <dl className="hl-hero__figures">
            <div>
              <dt className="cx-label">Time</dt>
              <dd>{formatDuration(estimateSeconds(w))}</dd>
            </div>
            <div>
              <dt className="cx-label">Exercises</dt>
              <dd>{ids.length}</dd>
            </div>
            <div>
              <dt className="cx-label">Sets</dt>
              <dd>{countSets(w)}</dd>
            </div>
            <div>
              <dt className="cx-label">Planned</dt>
              <dd className="hl-hero__small">{w.days.length ? daysText(w.days, prefs.weekStart) : "—"}</dd>
            </div>
          </dl>
          <Button variant="primary" bracket icon="play" className="hl-hero__start" disabled={!w.blocks.length} onClick={() => navigate(`${BASE}/w/${w.id}/play`)}>
            Start workout
          </Button>
        </header>

        <div className="hl-detail__cols">
          <section>
            <SectionHead title="Blocks" meta={`${w.blocks.length}`} />
            {w.blocks.length ? (
              <ol className="hl-blocks">
                {w.blocks.map((b, i) => (
                  <BlockView key={b.id} b={b} n={w.blocks.slice(0, i + 1).filter((x) => x.kind !== "rest").length} byId={byId} />
                ))}
              </ol>
            ) : (
              <p className="hl-muted">
                No blocks yet.{" "}
                <button type="button" className="hl-link" onClick={() => navigate(`${BASE}/w/${w.id}/edit`)}>
                  Add some
                </button>
              </p>
            )}
          </section>
          <aside>
            <SectionHead title="History" meta={w.doneCount ? `${w.doneCount} ${w.doneCount === 1 ? "time" : "times"}` : undefined} />
            {sessions.data?.length ? (
              <ul className="hl-mini-log">
                {sessions.data.map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => navigate(`${BASE}/history/${s.id}`)}>
                      <span>{dayLabel(s.date, t)}</span>
                      <span className="hl-muted">
                        {formatDuration(s.durationSec)}
                        {s.volume ? ` · ${formatVolume(s.volume, prefs.units)}` : ""}
                      </span>
                      {s.feel ? <Badge>{["", "Easy", "Moderate", "Hard", "Very hard", "All out"][s.feel]}</Badge> : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hl-muted hl-small">Not done yet. Your sessions of this workout show here.</p>
            )}
          </aside>
        </div>
      </div>
    </PageFrame>
  );
}
