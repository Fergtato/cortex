import { healthApi } from "./api";
import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import type { AppEnv, CortexServerModule, ServerContext } from "@cortex/core/server";
import { DAY, ID } from "../shared/schema";
import { addDays, dayKey, MEALS, workoutExerciseIds } from "../shared/types";
import { CATALOGUE, CATALOGUE_TAG } from "./catalogue";
import { searchFoods } from "./food";
import * as svc from "./service";
import { HealthError, T } from "./service";

/*
 * Health server: workouts and their logs, the exercise library (built-in
 * free-exercise-db plus people's own), food, medication, appointments and
 * medical records. Routes parse and call `service.ts`; nothing here touches
 * a table directly.
 */

const base = (db: Kysely<any>, name: string) =>
  db.schema
    .createTable(name)
    .addColumn("user_id", "text", (c) => c.notNull())
    .addColumn("id", "text", (c) => c.notNull());

const stamps = <B extends { addColumn: (...a: any[]) => B }>(b: B, name: string) =>
  (b.addColumn("created_at", "text", (c: any) => c.notNull()).addColumn("updated_at", "text", (c: any) => c.notNull()) as any).addPrimaryKeyConstraint(`${name}_pk`, ["user_id", "id"]);

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await stamps(
        base(db, T.workouts)
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("notes", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("blocks", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("days", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("favourite", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("last_done", "text")
          .addColumn("done_count", "integer", (c) => c.notNull().defaultTo(0)),
        T.workouts,
      ).execute();

      await stamps(
        base(db, T.sessions)
          .addColumn("workout_id", "text")
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("date", "text", (c) => c.notNull())
          .addColumn("started_at", "text")
          .addColumn("duration_sec", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("kind", "text", (c) => c.notNull().defaultTo("workout"))
          .addColumn("exercises", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("rounds", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("volume", "real", (c) => c.notNull().defaultTo(0))
          .addColumn("sets", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("kcal", "integer")
          .addColumn("feel", "integer")
          .addColumn("notes", "text", (c) => c.notNull().defaultTo("")),
        T.sessions,
      ).execute();
      await db.schema.createIndex(`${T.sessions}_date_idx`).on(T.sessions).columns(["user_id", "date"]).execute();
      await db.schema.createIndex(`${T.sessions}_workout_idx`).on(T.sessions).columns(["user_id", "workout_id"]).execute();

      await stamps(
        base(db, T.exercises)
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("primary_muscles", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("secondary_muscles", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("equipment", "text")
          .addColumn("level", "text")
          .addColumn("category", "text")
          .addColumn("force", "text")
          .addColumn("mechanic", "text")
          .addColumn("steps", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("photo", "text"),
        T.exercises,
      ).execute();

      await stamps(
        base(db, T.meals)
          .addColumn("date", "text", (c) => c.notNull())
          .addColumn("meal", "text", (c) => c.notNull())
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("kcal", "real", (c) => c.notNull().defaultTo(0))
          .addColumn("protein", "real")
          .addColumn("carbs", "real")
          .addColumn("fat", "real")
          .addColumn("servings", "real", (c) => c.notNull().defaultTo(1))
          .addColumn("food_id", "text"),
        T.meals,
      ).execute();
      await db.schema.createIndex(`${T.meals}_date_idx`).on(T.meals).columns(["user_id", "date"]).execute();

      await stamps(
        base(db, T.foods)
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("brand", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("serving", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("kcal", "real", (c) => c.notNull().defaultTo(0))
          .addColumn("protein", "real")
          .addColumn("carbs", "real")
          .addColumn("fat", "real")
          .addColumn("uses", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("last_used", "text"),
        T.foods,
      ).execute();

      await stamps(
        base(db, T.meds)
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("dose", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("notes", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("times", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("days", "text", (c) => c.notNull().defaultTo("[]"))
          .addColumn("as_needed", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("start_date", "text")
          .addColumn("end_date", "text")
          .addColumn("active", "integer", (c) => c.notNull().defaultTo(1)),
        T.meds,
      ).execute();

      await base(db, T.doses)
        .addColumn("med_id", "text", (c) => c.notNull())
        .addColumn("date", "text", (c) => c.notNull())
        .addColumn("time", "text")
        .addColumn("status", "text", (c) => c.notNull())
        .addColumn("at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.doses}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.doses}_date_idx`).on(T.doses).columns(["user_id", "date"]).execute();
      await db.schema.createIndex(`${T.doses}_med_idx`).on(T.doses).columns(["user_id", "med_id"]).execute();

      await stamps(
        base(db, T.doctors)
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("specialty", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("clinic", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("phone", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("email", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("address", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("notes", "text", (c) => c.notNull().defaultTo("")),
        T.doctors,
      ).execute();

      await stamps(
        base(db, T.appointments)
          .addColumn("doctor_id", "text")
          .addColumn("title", "text", (c) => c.notNull())
          .addColumn("date", "text", (c) => c.notNull())
          .addColumn("time", "text")
          .addColumn("duration_min", "integer")
          .addColumn("location", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("notes", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("status", "text", (c) => c.notNull().defaultTo("scheduled")),
        T.appointments,
      ).execute();
      await db.schema.createIndex(`${T.appointments}_date_idx`).on(T.appointments).columns(["user_id", "date"]).execute();

      await stamps(
        base(db, T.records)
          .addColumn("kind", "text", (c) => c.notNull())
          .addColumn("title", "text", (c) => c.notNull())
          .addColumn("date", "text")
          .addColumn("status", "text")
          .addColumn("notes", "text", (c) => c.notNull().defaultTo(""))
          .addColumn("files", "text", (c) => c.notNull().defaultTo("[]")),
        T.records,
      ).execute();
    },
  },
};

/* --------------------------------------------------------------- routes */

const dayQ = (c: Context, key: string) => {
  const v = c.req.query(key);
  if (v === undefined || v === "") return undefined;
  if (!DAY.safeParse(v).success) throw new HealthError(`${key} must be a YYYY-MM-DD day`);
  return v;
};
const idP = (c: Context, key = "id") => {
  const v = c.req.param(key) ?? "";
  if (!ID.safeParse(v).success && !/^[\w-]{1,100}$/.test(v)) throw new HealthError("Bad id");
  return v;
};
const body = (c: Context) => c.req.json().catch(() => null);

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const db = ctx.db;
  const uid = (c: Context<AppEnv>) => c.get("userId");

  app.onError((err, c) => {
    if (err instanceof HealthError) return c.json({ error: err.message }, err.status);
    console.error("[health]", err);
    return c.json({ error: "Something went wrong" }, 500);
  });

  // ---- exercise library
  app.get("/exercises", (c) => {
    if (c.req.header("if-none-match") === CATALOGUE_TAG) return c.body(null, 304);
    c.header("etag", CATALOGUE_TAG);
    c.header("cache-control", "private, max-age=86400");
    return c.json({ exercises: CATALOGUE });
  });
  app.get("/exercises/custom", async (c) => c.json({ exercises: await svc.customExercises(db, uid(c)) }));
  app.get("/exercises/:id", async (c) => {
    const id = idP(c);
    const [exercise, history] = await Promise.all([svc.exerciseDetail(db, uid(c), id), svc.exerciseHistory(db, uid(c), id)]);
    return c.json({ exercise, history });
  });
  app.post("/exercises", async (c) => c.json(await svc.createExercise(db, uid(c), await body(c)), 201));
  app.patch("/exercises/:id", async (c) => c.json(await svc.updateExercise(db, uid(c), idP(c), await body(c))));
  app.delete("/exercises/:id", async (c) => (await svc.removeExercise(db, uid(c), idP(c)), c.body(null, 204)));

  // ---- workouts
  app.get("/workouts", async (c) => c.json({ workouts: await svc.listWorkouts(db, uid(c)) }));
  app.post("/workouts", async (c) => c.json(await svc.createWorkout(db, uid(c), await body(c)), 201));
  app.get("/workouts/:id", async (c) => c.json(await svc.getWorkout(db, uid(c), idP(c))));
  app.patch("/workouts/:id", async (c) => c.json(await svc.updateWorkout(db, uid(c), idP(c), await body(c))));
  app.delete("/workouts/:id", async (c) => (await svc.removeWorkout(db, uid(c), idP(c)), c.body(null, 204)));
  app.post("/workouts/:id/duplicate", async (c) => c.json(await svc.duplicateWorkout(db, uid(c), idP(c)), 201));
  /** Workout mode: instructions for every exercise, and what you lifted last time. */
  app.get("/workouts/:id/play", async (c) => {
    const w = await svc.getWorkout(db, uid(c), idP(c));
    const ids = workoutExerciseIds(w);
    const [exercises, last] = await Promise.all([Promise.all(ids.map((id) => svc.exerciseDetail(db, uid(c), id).catch(() => null))), svc.lastSets(db, uid(c), ids)]);
    return c.json({ workout: w, exercises: exercises.filter(Boolean), last });
  });

  // ---- sessions (the log)
  app.get("/sessions", async (c) => {
    const limit = Number(c.req.query("limit"));
    const workoutId = c.req.query("workoutId");
    return c.json({ sessions: await svc.listSessions(db, uid(c), { from: dayQ(c, "from"), to: dayQ(c, "to"), workoutId: workoutId && ID.safeParse(workoutId).success ? workoutId : undefined, limit: limit > 0 ? Math.min(limit, 5000) : undefined }) });
  });
  app.post("/sessions", async (c) => {
    const r = await svc.createSession(db, uid(c), await body(c));
    const s = r.session;
    ctx.events.emit(uid(c), "health.workout_completed", { name: s.name, kind: s.kind, date: s.date, durationMin: Math.round(s.durationSec / 60), sets: s.sets, volume: s.volume, feel: s.feel ?? "", workoutId: s.workoutId ?? "" });
    return c.json(r, 201);
  });
  app.get("/sessions/:id", async (c) => c.json(await svc.getSession(db, uid(c), idP(c))));
  app.patch("/sessions/:id", async (c) => c.json(await svc.updateSession(db, uid(c), idP(c), await body(c))));
  app.delete("/sessions/:id", async (c) => (await svc.removeSession(db, uid(c), idP(c)), c.body(null, 204)));
  app.get("/progress", async (c) => {
    const today = dayQ(c, "today") ?? dayKey(new Date());
    return c.json(await svc.progress(db, uid(c), today, c.req.query("weekStart") === "0" ? 0 : 1));
  });

  // ---- food
  app.get("/meals", async (c) => {
    const from = dayQ(c, "from") ?? dayQ(c, "date");
    const to = dayQ(c, "to") ?? from;
    if (!from || !to) throw new HealthError("Expected ?date= or ?from=&to=");
    return c.json({ meals: await svc.crud(db, uid(c), "meals").list([["date", ">=", from], ["date", "<=", to]]) });
  });
  app.get("/meals/totals", async (c) => {
    const to = dayQ(c, "to") ?? dayKey(new Date());
    const from = dayQ(c, "from") ?? addDays(to, -6);
    if (from > to || from < addDays(to, -400)) throw new HealthError("Range too long");
    return c.json({ days: await svc.mealTotals(db, uid(c), from, to) });
  });
  app.post("/meals", async (c) => {
    const m = await svc.createMeal(db, uid(c), await body(c));
    ctx.events.emit(uid(c), "health.meal_logged", { name: m.name, meal: m.meal, date: m.date, kcal: Math.round(m.kcal * m.servings) });
    return c.json(m, 201);
  });
  app.patch("/meals/:id", async (c) => c.json(await svc.crud(db, uid(c), "meals").update(idP(c), await body(c))));
  app.delete("/meals/:id", async (c) => (await svc.crud(db, uid(c), "meals").remove(idP(c)), c.body(null, 204)));

  app.get("/foods", async (c) => c.json({ foods: await svc.crud(db, uid(c), "foods").list() }));
  app.get("/foods/recent", async (c) => c.json({ foods: await svc.recentFoods(db, uid(c)) }));
  app.get("/foods/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 100);
    if (q.length < 2) return c.json({ results: [] });
    try {
      return c.json({ results: await searchFoods(ctx, q) });
    } catch (e) {
      return c.json({ error: `Couldn't reach Open Food Facts: ${(e as Error).message}` }, 502);
    }
  });
  app.post("/foods", async (c) => c.json(await svc.crud(db, uid(c), "foods").create(await body(c)), 201));
  app.patch("/foods/:id", async (c) => c.json(await svc.crud(db, uid(c), "foods").update(idP(c), await body(c))));
  app.delete("/foods/:id", async (c) => (await svc.crud(db, uid(c), "foods").remove(idP(c)), c.body(null, 204)));

  // ---- medication
  app.get("/meds", async (c) => c.json({ meds: await svc.listMeds(db, uid(c)) }));
  app.post("/meds", async (c) => c.json(await svc.createMed(db, uid(c), await body(c)), 201));
  app.patch("/meds/:id", async (c) => c.json(await svc.updateMed(db, uid(c), idP(c), await body(c))));
  app.delete("/meds/:id", async (c) => (await svc.removeMed(db, uid(c), idP(c)), c.body(null, 204)));
  app.get("/doses", async (c) => {
    const from = dayQ(c, "from");
    const to = dayQ(c, "to");
    if (!from || !to) throw new HealthError("Expected ?from=&to=");
    return c.json({ doses: await svc.listDoses(db, uid(c), from, to) });
  });
  const mark = async (c: Context<AppEnv>, input: unknown) => {
    const r = await svc.markDose(db, uid(c), idP(c), input);
    if (r.changed && r.dose?.status === "taken") ctx.events.emit(uid(c), "health.medication_taken", { name: r.med.name, dose: r.med.dose, date: r.dose.date, time: r.dose.time ?? "" });
    return c.json({ dose: r.dose });
  };
  app.post("/meds/:id/doses", async (c) => mark(c, await body(c)));
  /** Calendar's tick: POST { done } for one scheduled dose. */
  app.post("/meds/:id/doses/:date/:hhmm", async (c) => {
    const b = z.object({ done: z.boolean() }).safeParse(await body(c));
    const hhmm = c.req.param("hhmm");
    if (!b.success || !/^\d{4}$/.test(hhmm)) throw new HealthError("Expected { done }");
    return mark(c, { date: c.req.param("date"), time: `${hhmm.slice(0, 2)}:${hhmm.slice(2)}`, status: b.data.done ? "taken" : null });
  });
  app.delete("/doses/:id", async (c) => (await svc.removeDose(db, uid(c), idP(c)), c.body(null, 204)));

  // ---- doctors and appointments
  app.get("/doctors", async (c) => c.json({ doctors: await svc.crud(db, uid(c), "doctors").list() }));
  app.post("/doctors", async (c) => c.json(await svc.crud(db, uid(c), "doctors").create(await body(c)), 201));
  app.patch("/doctors/:id", async (c) => c.json(await svc.crud(db, uid(c), "doctors").update(idP(c), await body(c))));
  app.delete("/doctors/:id", async (c) => (await svc.removeDoctor(db, uid(c), idP(c)), c.body(null, 204)));
  app.get("/appointments", async (c) => {
    const where: [string, ">=" | "<=", unknown][] = [];
    const from = dayQ(c, "from");
    const to = dayQ(c, "to");
    if (from) where.push(["date", ">=", from]);
    if (to) where.push(["date", "<=", to]);
    return c.json({ appointments: await svc.crud(db, uid(c), "appointments").list(where) });
  });
  app.post("/appointments", async (c) => c.json(await svc.crud(db, uid(c), "appointments").create(await body(c)), 201));
  app.patch("/appointments/:id", async (c) => c.json(await svc.crud(db, uid(c), "appointments").update(idP(c), await body(c))));
  /** Calendar's drag: PATCH { dueDate }. */
  app.patch("/appointments/:id/move", async (c) => {
    const b = z.object({ dueDate: DAY }).safeParse(await body(c));
    if (!b.success) throw new HealthError("Expected { dueDate }");
    return c.json(await svc.crud(db, uid(c), "appointments").update(idP(c), { date: b.data.dueDate }));
  });
  app.delete("/appointments/:id", async (c) => (await svc.crud(db, uid(c), "appointments").remove(idP(c)), c.body(null, 204)));

  // ---- medical records
  app.get("/records", async (c) => c.json({ records: await svc.crud(db, uid(c), "records").list() }));
  app.post("/records", async (c) => c.json(await svc.crud(db, uid(c), "records").create(await body(c)), 201));
  app.patch("/records/:id", async (c) => c.json(await svc.crud(db, uid(c), "records").update(idP(c), await body(c))));
  app.delete("/records/:id", async (c) => (await svc.crud(db, uid(c), "records").remove(idP(c)), c.body(null, 204)));

  // ---- backup (Settings → Backup)
  app.get("/backup", async (c) => c.json(await svc.exportAll(db, uid(c))));
  app.post("/backup", async (c) => {
    const b = await body(c);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || !b.data || typeof b.data !== "object") throw new HealthError("Expected { mode, data }");
    return c.json({ ok: true, counts: await svc.importAll(db, uid(c), b.mode, b.data) });
  });

  return app;
}

/* ----------------------------------------------------------- automation */

const MEAL_OPTIONS = MEALS.map((m) => ({ value: m.id, label: m.label }));

export const healthServer: CortexServerModule = {
  id: "health",
  api: healthApi,
  migrations,
  routes,
  agenda: (ctx, userId, range) => svc.agenda(ctx.db, userId, range),
  search: (ctx, userId, q, limit) => svc.search(ctx.db, userId, q, limit),
  triggers: [
    {
      type: "health.workout_completed",
      label: "Workout finished",
      description: "A workout from workout mode, or an activity logged by hand.",
      outputs: [
        { key: "name", label: "Name", type: "text" },
        { key: "kind", label: "Kind (workout, Run, Walk…)", type: "text" },
        { key: "date", label: "Date", type: "date" },
        { key: "durationMin", label: "Minutes", type: "number" },
        { key: "sets", label: "Sets", type: "number" },
        { key: "volume", label: "Volume (kg)", type: "number" },
        { key: "feel", label: "Effort (1–5)", type: "number" },
      ],
    },
    {
      type: "health.medication_taken",
      label: "Medication taken",
      outputs: [
        { key: "name", label: "Medication", type: "text" },
        { key: "dose", label: "Dose", type: "text" },
        { key: "date", label: "Date", type: "date" },
        { key: "time", label: "Scheduled time", type: "time" },
      ],
    },
    {
      type: "health.meal_logged",
      label: "Food logged",
      outputs: [
        { key: "name", label: "Food", type: "text" },
        { key: "meal", label: "Meal", type: "select", options: MEAL_OPTIONS },
        { key: "date", label: "Date", type: "date" },
        { key: "kcal", label: "Calories", type: "number" },
      ],
    },
  ],
  automationActions: [
    {
      id: "health.log_meal",
      label: "Log food",
      description: "Adds an entry to the food log.",
      params: [
        { key: "name", label: "Food", type: "text", required: true },
        { key: "kcal", label: "Calories", type: "number", required: true },
        { key: "meal", label: "Meal", type: "select", options: MEAL_OPTIONS, required: true },
        { key: "date", label: "Date (blank for today)", type: "date" },
      ],
      outputs: [{ key: "id", label: "Entry id", type: "text" }],
      async run(ctx, userId, input) {
        const kcal = Number(input.kcal);
        const date = typeof input.date === "string" && DAY.safeParse(input.date).success ? input.date : dayKey(new Date());
        try {
          const m = await svc.createMeal(ctx.db, userId, { name: String(input.name ?? "").trim(), kcal: Number.isFinite(kcal) ? kcal : -1, meal: input.meal, date });
          ctx.events.emit(userId, "health.meal_logged", { name: m.name, meal: m.meal, date: m.date, kcal: Math.round(m.kcal) });
          return { id: m.id };
        } catch (e) {
          throw new Error(e instanceof HealthError ? `Couldn't log food: ${e.message}` : "Couldn't log food");
        }
      },
    },
  ],
};
