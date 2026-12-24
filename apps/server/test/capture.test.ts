import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createUser, req, signIn, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let other: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  other = await signIn(s.base, B, "other-pass-123456");
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, c = cookie) => req(s.base, method, `/api/capture${path}`, { cookie: c, body });
const list = async (c = cookie) => (await call("GET", "/items", undefined, c)).json.items as any[];
const trashTitles = async () => (await req(s.base, "GET", "/api/trash", { cookie })).json.items.map((t: any) => t.title) as string[];

test("add, list, edit", async () => {
  const r = await call("POST", "/items", { text: "Buy stamps" });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.item.source, "app");
  assert.equal(r.json.item.text, "Buy stamps");
  assert.equal((await list())[0].id, r.json.item.id);
  await new Promise((res) => setTimeout(res, 5));
  const p = await call("PATCH", `/items/${r.json.item.id}`, { text: "Buy stamps and envelopes" });
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json.item.text, "Buy stamps and envelopes");
  assert.ok(p.json.item.updatedAt > r.json.item.updatedAt);
});

test("same id twice", async () => {
  const one = await call("POST", "/items", { id: "c-1", text: "One" });
  assert.equal(one.status, 201, one.text);
  const two = await call("POST", "/items", { id: "c-1", text: "Two" });
  assert.equal(two.status, 200, two.text);
  assert.equal(two.json.item.text, "One");
  assert.equal((await list()).filter((c) => c.id === "c-1").length, 1);
});

test("keeps the device's capture time", async () => {
  const r = await call("POST", "/items", { text: "Old thought", createdAt: "2026-12-20T09:00:00.000Z" });
  assert.equal(r.json.item.createdAt, "2026-12-20T09:00:00.000Z");
});

test("rejects empty and over-long text", async () => {
  for (const text of ["", "   ", "x".repeat(20_001)]) assert.equal((await call("POST", "/items", { text })).status, 400, JSON.stringify(text.slice(0, 5)));
  const ok = await call("POST", "/items", { text: "fine" });
  assert.equal((await call("PATCH", `/items/${ok.json.item.id}`, { text: "  " })).status, 400);
});

test("delete goes to Trash, filing doesn't", async () => {
  const d = await call("POST", "/items", { text: "Delete me\nsecond line" });
  const f = await call("POST", "/items", { text: "File me" });
  assert.equal((await call("DELETE", `/items/${d.json.item.id}`)).status, 204);
  assert.ok((await trashTitles()).includes("Delete me"));
  const before = (await trashTitles()).length;
  assert.equal((await call("POST", `/items/${f.json.item.id}/filed`)).status, 204);
  assert.equal((await trashTitles()).length, before);
  const ids = (await list()).map((c) => c.id);
  assert.ok(!ids.includes(d.json.item.id) && !ids.includes(f.json.item.id));
});

test("bulk", async () => {
  const ids: string[] = [];
  for (const t of ["b1", "b2", "b3"]) ids.push((await call("POST", "/items", { text: t })).json.item.id);
  const del = await call("POST", "/items/bulk", { ids: [ids[0], ids[1]], action: "delete" });
  assert.deepEqual(del.json, { count: 2 });
  assert.ok((await trashTitles()).includes("2 captures"));
  const before = (await trashTitles()).length;
  assert.deepEqual((await call("POST", "/items/bulk", { ids: [ids[2]], action: "filed" })).json, { count: 1 });
  assert.equal((await trashTitles()).length, before);
  assert.ok(!(await list()).some((c) => ids.includes(c.id)));
});

test("another person's captures", async () => {
  const mine = await call("POST", "/items", { text: "Private" });
  const id = mine.json.item.id;
  assert.equal((await call("PATCH", `/items/${id}`, { text: "x" }, other)).status, 404);
  assert.equal((await call("DELETE", `/items/${id}`, undefined, other)).status, 404);
  assert.equal((await call("POST", `/items/${id}/filed`, undefined, other)).status, 404);
  assert.deepEqual((await call("POST", "/items/bulk", { ids: [id], action: "delete" }, other)).json, { count: 0 });
  assert.equal((await list(other)).length, 0);
  assert.ok((await list()).some((c) => c.id === id), "still there for its owner");
  // The same client id can exist for two people.
  assert.equal((await call("POST", "/items", { id: "c-1", text: "Theirs" }, other)).status, 201);
});

test("search", async () => {
  await call("POST", "/items", { text: "Find the stamps drawer" });
  const r = await req(s.base, "GET", "/api/search?q=stamps", { cookie });
  const hit = r.json.hits.find((h: any) => h.source === "capture");
  assert.ok(hit, r.text);
  assert.equal(hit.href, "/capture");
});

test("backup round trip", async () => {
  const out = await call("GET", "/backup");
  assert.ok(out.json.items.length > 0);
  const n = out.json.items.length;
  const r = await call("POST", "/backup", { mode: "replace", data: out.json });
  assert.equal(r.status, 200, r.text);
  assert.equal((await list()).length, n);
});
