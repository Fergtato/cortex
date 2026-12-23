import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

/* Health through API tokens: workouts and the log, food, medication, doctors, appointments, records, exercises. */

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let fake: Server;
let fakeHits = 0;
let cookie: string;
let full: string;
let reader: string;
let other: string;

before(async () => {
  fake = createServer((rq, rs) => {
    fakeHits++;
    rs.writeHead(200, { "content-type": "application/json" });
    rs.end(JSON.stringify({ hits: [{ code: "1", product_name: "Porridge oats", brands: ["Oatco"], serving_size: "40 g", nutriments: { "energy-kcal_100g": 375, proteins_100g: 11, carbohydrates_100g: 60, fat_100g: 8 } }] }));
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  s = await startServer({ OPEN_FOOD_FACTS_BASE: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { health: "write" }, allow_delete: 1 }).token;
  reader = insertToken(s.dataDir, A, { scopes: { health: "read" } }).token;
  other = insertToken(s.dataDir, B, { scopes: { health: "write" }, allow_delete: 1 }).token;
});
after(async () => {
  await s.stop();
  fake.close();
});

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });
const trashTitles = async () => ((await req(s.base, "GET", "/api/trash", { cookie })).json.items as any[]).map((t) => t.title);

test("exercises, workouts and the training log", async () => {
  const ex = await call("GET", "/health/exercises?q=squat&limit=5");
  assert.equal(ex.status, 200, ex.text);
  assert.ok(ex.json.items.length > 0);
  const exId = ex.json.items[0].id;
  const mine = await call("POST", "/health/exercises", { name: "Garden lunge", primary: ["quadriceps"] });
  assert.equal(mine.status, 200, mine.text);
  assert.equal((await call("GET", "/health/exercises?custom=true")).json.items[0].name, "Garden lunge");
  assert.equal((await call("GET", `/health/exercises/${exId}`)).json.id, exId);

  const w = await call("POST", "/health/workouts", { name: "Legs", blocks: [{ kind: "sets", exerciseId: exId, sets: [{ reps: 8, seconds: null, weight: 60 }], restSec: 90 }] });
  assert.equal(w.status, 200, w.text);
  assert.ok(w.json.blocks[0].id, "block id filled in");
  assert.equal(w.json.url, `/health/w/${w.json.id}`);
  const upd = await call("PATCH", `/health/workouts/${w.json.id}`, { notes: "Slow eccentric" });
  assert.equal(upd.json.notes, "Slow eccentric");
  assert.ok((await trashTitles()).includes("Earlier version of Legs"));
  const dup = await call("POST", `/health/workouts/${w.json.id}/duplicate`);
  assert.notEqual(dup.json.id, w.json.id);
  assert.equal((await call("GET", "/health/workouts")).json.items.length, 2);

  const log = await call("POST", "/health/sessions", { name: "Legs", kind: "workout", workoutId: w.json.id, exercises: [{ exerciseId: exId, name: "Squat", sets: [{ reps: 8, seconds: null, weight: 60 }] }], durationSec: 1800 });
  assert.equal(log.status, 200, log.text);
  assert.ok(log.json.session.date);
  const sid = log.json.session.id;
  assert.equal((await call("GET", "/health/sessions")).json.items[0].id, sid);
  assert.equal((await call("PATCH", `/health/sessions/${sid}`, { feel: 4 })).json.feel, 4);
  const prog = await call("GET", "/health/progress");
  assert.equal(prog.json.weeks.length, 52);
  assert.equal((await call("DELETE", `/health/sessions/${sid}`)).status, 200);
  assert.equal((await call("DELETE", `/health/workouts/${dup.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/health/exercises/${mine.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/health/exercises/${exId}`)).status, 400);
});

test("food, medication, doctors, appointments and records", async () => {
  const meal = await call("POST", "/health/meals", { meal: "breakfast", name: "Porridge", kcal: 150, protein: 5, carbs: 27, fat: 3 });
  assert.equal(meal.status, 200, meal.text);
  assert.equal(meal.json.servings, 1);
  assert.equal((await call("GET", "/health/meals")).json.items.length, 1);
  const totals = await call("GET", "/health/meals/totals");
  assert.equal(totals.status, 200, totals.text);
  assert.equal(totals.json.days.at(-1).kcal, 150);
  assert.equal((await call("GET", "/health/meals?from=2026-01-01&to=2026-12-31")).status, 400);
  const found = await call("GET", "/health/foods/search?q=oats");
  assert.equal(found.status, 200, found.text);
  assert.equal(found.json.items[0].name, "Porridge oats");
  const food = await call("POST", "/health/foods", { name: "Oats", kcal: 150 });
  assert.equal((await call("GET", `/health/foods/${food.json.id}`)).json.name, "Oats");

  const med = await call("POST", "/health/meds", { name: "Vitamin D", dose: "1000 IU", times: ["08:00"] });
  assert.equal(med.status, 200, med.text);
  const dose = await call("POST", `/health/meds/${med.json.id}/doses`, { time: "08:00" });
  assert.equal(dose.status, 200, dose.text);
  assert.equal(dose.json.dose.status, "taken");
  assert.equal((await call("GET", "/health/doses")).json.items.length, 1);

  const doc = await call("POST", "/health/doctors", { name: "Dr Lee", specialty: "GP" });
  const appt = await call("POST", "/health/appointments", { title: "Check-up", date: "2027-01-10", time: "09:30", doctorId: doc.json.id });
  assert.equal(appt.status, 200, appt.text);
  const moved = await call("POST", `/health/appointments/${appt.json.id}/move`, { date: "2027-01-12" });
  assert.equal(moved.json.date, "2027-01-12");
  assert.equal(moved.json.time, "09:30");
  assert.equal((await call("GET", "/health/appointments?from=2027-01-11")).json.items.length, 1);

  const rec = await call("POST", "/health/records", { kind: "allergy", title: "Penicillin", notes: "Rash" });
  assert.equal(rec.status, 200, rec.text);
  await call("PATCH", `/health/records/${rec.json.id}`, { notes: "Rash and swelling" });
  assert.ok((await trashTitles()).includes("Earlier version of Penicillin"));
  assert.equal((await call("PATCH", `/health/records/${rec.json.id}`, { kind: "nope" })).status, 400);
  assert.equal((await call("DELETE", `/health/records/${rec.json.id}`)).status, 200);
  assert.ok((await trashTitles()).length >= 3);
});

test("permissions and isolation", async () => {
  const w = await call("POST", "/health/workouts", { name: "Private" });
  assert.equal((await call("GET", "/health/workouts", undefined, reader)).status, 200);
  assert.equal((await call("POST", "/health/workouts", { name: "x" }, reader)).status, 403);
  assert.equal((await call("GET", `/health/workouts/${w.json.id}`, undefined, other)).status, 404);
  assert.equal((await call("DELETE", `/health/workouts/${w.json.id}`, undefined, other)).status, 404);
  assert.equal((await call("GET", "/health/workouts", undefined, other)).json.items.length, 0);
  const noDelete = insertToken(s.dataDir, A, { scopes: { health: "write" } }).token;
  assert.equal((await call("DELETE", `/health/workouts/${w.json.id}`, undefined, noDelete)).status, 403);
});

test("food search under someone else's rules can't reach private addresses", async () => {
  const before = fakeHits;
  const r = await call("GET", "/health/foods/search?q=lentils", undefined, other);
  assert.equal(r.status, 500, r.text);
  assert.match(r.json.error.message, /Open Food Facts/);
  assert.equal(fakeHits, before);
});
