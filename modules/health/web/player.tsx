import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { compile, estimateSeconds, type Step } from "../shared/plan";
import {
  clockTime,
  dayKey,
  formatDuration,
  formatVolume,
  formatWeight,
  fromDisplayWeight,
  sessionTotals,
  targetText,
  titleCase,
  toDisplayWeight,
  type Exercise,
  type LoggedExercise,
  type LoggedRounds,
  type LoggedSet,
  type NewRecord,
  type Session,
  type Workout,
} from "../shared/types";
import { ExerciseThumb, NumberInput, PhotoFade, Ring } from "./components";
import { BASE, usePlayData, usePrefs, useWrite } from "./data";
import { countTick, doneSignal, finishSignal, goSignal, unlockAudio, useCountdown, useWakeLock, type Feedback } from "./sound";

/*
 * Workout mode: the workout's steps one at a time, full screen, big type.
 * Rest and interval timers run themselves (with a countdown ring, tones and
 * vibration where the device allows), reps sets wait for "Done". Progress
 * is kept on this device as you go, so a reload or a closed tab can resume.
 * Finishing logs the session and shows what you did and any records.
 * Keys: Space/Enter does the main action, ← back, → skip, Esc leaves.
 */

interface Saved {
  startedAt: number;
  i: number;
  logs: Record<string, LoggedSet>;
  rounds: Record<string, { rounds: number; reps: number }>;
  savedAt: number;
}

const storeKey = (id: string) => `cortex.health.play.${id}`;
const RESUME_MS = 12 * 3600_000;

function readSaved(id: string): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(storeKey(id)) ?? "null") as Saved | null;
    return s && Date.now() - s.savedAt < RESUME_MS ? s : null;
  } catch {
    return null;
  }
}
const clearSaved = (id: string) => {
  try {
    localStorage.removeItem(storeKey(id));
  } catch {
    /* storage off */
  }
};

/** Builds what to log from the steps and what was recorded against them. */
export function buildLog(steps: Step[], logs: Record<string, LoggedSet>, rounds: Record<string, { rounds: number; reps: number }>, names: Map<string, string>): { exercises: LoggedExercise[]; rounds: LoggedRounds[] } {
  const by = new Map<string, LoggedExercise>();
  const out: LoggedRounds[] = [];
  const add = (id: string, set: LoggedSet) => {
    if (!set.reps && !set.seconds) return;
    const e = by.get(id) ?? { exerciseId: id, name: names.get(id) ?? "", sets: [] };
    e.sets.push(set);
    by.set(id, e);
  };
  for (const s of steps) {
    if (s.type === "work" && s.exerciseId && logs[s.key]) add(s.exerciseId, logs[s.key]);
    if (s.type === "amrap" && rounds[s.key]) {
      const r = rounds[s.key];
      out.push({ label: s.label, rounds: r.rounds, reps: r.reps });
      for (const it of s.items ?? []) if (it.reps && r.rounds) add(it.exerciseId, { reps: it.reps * r.rounds, seconds: null, weight: it.weight });
    }
  }
  return { exercises: [...by.values()], rounds: out };
}

export function Player({ id }: { id: string }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const data = usePlayData(id);
  const close = useCallback(() => navigate(`${BASE}/w/${id}`), [navigate, id]);

  if (data.isPending)
    return (
      <div className="hl-play hl-play--center" role="dialog" aria-modal="true" aria-label="Workout mode">
        <p className="hl-muted">Getting ready…</p>
      </div>
    );
  if (!data.data)
    return (
      <div className="hl-play hl-play--center" role="dialog" aria-modal="true" aria-label="Workout mode">
        <p className="hl-muted">This workout couldn't be loaded.</p>
        <Button onClick={() => navigate(`${BASE}/workouts`)}>Back to workouts</Button>
      </div>
    );
  return <Run workout={data.data.workout} exercises={data.data.exercises} last={data.data.last} onClose={close} dialog={dialog} />;
}

function Run({ workout, exercises, last, onClose, dialog }: { workout: Workout; exercises: Exercise[]; last: Record<string, LoggedSet[]>; onClose: () => void; dialog: ReturnType<typeof useDialog> }) {
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const u = prefs.units;
  const fb: Feedback = { sound: prefs.sound, vibrate: prefs.vibrate };
  const write = useWrite();
  const steps = useMemo(() => compile(workout), [workout]);
  const byId = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  const names = useMemo(() => new Map(exercises.map((e) => [e.id, e.name])), [exercises]);
  const [saved] = useState(() => readSaved(workout.id));
  const [phase, setPhase] = useState<"intro" | "run" | "saving" | "summary">("intro");
  const [i, setI] = useState(0);
  const [logs, setLogs] = useState<Record<string, LoggedSet>>({});
  const [rounds, setRounds] = useState<Record<string, { rounds: number; reps: number }>>({});
  const [startedAt, setStartedAt] = useState(0);
  const [result, setResult] = useState<{ session: Session; records: NewRecord[] } | null>(null);
  const [saveError, setSaveError] = useState("");
  const [, setClock] = useState(0);
  const auto = useRef(false);
  const wake = useWakeLock(phase === "run");
  const step: Step | undefined = steps[i];

  // Elapsed clock.
  useEffect(() => {
    if (phase !== "run") return;
    const h = window.setInterval(() => setClock((c) => c + 1), 1000);
    return () => window.clearInterval(h);
  }, [phase]);

  // Keep progress on this device.
  useEffect(() => {
    if (phase !== "run") return;
    try {
      localStorage.setItem(storeKey(workout.id), JSON.stringify({ startedAt, i, logs, rounds, savedAt: Date.now() } satisfies Saved));
    } catch {
      /* storage full or off: carry on without */
    }
  }, [phase, i, logs, rounds, startedAt, workout.id]);

  const finish = useCallback(
    async (logsNow = logs, roundsNow = rounds) => {
      setPhase("saving");
      finishSignal(fb);
      const built = buildLog(steps, logsNow, roundsNow, names);
      const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      try {
        const r = await write.run<{ session: Session; records: NewRecord[] }>(
          "POST",
          "/sessions",
          { workoutId: workout.id, name: workout.name, date: dayKey(new Date()), startedAt: new Date(startedAt).toISOString(), durationSec, kind: "workout", exercises: built.exercises, rounds: built.rounds, kcal: null, feel: null, notes: "" },
          ["sessions", "workouts"],
        );
        clearSaved(workout.id);
        setResult(r);
        setPhase("summary");
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : "Couldn't save the workout.");
        setPhase("summary");
      }
    },
    [logs, rounds, steps, names, startedAt, workout, write, fb],
  );

  const go = useCallback(
    (n: number, automatic = false) => {
      auto.current = automatic;
      const next = i + n;
      if (next >= steps.length) return void finish();
      setI(Math.max(0, next));
    },
    [i, steps.length, finish],
  );

  /** Records a work step from its target (timed and interval work). */
  const logTarget = (s: Step, seconds?: number) => {
    if (s.type !== "work" || !s.target) return logs;
    const entry: LoggedSet = { reps: s.target.reps, seconds: s.target.reps ? null : (seconds ?? s.seconds ?? s.target.seconds), weight: s.target.weight };
    const next = { ...logs, [s.key]: entry };
    setLogs(next);
    return next;
  };

  const [amrapOver, setAmrapOver] = useState(false);
  const cd = useCountdown({
    onSecond: () => countTick(fb),
    onDone: () => {
      if (!step) return;
      if (step.type === "amrap") {
        doneSignal(fb);
        setAmrapOver(true);
        return;
      }
      const logsNow = step.type === "work" ? logTarget(step) : logs;
      const nextStep = steps[i + 1];
      if (!nextStep) return void finish(logsNow);
      if (nextStep.type === "rest") doneSignal(fb);
      else goSignal(fb);
      go(1, true);
    },
  });

  // Entering a step: timers that run themselves start now.
  useEffect(() => {
    if (phase !== "run" || !step) return;
    setAmrapOver(false);
    if (step.seconds && step.auto) cd.start(step.seconds);
    else cd.stop();
    if (!auto.current && step.auto && step.type === "work") goSignal(fb);
    auto.current = false;
  }, [i, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reps entry for the current step.
  const lastFor = (s: Step | undefined): LoggedSet | undefined => (s?.exerciseId ? last[s.exerciseId]?.[Math.min(s.setIndex ?? 0, (last[s.exerciseId]?.length ?? 1) - 1)] : undefined);
  const initial = (s: Step | undefined): LoggedSet => {
    if (!s) return { reps: null, seconds: null, weight: null };
    if (logs[s.key]) return logs[s.key];
    const l = lastFor(s);
    return { reps: s.target?.reps ?? l?.reps ?? null, seconds: s.target?.seconds ?? null, weight: s.target?.weight ?? l?.weight ?? null };
  };
  const [entry, setEntry] = useState<LoggedSet>(() => initial(steps[0]));
  const [roundsEntry, setRoundsEntry] = useState({ rounds: 0, reps: 0 });
  useEffect(() => {
    setEntry(initial(step));
    if (step?.type === "amrap") setRoundsEntry(rounds[step.key] ?? { rounds: 0, reps: 0 });
  }, [i]); // eslint-disable-line react-hooks/exhaustive-deps

  const begin = (resume: boolean) => {
    unlockAudio();
    if (resume && saved) {
      setStartedAt(saved.startedAt);
      setLogs(saved.logs);
      setRounds(saved.rounds);
      setI(Math.min(saved.i, steps.length - 1));
    } else {
      clearSaved(workout.id);
      setStartedAt(Date.now());
      setLogs({});
      setRounds({});
      setI(0);
    }
    auto.current = true;
    setPhase("run");
  };

  const doneSet = () => {
    if (!step) return;
    unlockAudio();
    if (step.type === "amrap") {
      const next = { ...rounds, [step.key]: roundsEntry };
      setRounds(next);
      const nextStep = steps[i + 1];
      if (!nextStep) return void finish(logs, next);
      return go(1);
    }
    if (step.type !== "work") return go(1);
    let logsNow = logs;
    if (step.seconds && !step.auto) {
      // A timed set ended early (or never started): log the time actually done.
      const done = cd.active ? Math.round((cd.total - cd.remaining) / 1000) : step.seconds;
      logsNow = { ...logs, [step.key]: { reps: null, seconds: Math.max(1, done), weight: entry.weight } };
    } else if (step.seconds && step.auto) {
      logsNow = logTarget(step, Math.round((cd.total - cd.remaining) / 1000));
    } else {
      logsNow = { ...logs, [step.key]: { ...entry, seconds: null } };
    }
    setLogs(logsNow);
    cd.stop();
    const nextStep = steps[i + 1];
    if (!nextStep) return void finish(logsNow);
    if (nextStep.type === "rest") doneSignal(fb);
    go(1, true);
  };

  const leave = async () => {
    if (phase === "run" && (i > 0 || Object.keys(logs).length)) {
      const choice = await dialog.choose("Leave workout mode?", [
        { value: "finish", label: "Finish and save what I've done" },
        { value: "leave", label: "Leave (resume later on this device)" },
        { value: "discard", label: "Discard this workout" },
      ]);
      if (choice === "finish") return void finish();
      if (choice === "discard") clearSaved(workout.id);
      if (!choice) return;
    }
    cd.stop();
    onClose();
  };

  // Keys.
  const primary = useRef<() => void>(() => {});
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select, .cx-dialog")) return;
      if (phase !== "run") return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        primary.current();
      } else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "Escape") void leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* ---------- intro, summary */

  if (phase === "intro") {
    const est = estimateSeconds(workout);
    return (
      <div className="hl-play" role="dialog" aria-modal="true" aria-label={`Workout mode: ${workout.name}`}>
        <header className="hl-play__top">
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
          <span className="hl-play__name">{workout.name}</span>
        </header>
        <main className="hl-play__intro">
          <span className="cx-label">Ready</span>
          <h1>{workout.name}</h1>
          <p className="hl-muted">
            About {formatDuration(est)} · {steps.filter((s) => s.type !== "rest").length} sets · {exercises.length} {exercises.length === 1 ? "exercise" : "exercises"}
          </p>
          <ul className="hl-play__preview">
            {exercises.slice(0, 8).map((e) => (
              <li key={e.id}>
                <ExerciseThumb exercise={e} size="md" />
                <span>{e.name}</span>
              </li>
            ))}
            {exercises.length > 8 && <li className="hl-muted">+{exercises.length - 8} more</li>}
          </ul>
          {!steps.length ? (
            <p className="hl-muted">This workout has no exercises yet.</p>
          ) : saved ? (
            <div className="hl-play__resume">
              <p>
                You were part way through ({saved.i + 1} of {steps.length}).
              </p>
              <div className="hl-row">
                <Button variant="primary" icon="play" className="hl-play__go" onClick={() => begin(true)}>
                  Resume
                </Button>
                <Button className="hl-play__go" onClick={() => begin(false)}>
                  Start over
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="primary" bracket icon="play" className="hl-play__go" onClick={() => begin(false)}>
              Start
            </Button>
          )}
          <p className="hl-muted hl-small">{prefs.sound || prefs.vibrate ? "Timers beep and buzz in the last seconds." : "Sounds and vibration are off (Settings → Health)."} Space does the main action; arrows move between steps.</p>
        </main>
      </div>
    );
  }

  if (phase === "saving" || phase === "summary") {
    const built = buildLog(steps, logs, rounds, names);
    const totals = sessionTotals(built.exercises);
    const s = result?.session;
    return (
      <div className="hl-play" role="dialog" aria-modal="true" aria-label="Workout finished">
        <header className="hl-play__top">
          <span className="hl-play__name">{workout.name}</span>
        </header>
        <main className="hl-play__summary">
          <span className="hl-play__check" aria-hidden>
            <Icon name="check" size={28} strokeWidth={2} />
          </span>
          <span className="cx-label">{phase === "saving" ? "Saving…" : saveError ? "Not saved" : "Workout logged"}</span>
          <h1>{phase === "saving" ? "Nice work" : saveError ? "Couldn't save" : "Done"}</h1>
          {saveError && (
            <p className="hl-error" role="alert">
              {saveError} Your progress is still on this device.
            </p>
          )}
          <dl className="hl-play__stats">
            <div>
              <dt className="cx-label">Time</dt>
              <dd>{clockTime(s?.durationSec ?? (Date.now() - startedAt) / 1000)}</dd>
            </div>
            <div>
              <dt className="cx-label">Sets</dt>
              <dd>{totals.sets}</dd>
            </div>
            <div>
              <dt className="cx-label">Volume</dt>
              <dd>{totals.volume ? formatVolume(totals.volume, u) : "—"}</dd>
            </div>
          </dl>
          {!!result?.records.length && (
            <section className="hl-play__records">
              <span className="cx-label">New records</span>
              <ul>
                {result.records.map((r) => (
                  <li key={r.exerciseId + r.kind}>
                    <Icon name="star" size={14} />
                    <span>{r.name}</span>
                    <strong>{r.kind === "reps" ? `${r.value} reps` : `${formatWeight(r.value, u)}${r.kind === "e1rm" ? " est. 1RM" : ""}`}</strong>
                    {r.previous !== null && <span className="hl-muted">was {r.kind === "reps" ? r.previous : formatWeight(r.previous, u)}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {s && <SummaryFeel session={s} />}
          <div className="hl-row hl-play__end">
            {saveError ? (
              <>
                <Button onClick={onClose}>Close</Button>
                <Button variant="primary" onClick={() => void finish()}>
                  Try again
                </Button>
              </>
            ) : (
              <>
                <Button disabled={!s} onClick={() => s && navigate(`${BASE}/history/${s.id}`)}>
                  View log
                </Button>
                <Button variant="primary" disabled={!s} onClick={onClose}>
                  Close
                </Button>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  if (!step) return null;

  /* ---------- running */

  const ex = step.exerciseId ? byId.get(step.exerciseId) : undefined;
  const nextWork = steps.slice(i + 1).find((s) => s.type !== "rest");
  const nextEx = nextWork?.exerciseId ? byId.get(nextWork.exerciseId) : undefined;
  const elapsed = startedAt ? (Date.now() - startedAt) / 1000 : 0;
  const blocks = workout.blocks.length;
  const timed = !!step.seconds;
  const isRest = step.type === "rest";
  const fraction = cd.total ? cd.remaining / cd.total : 1;
  const step5 = u === "lb" ? 5 : 2.5;
  const weightShown = entry.weight === null ? null : Math.round(toDisplayWeight(entry.weight, u) * 10) / 10;

  let primaryLabel = "Done";
  let primaryIcon: "check" | "play" | "chevron-right" = "check";
  if (isRest) (primaryLabel = "Skip rest"), (primaryIcon = "chevron-right");
  else if (step.type === "amrap") (primaryLabel = amrapOver ? "Save rounds" : cd.running ? "Finish early" : "Start"), (primaryIcon = amrapOver ? "check" : "play");
  else if (timed && !step.auto && !cd.active) (primaryLabel = "Start"), (primaryIcon = "play");
  else if (timed && step.auto) (primaryLabel = "Next"), (primaryIcon = "chevron-right");
  else primaryLabel = timed ? "Done" : "Done set";
  primary.current = () => {
    unlockAudio();
    if (isRest) return go(1);
    if (step.type === "amrap" && !amrapOver && !cd.active) return cd.start(step.seconds ?? 600);
    if (step.type === "amrap" && !amrapOver) {
      cd.stop();
      return setAmrapOver(true);
    }
    if (timed && !step.auto && !cd.active) return cd.start(step.seconds ?? 30);
    doneSet();
  };

  return (
    <div className={`hl-play${isRest ? " is-rest" : ""}`} role="dialog" aria-modal="true" aria-label={`Workout mode: ${workout.name}`}>
      <header className="hl-play__top">
        <Button size="sm" variant="ghost" icon="x" aria-label="Leave workout mode" onClick={() => void leave()} />
        <span className="hl-play__name">{workout.name}</span>
        <span className="hl-play__clock" title="Elapsed">
          {clockTime(elapsed)}
        </span>
        <Button size="sm" variant="ghost" onClick={async () => (await dialog.confirm("End the workout now and save what you've done?", { confirmLabel: "End and save" })) && void finish()}>
          End
        </Button>
      </header>
      <div className="hl-play__progress" aria-hidden>
        <span style={{ transform: `scaleX(${(i + (isRest ? 1 : 0)) / steps.length})` }} />
      </div>
      <div className="hl-play__where">
        <span>
          Block {step.block + 1} <span className="hl-muted">of {blocks}</span>
        </span>
        <span className="hl-muted">
          Step {i + 1} of {steps.length}
        </span>
      </div>

      <main className="hl-play__main" key={step.key}>
        {isRest ? (
          <div className="hl-play__rest">
            <span className="cx-label">{step.label}</span>
            <Ring value={fraction} size={240} stroke={8} tone="ink" label={`${Math.ceil(cd.remaining / 1000)} seconds left`}>
              <span className="hl-play__big">{clockTime(cd.remaining / 1000)}</span>
              <span className="hl-play__ringsub">{cd.paused ? "Paused" : "To go"}</span>
            </Ring>
            <div className="hl-row">
              <Button onClick={() => cd.add(-15)}>−15 s</Button>
              <Button icon={cd.paused ? "play" : undefined} onClick={() => (cd.paused ? cd.resume() : cd.pause())}>
                {cd.paused ? "Resume" : "Pause"}
              </Button>
              <Button onClick={() => cd.add(15)}>+15 s</Button>
            </div>
            {nextWork && (
              <div className="hl-play__next">
                <ExerciseThumb exercise={nextEx} size="lg" />
                <div>
                  <span className="cx-label">Next</span>
                  <strong>{nextWork.type === "amrap" ? nextWork.label : (nextEx?.name ?? "Exercise")}</strong>
                  <span className="hl-muted">
                    {nextWork.label}
                    {nextWork.target && targetText(nextWork.target, u) ? ` · ${targetText(nextWork.target, u)}` : ""}
                  </span>
                </div>
              </div>
            )}
          </div>
        ) : step.type === "amrap" ? (
          <div className="hl-play__amrap">
            <span className="cx-label">{step.label}</span>
            <Ring value={cd.active ? fraction : 1} size={220} stroke={8} label="Time left">
              <span className="hl-play__big">{clockTime(cd.active ? cd.remaining / 1000 : (step.seconds ?? 0))}</span>
              <span className="hl-play__ringsub">{amrapOver ? "Time" : cd.paused ? "Paused" : cd.active ? "Go" : "Ready"}</span>
            </Ring>
            <ol className="hl-play__amraplist">
              {(step.items ?? []).map((it, n) => (
                <li key={n}>
                  <ExerciseThumb exercise={byId.get(it.exerciseId)} size="md" />
                  <span>{byId.get(it.exerciseId)?.name ?? "Exercise"}</span>
                  <strong>{targetText(it, u)}</strong>
                </li>
              ))}
            </ol>
            {amrapOver || cd.active ? (
              <div className="hl-play__entry">
                <label>
                  <span className="cx-label">Rounds</span>
                  <NumberInput stepper value={roundsEntry.rounds} onChange={(v) => setRoundsEntry({ ...roundsEntry, rounds: v ?? 0 })} label="Rounds" className="hl-num--big" />
                </label>
                <label>
                  <span className="cx-label">Extra reps</span>
                  <NumberInput stepper value={roundsEntry.reps} onChange={(v) => setRoundsEntry({ ...roundsEntry, reps: v ?? 0 })} label="Extra reps" className="hl-num--big" />
                </label>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="hl-play__work">
            <PhotoFade exercise={ex} className="hl-play__photo" />
            <div className="hl-play__info">
              <span className="cx-label hl-play__label">{step.label}</span>
              <h2 className="hl-play__ex">{ex?.name ?? "Exercise"}</h2>
              {step.target && targetText(step.target, u) && <p className="hl-play__target">{targetText(step.target, u)}</p>}
              {timed ? (
                <div className="hl-play__timer">
                  <Ring value={cd.active ? fraction : 1} size={200} stroke={8} label="Time left">
                    <span className="hl-play__big">{clockTime(cd.active ? cd.remaining / 1000 : (step.seconds ?? 0))}</span>
                    <span className="hl-play__ringsub">{cd.paused ? "Paused" : cd.active ? "Work" : "Ready"}</span>
                  </Ring>
                  {cd.active && (
                    <Button size="sm" variant="ghost" icon={cd.paused ? "play" : undefined} onClick={() => (cd.paused ? cd.resume() : cd.pause())}>
                      {cd.paused ? "Resume" : "Pause"}
                    </Button>
                  )}
                </div>
              ) : (
                <div className="hl-play__entry">
                  <label>
                    <span className="cx-label">Reps</span>
                    <NumberInput stepper value={entry.reps} onChange={(v) => setEntry({ ...entry, reps: v })} label="Reps" className="hl-num--big" max={1000} />
                  </label>
                  <label>
                    <span className="cx-label">Weight · {u}</span>
                    <NumberInput stepper decimals step={step5} value={weightShown} onChange={(v) => setEntry({ ...entry, weight: v === null ? null : fromDisplayWeight(v, u) })} label="Weight" className="hl-num--big" placeholder="—" max={u === "lb" ? 4000 : 2000} />
                  </label>
                </div>
              )}
              {lastFor(step) && !timed && (
                <p className="hl-muted hl-small">
                  Last time: {lastFor(step)!.reps ?? "—"} reps{lastFor(step)!.weight ? ` × ${formatWeight(lastFor(step)!.weight, u)}` : ""}
                </p>
              )}
              {ex?.steps?.length ? (
                <details className="hl-play__cues">
                  <summary>How to do it</summary>
                  <ol>
                    {ex.steps.map((t, n) => (
                      <li key={n}>{t}</li>
                    ))}
                  </ol>
                </details>
              ) : null}
              {ex && !ex.steps?.length && ex.primary.length > 0 && <p className="hl-muted hl-small">{ex.primary.map(titleCase).join(", ")}</p>}
            </div>
          </div>
        )}
      </main>

      <footer className="hl-play__foot">
        <Button variant="ghost" icon="chevron-left" disabled={i === 0} onClick={() => go(-1)} aria-label="Previous step">
          <span className="hl-play__footlabel">Back</span>
        </Button>
        <Button variant="ghost" onClick={() => go(1)} aria-label="Skip this step">
          <span className="hl-play__footlabel">Skip</span>
        </Button>
        <Button variant="primary" icon={primaryIcon} className="hl-play__primary" onClick={() => primary.current()}>
          {primaryLabel}
        </Button>
      </footer>
      {wake === "unsupported" && i === 0 && <p className="hl-play__wake">Keep-awake needs HTTPS: your screen may dim.</p>}
    </div>
  );
}

/** How did it feel, and notes, saved onto the logged session. */
function SummaryFeel({ session }: { session: Session }) {
  const write = useWrite();
  const [feel, setFeel] = useState<number | null>(session.feel);
  const [notes, setNotes] = useState(session.notes);
  const save = (patch: Partial<Session>) => void write.run("PATCH", `/sessions/${session.id}`, patch, ["sessions"]);
  return (
    <section className="hl-play__feel">
      <span className="cx-label">How did it feel?</span>
      <div className="hl-feel" role="radiogroup" aria-label="Effort">
        {FEELS.map((f, n) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={feel === n + 1}
            onClick={() => {
              const v = feel === n + 1 ? null : n + 1;
              setFeel(v);
              save({ feel: v });
            }}
          >
            <span className="hl-feel__n">{n + 1}</span>
            <span>{f}</span>
          </button>
        ))}
      </div>
      <textarea className="hl-in hl-ta" rows={2} placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== session.notes && save({ notes })} aria-label="Notes" />
    </section>
  );
}

export const FEELS = ["Easy", "Moderate", "Hard", "Very hard", "All out"];
