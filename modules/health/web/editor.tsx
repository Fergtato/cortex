import { useState } from "react";
import { newId, PageFrame, useDialog, useRouter } from "@cortex/core";
import { Button, Icon, Segmented } from "@cortex/ui";
import { estimateSeconds } from "../shared/plan";
import { formatDuration, fromDisplayWeight, INTERVAL_STYLES, toDisplayWeight, type Block, type CircuitBlock, type Exercise, type IntervalBlock, type IntervalStyle, type SetsBlock, type Target, type Workout, type WorkItem } from "../shared/types";
import { ExerciseThumb, Field, NumberInput, WeekdayPicker } from "./components";
import { BASE, useExercises, usePrefs, useWorkouts, useWrite } from "./data";
import { ExercisePicker } from "./picker";

/*
 * The workout builder: a name, planned days and a list of blocks. Weights
 * are typed in the person's unit and stored in kg.
 */

type Draft = Pick<Workout, "name" | "notes" | "blocks" | "days">;

const blank = (): Target => ({ reps: 10, seconds: null, weight: null });

function newBlock(kind: Block["kind"], ids: string[], restSec: number): Block[] {
  if (kind === "sets") return ids.map((exerciseId): SetsBlock => ({ id: newId(), kind: "sets", exerciseId, sets: [blank(), blank(), blank()], restSec }));
  if (kind === "circuit") return [{ id: newId(), kind: "circuit", rounds: 3, restItemSec: 15, restRoundSec: 60, items: ids.map((exerciseId) => ({ exerciseId, ...blank() })) }];
  if (kind === "interval") return [{ id: newId(), kind: "interval", style: "hiit", workSec: 40, restSec: 20, rounds: 3, items: ids.map((exerciseId) => ({ exerciseId, reps: null, seconds: null, weight: null })) }];
  return [{ id: newId(), kind: "rest", seconds: 60 }];
}

/** A weight box in the person's unit. */
function WeightInput({ kg, onChange, label }: { kg: number | null; onChange: (kg: number | null) => void; label: string }) {
  const { prefs } = usePrefs();
  const u = prefs.units;
  const shown = kg === null ? null : Math.round(toDisplayWeight(kg, u) * (u === "lb" ? 2 : 100)) / (u === "lb" ? 2 : 100);
  return <NumberInput value={shown} decimals onChange={(v) => onChange(v === null ? null : fromDisplayWeight(v, u))} placeholder="—" label={label} suffix={u} className="hl-num--weight" max={u === "lb" ? 4000 : 2000} />;
}

function Seconds({ value, onChange, label, min = 0 }: { value: number; onChange: (v: number) => void; label: string; min?: number }) {
  return <NumberInput value={value} min={min} max={4 * 3600} onChange={(v) => onChange(v ?? min)} label={label} suffix="s" />;
}

function ExerciseName({ id, byId, onChange }: { id: string; byId: Map<string, Exercise>; onChange?: () => void }) {
  const e = byId.get(id);
  return (
    <span className="hl-ed__ex">
      <ExerciseThumb exercise={e} size="sm" />
      <span className="hl-ed__exname">{e?.name ?? "Unknown exercise"}</span>
      {onChange && (
        <button type="button" className="hl-link hl-small" onClick={onChange}>
          Change
        </button>
      )}
    </span>
  );
}

function SetsEditor({ b, set, byId, pick }: { b: SetsBlock; set: (b: SetsBlock) => void; byId: Map<string, Exercise>; pick: (fn: (ids: string[]) => void, single?: boolean) => void }) {
  const timed = b.sets.every((s) => s.seconds !== null && s.reps === null);
  const setRow = (i: number, patch: Partial<Target>) => set({ ...b, sets: b.sets.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const mode = (m: string) => set({ ...b, sets: b.sets.map((s) => (m === "time" ? { ...s, reps: null, seconds: s.seconds ?? 30 } : { ...s, seconds: null, reps: s.reps ?? 10 })) });
  return (
    <div className="hl-ed__body">
      <div className="hl-ed__row">
        <ExerciseName id={b.exerciseId} byId={byId} onChange={() => pick(([id]) => set({ ...b, exerciseId: id }), true)} />
        <Segmented size="sm" aria-label="Count" value={timed ? "time" : "reps"} onChange={mode} options={[{ value: "reps", label: "Reps" }, { value: "time", label: "Time" }]} />
      </div>
      <table className="hl-ed__sets">
        <thead>
          <tr>
            <th className="cx-label">Set</th>
            <th className="cx-label">{timed ? "Seconds" : "Reps"}</th>
            <th className="cx-label">Weight</th>
            <th aria-label="Remove" />
          </tr>
        </thead>
        <tbody>
          {b.sets.map((s, i) => (
            <tr key={i}>
              <td className="hl-ed__setn">{i + 1}</td>
              <td>{timed ? <NumberInput value={s.seconds} onChange={(v) => setRow(i, { seconds: v })} label={`Set ${i + 1} seconds`} suffix="s" /> : <NumberInput value={s.reps} onChange={(v) => setRow(i, { reps: v })} label={`Set ${i + 1} reps`} />}</td>
              <td>
                <WeightInput kg={s.weight} onChange={(v) => setRow(i, { weight: v })} label={`Set ${i + 1} weight`} />
              </td>
              <td>
                <Button size="sm" variant="ghost" icon="x" aria-label={`Remove set ${i + 1}`} disabled={b.sets.length === 1} onClick={() => set({ ...b, sets: b.sets.filter((_, j) => j !== i) })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hl-ed__row">
        <Button size="sm" variant="ghost" icon="plus" disabled={b.sets.length >= 50} onClick={() => set({ ...b, sets: [...b.sets, { ...(b.sets[b.sets.length - 1] ?? blank()) }] })}>
          Add set
        </Button>
        <label className="hl-inline">
          <span className="cx-label">Rest</span>
          <Seconds value={b.restSec} onChange={(v) => set({ ...b, restSec: v })} label="Rest between sets" />
        </label>
      </div>
    </div>
  );
}

function ItemsEditor({ items, set, byId, pick, weights = true }: { items: WorkItem[]; set: (items: WorkItem[]) => void; byId: Map<string, Exercise>; pick: (fn: (ids: string[]) => void, single?: boolean) => void; weights?: boolean }) {
  const row = (i: number, patch: Partial<WorkItem>) => set(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: number) => {
    const n = [...items];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x);
    set(n);
  };
  return (
    <>
      <ul className="hl-ed__items">
        {items.map((it, i) => {
          const timed = it.seconds !== null && it.reps === null;
          return (
            <li key={i}>
              <ExerciseName id={it.exerciseId} byId={byId} onChange={() => pick(([id]) => row(i, { exerciseId: id }), true)} />
              <span className="hl-ed__itemfields">
                <Segmented size="sm" aria-label="Count" value={timed ? "time" : "reps"} onChange={(m) => row(i, m === "time" ? { reps: null, seconds: it.seconds ?? 30 } : { seconds: null, reps: it.reps ?? 10 })} options={[{ value: "reps", label: "Reps" }, { value: "time", label: "Time" }]} />
                {timed ? <NumberInput value={it.seconds} onChange={(v) => row(i, { seconds: v })} label="Seconds" suffix="s" /> : <NumberInput value={it.reps} onChange={(v) => row(i, { reps: v })} label="Reps" placeholder="—" />}
                {weights && <WeightInput kg={it.weight} onChange={(v) => row(i, { weight: v })} label="Weight" />}
                <span className="hl-ed__itembtns">
                  <Button size="sm" variant="ghost" icon="arrow-up" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
                  <Button size="sm" variant="ghost" icon="arrow-down" aria-label="Move down" disabled={i === items.length - 1} onClick={() => move(i, 1)} />
                  <Button size="sm" variant="ghost" icon="x" aria-label="Remove" disabled={items.length === 1} onClick={() => set(items.filter((_, j) => j !== i))} />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <Button size="sm" variant="ghost" icon="plus" onClick={() => pick((ids) => set([...items, ...ids.map((exerciseId) => ({ exerciseId, reps: 10, seconds: null, weight: null }))]))}>
        Add exercises
      </Button>
    </>
  );
}

function CircuitEditor({ b, set, byId, pick }: { b: CircuitBlock; set: (b: CircuitBlock) => void; byId: Map<string, Exercise>; pick: (fn: (ids: string[]) => void, single?: boolean) => void }) {
  return (
    <div className="hl-ed__body">
      <div className="hl-ed__params">
        <Field label="Rounds">
          <NumberInput value={b.rounds} min={1} max={100} stepper onChange={(v) => set({ ...b, rounds: v ?? 1 })} label="Rounds" />
        </Field>
        <Field label="Rest between exercises">
          <Seconds value={b.restItemSec} onChange={(v) => set({ ...b, restItemSec: v })} label="Rest between exercises" />
        </Field>
        <Field label="Rest between rounds">
          <Seconds value={b.restRoundSec} onChange={(v) => set({ ...b, restRoundSec: v })} label="Rest between rounds" />
        </Field>
      </div>
      <ItemsEditor items={b.items} set={(items) => set({ ...b, items })} byId={byId} pick={pick} />
    </div>
  );
}

const STYLE_PRESET: Record<IntervalStyle, Partial<IntervalBlock>> = {
  hiit: { workSec: 40, restSec: 20, rounds: 3 },
  tabata: { workSec: 20, restSec: 10, rounds: 8 },
  emom: { workSec: 60, restSec: 0, rounds: 10 },
  amrap: { workSec: 600, restSec: 0, rounds: 1 },
};

function IntervalEditor({ b, set, byId, pick }: { b: IntervalBlock; set: (b: IntervalBlock) => void; byId: Map<string, Exercise>; pick: (fn: (ids: string[]) => void, single?: boolean) => void }) {
  const style = INTERVAL_STYLES.find((s) => s.id === b.style);
  return (
    <div className="hl-ed__body">
      <div className="hl-ed__row">
        <Segmented size="sm" aria-label="Interval style" value={b.style} onChange={(v) => set({ ...b, style: v as IntervalStyle, ...STYLE_PRESET[v as IntervalStyle] })} options={INTERVAL_STYLES.map((s) => ({ value: s.id, label: s.label }))} />
        <span className="hl-muted hl-small">{style?.hint}</span>
      </div>
      <div className="hl-ed__params">
        {b.style === "amrap" ? (
          <Field label="Minutes">
            <NumberInput value={Math.round(b.workSec / 60)} min={1} max={240} stepper onChange={(v) => set({ ...b, workSec: Math.max(1, v ?? 1) * 60 })} label="Minutes" />
          </Field>
        ) : b.style === "emom" ? (
          <>
            <Field label="Intervals">
              <NumberInput value={b.rounds} min={1} max={200} stepper onChange={(v) => set({ ...b, rounds: v ?? 1 })} label="Intervals" />
            </Field>
            <Field label="Every">
              <Seconds value={b.workSec} min={5} onChange={(v) => set({ ...b, workSec: Math.max(5, v) })} label="Interval length" />
            </Field>
          </>
        ) : (
          <>
            <Field label="Work">
              <Seconds value={b.workSec} min={5} onChange={(v) => set({ ...b, workSec: Math.max(5, v) })} label="Work" />
            </Field>
            <Field label="Rest">
              <Seconds value={b.restSec} onChange={(v) => set({ ...b, restSec: v })} label="Rest" />
            </Field>
            <Field label="Rounds">
              <NumberInput value={b.rounds} min={1} max={200} stepper onChange={(v) => set({ ...b, rounds: v ?? 1 })} label="Rounds" />
            </Field>
          </>
        )}
      </div>
      <ItemsEditor items={b.items} set={(items) => set({ ...b, items })} byId={byId} pick={pick} weights={b.style !== "hiit" && b.style !== "tabata"} />
    </div>
  );
}

const KIND_LABEL: Record<Block["kind"], string> = { sets: "Sets", circuit: "Circuit", interval: "Intervals", rest: "Rest" };

export function WorkoutEditor({ id }: { id?: string }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const q = useWorkouts();
  const { byId } = useExercises();
  const { prefs } = usePrefs();
  const write = useWrite();
  const existing = id ? q.data?.find((w) => w.id === id) : undefined;
  const [draft, setDraft] = useState<Draft | null>(id ? null : { name: "", notes: "", blocks: [], days: [] });
  const [picker, setPicker] = useState<{ fn: (ids: string[]) => void; single?: boolean } | null>(null);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  if (id && !draft && existing) setDraft({ name: existing.name, notes: existing.notes, blocks: existing.blocks, days: existing.days });

  const crumbs = ["Health", { label: "Workouts", to: `${BASE}/workouts` }, ...(existing ? [{ label: existing.name, to: `${BASE}/w/${existing.id}` }] : []), id ? "Edit" : "New workout"];
  if (!draft)
    return (
      <PageFrame crumbs={crumbs}>
        {!q.isPending && <p className="hl-muted">This workout doesn't exist any more.</p>}
      </PageFrame>
    );

  const change = (patch: Partial<Draft>) => {
    setDirty(true);
    setDraft({ ...draft, ...patch });
  };
  const setBlock = (i: number, b: Block) => change({ blocks: draft.blocks.map((x, j) => (j === i ? b : x)) });
  const moveBlock = (i: number, d: number) => {
    const n = [...draft.blocks];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x);
    change({ blocks: n });
  };
  const pick = (fn: (ids: string[]) => void, single?: boolean) => setPicker({ fn, single });
  const add = (kind: Block["kind"]) => {
    if (kind === "rest") return change({ blocks: [...draft.blocks, ...newBlock("rest", [], 0)] });
    pick((ids) => change({ blocks: [...draft.blocks, ...newBlock(kind, ids, prefs.restSec)] }), false);
  };

  const save = async () => {
    if (!draft.name.trim()) return setError("Give the workout a name.");
    setError("");
    try {
      const body = { ...draft, name: draft.name.trim() };
      const w = id ? await write.run<Workout>("PATCH", `/workouts/${id}`, body, ["workouts", "play"]) : await write.run<Workout>("POST", "/workouts", { ...body, favourite: false }, ["workouts"]);
      setDirty(false);
      navigate(`${BASE}/w/${w.id}`, { replace: !id });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  const cancel = async () => {
    if (dirty && !(await dialog.confirm("Discard your changes?", { confirmLabel: "Discard", danger: true }))) return;
    navigate(id ? `${BASE}/w/${id}` : `${BASE}/workouts`);
  };

  return (
    <PageFrame
      crumbs={crumbs}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={cancel}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" icon="check" disabled={write.busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="hl-root hl-ed">
        <section className="hl-ed__head">
          <input className="hl-ed__name" autoFocus={!id} value={draft.name} placeholder="Workout name" aria-label="Workout name" maxLength={200} onChange={(e) => change({ name: e.target.value })} />
          <textarea className="hl-in hl-ta" rows={2} value={draft.notes} placeholder="Notes (optional)" aria-label="Notes" onChange={(e) => change({ notes: e.target.value })} />
          <div className="hl-ed__meta">
            <Field label="Planned days" hint="Shows on Overview and in Calendar">
              <WeekdayPicker value={draft.days} onChange={(days) => change({ days })} weekStart={prefs.weekStart} label="Planned days" />
            </Field>
            <div className="hl-ed__est">
              <span className="cx-label">About</span>
              <span className="hl-ed__estval">{formatDuration(estimateSeconds(draft))}</span>
            </div>
          </div>
          {error && (
            <p className="hl-error" role="alert">
              {error}
            </p>
          )}
        </section>

        <ol className="hl-ed__blocks">
          {draft.blocks.map((b, i) => (
            <li key={b.id} className={`hl-ed__block hl-ed__block--${b.kind}`}>
              <header className="hl-ed__bhead">
                <span className="hl-ed__bkind">{KIND_LABEL[b.kind]}</span>
                {b.kind === "rest" && (
                  <label className="hl-inline">
                    <Seconds value={b.seconds} min={1} onChange={(v) => setBlock(i, { ...b, seconds: Math.max(1, v) })} label="Rest length" />
                  </label>
                )}
                <span className="hl-ed__bbtns">
                  <Button size="sm" variant="ghost" icon="arrow-up" aria-label="Move block up" disabled={i === 0} onClick={() => moveBlock(i, -1)} />
                  <Button size="sm" variant="ghost" icon="arrow-down" aria-label="Move block down" disabled={i === draft.blocks.length - 1} onClick={() => moveBlock(i, 1)} />
                  <Button size="sm" variant="ghost" icon="copy" aria-label="Duplicate block" onClick={() => change({ blocks: [...draft.blocks.slice(0, i + 1), { ...structuredCloneSafe(b), id: newId() }, ...draft.blocks.slice(i + 1)] })} />
                  <Button size="sm" variant="ghost" icon="trash" aria-label="Remove block" onClick={() => change({ blocks: draft.blocks.filter((_, j) => j !== i) })} />
                </span>
              </header>
              {b.kind === "sets" && <SetsEditor b={b} set={(nb) => setBlock(i, nb)} byId={byId} pick={pick} />}
              {b.kind === "circuit" && <CircuitEditor b={b} set={(nb) => setBlock(i, nb)} byId={byId} pick={pick} />}
              {b.kind === "interval" && <IntervalEditor b={b} set={(nb) => setBlock(i, nb)} byId={byId} pick={pick} />}
            </li>
          ))}
        </ol>

        <div className="hl-ed__add">
          <span className="cx-label">Add a block</span>
          <div className="hl-ed__addbtns">
            <button type="button" onClick={() => add("sets")}>
              <Icon name="dumbbell" size={18} />
              <strong>Sets</strong>
              <span>Sets × reps of one exercise</span>
            </button>
            <button type="button" onClick={() => add("circuit")}>
              <Icon name="repeat" size={18} />
              <strong>Circuit</strong>
              <span>Exercises in turn, for rounds</span>
            </button>
            <button type="button" onClick={() => add("interval")}>
              <Icon name="timer" size={18} />
              <strong>Intervals</strong>
              <span>HIIT, Tabata, EMOM, AMRAP</span>
            </button>
            <button type="button" onClick={() => add("rest")}>
              <Icon name="clock" size={18} />
              <strong>Rest</strong>
              <span>A pause between blocks</span>
            </button>
          </div>
        </div>
      </div>
      {picker && (
        <ExercisePicker
          single={picker.single}
          title={picker.single ? "Choose an exercise" : "Add exercises"}
          onClose={() => setPicker(null)}
          onPick={(ids) => {
            picker.fn(ids);
            setPicker(null);
          }}
        />
      )}
    </PageFrame>
  );
}

const structuredCloneSafe = <V,>(v: V): V => JSON.parse(JSON.stringify(v)) as V;
