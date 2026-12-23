import type { Kysely } from "kysely";
import type { z } from "zod";
import { forUser, newId, rowsWhere, textMatch, trash, type AgendaItem, type AgendaRange, type SearchHit } from "@cortex/core/server";
import * as S from "../shared/schema";
import { compile, estimateSeconds } from "../shared/plan";
import {
  addDays,
  CUSTOM_PREFIX,
  describeSchedule,
  exerciseBests,
  isCustomId,
  newRecords,
  RECORD_KINDS,
  scheduledOn,
  sessionTotals,
  weekday,
  weekStartOf,
  workoutExerciseIds,
  type Appointment,
  type Doctor,
  type DoseLog,
  type Exercise,
  type ExerciseBest,
  type Food,
  type HealthRecord,
  type MealEntry,
  type Medication,
  type NewRecord,
  type Session,
  type SessionSummary,
  type Workout,
} from "../shared/types";
import { builtIn, builtInName, searchBuiltIn } from "./catalogue";

/*
 * Every read and write of Health data goes through here; routes only parse
 * requests and call these. Each table is described once (`Coll`): its
 * columns, how they map to the entity's fields, and the zod schemas that
 * guard writes. Generic list/get/create/update/remove then work for all of
 * them, and the special rules (sessions update their workout, foods count
 * uses, doses toggle) sit on top.
 */

export class HealthError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

export const T = {
  workouts: "health_workouts",
  sessions: "health_sessions",
  exercises: "health_exercises",
  meals: "health_meals",
  foods: "health_foods",
  meds: "health_meds",
  doses: "health_doses",
  doctors: "health_doctors",
  appointments: "health_appointments",
  records: "health_records",
} as const;

const now = () => new Date().toISOString();
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const parse = <V>(s: unknown, fallback: V): V => {
  if (typeof s !== "string" || !s) return fallback;
  try {
    return JSON.parse(s) as V;
  } catch {
    return fallback;
  }
};

/** text: "" when empty; ntext: null when empty; json: arrays. */
type ColType = "text" | "ntext" | "num" | "bool" | "json";
type Fields = Record<string, [column: string, type: ColType]>;

interface Coll<E> {
  table: string;
  kind: string;
  title: (e: E) => string;
  fields: Fields;
  create: z.ZodType<Record<string, unknown>>;
  patch: z.ZodType<Record<string, unknown>>;
  /** Values for fields a create leaves out. */
  defaults: () => Record<string, unknown>;
  order: [string, "asc" | "desc"][];
}

function fromRow<E>(c: Coll<E>, r: Record<string, unknown>): E {
  const e: Record<string, unknown> = { id: r.id, createdAt: r.created_at, updatedAt: r.updated_at };
  for (const [key, [col, type]] of Object.entries(c.fields)) {
    const v = r[col];
    e[key] = type === "num" ? num(v) : type === "bool" ? !!Number(v) : type === "json" ? parse(v, []) : type === "ntext" ? (v ?? null) : (v ?? "");
  }
  return e as E;
}

function toRow(c: Coll<unknown>, values: Record<string, unknown>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(values)) {
    const f = c.fields[key];
    if (!f || v === undefined) continue;
    const [col, type] = f;
    row[col] = type === "bool" ? (v ? 1 : 0) : type === "json" ? JSON.stringify(v ?? null) : v;
  }
  return row;
}

function check<O>(schema: z.ZodType<O>, body: unknown): O {
  const r = schema.safeParse(body);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new HealthError(i ? `${i.path.join(".") || "body"}: ${i.message}` : "Invalid request");
  }
  return r.data;
}

/* --------------------------------------------------------- collections */

const workouts: Coll<Workout> = {
  table: T.workouts,
  kind: "workout",
  title: (e) => e.name || "Workout",
  fields: { name: ["name", "text"], notes: ["notes", "text"], blocks: ["blocks", "json"], days: ["days", "json"], favourite: ["favourite", "bool"], lastDone: ["last_done", "ntext"], doneCount: ["done_count", "num"] },
  create: S.workoutCreate,
  patch: S.workoutPatch,
  defaults: () => ({ notes: "", blocks: [], days: [], favourite: false, lastDone: null, doneCount: 0 }),
  order: [["name", "asc"]],
};

const sessions: Coll<Session> = {
  table: T.sessions,
  kind: "workout log",
  title: (e) => `${e.name} (${e.date})`,
  fields: {
    workoutId: ["workout_id", "ntext"],
    name: ["name", "text"],
    date: ["date", "text"],
    startedAt: ["started_at", "ntext"],
    durationSec: ["duration_sec", "num"],
    kind: ["kind", "text"],
    exercises: ["exercises", "json"],
    rounds: ["rounds", "json"],
    volume: ["volume", "num"],
    sets: ["sets", "num"],
    kcal: ["kcal", "num"],
    feel: ["feel", "num"],
    notes: ["notes", "text"],
  },
  create: S.sessionCreate,
  patch: S.sessionPatch,
  defaults: () => ({ workoutId: null, startedAt: null, durationSec: 0, kind: "workout", exercises: [], rounds: [], kcal: null, feel: null, notes: "" }),
  order: [
    ["date", "desc"],
    ["created_at", "desc"],
  ],
};

const exercises: Coll<Exercise & { createdAt: string; updatedAt: string }> = {
  table: T.exercises,
  kind: "exercise",
  title: (e) => e.name || "Exercise",
  fields: {
    name: ["name", "text"],
    primary: ["primary_muscles", "json"],
    secondary: ["secondary_muscles", "json"],
    equipment: ["equipment", "ntext"],
    level: ["level", "ntext"],
    category: ["category", "ntext"],
    force: ["force", "ntext"],
    mechanic: ["mechanic", "ntext"],
    steps: ["steps", "json"],
    photo: ["photo", "ntext"],
  },
  create: S.exerciseCreate,
  patch: S.exercisePatch,
  defaults: () => ({ primary: [], secondary: [], equipment: null, level: null, category: null, force: null, mechanic: null, steps: [], photo: null }),
  order: [["name", "asc"]],
};

const meals: Coll<MealEntry> = {
  table: T.meals,
  kind: "meal",
  title: (e) => e.name || "Food",
  fields: { date: ["date", "text"], meal: ["meal", "text"], name: ["name", "text"], kcal: ["kcal", "num"], protein: ["protein", "num"], carbs: ["carbs", "num"], fat: ["fat", "num"], servings: ["servings", "num"], foodId: ["food_id", "ntext"] },
  create: S.mealCreate,
  patch: S.mealPatch,
  defaults: () => ({ protein: null, carbs: null, fat: null, servings: 1, foodId: null }),
  order: [
    ["date", "asc"],
    ["created_at", "asc"],
  ],
};

const foods: Coll<Food> = {
  table: T.foods,
  kind: "food",
  title: (e) => e.name || "Food",
  fields: { name: ["name", "text"], brand: ["brand", "text"], serving: ["serving", "text"], kcal: ["kcal", "num"], protein: ["protein", "num"], carbs: ["carbs", "num"], fat: ["fat", "num"], uses: ["uses", "num"], lastUsed: ["last_used", "ntext"] },
  create: S.foodCreate,
  patch: S.foodPatch,
  defaults: () => ({ brand: "", serving: "", protein: null, carbs: null, fat: null, uses: 0, lastUsed: null }),
  order: [["name", "asc"]],
};

const meds: Coll<Medication> = {
  table: T.meds,
  kind: "medication",
  title: (e) => e.name || "Medication",
  fields: { name: ["name", "text"], dose: ["dose", "text"], notes: ["notes", "text"], times: ["times", "json"], days: ["days", "json"], asNeeded: ["as_needed", "bool"], startDate: ["start_date", "ntext"], endDate: ["end_date", "ntext"], active: ["active", "bool"] },
  create: S.medCreate,
  patch: S.medPatch,
  defaults: () => ({ dose: "", notes: "", times: ["08:00"], days: [], asNeeded: false, startDate: null, endDate: null, active: true }),
  order: [["name", "asc"]],
};

const doctors: Coll<Doctor> = {
  table: T.doctors,
  kind: "doctor",
  title: (e) => e.name || "Doctor",
  fields: { name: ["name", "text"], specialty: ["specialty", "text"], clinic: ["clinic", "text"], phone: ["phone", "text"], email: ["email", "text"], address: ["address", "text"], notes: ["notes", "text"] },
  create: S.doctorCreate,
  patch: S.doctorPatch,
  defaults: () => ({ specialty: "", clinic: "", phone: "", email: "", address: "", notes: "" }),
  order: [["name", "asc"]],
};

const appointments: Coll<Appointment> = {
  table: T.appointments,
  kind: "appointment",
  title: (e) => e.title || "Appointment",
  fields: { doctorId: ["doctor_id", "ntext"], title: ["title", "text"], date: ["date", "text"], time: ["time", "ntext"], durationMin: ["duration_min", "num"], location: ["location", "text"], notes: ["notes", "text"], status: ["status", "text"] },
  create: S.apptCreate,
  patch: S.apptPatch,
  defaults: () => ({ doctorId: null, time: null, durationMin: null, location: "", notes: "", status: "scheduled" }),
  order: [
    ["date", "asc"],
    ["time", "asc"],
  ],
};

const records: Coll<HealthRecord> = {
  table: T.records,
  kind: "record",
  title: (e) => e.title || "Record",
  fields: { kind: ["kind", "text"], title: ["title", "text"], date: ["date", "ntext"], status: ["status", "ntext"], notes: ["notes", "text"], files: ["files", "json"] },
  create: S.recordCreate,
  patch: S.recordPatch,
  defaults: () => ({ date: null, status: null, notes: "", files: [] }),
  order: [
    ["date", "desc"],
    ["created_at", "desc"],
  ],
};

export const COLLECTIONS = { workouts, sessions, exercises, meals, foods, meds, doctors, appointments, records } as const;
export type CollName = keyof typeof COLLECTIONS;

/* ------------------------------------------------------------- generic */

type Where = [string, ">=" | "<=" | "=", unknown][];

async function list<E>(db: Kysely<any>, uid: string, c: Coll<E>, where: Where = [], limit?: number): Promise<E[]> {
  let q = forUser(db, uid).selectFrom(c.table).selectAll();
  for (const [col, op, v] of where) q = q.where(col as any, op, v);
  for (const [col, dir] of c.order) q = q.orderBy(col as any, dir);
  if (limit) q = q.limit(limit);
  return ((await q.execute()) as Record<string, unknown>[]).map((r) => fromRow(c, r));
}

async function get<E>(db: Kysely<any>, uid: string, c: Coll<E>, id: string): Promise<E> {
  const r = await forUser(db, uid).selectFrom(c.table).selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new HealthError(`That ${c.kind} doesn't exist.`, 404);
  return fromRow(c, r as Record<string, unknown>);
}

async function insert<E>(db: Kysely<any>, uid: string, c: Coll<E>, values: Record<string, unknown>, id = newId()): Promise<E> {
  const t = now();
  const exists = await forUser(db, uid).selectFrom(c.table).select("id").where("id", "=", id).executeTakeFirst();
  if (exists) throw new HealthError(`That ${c.kind} already exists.`);
  await forUser(db, uid)
    .insertInto(c.table, { id, created_at: t, updated_at: t, ...toRow(c as Coll<unknown>, { ...c.defaults(), ...values }) })
    .execute();
  return get(db, uid, c, id);
}

async function update<E>(db: Kysely<any>, uid: string, c: Coll<E>, id: string, values: Record<string, unknown>, touch = true): Promise<E> {
  await get(db, uid, c, id);
  const row = toRow(c as Coll<unknown>, values);
  if (touch) row.updated_at = now();
  if (Object.keys(row).length) await forUser(db, uid).updateTable(c.table).set(row).where("id", "=", id).execute();
  return get(db, uid, c, id);
}

/** Deletes (to the trash) an entity plus any child rows given. */
async function remove<E>(db: Kysely<any>, uid: string, c: Coll<E>, id: string, children: { table: string; col: string }[] = []): Promise<void> {
  const rows = await rowsWhere(db, uid, c.table, "id", [id]);
  if (!rows.length) throw new HealthError(`That ${c.kind} doesn't exist.`, 404);
  const all: Record<string, Record<string, unknown>[]> = { [c.table]: rows };
  for (const ch of children) all[ch.table] = await rowsWhere(db, uid, ch.table, ch.col, [id]);
  trash({ module: "health", kind: c.kind, title: c.title(fromRow(c, rows[0])), rows: all });
  for (const ch of children) await forUser(db, uid).deleteFrom(ch.table).where(ch.col as any, "=", id).execute();
  await forUser(db, uid).deleteFrom(c.table).where("id", "=", id).execute();
}

/** Plain CRUD for collections without special rules, used by the routes. */
export function crud(db: Kysely<any>, uid: string, name: "meals" | "foods" | "doctors" | "appointments" | "records") {
  const c = COLLECTIONS[name] as Coll<unknown>;
  return {
    list: (where?: Where) => list(db, uid, c, where),
    get: (id: string) => get(db, uid, c, id),
    create: (body: unknown) => {
      const { id, ...v } = check(c.create, body);
      return insert(db, uid, c, v, typeof id === "string" ? id : undefined);
    },
    update: (id: string, body: unknown) => update(db, uid, c, id, check(c.patch, body)),
    remove: (id: string) => remove(db, uid, c, id),
  };
}

/* ------------------------------------------------------------ exercises */

export async function customExercises(db: Kysely<any>, uid: string): Promise<Exercise[]> {
  return (await list(db, uid, exercises)).map((e) => ({ ...e, custom: true, photos: 0 }));
}

/** One exercise with its instructions, built in or custom. */
export async function exerciseDetail(db: Kysely<any>, uid: string, id: string): Promise<Exercise> {
  if (isCustomId(id)) return { ...(await get(db, uid, exercises, id)), custom: true, photos: 0 };
  const e = builtIn(id);
  if (!e) throw new HealthError("That exercise doesn't exist.", 404);
  return e;
}

export async function createExercise(db: Kysely<any>, uid: string, body: unknown): Promise<Exercise> {
  const v = check(S.exerciseCreate, body);
  return { ...(await insert(db, uid, exercises, v, CUSTOM_PREFIX + newId())), custom: true, photos: 0 };
}

export async function updateExercise(db: Kysely<any>, uid: string, id: string, body: unknown): Promise<Exercise> {
  if (!isCustomId(id)) throw new HealthError("Built-in exercises can't be changed.");
  return { ...(await update(db, uid, exercises, id, check(S.exercisePatch, body))), custom: true, photos: 0 };
}

export async function removeExercise(db: Kysely<any>, uid: string, id: string): Promise<void> {
  if (!isCustomId(id)) throw new HealthError("Built-in exercises can't be deleted.");
  await remove(db, uid, exercises, id);
}

/** Names for exercise ids (custom ones from the table). */
async function exerciseNames(db: Kysely<any>, uid: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const custom = ids.filter(isCustomId);
  for (const id of ids) if (!isCustomId(id)) out.set(id, builtInName(id) ?? "Unknown exercise");
  if (custom.length) for (const r of (await forUser(db, uid).selectFrom(T.exercises).select(["id", "name"]).where("id", "in", custom).execute()) as any[]) out.set(r.id, r.name);
  return out;
}

export interface ExerciseHistory {
  best: ExerciseBest | null;
  sessions: { id: string; date: string; name: string; sets: Session["exercises"][number]["sets"] }[];
}

/** Every logged set of one exercise, newest first, and its bests. */
export async function exerciseHistory(db: Kysely<any>, uid: string, id: string): Promise<ExerciseHistory> {
  const rows = (await forUser(db, uid).selectFrom(T.sessions).select(["id", "date", "name", "exercises"]).where(textMatch("exercises", `"exerciseId":"${id}"`)).orderBy("date", "desc").execute()) as any[];
  const list = rows.map((r) => ({ id: r.id as string, date: r.date as string, name: r.name as string, exercises: parse<Session["exercises"]>(r.exercises, []) }));
  const best = exerciseBests(list.map((s) => ({ date: s.date, exercises: s.exercises.filter((e) => e.exerciseId === id) }))).get(id) ?? null;
  return { best, sessions: list.map((s) => ({ id: s.id, date: s.date, name: s.name, sets: s.exercises.filter((e) => e.exerciseId === id).flatMap((e) => e.sets) })) };
}

/** The sets you did last time for each exercise in a workout (workout mode prefills from these). */
export async function lastSets(db: Kysely<any>, uid: string, ids: string[]): Promise<Record<string, Session["exercises"][number]["sets"]>> {
  const out: Record<string, Session["exercises"][number]["sets"]> = {};
  if (!ids.length) return out;
  const rows = (await forUser(db, uid).selectFrom(T.sessions).select(["exercises"]).orderBy("date", "desc").orderBy("created_at", "desc").limit(60).execute()) as any[];
  for (const r of rows) {
    for (const e of parse<Session["exercises"]>(r.exercises, [])) if (ids.includes(e.exerciseId) && !out[e.exerciseId] && e.sets.length) out[e.exerciseId] = e.sets;
    if (ids.every((id) => out[id])) break;
  }
  return out;
}

/* ------------------------------------------------------------- workouts */

export const listWorkouts = (db: Kysely<any>, uid: string) => list(db, uid, workouts);
export const getWorkout = (db: Kysely<any>, uid: string, id: string) => get(db, uid, workouts, id);

export async function createWorkout(db: Kysely<any>, uid: string, body: unknown): Promise<Workout> {
  const { id, ...v } = check(S.workoutCreate, body);
  return insert(db, uid, workouts, v, id);
}

export const updateWorkout = (db: Kysely<any>, uid: string, id: string, body: unknown) => update(db, uid, workouts, id, check(S.workoutPatch, body));
export const removeWorkout = (db: Kysely<any>, uid: string, id: string) => remove(db, uid, workouts, id);

export async function duplicateWorkout(db: Kysely<any>, uid: string, id: string): Promise<Workout> {
  const w = await get(db, uid, workouts, id);
  return insert(db, uid, workouts, { name: `${w.name} copy`, notes: w.notes, blocks: w.blocks, days: [], favourite: false });
}

/* ------------------------------------------------------------- sessions */

const SUMMARY_COLS = ["id", "workout_id", "name", "date", "started_at", "duration_sec", "kind", "volume", "sets", "kcal", "feel", "notes", "created_at", "updated_at"];

export async function listSessions(db: Kysely<any>, uid: string, opts: { from?: string; to?: string; workoutId?: string; limit?: number }): Promise<SessionSummary[]> {
  let q = forUser(db, uid).selectFrom(T.sessions).select(SUMMARY_COLS as any);
  if (opts.from) q = q.where("date", ">=", opts.from);
  if (opts.to) q = q.where("date", "<=", opts.to);
  if (opts.workoutId) q = q.where("workout_id", "=", opts.workoutId);
  q = q.orderBy("date", "desc").orderBy("created_at", "desc");
  if (opts.limit) q = q.limit(opts.limit);
  return ((await q.execute()) as Record<string, unknown>[]).map((r) => {
    const { exercises: _e, rounds: _r, ...s } = fromRow(sessions, r);
    return s;
  });
}

export const getSession = (db: Kysely<any>, uid: string, id: string) => get(db, uid, sessions, id);

/** Keeps a workout's "last done" and count in step with its sessions. */
async function refreshWorkoutStats(db: Kysely<any>, uid: string, workoutId: string | null) {
  if (!workoutId) return;
  const r = (await forUser(db, uid).selectFrom(T.sessions).select((eb) => [eb.fn.countAll().as("n"), eb.fn.max("date").as("last")]).where("workout_id", "=", workoutId).executeTakeFirst()) as any;
  await forUser(db, uid)
    .updateTable(T.workouts)
    .set({ done_count: Number(r?.n ?? 0), last_done: r?.last ?? null })
    .where("id", "=", workoutId)
    .execute();
}

/** Logs a finished workout or activity. Returns it with the records it set. */
export async function createSession(db: Kysely<any>, uid: string, body: unknown): Promise<{ session: Session; records: NewRecord[] }> {
  const { id, ...v } = check(S.sessionCreate, body);
  const names = await exerciseNames(db, uid, (v.exercises ?? []).map((e) => e.exerciseId));
  const exs = (v.exercises ?? []).map((e) => ({ ...e, name: e.name || names.get(e.exerciseId) || "Exercise", sets: e.sets.filter((s) => s.reps || s.seconds) })).filter((e) => e.sets.length);
  const totals = sessionTotals(exs);
  // Records compare against sessions before this one that used the same exercises.
  const previous = exs.length
    ? ((await forUser(db, uid).selectFrom(T.sessions).select(["date", "exercises"]).where("date", "<=", v.date).execute()) as any[]).map((r) => ({ date: r.date as string, exercises: parse<Session["exercises"]>(r.exercises, []) }))
    : [];
  const session = await insert(db, uid, sessions, { ...v, exercises: exs, ...totals }, id);
  if (session.workoutId) {
    const exists = await forUser(db, uid).selectFrom(T.workouts).select("id").where("id", "=", session.workoutId).executeTakeFirst();
    if (exists) await refreshWorkoutStats(db, uid, session.workoutId);
  }
  return { session, records: newRecords(previous, session) };
}

export async function updateSession(db: Kysely<any>, uid: string, id: string, body: unknown): Promise<Session> {
  const v = check(S.sessionPatch, body);
  const extra = v.exercises ? sessionTotals(v.exercises) : {};
  const before = await get(db, uid, sessions, id);
  const s = await update(db, uid, sessions, id, { ...v, ...extra });
  await refreshWorkoutStats(db, uid, before.workoutId);
  if (s.workoutId !== before.workoutId) await refreshWorkoutStats(db, uid, s.workoutId);
  return s;
}

export async function removeSession(db: Kysely<any>, uid: string, id: string): Promise<void> {
  const s = await get(db, uid, sessions, id);
  await remove(db, uid, sessions, id);
  await refreshWorkoutStats(db, uid, s.workoutId);
}

/** Weekly totals, day counts and records, for the progress page. */
export async function progress(db: Kysely<any>, uid: string, today: string, weekStart: number) {
  const from = addDays(weekStartOf(today, weekStart), -7 * 51);
  const rows = (await forUser(db, uid).selectFrom(T.sessions).select(["date", "duration_sec", "volume", "exercises"]).where("date", ">=", addDays(from, -366)).orderBy("date").execute()) as any[];
  const weeks: { start: string; sessions: number; minutes: number; volume: number }[] = [];
  for (let i = 0; i < 52; i++) weeks.push({ start: addDays(from, i * 7), sessions: 0, minutes: 0, volume: 0 });
  const all: Pick<Session, "date" | "exercises">[] = [];
  for (const r of rows) {
    all.push({ date: r.date, exercises: parse(r.exercises, []) });
    if (r.date < from) continue;
    const w = weeks[Math.floor((Date.parse(`${r.date}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / (7 * 86_400_000))];
    if (!w) continue;
    w.sessions++;
    w.minutes += Math.round(Number(r.duration_sec ?? 0) / 60);
    w.volume += Number(r.volume ?? 0);
  }
  // Older sessions still count for bests: read everything for those.
  const older = (await forUser(db, uid).selectFrom(T.sessions).select(["date", "exercises"]).where("date", "<", addDays(from, -366)).execute()) as any[];
  for (const r of older) all.push({ date: r.date, exercises: parse(r.exercises, []) });
  const bests = [...exerciseBests(all).values()].sort((a, b) => (b.lastDate ?? "").localeCompare(a.lastDate ?? "") || b.sessions - a.sessions);
  return { weeks: weeks.map((w) => ({ ...w, volume: Math.round(w.volume) })), bests: bests.slice(0, 40) };
}

/* ------------------------------------------------------------------ food */

/** Logs food; a saved food gets its use counted. */
export async function createMeal(db: Kysely<any>, uid: string, body: unknown): Promise<MealEntry> {
  const { id, ...v } = check(S.mealCreate, body);
  const entry = await insert(db, uid, meals, v, id);
  if (entry.foodId) {
    const f = await forUser(db, uid).selectFrom(T.foods).select(["uses"]).where("id", "=", entry.foodId).executeTakeFirst();
    if (f) await forUser(db, uid).updateTable(T.foods).set({ uses: Number((f as any).uses ?? 0) + 1, last_used: now() }).where("id", "=", entry.foodId).execute();
  }
  return entry;
}

/** Daily totals between two days (inclusive), for the week chart. */
export async function mealTotals(db: Kysely<any>, uid: string, from: string, to: string): Promise<{ date: string; kcal: number; protein: number; carbs: number; fat: number }[]> {
  const rows = (await forUser(db, uid).selectFrom(T.meals).select(["date", "kcal", "protein", "carbs", "fat", "servings"]).where("date", ">=", from).where("date", "<=", to).execute()) as any[];
  const by = new Map<string, { kcal: number; protein: number; carbs: number; fat: number }>();
  for (const r of rows) {
    const t = by.get(r.date) ?? { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    const k = Number(r.servings ?? 1);
    t.kcal += Number(r.kcal ?? 0) * k;
    t.protein += Number(r.protein ?? 0) * k;
    t.carbs += Number(r.carbs ?? 0) * k;
    t.fat += Number(r.fat ?? 0) * k;
    by.set(r.date, t);
  }
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const t = by.get(d) ?? { kcal: 0, protein: 0, carbs: 0, fat: 0 };
    out.push({ date: d, kcal: Math.round(t.kcal), protein: Math.round(t.protein), carbs: Math.round(t.carbs), fat: Math.round(t.fat) });
  }
  return out;
}

/** Things you've logged lately that aren't saved foods, newest first, one per name. */
export async function recentFoods(db: Kysely<any>, uid: string): Promise<Pick<MealEntry, "name" | "kcal" | "protein" | "carbs" | "fat" | "foodId">[]> {
  const rows = await list(db, uid, meals, [], 0);
  const seen = new Set<string>();
  const out: Pick<MealEntry, "name" | "kcal" | "protein" | "carbs" | "fat" | "foodId">[] = [];
  for (const r of rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const k = r.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: r.name, kcal: r.kcal, protein: r.protein, carbs: r.carbs, fat: r.fat, foodId: r.foodId });
    if (out.length >= 30) break;
  }
  return out;
}

/* ------------------------------------------------------------ medication */

export const listMeds = (db: Kysely<any>, uid: string) => list(db, uid, meds);

export async function createMed(db: Kysely<any>, uid: string, body: unknown): Promise<Medication> {
  const { id, ...v } = check(S.medCreate, body);
  return insert(db, uid, meds, v, id);
}
export const updateMed = (db: Kysely<any>, uid: string, id: string, body: unknown) => update(db, uid, meds, id, check(S.medPatch, body));
export const removeMed = (db: Kysely<any>, uid: string, id: string) => remove(db, uid, meds, id, [{ table: T.doses, col: "med_id" }]);

const toDose = (r: any): DoseLog => ({ id: r.id, medId: r.med_id, date: r.date, time: r.time ?? null, status: r.status, at: r.at });

export async function listDoses(db: Kysely<any>, uid: string, from: string, to: string): Promise<DoseLog[]> {
  return ((await forUser(db, uid).selectFrom(T.doses).selectAll().where("date", ">=", from).where("date", "<=", to).orderBy("date").orderBy("at").execute()) as any[]).map(toDose);
}

/**
 * Marks a scheduled dose taken or skipped (or clears it with status null).
 * An as-needed dose (time null) is a new entry each time.
 */
export async function markDose(db: Kysely<any>, uid: string, medId: string, body: unknown): Promise<{ med: Medication; dose: DoseLog | null; changed: boolean }> {
  const v = check(S.doseMark, body);
  const med = await get(db, uid, meds, medId);
  const u = forUser(db, uid);
  const existing = v.time !== null ? ((await u.selectFrom(T.doses).selectAll().where("med_id", "=", medId).where("date", "=", v.date).where("time", "=", v.time).executeTakeFirst()) as any) : null;
  if (v.status === null) {
    if (existing) await u.deleteFrom(T.doses).where("id", "=", existing.id).execute();
    return { med, dose: null, changed: !!existing };
  }
  if (existing) {
    if (existing.status === v.status) return { med, dose: toDose(existing), changed: false };
    await u.updateTable(T.doses).set({ status: v.status, at: now() }).where("id", "=", existing.id).execute();
    return { med, dose: toDose({ ...existing, status: v.status }), changed: true };
  }
  const id = newId();
  const row = { id, med_id: medId, date: v.date, time: v.time, status: v.status, at: now() };
  await u.insertInto(T.doses, row).execute();
  return { med, dose: toDose(row), changed: true };
}

export async function removeDose(db: Kysely<any>, uid: string, id: string): Promise<void> {
  const rows = await rowsWhere(db, uid, T.doses, "id", [id]);
  if (!rows.length) throw new HealthError("That dose isn't logged.", 404);
  await forUser(db, uid).deleteFrom(T.doses).where("id", "=", id).execute();
}

/* --------------------------------------------------------------- records */

export async function removeDoctor(db: Kysely<any>, uid: string, id: string) {
  // Appointments keep the id: restoring the doctor from the trash links them again.
  await remove(db, uid, doctors, id);
}

/* ---------------------------------------------------------------- agenda */

/** Planned workouts, medication doses and appointments, for Calendar. */
export async function agenda(db: Kysely<any>, uid: string, range: AgendaRange): Promise<AgendaItem[]> {
  const u = forUser(db, uid);
  const out: AgendaItem[] = [];
  const [ws, ms, appts, doses, done] = await Promise.all([
    list(db, uid, workouts),
    list(db, uid, meds, [["active", "=", 1]]),
    list(db, uid, appointments, [
      ["date", ">=", range.from],
      ["date", "<=", range.to],
    ]),
    listDoses(db, uid, range.from, range.to),
    u.selectFrom(T.sessions).select(["workout_id", "date"]).where("date", ">=", range.from).where("date", "<=", range.to).execute() as Promise<any[]>,
  ]);
  const doctorIds = [...new Set(appts.map((a) => a.doctorId).filter(Boolean))] as string[];
  const docs = new Map(doctorIds.length ? ((await u.selectFrom(T.doctors).select(["id", "name"]).where("id", "in", doctorIds).execute()) as any[]).map((d) => [d.id, d.name as string]) : []);
  const doneKey = new Set(done.map((d) => `${d.workout_id}|${d.date}`));
  const doseKey = new Map(doses.map((d) => [`${d.medId}|${d.date}|${d.time}`, d.status]));
  const planned = ws.filter((w) => w.days.length);
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) {
    const wd = weekday(d);
    for (const w of planned)
      if (w.days.includes(wd)) {
        // Past plans you didn't do aren't worth a reminder.
        const isDone = doneKey.has(`${w.id}|${d}`);
        if (!isDone && d < range.today) continue;
        out.push({ source: "health", id: `w:${w.id}:${d}`, title: w.name, date: d, meta: `Workout · ${Math.round(estimateSeconds(w) / 60)} min`, done: isDone, href: `/health/w/${w.id}` });
      }
    for (const m of ms) {
      if (!scheduledOn(m, d)) continue;
      for (const t of m.times) {
        const st = doseKey.get(`${m.id}|${d}|${t}`);
        // Past doses show only when logged: misses live on the Medication page, not as clutter here.
        if (!st && d < range.today) continue;
        out.push({
          source: "health",
          id: `d:${m.id}:${d}:${t}`,
          title: m.dose ? `${m.name} ${m.dose}` : m.name,
          date: d,
          time: t,
          meta: st === "skipped" ? "Medication · skipped" : "Medication",
          done: !!st,
          href: "/health/meds",
          complete: `/health/meds/${m.id}/doses/${d}/${t.replace(":", "")}`,
        });
      }
    }
  }
  for (const a of appts) {
    if (a.status === "cancelled") continue;
    out.push({
      source: "health",
      id: `a:${a.id}`,
      title: a.title,
      date: a.date,
      time: a.time,
      meta: [a.doctorId ? docs.get(a.doctorId) : "", a.location].filter(Boolean).join(" · ") || "Appointment",
      done: a.status === "done",
      href: `/health/appointments?open=${a.id}`,
      move: `/health/appointments/${a.id}/move`,
    });
  }
  return out;
}

/* ---------------------------------------------------------------- search */

export async function search(db: Kysely<any>, uid: string, q: string, limit: number): Promise<SearchHit[]> {
  const u = forUser(db, uid);
  const [ws, ex, rs, ms, ds] = await Promise.all([
    u.selectFrom(T.workouts).select(["id", "name", "blocks"]).where(textMatch("name", q)).limit(limit).execute() as Promise<any[]>,
    u.selectFrom(T.exercises).select(["id", "name"]).where(textMatch("name", q)).limit(limit).execute() as Promise<any[]>,
    u.selectFrom(T.records).select(["id", "title", "kind", "notes"]).where((eb) => eb.or([textMatch("title", q), textMatch("notes", q)])).limit(limit).execute() as Promise<any[]>,
    u.selectFrom(T.meds).select(["id", "name", "dose", "times", "days", "as_needed"]).where(textMatch("name", q)).limit(limit).execute() as Promise<any[]>,
    u.selectFrom(T.doctors).select(["id", "name", "specialty", "clinic"]).where((eb) => eb.or([textMatch("name", q), textMatch("clinic", q), textMatch("specialty", q)])).limit(limit).execute() as Promise<any[]>,
  ]);
  const lower = q.toLowerCase();
  const kindLabel = (k: string) => RECORD_KINDS.find((x) => x.id === k)?.label ?? "Record";
  const hits: SearchHit[] = [
    ...ws.map((w) => ({ source: "health", id: `w:${w.id}`, title: w.name, snippet: `Workout · ${workoutExerciseIds({ blocks: parse(w.blocks, []) }).length} exercises`, href: `/health/w/${w.id}`, icon: "dumbbell", score: 3 })),
    ...ms.map((m) => ({ source: "health", id: `m:${m.id}`, title: m.dose ? `${m.name} ${m.dose}` : m.name, snippet: describeSchedule({ times: parse(m.times, []), days: parse(m.days, []), asNeeded: !!Number(m.as_needed) }), href: "/health/meds", icon: "pill", score: 2 })),
    ...ds.map((d) => ({ source: "health", id: `doc:${d.id}`, title: d.name, snippet: [d.specialty, d.clinic].filter(Boolean).join(" · ") || "Doctor", href: "/health/appointments", icon: "stethoscope", score: 2 })),
    ...rs.map((r) => ({ source: "health", id: `r:${r.id}`, title: r.title, snippet: kindLabel(r.kind), href: `/health/records?open=${r.id}`, icon: "note", score: String(r.title).toLowerCase().includes(lower) ? 2 : 1 })),
    ...ex.map((e) => ({ source: "health", id: `e:${e.id}`, title: e.name, snippet: "Your exercise", href: `/health/exercises/${e.id}`, icon: "dumbbell", score: 1 })),
    ...searchBuiltIn(q, limit).map((e) => ({ source: "health", id: `e:${e.id}`, title: e.name, snippet: `Exercise · ${e.primary.join(", ")}`, href: `/health/exercises/${e.id}`, icon: "dumbbell", score: e.name.toLowerCase().startsWith(lower) ? 1 : 0 })),
  ];
  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
}

/* ---------------------------------------------------------------- backup */

const BACKUP_TABLES: Record<string, string> = { ...Object.fromEntries(Object.entries(COLLECTIONS).map(([k, c]) => [k, c.table])), doses: T.doses };

export async function exportAll(db: Kysely<any>, uid: string): Promise<Record<string, Record<string, unknown>[]>> {
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const [key, table] of Object.entries(BACKUP_TABLES)) out[key] = ((await forUser(db, uid).selectFrom(table).selectAll().execute()) as Record<string, unknown>[]).map(({ user_id: _u, ...r }) => r);
  return out;
}

const COLUMN = /^[a-z_]+$/;

/** Restores a backup. Rows keep their ids; in merge mode a row with the same id is replaced. */
export async function importAll(db: Kysely<any>, uid: string, mode: "merge" | "replace", data: Record<string, unknown>): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  await db.transaction().execute(async (trx) => {
    const u = forUser(trx, uid);
    for (const [key, table] of Object.entries(BACKUP_TABLES)) {
      const rows = Array.isArray(data[key]) ? (data[key] as unknown[]) : [];
      if (mode === "replace") await u.deleteFrom(table).execute();
      let n = 0;
      for (const r of rows) {
        if (!r || typeof r !== "object") continue;
        const { user_id: _u, ...values } = r as Record<string, unknown>;
        if (typeof values.id !== "string" || !/^[\w-]{1,100}$/.test(values.id) || !Object.keys(values).every((k) => COLUMN.test(k))) continue;
        await u.deleteFrom(table).where("id", "=", values.id).execute();
        await u.insertInto(table, values).execute();
        n++;
      }
      counts[key] = n;
    }
  });
  return counts;
}

/** Re-exported for routes that only need the step list (workout mode prefetch). */
export { compile };
