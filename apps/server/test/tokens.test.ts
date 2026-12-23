import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { hashToken, newSecret } from "../src/api/tokens";
import { policyScope, withStricterPolicy } from "../src/security";
import { insertToken, sql } from "./db";
import { rmSync } from "node:fs";
import { rawRequest, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
let s: TestServer;
let cookie: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
});
after(async () => {
  await s.stop();
  rmSync(s.dataDir, { recursive: true, force: true });
});

test("token format and hash", () => {
  const n = newSecret();
  assert.match(n.token, /^cortex_[A-Za-z0-9_-]{43}$/);
  assert.equal(hashToken(n.token), n.hash);
  assert.equal(n.hint, n.token.slice(7, 11));
});

test("no token is refused", async () => {
  const r = await req(s.base, "GET", "/api/v1/");
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, "unauthorized");
});

test("a valid token is let in", async () => {
  const { token } = insertToken(s.dataDir, A);
  assert.equal((await req(s.base, "GET", "/api/v1/", { token })).status, 200);
});

test("a turned-off token is refused", async () => {
  const { token } = insertToken(s.dataDir, A, { disabled: 1 });
  const r = await req(s.base, "GET", "/api/v1/", { token });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.message, "This token is turned off");
});

test("an expired token is refused", async () => {
  const { token } = insertToken(s.dataDir, A, { expires_at: "2020-01-01T00:00:00.000Z" });
  const r = await req(s.base, "GET", "/api/v1/", { token });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.message, "This token has expired");
});

test("a revoked token is refused at once", async () => {
  const { token, id } = insertToken(s.dataDir, A);
  assert.equal((await req(s.base, "GET", "/api/v1/", { token })).status, 200);
  sql(s.dataDir, "DELETE FROM api_tokens WHERE id = ?", id);
  assert.equal((await req(s.base, "GET", "/api/v1/", { token })).status, 401);
});

test("a banned owner's token is refused", async () => {
  const { token } = insertToken(s.dataDir, A);
  sql(s.dataDir, "UPDATE user SET banned = 1 WHERE email = ?", A);
  try {
    assert.equal((await req(s.base, "GET", "/api/v1/", { token })).status, 401);
  } finally {
    sql(s.dataDir, "UPDATE user SET banned = 0 WHERE email = ?", A);
  }
});

test("the rate limit applies per token", async () => {
  const { token } = insertToken(s.dataDir, A, { rate_per_min: 10 });
  for (let i = 0; i < 10; i++) assert.equal((await req(s.base, "GET", "/api/v1/", { token })).status, 200);
  const r = await req(s.base, "GET", "/api/v1/", { token });
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("retry-after")) >= 1);
  // Another token is unaffected.
  const other = insertToken(s.dataDir, A);
  assert.equal((await req(s.base, "GET", "/api/v1/", { token: other.token })).status, 200);
});

test("a session cookie doesn't work on the API", async () => {
  assert.equal((await req(s.base, "GET", "/api/v1/", { cookie })).status, 401);
});

test("a token doesn't work on session routes", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { lists: "write" } });
  assert.equal((await req(s.base, "GET", "/api/lists/items", { token })).status, 401);
});

test("nested policies stay strict", () => {
  policyScope.run({ uid: "u", denyPrivate: true, demo: false }, () => {
    assert.equal(withStricterPolicy({ uid: "u", denyPrivate: false, demo: false }).denyPrivate, true);
  });
  assert.equal(withStricterPolicy({ uid: "u", denyPrivate: false, demo: false }).denyPrivate, false);
});

test("bad tokens are limited per address", async () => {
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await req(s.base, "GET", "/api/v1/", { token: "cortex_nope" + i })).status;
  assert.equal(last, 429);
});

test("a demo owner's token is refused, and https is required on the public address", async () => {
  const { token } = insertToken(s.dataDir, A);
  await s.stop({ keepData: true });
  const keep = s.dataDir;
  const d = await startServer({ DEMO_EMAILS: A }, keep);
  try {
    assert.equal(sql(keep, "SELECT id FROM api_tokens").length > 0, true, "data kept across restarts");
    const r = await req(d.base, "GET", "/api/v1/", { token });
    assert.equal(r.status, 401);
  } finally {
    await d.stop();
  }
  const h = await startServer({ CORTEX_URL: "https://cortex.test" }, keep);
  try {
    const plain = await rawRequest(h.base, "GET", "/api/v1/", { authorization: `Bearer ${token}`, host: "cortex.test", "x-forwarded-proto": "http" });
    assert.equal(plain.status, 403);
    assert.equal(plain.json?.error?.message, "Use https");
    const secure = await rawRequest(h.base, "GET", "/api/v1/", { authorization: `Bearer ${token}`, host: "cortex.test", "x-forwarded-proto": "https" });
    const direct = await req(h.base, "GET", "/api/v1/", { token });
    assert.equal(direct.status, 403, "another host is refused");
    assert.equal(secure.status, 200, JSON.stringify(secure.json));
  } finally {
    await h.stop();
  }
  s = await startServer({}, keep); // so after() has something to stop
});
