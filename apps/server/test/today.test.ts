import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { createUser, req, signIn, signUp, startServer, type TestServer } from "./harness";

// Today's route: every app's dated things for the viewer's day, overdue to-dos first.

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let other: string;
let token: string;
let otherToken: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  other = await signIn(s.base, B, "other-pass-123456");
  token = insertToken(s.dataDir, A, { scopes: { lists: "write" } }).token;
  otherToken = insertToken(s.dataDir, B, { scopes: { lists: "write" } }).token;
});
after(() => s.stop());

const day = async (q: string, c = cookie) => req(s.base, "GET", `/api/today/day?${q}`, { cookie: c });
const v1 = (method: string, path: string, body: unknown, t = token) => req(s.base, method, `/api/v1${path}`, { token: t, body });
const titles = (xs: any[]) => xs.map((x) => x.title);

async function listWith(t: string, name: string, items: { title: string; due: string }[]) {
  const l = await v1("POST", "/lists", { name }, t);
  assert.equal(l.status, 200, l.text);
  const ids: string[] = [];
  for (const it of items) {
    const r = await v1("POST", `/lists/${l.json.id}/items`, it, t);
    assert.equal(r.status, 200, r.text);
    ids.push(r.json.id);
  }
  return { listId: l.json.id as string, ids };
}

test("overdue and today's to-dos", async () => {
  const { ids } = await listWith(token, "Home", [
    { title: "Renew insurance", due: "2026-12-20" },
    { title: "Old done thing", due: "2026-12-21" },
    { title: "Take the bins out", due: "2026-12-24" },
  ]);
  const done = await req(s.base, "POST", `/api/lists/items/${ids[1]}/complete`, { cookie, body: { done: true, today: "2026-12-24" } });
  assert.equal(done.status, 200, done.text);
  const r = await day("today=2026-12-24&tz=Europe/London");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.date, "2026-12-24");
  assert.deepEqual(titles(r.json.overdue), ["Renew insurance"]);
  const bins = r.json.items.find((x: any) => x.title === "Take the bins out");
  assert.ok(bins, JSON.stringify(r.json.items));
  assert.equal(bins.source, "lists");
  assert.ok(bins.complete && bins.move);
});

test("events land on the viewer's day", async () => {
  const cal = await req(s.base, "POST", "/api/calendar/calendars", { cookie, body: { name: "Personal" } });
  assert.equal(cal.status, 200, cal.text);
  const calId = cal.json.calendar.id;
  const ev = (body: Record<string, unknown>) => req(s.base, "POST", "/api/calendar/events", { cookie, body: { calendarId: calId, ...body } });
  assert.equal((await ev({ title: "Dentist", start: "2026-12-24T09:30", end: "2026-12-24T10:30" })).status, 200);
  assert.equal((await ev({ title: "Holiday", allDay: true, start: "2026-12-23", end: "2026-12-26" })).status, 200);
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:late-call@test", "DTSTART;TZID=America/New_York:20261223T233000", "DTEND;TZID=America/New_York:20261224T000000", "SUMMARY:Late call", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const imp = await fetch(`${s.base}/api/calendar/calendars/${calId}/import`, { method: "POST", headers: { cookie, origin: s.base, "content-type": "text/calendar" }, body: ics });
  assert.equal(imp.status, 200, await imp.text());

  const tokyo = (await day("today=2026-12-24&tz=Asia/Tokyo")).json.items.filter((x: any) => x.source === "calendar");
  const late = tokyo.find((x: any) => x.title === "Late call");
  assert.ok(late, JSON.stringify(tokyo));
  assert.equal(late.time, "13:30");
  assert.equal(tokyo.find((x: any) => x.title === "Dentist")?.time, "09:30");
  const hol = tokyo.find((x: any) => x.title === "Holiday");
  assert.ok(hol && !hol.time);

  // An evening event running past midnight continues on the next day, said as such.
  assert.equal((await ev({ title: "Party", start: "2026-12-23T20:00", end: "2026-12-24T01:00" })).status, 200);
  const party = (await day("today=2026-12-24&tz=Asia/Tokyo")).json.items.find((x: any) => x.title === "Party");
  assert.ok(party, "the overnight event shows on its second day");
  assert.ok(!party.time);
  assert.match(party.meta, /^Continues from yesterday/);
  const party23 = (await day("today=2026-12-23&tz=Asia/Tokyo")).json.items.find((x: any) => x.title === "Party");
  assert.equal(party23?.time, "20:00");
  assert.doesNotMatch(party23.meta, /Continues/);

  const ny = (await day("today=2026-12-24&tz=America/New_York")).json.items.filter((x: any) => x.source === "calendar");
  assert.ok(!ny.some((x: any) => x.title === "Late call"), "the late call was on the 23rd in New York");
  assert.equal(ny.find((x: any) => x.title === "Dentist")?.time, "09:30");
});

test("only the person's shown apps", async () => {
  await listWith(otherToken, "Theirs", [{ title: "Their secret errand", due: "2026-12-24" }]);
  const mine = await day("today=2026-12-24&tz=Europe/London");
  assert.ok(!titles(mine.json.items).includes("Their secret errand"));
  assert.ok(titles((await day("today=2026-12-24&tz=Europe/London", other)).json.items).includes("Their secret errand"));

  const put = (body: unknown) => req(s.base, "PUT", "/api/settings", { cookie, body });
  assert.equal((await put({ disabledModules: [], modules: { today: { hidden: ["lists"] } } })).status, 200);
  let r = await day("today=2026-12-24&tz=Europe/London");
  assert.ok(!r.json.items.some((x: any) => x.source === "lists"));
  assert.equal(r.json.overdue.length, 0);
  assert.ok(r.json.items.some((x: any) => x.source === "calendar"));

  assert.equal((await put({ disabledModules: ["calendar"], modules: { today: { hidden: [] } } })).status, 200);
  r = await day("today=2026-12-24&tz=Europe/London");
  assert.ok(!r.json.items.some((x: any) => x.source === "calendar"));
  assert.ok(r.json.items.some((x: any) => x.source === "lists"));
  await put({ disabledModules: [], modules: {} });
});

test("Calendar's range is unchanged", async () => {
  const r = await req(s.base, "GET", "/api/calendar/range?from=2026-12-24&to=2026-12-24&sources=lists", { cookie });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.agenda.some((a: any) => a.title === "Take the bins out"));
  assert.ok(!r.json.agenda.some((a: any) => a.source === "calendar"));
  assert.ok(r.json.occurrences.some((o: any) => o.title === "Dentist"));
});

test("bad input", async () => {
  assert.equal((await day("today=24-12-2026&tz=Europe/London")).status, 400);
  assert.equal((await day("today=2026-12-24&tz=Not/AZone")).status, 400);
});
