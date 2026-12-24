import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { req, signUp, startServer, type TestServer } from "./harness";

// Today through API tokens: only the apps the token can read.

const A = "owner@example.test";
let s: TestServer;
let cookie: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  const w = insertToken(s.dataDir, A, { scopes: { lists: "write", health: "write" } }).token;
  const l = await req(s.base, "POST", "/api/v1/lists", { token: w, body: { name: "Home" } });
  assert.equal(l.status, 200, l.text);
  // Dated far ahead so it is "today" only when asked for that day.
  assert.equal((await req(s.base, "POST", `/api/v1/lists/${l.json.id}/items`, { token: w, body: { title: "Water the plants", due: "2027-03-01" } })).status, 200);
  assert.equal((await req(s.base, "POST", "/api/v1/health/appointments", { token: w, body: { title: "Dentist check-up", date: "2027-03-01", time: "09:30" } })).status, 200);
});
after(() => s.stop());

const get = (token: string, q = "?today=2027-03-01&tz=Europe/London") => req(s.base, "GET", `/api/v1/today${q}`, { token });

test("a token sees only apps it can read", async () => {
  const listsOnly = insertToken(s.dataDir, A, { scopes: { today: "read", lists: "read" } }).token;
  let r = await get(listsOnly);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.items.some((x: any) => x.title === "Water the plants"));
  assert.ok(!r.json.items.some((x: any) => x.source === "health"), "no Health without Health read");

  const both = insertToken(s.dataDir, A, { scopes: { today: "read", lists: "read", health: "read" } }).token;
  r = await get(both);
  assert.equal(r.status, 200, r.text);
  const appt = r.json.items.find((x: any) => x.source === "health");
  assert.equal(appt?.title, "Dentist check-up");
  assert.equal(appt?.time, "09:30");
});

test("today needs its own permission", async () => {
  const listsOnly = insertToken(s.dataDir, A, { scopes: { lists: "read" } }).token;
  assert.equal((await get(listsOnly)).status, 403);
});

test("defaults to the owner's day", async () => {
  const t = insertToken(s.dataDir, A, { scopes: { today: "read", lists: "read" } }).token;
  const r = await get(t, "");
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.date, /^\d{4}-\d{2}-\d{2}$/);
  const bad = await get(t, "?today=tomorrow");
  assert.equal(bad.status, 400, bad.text);
});

test("a zone without a day means today in that zone", async () => {
  const t = insertToken(s.dataDir, A, { scopes: { today: "read", lists: "read" } }).token;
  const dayIn = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const local = dayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);
  // UTC-11 and UTC+14: at any moment one of them is on a different date from here.
  const tz = ["Pacific/Pago_Pago", "Pacific/Kiritimati"].find((z) => dayIn(z) !== local)!;
  const r = await get(t, `?tz=${tz}`);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.date, dayIn(tz));
});

test("the token form explains it", async () => {
  const r = await req(s.base, "GET", "/api/tokens", { cookie });
  assert.equal(r.status, 200, r.text);
  const today = r.json.apps.find((a: any) => a.id === "today");
  assert.deepEqual(today, { id: "today", name: "Today", note: "Shows only the apps this token can read." });
  assert.equal(r.json.apps.find((a: any) => a.id === "lists").note, undefined);
});
