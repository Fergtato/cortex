import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { req, signUp, startServer, type TestServer } from "./harness";

// Hide from AI: nothing hidden reaches a token, by any route in or out.

const A = "owner@example.test";
let s: TestServer;
let cookie: string;
let token: string;
before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  token = insertToken(s.dataDir, A, { scopes: { notes: "write", lists: "write", projects: "write", calendar: "write", today: "read", search: "read" }, allow_delete: 1, rate_per_min: 600 }).token;
});
after(() => s.stop());

const v1 = (method: string, path: string, body?: unknown) => req(s.base, method, `/api/v1${path}`, { token, body });
const hide = (app: string, id: string, hidden = true) => req(s.base, "PUT", "/api/private", { cookie, body: { app, id, hidden } });
const ok = async (p: ReturnType<typeof v1>) => {
  const r = await p;
  assert.equal(r.status, 200, r.text);
  return r.json;
};
const day = new Date().toISOString().slice(0, 10);

test("a hidden list takes its items with it, everywhere", async () => {
  const list = await ok(v1("POST", "/lists", { name: "Zebra surprise" }));
  const item = await ok(v1("POST", `/lists/${list.id}/items`, { title: "Zebra present", due: day }));
  const seen = async () => {
    const all = await Promise.all([v1("GET", "/lists"), v1("GET", "/lists/items"), v1("GET", `/today?today=${day}`), v1("GET", "/search?q=zebra")]);
    return all.map((r) => (assert.equal(r.status, 200, r.text), /zebra/i.test(r.text)));
  };
  assert.deepEqual(await seen(), [true, true, true, true], "visible to begin with");
  await hide("lists", list.id);
  assert.deepEqual(await seen(), [false, false, false, false]);
  for (const r of await Promise.all([
    v1("GET", `/lists/${list.id}`),
    v1("GET", `/lists/items/${item.id}`),
    v1("PATCH", `/lists/items/${item.id}`, { title: "Changed" }),
    v1("DELETE", `/lists/items/${item.id}`),
    v1("DELETE", `/lists/${list.id}`),
    v1("POST", `/lists/${list.id}/items`, { title: "Sneaky" }),
  ])) assert.equal(r.status, 404, r.text);
  await hide("lists", list.id, false);
  assert.equal((await ok(v1("GET", `/lists/items/${item.id}`))).title, "Zebra present", "untouched while hidden");
  assert.deepEqual(await seen(), [true, true, true, true]);
});

test("a hidden page hides the pages inside it, and its parent can't be deleted by a token", async () => {
  const top = await ok(v1("POST", "/notes/pages", { title: "Top" }));
  const mid = await ok(v1("POST", "/notes/pages", { title: "Quokka", parentId: top.id }));
  const deep = await ok(v1("POST", "/notes/pages", { title: "Deep quokka", parentId: mid.id }));
  await hide("notes", mid.id);
  assert.deepEqual((await ok(v1("GET", "/notes/pages"))).items.map((p: any) => p.title), ["Top"]);
  assert.equal((await v1("GET", `/notes/pages/${deep.id}`)).status, 404);
  assert.equal((await v1("POST", `/notes/pages/${deep.id}/append`, { markdown: "x" })).status, 404);
  assert.equal((await v1("DELETE", `/notes/pages/${top.id}`)).status, 403);
});

test("a hidden project hides its lists; a hidden list is missing from a visible project", async () => {
  const p = await ok(v1("POST", "/projects", { name: "Narwhal" }));
  const [l1, l2] = [await ok(v1("POST", "/lists", { name: "One" })), await ok(v1("POST", "/lists", { name: "Two" }))];
  for (const l of [l1, l2]) await req(s.base, "POST", "/api/projects/place-list", { cookie, body: { listId: l.id, projectId: p.id } });
  await hide("lists", l1.id);
  assert.deepEqual((await ok(v1("GET", `/projects/${p.id}`))).lists.map((l: any) => l.id), [l2.id]);
  await hide("projects", p.id);
  assert.equal((await v1("GET", `/projects/${p.id}`)).status, 404);
  assert.equal((await v1("GET", `/lists/${l2.id}`)).status, 404);
  assert.doesNotMatch((await v1("GET", "/search?q=narwhal")).text, /Narwhal/);
});

test("a hidden event, its repeats and its calendar", async () => {
  const cal = await ok(v1("POST", "/calendar/calendars", { name: "Mine" }));
  const e = await req(s.base, "POST", "/api/v1/calendar/events", { token, body: { calendarId: cal.id, title: "Axolotl", start: `${day}T09:00`, end: `${day}T10:00`, rrule: "FREQ=DAILY;COUNT=3" } });
  assert.equal(e.status, 200, e.text);
  const range = `/calendar/events?from=${day}&to=${day}`;
  assert.match((await v1("GET", range)).text, /Axolotl/);
  assert.match((await v1("GET", `/today?today=${day}`)).text, /Axolotl/);
  await hide("calendar", e.json.seriesId ?? e.json.id ?? e.json.eventId);
  for (const path of [range, `/today?today=${day}`, "/search?q=axolotl"]) assert.doesNotMatch((await v1("GET", path)).text, /"title":"Axolotl/, path);
  assert.equal((await v1("DELETE", `/calendar/calendars/${cal.id}`)).status, 403);
});

test("only signed-in people can change what's hidden", async () => {
  assert.equal((await req(s.base, "GET", "/api/private", { token })).status, 401);
  assert.equal((await req(s.base, "PUT", "/api/private", { cookie, body: { app: "finance", id: "x", hidden: true } })).status, 400);
});
