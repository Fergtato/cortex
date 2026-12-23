import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "./db";
import { createUser, req, signIn, signUp, startServer, type TestServer } from "./harness";

/* Settings → API: the session routes that make, change and revoke tokens. */

const A = "owner@example.test";
const DEMO = "demo@example.test";
let s: TestServer;
let cookie: string;

before(async () => {
  s = await startServer({ DEMO_EMAILS: DEMO });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, DEMO, "demo-pass-123456");
});
after(() => s.stop());

const manage = (method: string, path: string, body?: unknown, c = cookie) => req(s.base, method, `/api/tokens${path}`, { cookie: c, body });
const make = (body: Record<string, unknown> = {}) => manage("POST", "", { name: "Agent", scopes: { lists: "write", notes: "read" }, allowDelete: false, ratePerMin: 60, expiresInDays: 90, ...body });

test("the secret is shown once and never listed", async () => {
  const r = await make({ name: "Jarvis (Muse)" });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.token, /^cortex_[\w-]{40,}$/);
  assert.equal(r.json.info.name, "Jarvis (Muse)");
  assert.equal(r.json.info.hint, r.json.token.slice(7, 11));
  assert.ok(r.json.info.expiresAt);
  const list = await manage("GET", "");
  assert.equal(list.status, 200, list.text);
  assert.ok(!list.text.includes(r.json.token));
  assert.ok(!/"hash"|"token"/.test(JSON.stringify(list.json.tokens)));
  assert.ok(list.json.apps.some((a: any) => a.id === "lists" && a.name));
  assert.ok(!list.json.apps.some((a: any) => a.id === "search"));
  assert.equal((await req(s.base, "GET", "/api/v1/search?q=xy", { token: r.json.token })).status, 200);
  const one = (await manage("GET", "")).json.tokens.find((t: any) => t.id === r.json.info.id);
  assert.equal(one.today, 1);
});

test("invalid tokens: unknown apps, bad limits", async () => {
  assert.equal((await make({ scopes: { nope: "read" } })).status, 400);
  assert.equal((await make({ scopes: { lists: "admin" } })).status, 400);
  assert.equal((await make({ ratePerMin: 7 })).status, 400);
  assert.equal((await make({ expiresInDays: 12 })).status, 400);
  assert.equal((await make({ name: "" })).status, 400);
  const never = await make({ expiresInDays: null });
  assert.equal(never.json.info.expiresAt, null);
});

test("turning a token off works at once; revoking deletes it and its activity", async () => {
  const r = await make();
  const id = r.json.info.id;
  await req(s.base, "GET", "/api/v1/search?q=xy", { token: r.json.token });
  const off = await manage("PATCH", `/${id}`, { disabled: true });
  assert.equal(off.json.disabled, true);
  assert.equal((await req(s.base, "GET", "/api/v1/", { token: r.json.token })).status, 401);
  await manage("PATCH", `/${id}`, { disabled: false, name: "Renamed", scopes: { lists: "read" }, allowDelete: true });
  assert.equal((await req(s.base, "GET", "/api/v1/search?q=xy", { token: r.json.token })).status, 200);
  const usage = await manage("GET", `/${id}/usage`);
  assert.equal(usage.json.days.length, 30);
  assert.ok(usage.json.days.at(-1).count >= 2);
  const act = await manage("GET", `/${id}/activity?filter=all`);
  assert.ok(act.json.items.length >= 2);
  assert.equal((await manage("DELETE", `/${id}`)).status, 200);
  assert.equal((await req(s.base, "GET", "/api/v1/", { token: r.json.token })).status, 401);
  assert.equal((sql(s.dataDir, "SELECT count(*) AS n FROM api_activity WHERE token_id = ?", id) as any[])[0].n, 0);
  assert.equal((sql(s.dataDir, "SELECT count(*) AS n FROM api_tokens WHERE id = ?", id) as any[])[0].n, 0);
  assert.equal((await manage("PATCH", `/${id}`, { name: "x" })).status, 404);
});

test("another person's tokens aren't reachable", async () => {
  const r = await make();
  await createUser(s.base, cookie, "third@example.test", "third-pass-123456");
  const other = await signIn(s.base, "third@example.test", "third-pass-123456");
  assert.equal((await manage("GET", "", undefined, other)).json.tokens.length, 0);
  assert.equal((await manage("PATCH", `/${r.json.info.id}`, { disabled: true }, other)).status, 404);
  assert.equal((await manage("DELETE", `/${r.json.info.id}`, undefined, other)).status, 404);
  assert.equal((await manage("GET", `/${r.json.info.id}/activity`, undefined, other)).status, 404);
});

test("at most 50 tokens", async () => {
  const have = (await manage("GET", "")).json.tokens.length;
  for (let i = have; i < 50; i++) assert.equal((await make({ name: `t${i}` })).status, 200);
  const r = await make({ name: "one too many" });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /up to 50/);
});

test("demo accounts, bearer tokens and bad zones are refused", async () => {
  const demo = await signIn(s.base, DEMO, "demo-pass-123456");
  assert.equal((await manage("GET", "", undefined, demo)).status, 403);
  assert.equal((await req(s.base, "POST", "/api/tokens", { cookie: demo, body: { name: "x", scopes: { lists: "read" }, allowDelete: false, ratePerMin: 60, expiresInDays: 30 } })).status, 403);
  const bearer = await req(s.base, "GET", "/api/tokens", { token: "cortex_whatever" });
  assert.equal(bearer.status, 401);
  assert.equal((await manage("PUT", "/zone", { zone: "Mars/Base" })).status, 400);
  assert.equal((await manage("PUT", "/zone", { zone: "Asia/Tokyo" })).status, 200);
  assert.equal((await manage("GET", "")).json.zone, "Asia/Tokyo");
  const settings = await req(s.base, "GET", "/api/settings", { cookie });
  assert.equal(settings.json.timeZone, "Asia/Tokyo");
});

test("saving other settings keeps the API time zone", async () => {
  assert.equal((await manage("PUT", "/zone", { zone: "Pacific/Auckland" })).status, 200);
  // A tab that loaded settings before the zone was set saves them back.
  const put = await req(s.base, "PUT", "/api/settings", { cookie, body: { themeId: "light" } });
  assert.equal(put.status, 200, put.text);
  assert.equal(put.json.timeZone, "Pacific/Auckland", "the response carries the kept zone");
  // ...or one holding an older zone.
  await req(s.base, "PUT", "/api/settings", { cookie, body: { themeId: "dark", timeZone: "Europe/London" } });
  const got = await req(s.base, "GET", "/api/settings", { cookie });
  assert.equal(got.json.themeId, "dark");
  assert.equal(got.json.timeZone, "Pacific/Auckland");
  assert.equal((await manage("GET", "")).json.zone, "Pacific/Auckland");
});
