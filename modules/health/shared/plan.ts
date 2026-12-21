import type { Block, Target, Workout, WorkItem } from "./types";

/*
 * Workout mode runs a flat list of steps compiled from a workout's blocks.
 * Pure, so the player, the duration estimate and tests share one reading.
 *
 * - work   : do an exercise. Reps sets wait for "Done"; timed ones count down.
 * - rest   : counts down, then moves on by itself.
 * - amrap  : one timed window over a list of exercises; you log rounds after.
 */

export interface Step {
  key: string;
  type: "work" | "rest" | "amrap";
  block: number;
  /** "Set 2 of 4", "Round 1 of 3 · 2 of 5", "Rest", "Get ready". */
  label: string;
  exerciseId?: string;
  target?: Target;
  /** Counts down from this many seconds. Absent: waits for you (reps). */
  seconds?: number;
  /** Starts counting as soon as it's reached (rests, intervals). Otherwise a Start button. */
  auto: boolean;
  /** AMRAP: the exercises to go round. */
  items?: WorkItem[];
  /** Index of this work set within its exercise in this block (for "last time" lookups). */
  setIndex?: number;
}

/** Seconds a set of reps is assumed to take, for estimates. */
export const REP_SET_SECONDS = 45;
export const PREP_SECONDS = 10;

const work = (key: string, block: number, label: string, item: WorkItem | (Target & { exerciseId: string }), auto: boolean, setIndex: number, seconds?: number): Step => ({
  key,
  type: "work",
  block,
  label,
  exerciseId: item.exerciseId,
  target: { reps: item.reps, seconds: item.seconds, weight: item.weight },
  seconds: seconds ?? (item.seconds && !item.reps ? item.seconds : undefined),
  auto,
  setIndex,
});

const rest = (key: string, block: number, seconds: number, label = "Rest"): Step => ({ key, type: "rest", block, label, seconds, auto: true });

function blockSteps(b: Block, bi: number): Step[] {
  const out: Step[] = [];
  const k = (s: string) => `${bi}:${s}`;
  switch (b.kind) {
    case "sets":
      b.sets.forEach((t, si) => {
        out.push(work(k(`s${si}`), bi, `Set ${si + 1} of ${b.sets.length}`, { ...t, exerciseId: b.exerciseId }, false, si));
        if (b.restSec > 0) out.push(rest(k(`s${si}r`), bi, b.restSec));
      });
      break;
    case "circuit":
      for (let r = 0; r < b.rounds; r++)
        b.items.forEach((it, ii) => {
          const lastItem = ii === b.items.length - 1;
          out.push(work(k(`c${r}.${ii}`), bi, `Round ${r + 1} of ${b.rounds} · ${ii + 1} of ${b.items.length}`, it, false, r));
          const gap = lastItem ? b.restRoundSec : b.restItemSec;
          if (gap > 0) out.push(rest(k(`c${r}.${ii}r`), bi, gap, lastItem ? "Rest between rounds" : "Rest"));
        });
      break;
    case "interval": {
      if (!b.items.length) break;
      out.push(rest(k("prep"), bi, PREP_SECONDS, "Get ready"));
      if (b.style === "amrap") {
        out.push({ key: k("amrap"), type: "amrap", block: bi, label: `AMRAP · ${Math.round(b.workSec / 60)} min`, seconds: b.workSec, auto: true, items: b.items });
        break;
      }
      if (b.style === "emom") {
        for (let r = 0; r < b.rounds; r++) {
          const it = b.items[r % b.items.length];
          // Reps inside a fixed window: the clock runs regardless; rest is whatever's left.
          out.push(work(k(`e${r}`), bi, `Interval ${r + 1} of ${b.rounds}`, it, true, Math.floor(r / b.items.length), b.workSec));
        }
        break;
      }
      for (let r = 0; r < b.rounds; r++)
        b.items.forEach((it, ii) => {
          out.push(work(k(`h${r}.${ii}`), bi, `Round ${r + 1} of ${b.rounds}${b.items.length > 1 ? ` · ${ii + 1} of ${b.items.length}` : ""}`, it, true, r, b.workSec));
          if (b.restSec > 0) out.push(rest(k(`h${r}.${ii}r`), bi, b.restSec));
        });
      break;
    }
    case "rest":
      if (b.seconds > 0) out.push(rest(k("rest"), bi, b.seconds));
      break;
  }
  return out;
}

/** The whole workout as steps. A trailing rest is dropped: the workout ends on the last bit of work. */
export function compile(w: Pick<Workout, "blocks">): Step[] {
  const out = w.blocks.flatMap((b, i) => blockSteps(b, i));
  while (out.length && out[out.length - 1].type === "rest") out.pop();
  return out;
}

/** Rough length in seconds: timed steps as set, reps sets at REP_SET_SECONDS. */
export function estimateSeconds(w: Pick<Workout, "blocks">): number {
  return compile(w).reduce((t, s) => t + (s.seconds ?? REP_SET_SECONDS), 0);
}

/** Number of work sets in a workout. */
export function countSets(w: Pick<Workout, "blocks">): number {
  return compile(w).filter((s) => s.type !== "rest").length;
}
