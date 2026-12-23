import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken, sql } from "./db";
import { req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
let s: TestServer;
let cookie: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
});
after(() => s.stop());

test("an operation runs with its input checked", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  const ok = await req(s.base, "GET", "/api/v1/test/echo?text=hi", { token });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { text: "hi" });
  const bad = await req(s.base, "GET", "/api/v1/test/echo", { token });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, "invalid");
  assert.deepEqual(bad.json.error.issues[0].path, ["text"]);
});

test("a read-only token can't write", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  const r = await req(s.base, "POST", "/api/v1/test/boom", { token, body: {} });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, "forbidden");
});

test("deleting needs the tick as well as write", async () => {
  const w = insertToken(s.dataDir, A, { scopes: { test: "write" } });
  assert.equal((await req(s.base, "DELETE", "/api/v1/test/things/1", { token: w.token })).status, 403);
  const d = insertToken(s.dataDir, A, { scopes: { test: "write" }, allow_delete: 1 });
  const r = await req(s.base, "DELETE", "/api/v1/test/things/1", { token: d.token });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { deleted: "1" });
});

test("a failing operation answers without a stack", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { test: "write" } });
  const r = await req(s.base, "POST", "/api/v1/test/boom", { token, body: {} });
  assert.equal(r.status, 500);
  assert.equal(r.json.error.code, "error");
  assert.equal(r.text.includes("stack"), false);
  assert.equal(r.text.includes("kaboom"), false);
});

test("the index lists only what the token may use", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  const r = await req(s.base, "GET", "/api/v1/", { token });
  const ids = r.json.operations.map((o: any) => o.id);
  assert.ok(ids.includes("test.echo"));
  assert.ok(!ids.includes("test.boom"));
  assert.ok(!ids.includes("test.delete_thing"));
});

test("OpenAPI describes every operation", async () => {
  const { token } = insertToken(s.dataDir, A);
  const r = await req(s.base, "GET", "/api/v1/openapi.json", { token });
  assert.equal(r.status, 200);
  assert.equal(r.json.openapi, "3.1.0");
  assert.equal(r.json.paths["/test/echo"].get.operationId, "test_echo");
  assert.ok(r.json.paths["/test/things/{id}"].delete);
});

test("every call is logged and counted, refusals too", async () => {
  const { token, id } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  await req(s.base, "GET", "/api/v1/test/echo?text=a", { token });
  await req(s.base, "GET", "/api/v1/test/echo?text=b", { token });
  await req(s.base, "POST", "/api/v1/test/boom", { token, body: {} });
  const rows = sql(s.dataDir, "SELECT op, status, code, via, summary FROM api_activity WHERE token_id = ? ORDER BY at", id) as any[];
  assert.equal(rows.length, 3);
  assert.equal(rows[0].op, "test.echo");
  assert.equal(rows[0].status, 200);
  assert.equal(rows[0].via, "rest");
  assert.equal(rows[0].summary, "Echoed a");
  assert.equal(rows[2].code, "forbidden");
  const t = sql(s.dataDir, "SELECT request_count FROM api_tokens WHERE id = ?", id) as any[];
  assert.equal(Number(t[0].request_count), 3);
});

test("search only covers apps the token can read", async () => {
  // A Notes page and a Lists list, both matching "zebra".
  const now = new Date().toISOString();
  const uid = (sql(s.dataDir, "SELECT id FROM user WHERE email = ?", A) as any[])[0].id;
  sql(s.dataDir, "INSERT INTO notes_pages (user_id, id, data, updated_at) VALUES (?, 'p1', ?, ?)", uid, JSON.stringify({ id: "p1", title: "Zebra notes", content: "<p>zebra</p>", createdAt: now, updatedAt: now }), now);
  const list = await req(s.base, "POST", "/api/lists/sync", { cookie, body: { upserts: { l1: { id: "l1", kind: "simple", name: "Zebra list", layout: "checklist", showCompleted: false, createdAt: Date.now() } } } });
  assert.ok(list.status < 300, list.text);
  const { token } = insertToken(s.dataDir, A, { scopes: { lists: "read" } });
  const r = await req(s.base, "GET", "/api/v1/search?q=zebra&apps=notes,lists", { token });
  assert.equal(r.status, 200, r.text);
  const sources = r.json.hits.map((h: any) => h.source);
  assert.ok(sources.includes("lists"), JSON.stringify(sources));
  assert.ok(!sources.includes("notes"), JSON.stringify(sources));
});
