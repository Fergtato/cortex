import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let full: string; // read, write and delete on Lists
let readOnly: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { lists: "write" }, allow_delete: 1 }).token;
  readOnly = insertToken(s.dataDir, A, { scopes: { lists: "read" } }).token;
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });

test("lists, items and completing", async () => {
  const l = await call("POST", "/lists", { name: "Garden shed" });
  assert.equal(l.status, 200, l.text);
  assert.equal(l.json.type, "simple");
  const listId = l.json.id;
  const it = await call("POST", `/lists/${listId}/items`, { title: "Buy felt", due: "2026-12-24", labels: ["diy"] });
  assert.equal(it.status, 200, it.text);
  assert.deepEqual(it.json.labels, ["diy"]);
  assert.equal(it.json.url, `/lists/l/${listId}`);
  const parsed = await call("POST", `/lists/${listId}/items`, { title: "Paint door tomorrow !!", parse: true });
  assert.equal(parsed.json.title, "Paint door");
  assert.ok(parsed.json.dueDate);
  assert.equal(parsed.json.priority, 2);
  const all = await call("GET", "/lists");
  assert.ok(all.json.items.some((x: any) => x.id === listId && x.openItems === 2));
  const got = await call("GET", `/lists/${listId}`);
  assert.equal(got.json.items.length, 2);
  const done = await call("POST", `/lists/items/${it.json.id}/complete`, {});
  assert.equal(done.json.item.done, true);
  const open = await call("GET", `/lists/items?listId=${listId}`);
  assert.equal(open.json.items.length, 1);
  const doneOnes = await call("GET", `/lists/items?listId=${listId}&status=done`);
  assert.equal(doneOnes.json.items[0].title, "Buy felt");
  const upd = await call("PATCH", `/lists/items/${parsed.json.id}`, { title: "Paint the door", priority: 0 });
  assert.equal(upd.json.title, "Paint the door");
  const one = await call("GET", `/lists/items/${parsed.json.id}`);
  assert.equal(one.json.priority, 0);
});

test("editing an item's notes keeps the earlier version; a title change doesn't", async () => {
  const l = await call("POST", "/lists", { name: "Versions" });
  const it = await call("POST", `/lists/${l.json.id}/items`, { title: "Item", notes: "first notes" });
  await call("PATCH", `/lists/items/${it.json.id}`, { title: "Item 2" });
  let trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(!trash.some((t: any) => t.title === "Earlier version of Item 2"));
  await call("PATCH", `/lists/items/${it.json.id}`, { notes: "second notes" });
  trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Earlier version of Item 2"));
});

test("sections and labels", async () => {
  const l = await call("POST", "/lists", { name: "Shop" });
  const sec = await call("POST", `/lists/${l.json.id}/sections`, { name: "Bakery" });
  assert.equal(sec.status, 200, sec.text);
  const it = await call("POST", `/lists/${l.json.id}/items`, { title: "Bread", sectionId: sec.json.id });
  assert.equal(it.json.sectionId, sec.json.id);
  assert.equal((await call("PATCH", `/lists/sections/${sec.json.id}`, { name: "Bread and cakes" })).json.name, "Bread and cakes");
  const lab = await call("POST", "/lists/labels", { name: "urgent", color: "red" });
  assert.equal(lab.status, 200, lab.text);
  assert.ok((await call("GET", "/lists/labels")).json.items.some((x: any) => x.name === "urgent"));
  assert.equal((await call("PATCH", `/lists/labels/${lab.json.id}`, { name: "now" })).json.name, "now");
  assert.equal((await call("DELETE", `/lists/labels/${lab.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/lists/sections/${sec.json.id}`)).status, 200);
  assert.equal((await call("GET", `/lists/items/${it.json.id}`)).json.sectionId, null, "items kept by default");
});

test("advanced lists: rows by column name", async () => {
  const l = await call("POST", "/lists", { name: "Books to buy", type: "advanced" });
  assert.equal(l.json.type, "advanced");
  const r = await call("POST", `/lists/${l.json.id}/rows`, { cells: { Name: "Dune", Status: "Doing", Date: "2026-12-30" } });
  assert.equal(r.status, 200, r.text);
  const rows = await call("GET", `/lists/${l.json.id}/rows`);
  const dune = rows.json.items.find((x: any) => x.cells.Name === "Dune");
  assert.equal(dune.cells.Status, "Doing");
  const bad = await call("POST", `/lists/${l.json.id}/rows`, { cells: { Nope: "x" } });
  assert.equal(bad.status, 400);
  const u = await call("PATCH", `/lists/${l.json.id}/rows/${dune.id}`, { cells: { Status: "Done" } });
  assert.equal(u.json.cells.Status, "Done");
  const trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Earlier version of Books to buy"));
  assert.equal((await call("DELETE", `/lists/${l.json.id}/rows/${dune.id}`)).status, 200);
  assert.ok(!(await call("GET", `/lists/${l.json.id}/rows`)).json.items.some((x: any) => x.id === dune.id));
});

test("deletes need the tick; read-only can't write", async () => {
  const l = await call("POST", "/lists", { name: "Temp" });
  const it = await call("POST", `/lists/${l.json.id}/items`, { title: "x" });
  const writer = insertToken(s.dataDir, A, { scopes: { lists: "write" } }).token;
  assert.equal((await call("DELETE", `/lists/items/${it.json.id}`, undefined, writer)).status, 403);
  assert.equal((await call("POST", `/lists/${l.json.id}/items`, { title: "y" }, readOnly)).status, 403);
  assert.equal((await call("DELETE", `/lists/items/${it.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/lists/${l.json.id}`)).status, 200);
  const trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Temp"));
});

test("invalid input", async () => {
  const l = await call("POST", "/lists", { name: "V" });
  const r = await call("POST", `/lists/${l.json.id}/items`, { title: "x", due: "tomorrow" });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, "invalid");
});

test("another person's items and lists are not found", async () => {
  const l = await call("POST", "/lists", { name: "Mine" });
  const it = await call("POST", `/lists/${l.json.id}/items`, { title: "Secret" });
  const b = insertToken(s.dataDir, B, { scopes: { lists: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", `/lists/items/${it.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("PATCH", `/lists/items/${it.json.id}`, { title: "x" }, b)).status, 404);
  assert.equal((await call("POST", `/lists/items/${it.json.id}/complete`, {}, b)).status, 404);
  assert.equal((await call("DELETE", `/lists/items/${it.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("GET", `/lists/${l.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("POST", `/lists/${l.json.id}/items`, { title: "x" }, b)).status, 404);
  assert.equal((await call("GET", "/lists/items?status=all", undefined, b)).json.items.length, 0);
});
