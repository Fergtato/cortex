import { z } from "zod";
import { ACTIVITY_TYPES, RECORD_KINDS } from "./types";

/*
 * Validation for everything the Health server stores. Shared so any future
 * API validates with exactly the same rules as the app's own routes.
 */

export const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
/** Built-in exercise ids are file-name-like ("3_4_Sit-Up"); custom ones are "c-<uuid>". */
export const EXERCISE_ID = z.string().min(1).max(100).regex(/^[\w-]+$/);
export const DAY = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
export const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const text = (max: number) => z.string().max(max);
const count = (max: number) => z.number().int().min(0).max(max);
const weekdays = z.array(z.number().int().min(0).max(6)).max(7).transform((d) => [...new Set(d)].sort());

const reps = z.number().int().min(0).max(10_000).nullable();
const seconds = z.number().int().min(0).max(24 * 3600).nullable();
/** kg */
const weight = z.number().min(0).max(2000).nullable();

export const target = z.object({ reps, seconds, weight });
export const workItem = target.extend({ exerciseId: EXERCISE_ID });

export const block = z.discriminatedUnion("kind", [
  z.object({ id: ID, kind: z.literal("sets"), exerciseId: EXERCISE_ID, sets: z.array(target).min(1).max(50), restSec: count(3600), note: text(500).optional() }),
  z.object({ id: ID, kind: z.literal("circuit"), rounds: z.number().int().min(1).max(100), items: z.array(workItem).min(1).max(40), restItemSec: count(3600), restRoundSec: count(3600), note: text(500).optional() }),
  z.object({
    id: ID,
    kind: z.literal("interval"),
    style: z.enum(["hiit", "tabata", "emom", "amrap"]),
    items: z.array(workItem).min(1).max(40),
    workSec: z.number().int().min(5).max(4 * 3600),
    restSec: count(3600),
    rounds: z.number().int().min(1).max(200),
    note: text(500).optional(),
  }),
  z.object({ id: ID, kind: z.literal("rest"), seconds: z.number().int().min(1).max(3600), note: text(500).optional() }),
]);

const workoutFields = {
  name: text(200).min(1),
  notes: text(5000),
  blocks: z.array(block).max(100),
  days: weekdays,
  favourite: z.boolean(),
};
export const workoutCreate = z.object({ id: ID.optional(), ...workoutFields }).partial().required({ name: true });
export const workoutPatch = z.object(workoutFields).partial();

export const loggedSet = z.object({ reps, seconds, weight });
export const loggedExercise = z.object({ exerciseId: EXERCISE_ID, name: text(200), sets: z.array(loggedSet).max(200) });
export const loggedRounds = z.object({ label: text(200), rounds: count(10_000), reps: count(10_000) });

const sessionFields = {
  workoutId: ID.nullable(),
  name: text(200).min(1),
  date: DAY,
  startedAt: z.string().max(40).nullable(),
  durationSec: count(48 * 3600),
  kind: z.union([z.literal("workout"), z.enum(ACTIVITY_TYPES)]),
  exercises: z.array(loggedExercise).max(200),
  rounds: z.array(loggedRounds).max(50),
  kcal: count(20_000).nullable(),
  feel: z.number().int().min(1).max(5).nullable(),
  notes: text(5000),
};
export const sessionCreate = z.object({ id: ID.optional(), ...sessionFields }).partial().required({ name: true, date: true });
export const sessionPatch = z.object(sessionFields).partial();

const exerciseFields = {
  name: text(120).min(1),
  primary: z.array(text(40)).max(10),
  secondary: z.array(text(40)).max(10),
  equipment: text(40).nullable(),
  level: text(40).nullable(),
  category: text(40).nullable(),
  force: text(40).nullable(),
  mechanic: text(40).nullable(),
  steps: z.array(text(2000)).max(40),
  photo: z.string().max(200).regex(/^cortex-file:[\w-]+$/).nullable(),
};
export const exerciseCreate = z.object(exerciseFields).partial().required({ name: true });
export const exercisePatch = z.object(exerciseFields).partial();

const macro = z.number().min(0).max(10_000).nullable();
const kcal = z.number().min(0).max(50_000);

const mealFields = {
  date: DAY,
  meal: z.enum(["breakfast", "lunch", "dinner", "snack"]),
  name: text(200).min(1),
  kcal,
  protein: macro,
  carbs: macro,
  fat: macro,
  servings: z.number().min(0.01).max(100),
  foodId: ID.nullable(),
};
export const mealCreate = z.object({ id: ID.optional(), ...mealFields }).partial().required({ date: true, meal: true, name: true, kcal: true });
export const mealPatch = z.object(mealFields).partial();

const foodFields = { name: text(200).min(1), brand: text(200), serving: text(60), kcal, protein: macro, carbs: macro, fat: macro };
export const foodCreate = z.object({ id: ID.optional(), ...foodFields }).partial().required({ name: true, kcal: true });
export const foodPatch = z.object(foodFields).partial();

const medFields = {
  name: text(200).min(1),
  dose: text(100),
  notes: text(5000),
  times: z.array(TIME).max(12).transform((t) => [...new Set(t)].sort()),
  days: weekdays,
  asNeeded: z.boolean(),
  startDate: DAY.nullable(),
  endDate: DAY.nullable(),
  active: z.boolean(),
};
export const medCreate = z.object({ id: ID.optional(), ...medFields }).partial().required({ name: true });
export const medPatch = z.object(medFields).partial();

/** Mark a dose: status null clears it. As-needed doses (time null) always add a new entry. */
export const doseMark = z.object({ date: DAY, time: TIME.nullable(), status: z.enum(["taken", "skipped"]).nullable() });

const doctorFields = { name: text(200).min(1), specialty: text(200), clinic: text(200), phone: text(60), email: text(200), address: text(500), notes: text(5000) };
export const doctorCreate = z.object({ id: ID.optional(), ...doctorFields }).partial().required({ name: true });
export const doctorPatch = z.object(doctorFields).partial();

const apptFields = {
  doctorId: ID.nullable(),
  title: text(200).min(1),
  date: DAY,
  time: TIME.nullable(),
  durationMin: z.number().int().min(1).max(24 * 60).nullable(),
  location: text(500),
  notes: text(10_000),
  status: z.enum(["scheduled", "done", "cancelled"]),
};
export const apptCreate = z.object({ id: ID.optional(), ...apptFields }).partial().required({ title: true, date: true });
export const apptPatch = z.object(apptFields).partial();

export const attachment = z.object({ ref: z.string().max(200).regex(/^cortex-file:[\w-]+$/), name: text(255), type: text(120), size: z.number().int().min(0).max(1e10) });
const recordFields = {
  kind: z.enum(RECORD_KINDS.map((k) => k.id) as [string, ...string[]]),
  title: text(300).min(1),
  date: DAY.nullable(),
  status: z.enum(["active", "resolved"]).nullable(),
  notes: text(20_000),
  files: z.array(attachment).max(50),
};
export const recordCreate = z.object({ id: ID.optional(), ...recordFields }).partial().required({ kind: true, title: true });
export const recordPatch = z.object(recordFields).partial();
