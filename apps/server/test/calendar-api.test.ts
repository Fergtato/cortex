import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken, sql } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let full: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { calendar: "write" }, allow_delete: 1 }).token;
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });

test("calendars and events", async () => {
  const cal = await call("POST", "/calendar/calendars", { name: "Work", color: "green" });
  assert.equal(cal.status, 200, cal.text);
  const ev = await call("POST", "/calendar/events", { title: "Dentist", start: "2026-12-28T10:00", calendarId: cal.json.id, location: "Shibuya" });
  assert.equal(ev.status, 200, ev.text);
  assert.equal(ev.json.end, "2026-12-28T11:00", "an hour by default");
  const day = await call("POST", "/calendar/events", { title: "Holiday", start: "2026-12-31" });
  assert.equal(day.json.allDay, true);
  assert.equal(day.json.end, "2027-01-01");
  const got = await call("GET", `/calendar/events/${ev.json.id}`);
  assert.equal(got.json.title, "Dentist");
  const range = await call("GET", "/calendar/events?from=2026-12-27&to=2026-12-31");
  const titles = range.json.items.map((o: any) => o.title);
  assert.ok(titles.includes("Dentist") && titles.includes("Holiday"), JSON.stringify(titles));
  const upd = await call("PATCH", `/calendar/events/${ev.json.id}`, { title: "Dentist (moved)", start: "2026-12-29T09:00", end: "2026-12-29T10:00" });
  assert.equal(upd.status, 200, upd.text);
  assert.equal(upd.json.start, "2026-12-29T09:00");
  const cals = await call("GET", "/calendar/calendars");
  assert.ok(cals.json.items.some((c: any) => c.name === "Work"));
});

test("quick add reads the words", async () => {
  const r = await call("POST", "/calendar/events", { title: "Lunch with Sam 2026-12-30 1-2pm @Cafe", parse: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.title, "Lunch with Sam");
  assert.equal(r.json.start, "2026-12-30T13:00");
  assert.equal(r.json.end, "2026-12-30T14:00");
  assert.equal(r.json.location, "Cafe");
});

test("repeating events: this and all, with versions kept", async () => {
  const r = await call("POST", "/calendar/events", { title: "Standup", start: "2027-01-04T09:00", end: "2027-01-04T09:15", rrule: "FREQ=DAILY;COUNT=5" });
  assert.equal(r.status, 200, r.text);
  const occ = await call("GET", "/calendar/events?from=2027-01-04&to=2027-01-08");
  assert.equal(occ.json.items.filter((o: any) => o.title === "Standup").length, 5);
  const one = await call("PATCH", `/calendar/events/${r.json.id}`, { scope: "this", occurrence: "2027-01-06T09:00", title: "Standup (late)", start: "2027-01-06T10:00", end: "2027-01-06T10:15" });
  assert.equal(one.status, 200, one.text);
  let trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(!trash.some((t: any) => t.title === "Earlier version of Standup"), "a single occurrence keeps no version");
  const all = await call("PATCH", `/calendar/events/${r.json.id}`, { scope: "all", title: "Daily standup" });
  assert.equal(all.status, 200, all.text);
  trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Earlier version of Standup"));
  const del = await call("DELETE", `/calendar/events/${r.json.id}?scope=this&occurrence=2027-01-07T09:00`);
  assert.equal(del.status, 200, del.text);
  const after = await call("GET", "/calendar/events?from=2027-01-04&to=2027-01-08");
  assert.equal(after.json.items.filter((o: any) => o.title.startsWith("Daily standup") || o.title.startsWith("Standup")).length, 4);
});

test("subscribed calendars are read-only here", async () => {
  const uid = (sql(s.dataDir, "SELECT id FROM user WHERE email = ?", A) as any[])[0].id;
  const now = new Date().toISOString();
  sql(s.dataDir, "INSERT INTO calendar_calendars (user_id, id, name, color, visible, kind, url, refresh_minutes, position, created_at, updated_at) VALUES (?, 'sub1', 'Holidays', 'red', 1, 'subscription', 'https://example.com/a.ics', 60, 9, ?, ?)", uid, now, now);
  sql(s.dataDir, "INSERT INTO calendar_events (user_id, id, calendar_id, uid, title, start, end_at, all_day, exdates, location, description, created_at, updated_at) VALUES (?, 'subev', 'sub1', 'u1', 'New year', '2027-01-01', '2027-01-02', 1, '[]', '', '', ?, ?)", uid, now, now);
  assert.equal((await call("PATCH", "/calendar/calendars/sub1", { name: "x" })).status, 403);
  assert.equal((await call("DELETE", "/calendar/calendars/sub1")).status, 403);
  assert.equal((await call("PATCH", "/calendar/events/subev", { title: "x" })).status, 403);
  assert.equal((await call("POST", "/calendar/events", { title: "x", start: "2027-01-01", calendarId: "sub1" })).status, 403);
  const cals = await call("GET", "/calendar/calendars");
  assert.equal(cals.json.items.find((c: any) => c.id === "sub1").readOnly, true);
  assert.equal(cals.json.items.find((c: any) => c.id === "sub1").url, undefined, "subscription addresses aren't shown");
});

test("deleting needs the tick; invalid input; another person's event", async () => {
  const ev = await call("POST", "/calendar/events", { title: "Mine", start: "2027-02-01" });
  const w = insertToken(s.dataDir, A, { scopes: { calendar: "write" } }).token;
  assert.equal((await call("DELETE", `/calendar/events/${ev.json.id}`, undefined, w)).status, 403);
  assert.equal((await call("POST", "/calendar/events", { title: "x", start: "next week" })).status, 400);
  assert.equal((await call("GET", "/calendar/events?from=2026-01-01&to=2026-12-31")).status, 400, "ranges are capped");
  const b = insertToken(s.dataDir, B, { scopes: { calendar: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", `/calendar/events/${ev.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("PATCH", `/calendar/events/${ev.json.id}`, { title: "x" }, b)).status, 404);
  assert.equal((await call("DELETE", `/calendar/events/${ev.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("DELETE", `/calendar/events/${ev.json.id}`)).status, 200);
});
