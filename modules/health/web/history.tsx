import { useState } from "react";
import { uses12Hour, PageFrame, useDialog, useRouter } from "@cortex/core";
import { DateInput, dateLocale, Badge, Button, Icon, Input } from "@cortex/ui";
import { ACTIVITY_TYPES, clockTime, formatDuration, formatVolume, formatWeight, type Session, type SessionSummary } from "../shared/types";
import { dayLabel, Empty, ExerciseThumb, Field, Figures, Modal, NumberInput, Select } from "./components";
import { BASE, today, useExercises, usePrefs, useSession, useSessions, useWrite } from "./data";
import { FEELS } from "./player";

/* The log: every finished workout and logged activity, and one session's sets. */

const monthLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(dateLocale(), { month: "long", year: "numeric" });

export function SessionRow({ s, t }: { s: SessionSummary; t: string }) {
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  return (
    <li>
      <button type="button" className="hl-logrow" onClick={() => navigate(`${BASE}/history/${s.id}`)}>
        <span className="hl-logrow__icon" aria-hidden>
          <Icon name={s.kind === "workout" ? "dumbbell" : "pulse"} size={16} />
        </span>
        <span className="hl-logrow__main">
          <strong>{s.name}</strong>
          <span className="hl-muted">
            {dayLabel(s.date, t)}
            {s.kind !== "workout" && s.kind !== s.name ? ` · ${s.kind}` : ""}
          </span>
        </span>
        <span className="hl-logrow__figs">
          <span>{formatDuration(s.durationSec)}</span>
          {s.sets > 0 && <span className="hl-muted">{s.sets} sets</span>}
          {s.volume > 0 && <span className="hl-muted">{formatVolume(s.volume, prefs.units)}</span>}
          {s.kcal ? <span className="hl-muted">{s.kcal} kcal</span> : null}
        </span>
        {s.feel ? <Badge>{FEELS[s.feel - 1]}</Badge> : <span />}
      </button>
    </li>
  );
}

export function HistoryPage() {
  const q = useSessions({ limit: 1000 });
  const [logging, setLogging] = useState(false);
  const t = today();
  const list = q.data ?? [];
  const groups: { month: string; items: SessionSummary[] }[] = [];
  for (const s of list) {
    const m = s.date.slice(0, 7);
    if (groups[groups.length - 1]?.month !== m) groups.push({ month: m, items: [] });
    groups[groups.length - 1].items.push(s);
  }
  return (
    <PageFrame
      crumbs={["Health", "History"]}
      actions={
        <Button size="sm" variant="primary" icon="plus" onClick={() => setLogging(true)}>
          Log activity
        </Button>
      }
    >
      <div className="hl-root hl-narrow">
        {q.isSuccess && !list.length ? (
          <Empty icon="list" title="Nothing logged yet" action={<Button icon="plus" onClick={() => setLogging(true)}>Log activity</Button>}>
            Workouts you finish in workout mode land here with every set. Log runs, walks, classes and anything else by hand.
          </Empty>
        ) : (
          groups.map((g) => (
            <section key={g.month} className="hl-logmonth">
              <h2 className="hl-logmonth__title">
                {monthLabel(`${g.month}-01`)}
                <span className="hl-muted">
                  {g.items.length} {g.items.length === 1 ? "session" : "sessions"} · {formatDuration(g.items.reduce((n, s) => n + s.durationSec, 0))}
                </span>
              </h2>
              <ul className="hl-loglist">
                {g.items.map((s) => (
                  <SessionRow key={s.id} s={s} t={t} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
      {logging && <LogActivityDialog onClose={() => setLogging(false)} />}
    </PageFrame>
  );
}

/** Log something done outside workout mode: a run, a class, a game. */
export function LogActivityDialog({ onClose }: { onClose: () => void }) {
  const write = useWrite();
  const [kind, setKind] = useState<string>("Run");
  const [name, setName] = useState("");
  const [date, setDate] = useState(today());
  const [minutes, setMinutes] = useState<number | null>(30);
  const [kcal, setKcal] = useState<number | null>(null);
  const [feel, setFeel] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const save = async () => {
    if (!minutes) return setError("How long was it?");
    try {
      await write.run("POST", "/sessions", { workoutId: null, name: name.trim() || kind, date, durationSec: minutes * 60, kind, exercises: [], rounds: [], kcal, feel, notes, startedAt: null }, ["sessions"]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  return (
    <Modal
      title="Log activity"
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={write.busy} onClick={save}>
            Log
          </Button>
        </>
      }
    >
      <form
        className="hl-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="hl-chips" role="group" aria-label="Activity">
          {ACTIVITY_TYPES.map((k) => (
            <button key={k} type="button" className={`hl-chip${kind === k ? " is-on" : ""}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k}
            </button>
          ))}
        </div>
        <Input label="Name" placeholder={kind} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        <div className="hl-form__grid">
          <Field label="Date">
            <DateInput className="hl-in" value={date} max={today()} required onChange={(v) => v && setDate(v)} />
          </Field>
          <Field label="Minutes">
            <NumberInput value={minutes} onChange={setMinutes} label="Minutes" max={2880} />
          </Field>
          <Field label="Calories (optional)">
            <NumberInput value={kcal} onChange={setKcal} label="Calories" placeholder="—" max={20000} />
          </Field>
          <Field label="Effort">
            <Select label="Effort" value={feel ? String(feel) : ""} onChange={(v) => setFeel(v ? Number(v) : null)} options={[{ value: "", label: "—" }, ...FEELS.map((f, i) => ({ value: String(i + 1), label: `${i + 1} · ${f}` }))]} />
          </Field>
        </div>
        <Field label="Notes">
          <textarea className="hl-in hl-ta" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {error && (
          <p className="hl-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

export function SessionPage({ id }: { id: string }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const q = useSession(id);
  const { byId } = useExercises();
  const { prefs } = usePrefs();
  const write = useWrite();
  const t = today();
  const s = q.data;
  if (!s)
    return (
      <PageFrame crumbs={["Health", { label: "History", to: `${BASE}/history` }, q.isPending ? "…" : "Not found"]}>
        {!q.isPending && <p className="hl-muted">This session doesn't exist any more.</p>}
      </PageFrame>
    );
  const u = prefs.units;
  const patch = (p: Partial<Session>) => write.run("PATCH", `/sessions/${s.id}`, p, ["sessions"]);
  const remove = async () => {
    if (!(await dialog.confirm(`Delete this ${s.kind === "workout" ? "workout" : "activity"} from ${dayLabel(s.date, t, { weekday: false })}?`, { confirmLabel: "Delete", danger: true }))) return;
    await write.run("DELETE", `/sessions/${s.id}`, undefined, ["sessions", "workouts"]);
    navigate(`${BASE}/history`, { replace: true });
  };
  return (
    <PageFrame
      crumbs={["Health", { label: "History", to: `${BASE}/history` }, s.name]}
      actions={
        <>
          <Button size="sm" variant="ghost" icon="trash" aria-label="Delete" title="Delete" onClick={remove} />
          {s.workoutId && (
            <Button size="sm" variant="ghost" icon="dumbbell" onClick={() => navigate(`${BASE}/w/${s.workoutId}`)}>
              Workout
            </Button>
          )}
        </>
      }
    >
      <div className="hl-root hl-narrow">
        <header className="hl-sesshead">
          <span className="cx-label">{s.kind === "workout" ? "Workout" : s.kind}</span>
          <h1>{s.name}</h1>
          <p className="hl-muted">
            {new Date(`${s.date}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            {s.startedAt ? ` · started ${new Date(s.startedAt).toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit", hour12: uses12Hour() })}` : ""}
          </p>
          <Figures
            items={[
              { label: "Time", value: clockTime(s.durationSec) },
              ...(s.sets ? [{ label: "Sets", value: s.sets }] : []),
              ...(s.volume ? [{ label: "Volume", value: formatVolume(s.volume, u) }] : []),
              ...(s.kcal ? [{ label: "Calories", value: `${s.kcal} kcal` }] : []),
            ]}
          />
        </header>
        {s.rounds.length > 0 && (
          <section className="hl-sessrounds">
            {s.rounds.map((r, i) => (
              <div key={i}>
                <span className="cx-label">{r.label}</span>
                <strong>
                  {r.rounds} rounds{r.reps ? ` + ${r.reps} reps` : ""}
                </strong>
              </div>
            ))}
          </section>
        )}
        {s.exercises.length > 0 && (
          <ul className="hl-sessex">
            {s.exercises.map((e, i) => (
              <li key={i}>
                <button type="button" className="hl-sessex__head" onClick={() => navigate(`${BASE}/exercises/${e.exerciseId}`)}>
                  <ExerciseThumb exercise={byId.get(e.exerciseId)} size="md" />
                  <strong>{byId.get(e.exerciseId)?.name ?? e.name}</strong>
                </button>
                <table className="hl-sets">
                  <thead>
                    <tr>
                      <th className="cx-label">Set</th>
                      <th className="cx-label">{e.sets.some((x) => x.reps) ? "Reps" : "Time"}</th>
                      <th className="cx-label">Weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    {e.sets.map((x, j) => (
                      <tr key={j}>
                        <td>{j + 1}</td>
                        <td>{x.reps ?? (x.seconds ? `${x.seconds} s` : "—")}</td>
                        <td>{x.weight ? formatWeight(x.weight, u) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </li>
            ))}
          </ul>
        )}
        <section className="hl-sessnotes">
          <span className="cx-label">Effort</span>
          <div className="hl-feel" role="radiogroup" aria-label="Effort">
            {FEELS.map((f, n) => (
              <button key={f} type="button" role="radio" aria-checked={s.feel === n + 1} onClick={() => patch({ feel: s.feel === n + 1 ? null : n + 1 })}>
                <span className="hl-feel__n">{n + 1}</span>
                <span>{f}</span>
              </button>
            ))}
          </div>
          <span className="cx-label">Notes</span>
          <textarea key={s.updatedAt} className="hl-in hl-ta" rows={3} defaultValue={s.notes} placeholder="How it went" onBlur={(e) => e.target.value !== s.notes && void patch({ notes: e.target.value })} aria-label="Notes" />
        </section>
      </div>
    </PageFrame>
  );
}
