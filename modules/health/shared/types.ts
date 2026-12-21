/*
 * Health: shared types and pure helpers (web + server). Weights are stored
 * in kilograms and converted for display; dates are floating local days
 * (YYYY-MM-DD) that the browser sends, because the server doesn't know the
 * person's time zone.
 */

/* ------------------------------------------------------------ exercises */

/** The pinned free-exercise-db commit our catalogue and photos come from. */
export const EXERCISE_DB_SHA = "a304abf2afcf2d2e89db658431f2a1ae52b5ebf1";
export const EXERCISE_IMG_BASE = `https://raw.githubusercontent.com/yuhonas/free-exercise-db/${EXERCISE_DB_SHA}/exercises`;
export const EXERCISE_CREDIT = "Exercise data and photos from free-exercise-db (public domain)";

export const MUSCLES = [
  "abdominals",
  "abductors",
  "adductors",
  "biceps",
  "calves",
  "chest",
  "forearms",
  "glutes",
  "hamstrings",
  "lats",
  "lower back",
  "middle back",
  "neck",
  "quadriceps",
  "shoulders",
  "traps",
  "triceps",
] as const;
export type Muscle = (typeof MUSCLES)[number];

/** Body regions for quick filtering: each covers a few muscles. */
export const REGIONS: { id: string; label: string; muscles: Muscle[] }[] = [
  { id: "chest", label: "Chest", muscles: ["chest"] },
  { id: "back", label: "Back", muscles: ["lats", "middle back", "lower back", "traps"] },
  { id: "shoulders", label: "Shoulders", muscles: ["shoulders", "neck"] },
  { id: "arms", label: "Arms", muscles: ["biceps", "triceps", "forearms"] },
  { id: "core", label: "Core", muscles: ["abdominals"] },
  { id: "legs", label: "Legs", muscles: ["quadriceps", "hamstrings", "glutes", "calves", "adductors", "abductors"] },
];

export const EQUIPMENT = ["body only", "dumbbell", "barbell", "kettlebells", "cable", "machine", "bands", "medicine ball", "exercise ball", "e-z curl bar", "foam roll", "other"] as const;
export const LEVELS = ["beginner", "intermediate", "expert"] as const;
export const CATEGORIES = ["strength", "cardio", "stretching", "plyometrics", "powerlifting", "olympic weightlifting", "strongman"] as const;

/** One exercise in the library, built in (free-exercise-db) or the person's own. */
export interface Exercise {
  id: string;
  name: string;
  force: string | null;
  level: string | null;
  mechanic: string | null;
  equipment: string | null;
  category: string | null;
  primary: string[];
  secondary: string[];
  /** Built-in photos (0 or 2, at `<id>/0.jpg` and `<id>/1.jpg`). */
  photos: number;
  /** A custom exercise's uploaded photo (`cortex-file:` ref). */
  photo?: string | null;
  custom?: boolean;
  /** Instructions; only in detail responses (the list leaves them out to stay small). */
  steps?: string[];
}

/** Ids of people's own exercises start with this, so they never meet a built-in id. */
export const CUSTOM_PREFIX = "c-";
export const isCustomId = (id: string) => id.startsWith(CUSTOM_PREFIX);

export const titleCase = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

/* -------------------------------------------------------------- workouts */

/** What one set (or one exercise in a circuit) asks for. Weight in kg. */
export interface Target {
  reps: number | null;
  seconds: number | null;
  weight: number | null;
}

export interface WorkItem extends Target {
  exerciseId: string;
}

/** Straight sets of one exercise: sets × reps (with weight) or timed holds. */
export interface SetsBlock {
  id: string;
  kind: "sets";
  exerciseId: string;
  sets: Target[];
  /** Rest after each set. */
  restSec: number;
  note?: string;
}

/** A circuit: every item in turn, for N rounds. */
export interface CircuitBlock {
  id: string;
  kind: "circuit";
  rounds: number;
  items: WorkItem[];
  restItemSec: number;
  restRoundSec: number;
  note?: string;
}

export type IntervalStyle = "hiit" | "tabata" | "emom" | "amrap";

/**
 * Timed work. hiit/tabata: `rounds` × every item (work `workSec`, rest
 * `restSec`). emom: `rounds` intervals of `workSec`, one item each in turn.
 * amrap: one window of `workSec` going round the items; you log rounds.
 */
export interface IntervalBlock {
  id: string;
  kind: "interval";
  style: IntervalStyle;
  items: WorkItem[];
  workSec: number;
  restSec: number;
  rounds: number;
  note?: string;
}

export interface RestBlock {
  id: string;
  kind: "rest";
  seconds: number;
  note?: string;
}

export type Block = SetsBlock | CircuitBlock | IntervalBlock | RestBlock;

export interface Workout {
  id: string;
  name: string;
  notes: string;
  blocks: Block[];
  /** Planned weekdays (0 = Sunday). */
  days: number[];
  favourite: boolean;
  lastDone: string | null;
  doneCount: number;
  createdAt: string;
  updatedAt: string;
}

export const INTERVAL_STYLES: { id: IntervalStyle; label: string; hint: string }[] = [
  { id: "hiit", label: "HIIT", hint: "Work and rest for each exercise, for a number of rounds" },
  { id: "tabata", label: "Tabata", hint: "20 s on, 10 s off, 8 rounds" },
  { id: "emom", label: "EMOM", hint: "Every minute on the minute: start the next exercise each interval" },
  { id: "amrap", label: "AMRAP", hint: "As many rounds as possible in the time" },
];

/** Exercise ids a workout uses, in order, without repeats. */
export function workoutExerciseIds(w: Pick<Workout, "blocks">): string[] {
  const out: string[] = [];
  const add = (id: string) => !out.includes(id) && out.push(id);
  for (const b of w.blocks) {
    if (b.kind === "sets") add(b.exerciseId);
    else if (b.kind === "circuit" || b.kind === "interval") b.items.forEach((i) => add(i.exerciseId));
  }
  return out;
}

/* -------------------------------------------------------------- sessions */

export interface LoggedSet {
  reps: number | null;
  seconds: number | null;
  weight: number | null;
}

export interface LoggedExercise {
  exerciseId: string;
  /** Name when logged, so history reads well if the exercise goes. */
  name: string;
  sets: LoggedSet[];
}

/** An AMRAP's result. */
export interface LoggedRounds {
  label: string;
  rounds: number;
  reps: number;
}

export const ACTIVITY_TYPES = ["Run", "Walk", "Cycle", "Swim", "Yoga", "Hike", "Sport", "Climb", "Row", "Other"] as const;

/** A finished workout, or an activity logged by hand ("Run, 30 min"). */
export interface Session {
  id: string;
  workoutId: string | null;
  name: string;
  /** Local day it happened. */
  date: string;
  startedAt: string | null;
  durationSec: number;
  /** "workout" from workout mode, or an activity type. */
  kind: string;
  exercises: LoggedExercise[];
  rounds: LoggedRounds[];
  /** Total kg lifted (reps × weight). */
  volume: number;
  sets: number;
  kcal: number | null;
  /** 1 (easy) … 5 (all out). */
  feel: number | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/** A session without its sets, for lists, heatmaps and charts. */
export type SessionSummary = Omit<Session, "exercises" | "rounds">;

export function sessionTotals(exercises: LoggedExercise[]): { volume: number; sets: number } {
  let volume = 0;
  let sets = 0;
  for (const e of exercises)
    for (const s of e.sets) {
      sets++;
      if (s.reps && s.weight) volume += s.reps * s.weight;
    }
  return { volume: Math.round(volume * 10) / 10, sets };
}

/** Epley's estimated one-rep max. */
export const e1rm = (weight: number, reps: number) => (reps <= 1 ? weight : weight * (1 + reps / 30));

export interface ExerciseBest {
  exerciseId: string;
  name: string;
  /** Heaviest weight lifted for at least one rep. */
  weight: number | null;
  weightDate: string | null;
  e1rm: number | null;
  e1rmDate: string | null;
  /** Most reps in one set. */
  reps: number | null;
  repsDate: string | null;
  /** Longest timed set. */
  seconds: number | null;
  sessions: number;
  lastDate: string | null;
}

/** Bests per exercise across sessions (oldest first gives the earliest date for a tie). */
export function exerciseBests(sessions: Pick<Session, "date" | "exercises">[]): Map<string, ExerciseBest> {
  const out = new Map<string, ExerciseBest>();
  const sorted = [...sessions].sort((a, b) => a.date.localeCompare(b.date));
  for (const s of sorted) {
    for (const e of s.exercises) {
      const b = out.get(e.exerciseId) ?? { exerciseId: e.exerciseId, name: e.name, weight: null, weightDate: null, e1rm: null, e1rmDate: null, reps: null, repsDate: null, seconds: null, sessions: 0, lastDate: null };
      b.name = e.name || b.name;
      b.sessions++;
      b.lastDate = s.date;
      for (const set of e.sets) {
        if (set.weight && set.reps) {
          if (b.weight === null || set.weight > b.weight) (b.weight = set.weight), (b.weightDate = s.date);
          const est = Math.round(e1rm(set.weight, set.reps) * 10) / 10;
          if (b.e1rm === null || est > b.e1rm) (b.e1rm = est), (b.e1rmDate = s.date);
        }
        if (set.reps && (b.reps === null || set.reps > b.reps)) (b.reps = set.reps), (b.repsDate = s.date);
        if (set.seconds && (b.seconds === null || set.seconds > b.seconds)) b.seconds = set.seconds;
      }
      out.set(e.exerciseId, b);
    }
  }
  return out;
}

export interface NewRecord {
  exerciseId: string;
  name: string;
  kind: "weight" | "e1rm" | "reps";
  value: number;
  previous: number | null;
}

/** What a new session beat, compared with everything before it. First-ever lifts don't count. */
export function newRecords(previous: Pick<Session, "date" | "exercises">[], session: Pick<Session, "date" | "exercises">): NewRecord[] {
  const before = exerciseBests(previous);
  const now = exerciseBests([session]);
  const out: NewRecord[] = [];
  for (const [id, b] of now) {
    const p = before.get(id);
    if (!p) continue;
    if (b.weight !== null && p.weight !== null && b.weight > p.weight) out.push({ exerciseId: id, name: b.name, kind: "weight", value: b.weight, previous: p.weight });
    else if (b.e1rm !== null && p.e1rm !== null && b.e1rm > p.e1rm) out.push({ exerciseId: id, name: b.name, kind: "e1rm", value: b.e1rm, previous: p.e1rm });
    else if (!b.weight && b.reps !== null && p.reps !== null && b.reps > p.reps && !p.weight) out.push({ exerciseId: id, name: b.name, kind: "reps", value: b.reps, previous: p.reps });
  }
  return out;
}

/* ------------------------------------------------------------- nutrition */

export const MEALS = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snacks" },
] as const;
export type MealId = (typeof MEALS)[number]["id"];

export interface Macros {
  kcal: number;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
}

/** One thing eaten: per-serving values × servings. */
export interface MealEntry extends Macros {
  id: string;
  date: string;
  meal: MealId;
  name: string;
  servings: number;
  foodId: string | null;
  createdAt: string;
}

export interface Food extends Macros {
  id: string;
  name: string;
  brand: string;
  /** What one serving is ("100 g", "1 slice"). */
  serving: string;
  uses: number;
  lastUsed: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A product from Open Food Facts, per 100 g (and per serving when known). */
export interface FoodHit {
  code: string;
  name: string;
  brand: string;
  per100: Macros;
  serving: string;
  servingGrams: number | null;
}

export function entryTotals(entries: Pick<MealEntry, "kcal" | "protein" | "carbs" | "fat" | "servings">[]): { kcal: number; protein: number; carbs: number; fat: number } {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const e of entries) {
    t.kcal += e.kcal * e.servings;
    t.protein += (e.protein ?? 0) * e.servings;
    t.carbs += (e.carbs ?? 0) * e.servings;
    t.fat += (e.fat ?? 0) * e.servings;
  }
  return { kcal: Math.round(t.kcal), protein: Math.round(t.protein), carbs: Math.round(t.carbs), fat: Math.round(t.fat) };
}

/* ------------------------------------------------------------ medication */

export interface Medication {
  id: string;
  name: string;
  dose: string;
  notes: string;
  /** Dose times, HH:MM. Empty with `asNeeded`. */
  times: string[];
  /** Weekdays (0 = Sunday); empty = every day. */
  days: number[];
  asNeeded: boolean;
  startDate: string | null;
  endDate: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DoseLog {
  id: string;
  medId: string;
  date: string;
  /** The scheduled time, or null for an as-needed dose. */
  time: string | null;
  status: "taken" | "skipped";
  at: string;
}

/** Is the medication scheduled on that day? */
export function scheduledOn(m: Pick<Medication, "days" | "asNeeded" | "startDate" | "endDate" | "active">, date: string): boolean {
  if (!m.active || m.asNeeded) return false;
  if (m.startDate && date < m.startDate) return false;
  if (m.endDate && date > m.endDate) return false;
  return !m.days.length || m.days.includes(weekday(date));
}

export function describeSchedule(m: Pick<Medication, "times" | "days" | "asNeeded">, clock: (t: string) => string = (t) => t): string {
  if (m.asNeeded) return "As needed";
  const when = m.times.length ? m.times.map(clock).join(", ") : "No times set";
  if (!m.days.length || m.days.length === 7) return `Every day · ${when}`;
  const names = [...m.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => WEEKDAYS_SHORT[d]);
  return `${names.join(", ")} · ${when}`;
}

/* ---------------------------------------------------------- appointments */

export interface Doctor {
  id: string;
  name: string;
  specialty: string;
  clinic: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface Appointment {
  id: string;
  doctorId: string | null;
  title: string;
  date: string;
  time: string | null;
  durationMin: number | null;
  location: string;
  notes: string;
  status: "scheduled" | "done" | "cancelled";
  createdAt: string;
  updatedAt: string;
}

/* --------------------------------------------------------------- records */

export const RECORD_KINDS = [
  { id: "condition", label: "Condition", plural: "Conditions" },
  { id: "allergy", label: "Allergy", plural: "Allergies" },
  { id: "vaccination", label: "Vaccination", plural: "Vaccinations" },
  { id: "procedure", label: "Procedure", plural: "Procedures" },
  { id: "test", label: "Test result", plural: "Test results" },
  { id: "note", label: "Note", plural: "Notes" },
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number]["id"];

export interface Attachment {
  /** `cortex-file:<id>` */
  ref: string;
  name: string;
  type: string;
  size: number;
}

export interface HealthRecord {
  id: string;
  kind: RecordKind;
  title: string;
  date: string | null;
  /** Conditions and allergies: still current, or resolved. */
  status: "active" | "resolved" | null;
  notes: string;
  files: Attachment[];
  createdAt: string;
  updatedAt: string;
}

/* ----------------------------------------------------------------- prefs */

export interface HealthPrefs {
  [key: string]: unknown;
  units: "kg" | "lb";
  /** 1 = Monday. */
  weekStart: 0 | 1;
  kcalTarget: number;
  proteinTarget: number | null;
  carbsTarget: number | null;
  fatTarget: number | null;
  /** Workout days a week the habit aims for. */
  weeklyTarget: number;
  restSec: number;
  sound: boolean;
  vibrate: boolean;
}

export const DEFAULT_PREFS: HealthPrefs = {
  units: "kg",
  weekStart: 1,
  kcalTarget: 2000,
  proteinTarget: null,
  carbsTarget: null,
  fatTarget: null,
  weeklyTarget: 3,
  restSec: 90,
  sound: true,
  vibrate: true,
};

/* ----------------------------------------------------------------- dates */

export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const WEEKDAYS_LETTER = ["S", "M", "T", "W", "T", "F", "S"];

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Noon on the day, so DST changes never move it to another date. */
export const parseDay = (s: string) => new Date(`${s}T12:00:00`);
export const addDays = (s: string, n: number) => {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  return dayKey(d);
};
export const weekday = (s: string) => parseDay(s).getDay();
/** The first day of the week holding `s`. */
export const weekStartOf = (s: string, start: number) => addDays(s, -((weekday(s) - start + 7) % 7));
export const daysBetween = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);

/* ----------------------------------------------------------------- units */

const LB = 2.2046226218;
export const toDisplayWeight = (kg: number, units: "kg" | "lb") => (units === "lb" ? kg * LB : kg);
export const fromDisplayWeight = (v: number, units: "kg" | "lb") => (units === "lb" ? v / LB : v);
/** 62.5 → "62.5", 60 → "60"; lb rounds to 0.5. */
export function formatWeight(kg: number | null | undefined, units: "kg" | "lb", withUnit = true): string {
  if (kg === null || kg === undefined) return "";
  const v = toDisplayWeight(kg, units);
  const r = units === "lb" ? Math.round(v * 2) / 2 : Math.round(v * 100) / 100;
  const s = Number.isInteger(r) ? String(r) : r.toFixed(units === "lb" ? 1 : r * 10 === Math.round(r * 10) ? 1 : 2);
  return withUnit ? `${s} ${units}` : s;
}

/** Big totals (volume): 12,340 kg, or 12.3 t past 100,000. */
export function formatVolume(kg: number, units: "kg" | "lb"): string {
  const v = Math.round(toDisplayWeight(kg, units));
  return `${v.toLocaleString()} ${units}`;
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h} h ${m ? `${m} min` : ""}`.trim();
  if (m) return `${m} min`;
  return `${s} s`;
}

/** 75 → "1:15". */
export function clockTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

export function targetText(t: Target, units: "kg" | "lb"): string {
  const parts: string[] = [];
  if (t.reps) parts.push(`${t.reps} reps`);
  if (t.seconds) parts.push(t.seconds >= 60 && t.seconds % 60 === 0 ? `${t.seconds / 60} min` : `${t.seconds} s`);
  if (t.weight) parts.push(formatWeight(t.weight, units));
  return parts.join(" · ");
}
