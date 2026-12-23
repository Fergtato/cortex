import { useMemo, useState } from "react";
import { Button, Icon, Input } from "@cortex/ui";
import { EQUIPMENT, REGIONS, titleCase, type Exercise } from "../shared/types";
import { Chip, ExerciseThumb, Modal, Select } from "./components";
import { useExercises } from "./data";
import { NewExerciseDialog } from "./library";

/* Choose exercises from the library (search, body region, equipment). */

export function matchExercise(e: Exercise, words: string[], region: string, equipment: string): boolean {
  if (region) {
    const r = REGIONS.find((x) => x.id === region);
    if (r && !e.primary.some((m) => (r.muscles as string[]).includes(m))) return false;
  }
  if (equipment && e.equipment !== equipment) return false;
  if (!words.length) return true;
  const hay = `${e.name} ${e.primary.join(" ")} ${e.equipment ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

export function ExercisePicker({ title = "Add exercises", single, onPick, onClose }: { title?: string; single?: boolean; onPick: (ids: string[]) => void; onClose: () => void }) {
  const { all, isPending } = useExercises();
  const [q, setQ] = useState("");
  const [region, setRegion] = useState("");
  const [equipment, setEquipment] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const results = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = all.filter((e) => matchExercise(e, words, region, equipment));
    // Names starting with the words first, your own exercises before built-ins.
    if (words.length) list.sort((a, b) => Number(!a.name.toLowerCase().startsWith(words[0])) - Number(!b.name.toLowerCase().startsWith(words[0])));
    return list.slice(0, 120);
  }, [all, q, region, equipment]);
  const toggle = (id: string) => {
    if (single) return onPick([id]);
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      wide
      className="hl-picker"
      actions={
        <>
          <Button variant="ghost" icon="plus" onClick={() => setCreating(true)} className="hl-picker__new">
            New exercise
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          {!single && (
            <Button variant="primary" disabled={!picked.length} onClick={() => onPick(picked)}>
              {picked.length ? `Add ${picked.length}` : "Add"}
            </Button>
          )}
        </>
      }
    >
      <div className="hl-picker__filters">
        <Input autoFocus icon="search" placeholder="Search 900 exercises" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search exercises" />
        <Select label="Equipment" value={equipment} onChange={setEquipment} options={[{ value: "", label: "Any equipment" }, ...EQUIPMENT.map((x) => ({ value: x, label: titleCase(x) }))]} />
      </div>
      <div className="hl-chips">
        <Chip on={!region} onClick={() => setRegion("")}>
          All
        </Chip>
        {REGIONS.map((r) => (
          <Chip key={r.id} on={region === r.id} onClick={() => setRegion(region === r.id ? "" : r.id)}>
            {r.label}
          </Chip>
        ))}
      </div>
      <ul className="hl-picker__list" aria-busy={isPending}>
        {results.map((e) => {
          const n = picked.indexOf(e.id);
          return (
            <li key={e.id}>
              <button type="button" className={`hl-picker__row${n >= 0 ? " is-on" : ""}`} aria-pressed={single ? undefined : n >= 0} onClick={() => toggle(e.id)}>
                <ExerciseThumb exercise={e} size="sm" />
                <span className="hl-picker__name">
                  <strong>{e.name}</strong>
                  <span className="hl-muted">
                    {[e.primary.map(titleCase).join(", "), e.equipment ? titleCase(e.equipment) : "", e.custom ? "Yours" : ""].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {!single && <span className="hl-picker__tick">{n >= 0 ? n + 1 : <Icon name="plus" size={14} />}</span>}
              </button>
            </li>
          );
        })}
        {!isPending && !results.length && <li className="hl-muted hl-picker__none">Nothing matches. Try other words, or make your own exercise.</li>}
      </ul>
      {creating && (
        <NewExerciseDialog
          onClose={() => setCreating(false)}
          onSaved={(e) => {
            setCreating(false);
            if (single) onPick([e.id]);
            else setPicked((p) => [...p, e.id]);
          }}
        />
      )}
    </Modal>
  );
}
