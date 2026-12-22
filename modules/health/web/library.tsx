import { useEffect, useMemo, useRef, useState } from "react";
import { newId, PageFrame, pickImage, StoredImg, useDialog, useRouter } from "@cortex/core";
import { Badge, Button, Icon, Input } from "@cortex/ui";
import { CATEGORIES, EQUIPMENT, EXERCISE_CREDIT, LEVELS, MUSCLES, REGIONS, formatWeight, titleCase, type Exercise, type Workout } from "../shared/types";
import { Chip, dayLabel, Empty, ExerciseThumb, Field, Figures, Modal, PhotoFade, SectionHead, Select } from "./components";
import { BASE, today, useExercise, useExercises, usePrefs, useWorkouts, useWrite } from "./data";
import { matchExercise } from "./picker";

/*
 * The exercise library: free-exercise-db's ~900 exercises plus your own,
 * filtered by words, body region, muscle, equipment, level and category
 * (all in the address so filters survive going back). Grids render in
 * pages as you scroll; photos load lazily from the pinned GitHub commit.
 */

const PAGE = 48;
const opts = (list: readonly string[], any: string) => [{ value: "", label: any }, ...list.map((x) => ({ value: x, label: titleCase(x) }))];

export function LibraryPage() {
  const { search, navigate } = useRouter();
  const p = new URLSearchParams(search);
  const { all, isPending, isError } = useExercises();
  const [q, setQ] = useState(p.get("q") ?? "");
  const [shown, setShown] = useState(PAGE);
  const [creating, setCreating] = useState(false);
  const region = p.get("region") ?? "";
  const muscle = p.get("muscle") ?? "";
  const equipment = p.get("equipment") ?? "";
  const level = p.get("level") ?? "";
  const category = p.get("category") ?? "";
  const mine = p.get("mine") === "1";

  const setParam = (k: string, v: string | null) => {
    const n = new URLSearchParams(search);
    if (v) n.set(k, v);
    else n.delete(k);
    navigate(`${BASE}/exercises${n.size ? `?${n}` : ""}`, { replace: true });
  };
  useEffect(() => {
    const t = setTimeout(() => {
      const n = new URLSearchParams(search);
      q.trim() ? n.set("q", q.trim()) : n.delete("q");
      if (n.toString() !== new URLSearchParams(search).toString()) navigate(`${BASE}/exercises${n.size ? `?${n}` : ""}`, { replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setShown(PAGE), [search]);

  const results = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((e) => {
      if (mine && !e.custom) return false;
      if (muscle && !e.primary.includes(muscle) && !e.secondary.includes(muscle)) return false;
      if (level && e.level !== level) return false;
      if (category && e.category !== category) return false;
      return matchExercise(e, words, region, equipment);
    });
  }, [all, q, region, muscle, equipment, level, category, mine]);

  // Load the next page when the sentinel scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => es.some((x) => x.isIntersecting) && setShown((s) => s + PAGE), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [results.length]);

  const filtered = !!(q || region || muscle || equipment || level || category || mine);
  return (
    <PageFrame
      crumbs={["Health", "Exercises"]}
      actions={
        <Button size="sm" variant="primary" icon="plus" onClick={() => setCreating(true)}>
          New exercise
        </Button>
      }
    >
      <div className="hl-root">
        <section className="hl-filters">
          <div className="hl-filters__row">
            <Input icon="search" placeholder="Search exercises" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exercises" className="hl-filters__search" />
            <Select label="Muscle" value={muscle} onChange={(v) => setParam("muscle", v || null)} options={opts(MUSCLES, "Any muscle")} />
            <Select label="Equipment" value={equipment} onChange={(v) => setParam("equipment", v || null)} options={opts(EQUIPMENT, "Any equipment")} />
            <Select label="Level" value={level} onChange={(v) => setParam("level", v || null)} options={opts(LEVELS, "Any level")} />
            <Select label="Category" value={category} onChange={(v) => setParam("category", v || null)} options={opts(CATEGORIES, "Any category")} />
          </div>
          <div className="hl-chips">
            <Chip on={!region && !mine} onClick={() => navigate(`${BASE}/exercises${q ? `?q=${encodeURIComponent(q)}` : ""}`, { replace: true })}>
              All
            </Chip>
            {REGIONS.map((r) => (
              <Chip key={r.id} on={region === r.id} onClick={() => setParam("region", region === r.id ? null : r.id)}>
                {r.label}
              </Chip>
            ))}
            <span className="hl-chips__gap" />
            <Chip on={mine} onClick={() => setParam("mine", mine ? null : "1")}>
              Yours
            </Chip>
          </div>
        </section>
        <p className="hl-count">
          {isPending ? "Loading the library…" : `${results.length.toLocaleString()} ${results.length === 1 ? "exercise" : "exercises"}`}
          {filtered && (
            <button type="button" className="hl-link" onClick={() => (setQ(""), navigate(`${BASE}/exercises`, { replace: true }))}>
              Clear filters
            </button>
          )}
        </p>
        {isError && <p className="hl-error">The library couldn't be loaded. Check your connection and reload.</p>}
        {!isPending && !results.length ? (
          mine && !filtered ? null : <p className="hl-muted">Nothing matches. Try fewer filters, or make your own exercise.</p>
        ) : (
          <div className="hl-exgrid">
            {results.slice(0, shown).map((e) => (
              <ExerciseCard key={e.id} e={e} />
            ))}
          </div>
        )}
        {mine && !results.length && !isPending && (
          <Empty icon="dumbbell" title="No exercises of your own" action={<Button icon="plus" onClick={() => setCreating(true)}>New exercise</Button>}>
            Add anything the library is missing, with your own photo.
          </Empty>
        )}
        <div ref={sentinel} className="hl-sentinel" />
        {shown < results.length && (
          <div className="hl-more">
            <Button variant="ghost" onClick={() => setShown((s) => s + PAGE * 2)}>
              Show more
            </Button>
          </div>
        )}
        <p className="hl-credit">{EXERCISE_CREDIT}</p>
      </div>
      {creating && <NewExerciseDialog onClose={() => setCreating(false)} onSaved={(e) => (setCreating(false), navigate(`${BASE}/exercises/${e.id}`))} />}
    </PageFrame>
  );
}

function ExerciseCard({ e }: { e: Exercise }) {
  const { navigate } = useRouter();
  return (
    <button type="button" className="hl-excard" onClick={() => navigate(`${BASE}/exercises/${e.id}`)}>
      <ExerciseThumb exercise={e} size="fill" className="hl-excard__photo" />
      <span className="hl-excard__body">
        <span className="hl-excard__name">{e.name}</span>
        <span className="hl-excard__meta">
          {[e.primary[0] ? titleCase(e.primary[0]) : "", e.equipment ? titleCase(e.equipment) : ""].filter(Boolean).join(" · ")}
        </span>
      </span>
      {e.custom && <span className="hl-excard__mine">Yours</span>}
    </button>
  );
}

export function ExercisePage({ id }: { id: string }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const q = useExercise(id);
  const workouts = useWorkouts();
  const write = useWrite();
  const { prefs } = usePrefs();
  const [editing, setEditing] = useState(false);
  const t = today();
  const e = q.data?.exercise;
  const h = q.data?.history;
  if (!e)
    return (
      <PageFrame crumbs={["Health", { label: "Exercises", to: `${BASE}/exercises` }, q.isPending ? "…" : "Not found"]}>
        {!q.isPending && <p className="hl-muted">This exercise doesn't exist.</p>}
      </PageFrame>
    );
  const addToWorkout = async () => {
    const list = workouts.data ?? [];
    const choice = await dialog.choose(`Add ${e.name} to…`, [...list.map((w) => ({ value: w.id, label: w.name })), { value: "#new", label: "A new workout" }]);
    if (!choice) return;
    const block = { id: newId(), kind: "sets" as const, exerciseId: e.id, sets: [1, 2, 3].map(() => ({ reps: 10, seconds: null, weight: null })), restSec: prefs.restSec };
    if (choice === "#new") {
      const w = await write.run<Workout>("POST", "/workouts", { name: e.name, blocks: [block], days: [], notes: "", favourite: false }, ["workouts"]);
      return navigate(`${BASE}/w/${w.id}/edit`);
    }
    const w = list.find((x) => x.id === choice);
    if (!w) return;
    await write.run("PATCH", `/workouts/${w.id}`, { blocks: [...w.blocks, block] }, ["workouts", "play"]);
    navigate(`${BASE}/w/${w.id}`);
  };
  const remove = async () => {
    if (!(await dialog.confirm(`Delete “${e.name}”? Workouts using it will show it as unknown.`, { confirmLabel: "Delete", danger: true }))) return;
    await write.run("DELETE", `/exercises/${e.id}`, undefined, ["exercises"]);
    navigate(`${BASE}/exercises`, { replace: true });
  };
  const best = h?.best;
  const u = prefs.units;
  return (
    <PageFrame
      crumbs={["Health", { label: "Exercises", to: `${BASE}/exercises` }, e.name]}
      actions={
        <>
          {e.custom && (
            <>
              <Button size="sm" variant="ghost" icon="trash" aria-label="Delete" title="Delete" onClick={remove} />
              <Button size="sm" variant="ghost" icon="pencil" onClick={() => setEditing(true)}>
                Edit
              </Button>
            </>
          )}
          <Button size="sm" variant="primary" icon="plus" onClick={addToWorkout}>
            Add to workout
          </Button>
        </>
      }
    >
      <div className="hl-root hl-exdetail">
        <div className="hl-exdetail__media">{e.custom ? e.photo ? <StoredImg src={e.photo} alt={e.name} className="hl-exdetail__own" /> : <PhotoFade exercise={e} /> : <PhotoFade exercise={e} />}</div>
        <div className="hl-exdetail__info">
          <div className="hl-tags">
            {e.level && <Badge>{titleCase(e.level)}</Badge>}
            {e.category && <Badge>{titleCase(e.category)}</Badge>}
            {e.custom && <Badge tone="accent">Yours</Badge>}
          </div>
          <h1 className="hl-exdetail__name">{e.name}</h1>
          <Figures
            items={[
              { label: "Equipment", value: e.equipment ? titleCase(e.equipment) : "—" },
              { label: "Force", value: e.force ? titleCase(e.force) : "—" },
              { label: "Mechanic", value: e.mechanic ? titleCase(e.mechanic) : "—" },
            ]}
          />
          <div className="hl-muscles">
            <div>
              <span className="cx-label">Primary</span>
              <div className="hl-tags">
                {e.primary.length ? e.primary.map((m) => <button key={m} type="button" className="hl-tag hl-tag--strong" onClick={() => navigate(`${BASE}/exercises?muscle=${encodeURIComponent(m)}`)}>{titleCase(m)}</button>) : <span className="hl-muted">—</span>}
              </div>
            </div>
            {e.secondary.length > 0 && (
              <div>
                <span className="cx-label">Secondary</span>
                <div className="hl-tags">
                  {e.secondary.map((m) => (
                    <button key={m} type="button" className="hl-tag" onClick={() => navigate(`${BASE}/exercises?muscle=${encodeURIComponent(m)}`)}>
                      {titleCase(m)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          {e.steps && e.steps.length > 0 && (
            <section>
              <SectionHead title="How to" />
              <ol className="hl-steps">
                {e.steps.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            </section>
          )}
        </div>
        <section className="hl-exdetail__history">
          <SectionHead title="Your history" meta={h?.sessions.length ? `${h.sessions.length} ${h.sessions.length === 1 ? "session" : "sessions"}` : undefined} />
          {best ? (
            <>
              <div className="hl-bests">
                <div>
                  <span className="cx-label">Heaviest</span>
                  <strong>{best.weight !== null ? formatWeight(best.weight, u) : "—"}</strong>
                  {best.weightDate && <span className="hl-muted">{dayLabel(best.weightDate, t, { weekday: false })}</span>}
                </div>
                <div>
                  <span className="cx-label">Est. 1 rep max</span>
                  <strong>{best.e1rm !== null ? formatWeight(best.e1rm, u) : "—"}</strong>
                  {best.e1rmDate && <span className="hl-muted">{dayLabel(best.e1rmDate, t, { weekday: false })}</span>}
                </div>
                <div>
                  <span className="cx-label">Most reps</span>
                  <strong>{best.reps ?? "—"}</strong>
                  {best.repsDate && <span className="hl-muted">{dayLabel(best.repsDate, t, { weekday: false })}</span>}
                </div>
                {best.seconds !== null && (
                  <div>
                    <span className="cx-label">Longest hold</span>
                    <strong>{best.seconds} s</strong>
                  </div>
                )}
              </div>
              <ul className="hl-exlog">
                {h!.sessions.slice(0, 20).map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => navigate(`${BASE}/history/${s.id}`)}>
                      <span className="hl-exlog__date">{dayLabel(s.date, t)}</span>
                      <span className="hl-exlog__sets">
                        {s.sets.map((x, i) => (
                          <span key={i} className="hl-setpill">
                            {x.reps ? `${x.reps}` : x.seconds ? `${x.seconds}s` : "—"}
                            {x.weight ? ` × ${formatWeight(x.weight, u, false)}` : ""}
                          </span>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="hl-muted hl-small">You haven't logged this yet. Add it to a workout and your sets and records will show here.</p>
          )}
        </section>
        {!e.custom && <p className="hl-credit">{EXERCISE_CREDIT}</p>}
      </div>
      {editing && <NewExerciseDialog exercise={e} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
    </PageFrame>
  );
}

/** Make (or edit) your own exercise, with an optional photo. */
export function NewExerciseDialog({ exercise, onClose, onSaved }: { exercise?: Exercise; onClose: () => void; onSaved: (e: Exercise) => void }) {
  const write = useWrite();
  const [name, setName] = useState(exercise?.name ?? "");
  const [primary, setPrimary] = useState(exercise?.primary[0] ?? "");
  const [equipment, setEquipment] = useState(exercise?.equipment ?? "body only");
  const [category, setCategory] = useState(exercise?.category ?? "strength");
  const [level, setLevel] = useState(exercise?.level ?? "beginner");
  const [steps, setSteps] = useState((exercise?.steps ?? []).join("\n"));
  const [photo, setPhoto] = useState<string | null>(exercise?.photo ?? null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!name.trim()) return setError("Give it a name.");
    const body = { name: name.trim(), primary: primary ? [primary] : [], equipment: equipment || null, category: category || null, level: level || null, steps: steps.split("\n").map((s) => s.trim()).filter(Boolean), photo };
    try {
      const e = exercise ? await write.run<Exercise>("PATCH", `/exercises/${exercise.id}`, body, ["exercises"]) : await write.run<Exercise>("POST", "/exercises", body, ["exercises"]);
      onSaved(e);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save.");
    }
  };
  return (
    <Modal
      title={exercise ? "Edit exercise" : "New exercise"}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={write.busy || uploading} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="hl-form"
        onSubmit={(ev) => {
          ev.preventDefault();
          void save();
        }}
      >
        <div className="hl-form__photo">
          <button
            type="button"
            className="hl-photo-pick"
            onClick={async () => {
              setUploading(true);
              const ref = await pickImage({ maxDim: 1200 });
              setUploading(false);
              if (ref) setPhoto(ref);
            }}
          >
            {photo ? <StoredImg src={photo} alt="" /> : <Icon name="image" size={22} />}
            <span>{uploading ? "Uploading…" : photo ? "Change photo" : "Add photo"}</span>
          </button>
          {photo && (
            <button type="button" className="hl-link hl-small" onClick={() => setPhoto(null)}>
              Remove photo
            </button>
          )}
        </div>
        <Input label="Name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        <div className="hl-form__grid">
          <Field label="Main muscle">
            <Select label="Main muscle" value={primary} onChange={setPrimary} options={opts(MUSCLES, "None")} />
          </Field>
          <Field label="Equipment">
            <Select label="Equipment" value={equipment} onChange={setEquipment} options={opts(EQUIPMENT, "None")} />
          </Field>
          <Field label="Category">
            <Select label="Category" value={category} onChange={setCategory} options={opts(CATEGORIES, "None")} />
          </Field>
          <Field label="Level">
            <Select label="Level" value={level} onChange={setLevel} options={opts(LEVELS, "None")} />
          </Field>
        </div>
        <Field label="How to" hint="One step per line">
          <textarea className="hl-in hl-ta" rows={4} value={steps} onChange={(e) => setSteps(e.target.value)} />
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
