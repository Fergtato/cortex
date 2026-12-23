import { z } from "zod";
import { ApiError, defineOp, flag, newId, page, paged, rowsWhere, type ApiCall, type ApiOperation } from "@cortex/core/server";
import * as S from "../shared/schema";
import { MUSCLES, RECORD_KINDS, type Exercise } from "../shared/types";
import { T } from "./service";

/*
 * Health for API tokens, through the module's own routes (validation, Trash
 * and Flows events live there): workouts and their log, food, medication,
 * doctors and appointments, medical records, progress and the exercise
 * library. Weights are kilograms; dates are YYYY-MM-DD in the person's zone.
 * Food search reads the operator's Open Food Facts address under the owner's
 * own network rules (ctx.savedConnection).
 */

const DAY = S.DAY;
const ID = S.ID;
const MAX_DAYS = 93;

const span = (from: string, to: string) => {
  if (from > to) throw new ApiError("invalid", "from is after to");
  if ((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000 > MAX_DAYS) throw new ApiError("invalid", `At most ${MAX_DAYS} days at a time`);
};
const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
const strip = <O extends Record<string, unknown>>(o: O) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<O>;

/** Workout blocks with optional ids (filled in), so agents needn't invent them. */
const blockIn = z.discriminatedUnion(
  "kind",
  (S.block as unknown as { options: z.ZodObject<any>[] }).options.map((o) => o.extend({ id: ID.optional() })) as unknown as [z.ZodObject<any>, z.ZodObject<any>],
);
const withIds = (blocks?: Record<string, unknown>[]) => blocks?.map((b) => ({ ...b, id: (b.id as string | undefined) ?? newId() }));
const workoutIn = { name: z.string().trim().min(1).max(200), notes: z.string().max(5000), blocks: z.array(blockIn).max(100), days: z.array(z.number().int().min(0).max(6)).max(7), favourite: z.boolean() };
const BLOCK_HELP =
  "blocks: { kind: 'sets', exerciseId, sets: [{ reps, seconds, weight }], restSec } | { kind: 'circuit', rounds, items: [{ exerciseId, reps, seconds, weight }], restItemSec, restRoundSec } | { kind: 'interval', style: hiit|tabata|emom|amrap, items, workSec, restSec, rounds } | { kind: 'rest', seconds }. Weights in kg, null when unused. exerciseId comes from list_exercises. days: weekdays 0 (Sunday) to 6.";

/* ------------------------------------------------------- simple resources */

interface Resource {
  /** Route segment and operation noun: "doctors" → list_doctors, create_doctor… */
  path: string;
  one: string;
  label: string;
  title: (x: any) => string;
  create: z.ZodObject<any>;
  patch: z.ZodObject<any>;
  createHelp?: string;
  /** Changing one of these fields keeps the earlier version. */
  content?: string[];
  table?: string;
  url: (x: any) => string;
}

function crudOps(r: Resource, opts: { list?: boolean } = {}): ApiOperation[] {
  const listKey = r.path;
  const get = async (call: ApiCall, id: string) => {
    const all = (await call.module<Record<string, any[]>>("GET", `/${r.path}`))[listKey] ?? [];
    const x = all.find((e) => e.id === id);
    if (!x) throw new ApiError("not_found", `That ${r.label} doesn't exist`);
    return x;
  };
  const out = (x: any) => ({ ...x, url: r.url(x) });
  const ops: ApiOperation[] = [];
  if (opts.list !== false)
    ops.push(
      defineOp({
        id: `health.list_${r.path}`,
        app: "health",
        access: "read",
        method: "GET",
        path: `/health/${r.path}`,
        title: `List ${r.path}`,
        description: `Your ${r.path}.`,
        input: page,
        async run(i, call) {
          return paged(((await call.module<Record<string, any[]>>("GET", `/${r.path}`))[listKey] ?? []).map(out), i);
        },
      }),
    );
  ops.push(
    defineOp({
      id: `health.get_${r.one}`,
      app: "health",
      access: "read",
      method: "GET",
      path: `/health/${r.path}/{id}`,
      title: `Read a ${r.label}`,
      description: `One ${r.label}.`,
      input: z.object({ id: ID }),
      async run(i, call) {
        return out(await get(call, i.id));
      },
    }),
    defineOp({
      id: `health.create_${r.one}`,
      app: "health",
      access: "write",
      method: "POST",
      path: `/health/${r.path}`,
      title: `Add a ${r.label}`,
      description: `Adds a ${r.label}.${r.createHelp ? ` ${r.createHelp}` : ""}`,
      input: r.create.omit({ id: true }),
      async run(i, call) {
        return out(await call.module("POST", `/${r.path}`, i));
      },
      summary: (_i, o: any) => `Added ${r.label} "${r.title(o)}"`,
    }),
    defineOp({
      id: `health.update_${r.one}`,
      app: "health",
      access: "write",
      method: "PATCH",
      path: `/health/${r.path}/{id}`,
      title: `Update a ${r.label}`,
      description: `Changes the fields given.${r.content ? ` Changing ${r.content.join(" or ")} keeps the earlier version in Trash.` : ""}`,
      input: r.patch.extend({ id: ID }),
      async versions(i, call) {
        if (!r.content || !r.table) return null;
        const id = String((i as { id: string }).id);
        const cur = await get(call, id);
        if (!r.content.some((k) => (i as any)[k] !== undefined && JSON.stringify((i as any)[k]) !== JSON.stringify(cur[k]))) return null;
        return { title: r.title(cur), rows: { [r.table]: await rowsWhere(call.ctx.db, call.userId, r.table, "id", [id]) } };
      },
      async run(i, call) {
        const { id, ...patch } = i as { id: string } & Record<string, unknown>;
        return out(await call.module("PATCH", `/${r.path}/${id}`, strip(patch)));
      },
      summary: (_i, o: any) => `Updated ${r.label} "${r.title(o)}"`,
    }),
    defineOp({
      id: `health.delete_${r.one}`,
      app: "health",
      access: "delete",
      method: "DELETE",
      path: `/health/${r.path}/{id}`,
      title: `Delete a ${r.label}`,
      description: `Moves a ${r.label} to Trash.`,
      input: z.object({ id: ID }),
      async run(i, call) {
        const cur = await get(call, i.id);
        await call.module("DELETE", `/${r.path}/${i.id}`);
        return { deleted: true, title: r.title(cur) };
      },
      summary: (_i, o) => `Deleted ${r.label} "${o.title}"`,
    }),
  );
  return ops;
}

const exerciseOut = (e: Exercise) => ({ id: e.id, name: e.name, primary: e.primary, secondary: e.secondary, equipment: e.equipment, level: e.level, category: e.category, custom: !!e.custom, url: `/health/exercises/${e.id}` });

export const healthApi: ApiOperation[] = [
  /* ---- exercise library */
  defineOp({
    id: "health.list_exercises",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/exercises",
    title: "Find exercises",
    description: `The exercise library (about 870 built in, plus your own). q matches names; muscle is one of ${MUSCLES.join(", ")}. Use an id from here in workouts and logged sessions.`,
    input: page.extend({ q: z.string().trim().max(100).optional(), muscle: z.string().max(40).optional(), custom: flag.optional() }),
    async run(i, call) {
      const [built, mine] = await Promise.all([
        i.custom ? Promise.resolve({ exercises: [] as Exercise[] }) : call.module<{ exercises: Exercise[] }>("GET", "/exercises"),
        call.module<{ exercises: Exercise[] }>("GET", "/exercises/custom"),
      ]);
      const q = i.q?.toLowerCase();
      const m = i.muscle?.toLowerCase();
      const all = [...mine.exercises.map((e) => ({ ...e, custom: true })), ...built.exercises].filter(
        (e) => (!q || e.name.toLowerCase().includes(q)) && (!m || e.primary.includes(m) || e.secondary.includes(m)),
      );
      if (q) all.sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)));
      return paged(all.map(exerciseOut), i);
    },
  }),
  defineOp({
    id: "health.get_exercise",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/exercises/{id}",
    title: "Read an exercise",
    description: "An exercise's details and instructions, with your history and bests for it.",
    input: z.object({ id: S.EXERCISE_ID }),
    async run(i, call) {
      const r = await call.module<{ exercise: Exercise & { steps?: string[] }; history: unknown }>("GET", `/exercises/${i.id}`);
      return { ...exerciseOut(r.exercise), steps: r.exercise.steps ?? [], history: r.history };
    },
  }),
  defineOp({
    id: "health.create_exercise",
    app: "health",
    access: "write",
    method: "POST",
    path: "/health/exercises",
    title: "Add a custom exercise",
    description: "Your own exercise. primary and secondary are muscle names; steps are instruction lines.",
    input: S.exerciseCreate.omit({ photo: true }),
    async run(i, call) {
      return exerciseOut(await call.module<Exercise>("POST", "/exercises", i));
    },
    summary: (_i, o) => `Added exercise "${o.name}"`,
  }),
  defineOp({
    id: "health.update_exercise",
    app: "health",
    access: "write",
    method: "PATCH",
    path: "/health/exercises/{id}",
    title: "Update a custom exercise",
    description: "Changes one of your own exercises (built-in ones can't change).",
    input: S.exercisePatch.omit({ photo: true }).extend({ id: S.EXERCISE_ID }),
    async run(i, call) {
      const { id, ...patch } = i;
      return exerciseOut(await call.module<Exercise>("PATCH", `/exercises/${id}`, strip(patch)));
    },
    summary: (_i, o) => `Updated exercise "${o.name}"`,
  }),
  defineOp({
    id: "health.delete_exercise",
    app: "health",
    access: "delete",
    method: "DELETE",
    path: "/health/exercises/{id}",
    title: "Delete a custom exercise",
    description: "Moves one of your own exercises to Trash.",
    input: z.object({ id: S.EXERCISE_ID }),
    async run(i, call) {
      const r = await call.module<{ exercise: Exercise }>("GET", `/exercises/${i.id}`);
      if (!r.exercise.custom && !r.exercise.id.startsWith("c-")) throw new ApiError("invalid", "Built-in exercises can't be deleted");
      await call.module("DELETE", `/exercises/${i.id}`);
      return { deleted: true, name: r.exercise.name };
    },
    summary: (_i, o) => `Deleted exercise "${o.name}"`,
  }),

  /* ---- workouts */
  defineOp({
    id: "health.list_workouts",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/workouts",
    title: "List workouts",
    description: "Your workout plans (without their blocks; read one for those).",
    input: page.extend({ favourite: flag.optional() }),
    async run(i, call) {
      const r = await call.module<{ workouts: any[] }>("GET", "/workouts");
      return paged(
        r.workouts.filter((w) => i.favourite === undefined || !!w.favourite === i.favourite).map(({ blocks, ...w }) => ({ ...w, blockCount: Array.isArray(blocks) ? blocks.length : undefined, url: `/health/w/${w.id}` })),
        i,
      );
    },
  }),
  defineOp({
    id: "health.get_workout",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/workouts/{id}",
    title: "Read a workout",
    description: "A workout plan with its blocks.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const w = await call.module<any>("GET", `/workouts/${i.id}`);
      return { ...w, url: `/health/w/${w.id}` };
    },
  }),
  defineOp({
    id: "health.create_workout",
    app: "health",
    access: "write",
    method: "POST",
    path: "/health/workouts",
    title: "Create a workout",
    description: `A workout plan. ${BLOCK_HELP}`,
    input: z.object(workoutIn).partial().required({ name: true }),
    async run(i, call) {
      const w = await call.module<any>("POST", "/workouts", { ...i, ...(i.blocks ? { blocks: withIds(i.blocks as Record<string, unknown>[]) } : {}) });
      return { ...w, url: `/health/w/${w.id}` };
    },
    summary: (_i, o) => `Created workout "${o.name}"`,
  }),
  defineOp({
    id: "health.update_workout",
    app: "health",
    access: "write",
    method: "PATCH",
    path: "/health/workouts/{id}",
    title: "Update a workout",
    description: `Changes the fields given (blocks replace the old ones). Changing blocks or notes keeps the earlier version in Trash. ${BLOCK_HELP}`,
    input: z.object(workoutIn).partial().extend({ id: ID }),
    async versions(i, call) {
      if (i.blocks === undefined && i.notes === undefined) return null;
      const cur = await call.module<any>("GET", `/workouts/${i.id}`);
      return { title: cur.name, rows: { [T.workouts]: await rowsWhere(call.ctx.db, call.userId, T.workouts, "id", [i.id]) } };
    },
    async run(i, call) {
      const { id, blocks, ...rest } = i;
      const w = await call.module<any>("PATCH", `/workouts/${id}`, strip({ ...rest, blocks: withIds(blocks as Record<string, unknown>[] | undefined) }));
      return { ...w, url: `/health/w/${w.id}` };
    },
    summary: (_i, o) => `Updated workout "${o.name}"`,
  }),
  defineOp({
    id: "health.duplicate_workout",
    app: "health",
    access: "write",
    method: "POST",
    path: "/health/workouts/{id}/duplicate",
    title: "Duplicate a workout",
    description: "Copies a workout plan.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const w = await call.module<any>("POST", `/workouts/${i.id}/duplicate`);
      return { ...w, url: `/health/w/${w.id}` };
    },
    summary: (_i, o) => `Duplicated workout as "${o.name}"`,
  }),
  defineOp({
    id: "health.delete_workout",
    app: "health",
    access: "delete",
    method: "DELETE",
    path: "/health/workouts/{id}",
    title: "Delete a workout",
    description: "Moves a workout plan to Trash. Its logged sessions stay.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const w = await call.module<any>("GET", `/workouts/${i.id}`);
      await call.module("DELETE", `/workouts/${i.id}`);
      return { deleted: true, name: w.name };
    },
    summary: (_i, o) => `Deleted workout "${o.name}"`,
  }),

  /* ---- sessions (the training log) */
  defineOp({
    id: "health.list_sessions",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/sessions",
    title: "List logged sessions",
    description: "Workouts and activities you logged, newest first, optionally between from and to (YYYY-MM-DD) or for one workout.",
    input: page.extend({ from: DAY.optional(), to: DAY.optional(), workoutId: ID.optional() }),
    async run(i, call) {
      const r = await call.module<{ sessions: any[] }>("GET", `/sessions${qs({ from: i.from, to: i.to, workoutId: i.workoutId, limit: 5000 })}`);
      return paged(r.sessions, i);
    },
  }),
  defineOp({
    id: "health.get_session",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/sessions/{id}",
    title: "Read a logged session",
    description: "One logged session with its exercises and sets.",
    input: z.object({ id: ID }),
    async run(i, call) {
      return call.module("GET", `/sessions/${i.id}`);
    },
  }),
  defineOp({
    id: "health.log_session",
    app: "health",
    access: "write",
    method: "POST",
    path: "/health/sessions",
    title: "Log a workout or activity",
    description:
      "Logs a session. kind is 'workout' or an activity (Run, Walk, Cycle, Swim, Yoga, Hike, Sport, Climb, Row, Other). exercises: [{ exerciseId, name, sets: [{ reps, seconds, weight }] }], weights in kg. durationSec, kcal and feel (1–5) are optional. date defaults to today. Returns any new personal records.",
    input: S.sessionCreate.omit({ id: true }).partial({ date: true }),
    async run(i, call) {
      return call.module<{ session: any; records: unknown[] }>("POST", "/sessions", { ...i, date: i.date ?? call.today });
    },
    summary: (_i, o) => `Logged "${o.session.name}"`,
  }),
  defineOp({
    id: "health.update_session",
    app: "health",
    access: "write",
    method: "PATCH",
    path: "/health/sessions/{id}",
    title: "Update a logged session",
    description: "Changes the fields given (exercises replace the old ones).",
    input: S.sessionPatch.extend({ id: ID }),
    async run(i, call) {
      const { id, ...patch } = i;
      return call.module<any>("PATCH", `/sessions/${id}`, strip(patch));
    },
    summary: (_i, o) => `Updated session "${o.name}"`,
  }),
  defineOp({
    id: "health.delete_session",
    app: "health",
    access: "delete",
    method: "DELETE",
    path: "/health/sessions/{id}",
    title: "Delete a logged session",
    description: "Moves a logged session to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const s = await call.module<any>("GET", `/sessions/${i.id}`);
      await call.module("DELETE", `/sessions/${i.id}`);
      return { deleted: true, name: s.name, date: s.date };
    },
    summary: (_i, o) => `Deleted session "${o.name}" (${o.date})`,
  }),
  defineOp({
    id: "health.progress",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/progress",
    title: "Training progress",
    description: "Sessions, minutes and volume (kg) per week for the last year, and your best lifts per exercise.",
    input: z.object({ weekStart: z.enum(["monday", "sunday"]).default("monday") }),
    async run(i, call) {
      return call.module("GET", `/progress${qs({ today: call.today, weekStart: i.weekStart === "sunday" ? 0 : 1 })}`);
    },
  }),

  /* ---- food */
  defineOp({
    id: "health.list_meals",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/meals",
    title: "List logged food",
    description: `Food logged on a date (default today), or between from and to (at most ${MAX_DAYS} days). kcal and macros are per serving; multiply by servings.`,
    input: z.object({ date: DAY.optional(), from: DAY.optional(), to: DAY.optional() }),
    async run(i, call) {
      const from = i.from ?? i.date ?? call.today;
      const to = i.to ?? (i.from ? call.today : from);
      span(from, to);
      return { items: (await call.module<{ meals: any[] }>("GET", `/meals${qs({ from, to })}`)).meals };
    },
  }),
  defineOp({
    id: "health.meal_totals",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/meals/totals",
    title: "Food totals per day",
    description: `Calories, protein, carbs and fat per day, from from to to (default the last 7 days; at most ${MAX_DAYS}).`,
    input: z.object({ from: DAY.optional(), to: DAY.optional() }),
    async run(i, call) {
      const to = i.to ?? call.today;
      const from = i.from ?? new Date(Date.parse(`${to}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
      span(from, to);
      return call.module("GET", `/meals/totals${qs({ from, to })}`);
    },
  }),
  defineOp({
    id: "health.log_meal",
    app: "health",
    access: "write",
    method: "POST",
    path: "/health/meals",
    title: "Log food",
    description: "Logs food: meal is breakfast, lunch, dinner or snack; kcal and macros (grams) per serving; servings defaults to 1; date defaults to today. foodId links a saved food.",
    input: S.mealCreate.omit({ id: true }).partial({ date: true }),
    async run(i, call) {
      return call.module<any>("POST", "/meals", { servings: 1, ...i, date: i.date ?? call.today });
    },
    summary: (_i, o) => `Logged "${o.name}" for ${o.meal}`,
  }),
  defineOp({
    id: "health.update_meal",
    app: "health",
    access: "write",
    method: "PATCH",
    path: "/health/meals/{id}",
    title: "Update logged food",
    description: "Changes the fields given.",
    input: S.mealPatch.extend({ id: ID }),
    async run(i, call) {
      const { id, ...patch } = i;
      return call.module<any>("PATCH", `/meals/${id}`, strip(patch));
    },
    summary: (_i, o) => `Updated "${o.name}"`,
  }),
  defineOp({
    id: "health.delete_meal",
    app: "health",
    access: "delete",
    method: "DELETE",
    path: "/health/meals/{id}",
    title: "Delete logged food",
    description: "Moves a food log entry to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      await call.module("DELETE", `/meals/${i.id}`);
      return { deleted: true };
    },
  }),
  defineOp({
    id: "health.search_foods",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/foods/search",
    title: "Search foods",
    description: "Searches Open Food Facts for packaged and common foods, with calories and macros per 100 g or per serving.",
    input: z.object({ q: z.string().trim().min(2).max(100) }),
    async run(i, call) {
      return { items: (await call.ctx.savedConnection(() => call.module<{ results: unknown[] }>("GET", `/foods/search${qs({ q: i.q })}`))).results };
    },
  }),
  ...crudOps({ path: "foods", one: "food", label: "saved food", title: (f) => f.name, create: S.foodCreate, patch: S.foodPatch, createHelp: "kcal and macros (grams) per serving.", url: () => "/health/food" }),

  /* ---- medication */
  ...crudOps({
    path: "meds",
    one: "med",
    label: "medication",
    title: (m) => (m.dose ? `${m.name} ${m.dose}` : m.name),
    create: S.medCreate,
    patch: S.medPatch,
    createHelp: "times: HH:MM a day; days: weekdays 0 (Sunday) to 6, empty for every day; asNeeded for no schedule.",
    url: () => "/health/meds",
  }),
  defineOp({
    id: "health.list_doses",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/doses",
    title: "List doses",
    description: `Doses marked taken or skipped between from and to (default the last 7 days; at most ${MAX_DAYS}).`,
    input: z.object({ from: DAY.optional(), to: DAY.optional() }),
    async run(i, call) {
      const to = i.to ?? call.today;
      const from = i.from ?? new Date(Date.parse(`${to}T12:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
      span(from, to);
      return { items: (await call.module<{ doses: unknown[] }>("GET", `/doses${qs({ from, to })}`)).doses };
    },
  }),
  defineOp({
    id: "health.log_dose",
    app: "health",
    access: "write",
    method: "POST",
    path: "/health/meds/{medId}/doses",
    title: "Mark a dose",
    description: "Marks a scheduled dose (time HH:MM from the medication's times) taken or skipped, or clears it (status null). For as-needed medication leave time null: each call adds a dose. date defaults to today.",
    input: z.object({ medId: ID, date: DAY.optional(), time: S.TIME.nullable().default(null), status: z.enum(["taken", "skipped"]).nullable().default("taken") }),
    async run(i, call) {
      return call.module<{ dose: unknown }>("POST", `/meds/${i.medId}/doses`, { date: i.date ?? call.today, time: i.time, status: i.status });
    },
    summary: (i) => `Marked a dose ${i.status ?? "cleared"}`,
  }),
  defineOp({
    id: "health.delete_dose",
    app: "health",
    access: "delete",
    method: "DELETE",
    path: "/health/doses/{id}",
    title: "Delete a dose",
    description: "Moves a dose entry to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      await call.module("DELETE", `/doses/${i.id}`);
      return { deleted: true };
    },
  }),

  /* ---- doctors, appointments and records */
  ...crudOps({ path: "doctors", one: "doctor", label: "doctor", title: (d) => d.name, create: S.doctorCreate, patch: S.doctorPatch, url: () => "/health/appointments" }),
  defineOp({
    id: "health.list_appointments",
    app: "health",
    access: "read",
    method: "GET",
    path: "/health/appointments",
    title: "List appointments",
    description: "Appointments, optionally between from and to (YYYY-MM-DD).",
    input: page.extend({ from: DAY.optional(), to: DAY.optional() }),
    async run(i, call) {
      const r = await call.module<{ appointments: any[] }>("GET", `/appointments${qs({ from: i.from, to: i.to })}`);
      return paged(r.appointments.map((a) => ({ ...a, url: `/health/appointments?open=${a.id}` })), i);
    },
  }),
  ...crudOps(
    {
      path: "appointments",
      one: "appointment",
      label: "appointment",
      title: (a) => a.title,
      create: S.apptCreate,
      patch: S.apptPatch,
      createHelp: "time HH:MM or null for all day; status scheduled, done or cancelled; doctorId from list_doctors.",
      content: ["notes"],
      table: T.appointments,
      url: (a) => `/health/appointments?open=${a.id}`,
    },
    { list: false },
  ),
  defineOp({
    id: "health.move_appointment",
    app: "health",
    access: "write",
    method: "POST",
    path: "/health/appointments/{id}/move",
    title: "Move an appointment",
    description: "Moves an appointment to another date, keeping its time.",
    input: z.object({ id: ID, date: DAY }),
    async run(i, call) {
      const a = await call.module<any>("PATCH", `/appointments/${i.id}/move`, { dueDate: i.date });
      return { ...a, url: `/health/appointments?open=${a.id}` };
    },
    summary: (_i, o) => `Moved "${o.title}" to ${o.date}`,
  }),
  ...crudOps({
    path: "records",
    one: "record",
    label: "medical record",
    title: (r) => r.title,
    create: S.recordCreate.omit({ files: true }),
    patch: S.recordPatch.omit({ files: true }),
    createHelp: `kind is one of ${RECORD_KINDS.map((k) => k.id).join(", ")}.`,
    content: ["notes"],
    table: T.records,
    url: (r) => `/health/records?open=${r.id}`,
  }),
];
