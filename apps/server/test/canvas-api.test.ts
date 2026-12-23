import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

/* Canvas through API tokens. */

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let full: string;
let other: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { canvas: "write" }, allow_delete: 1 }).token;
  other = insertToken(s.dataDir, B, { scopes: { canvas: "write" }, allow_delete: 1 }).token;
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });
const trashTitles = async () => ((await req(s.base, "GET", "/api/trash", { cookie })).json.items as any[]).map((t) => t.title);

test("create, add to, read, rename, replace and delete a board", async () => {
  const b = await call("POST", "/canvas/boards", { title: "Garden" });
  assert.equal(b.status, 200, b.text);
  assert.equal(b.json.url, `/canvas/b/${b.json.id}`);
  const add = await call("POST", `/canvas/boards/${b.json.id}/items`, { items: [{ kind: "note", text: "Beds" }, { kind: "link", url: "https://example.com/seeds" }], connect: true });
  assert.equal(add.status, 200, add.text);
  assert.equal(add.json.added.length, 2);
  const more = await call("POST", `/canvas/boards/${b.json.id}/items`, { items: [{ kind: "text", text: "Shed" }] });
  const right = Math.max(...add.json.added.map((i: any) => i.x + i.w));
  assert.ok(more.json.added[0].x > right, "new items go to the right of what's there");

  const read = await call("GET", `/canvas/boards/${b.json.id}`);
  assert.equal(read.json.items.length, 3);
  assert.equal(read.json.items[0].text, "Beds");
  assert.equal(read.json.items[1].url, "https://example.com/seeds");
  assert.equal(read.json.edges.length, 1);
  assert.equal(read.json.edges[0].from, read.json.items[0].id);

  assert.equal((await call("PATCH", `/canvas/boards/${b.json.id}`, { title: "Garden plan" })).json.title, "Garden plan");
  assert.equal((await call("GET", "/canvas/boards")).json.items[0].title, "Garden plan");

  const fullDoc = await call("GET", `/canvas/boards/${b.json.id}?full=true`);
  const data = { ...fullDoc.json.data, items: fullDoc.json.data.items.slice(0, 1), edges: [] };
  const rep = await call("PUT", `/canvas/boards/${b.json.id}`, { data, baseUpdatedAt: fullDoc.json.updatedAt });
  assert.equal(rep.status, 200, rep.text);
  assert.equal(rep.json.items, 1);
  assert.ok((await trashTitles()).includes("Earlier version of Garden plan"));
  // A stale save is refused.
  assert.equal((await call("PUT", `/canvas/boards/${b.json.id}`, { data, baseUpdatedAt: fullDoc.json.updatedAt })).status, 409);
  // A document the schema refuses.
  assert.equal((await call("PUT", `/canvas/boards/${b.json.id}`, { data: { ...data, background: "stripes" }, baseUpdatedAt: rep.json.updatedAt })).status, 400);

  assert.equal((await call("POST", `/canvas/boards/${b.json.id}/items`, { items: [{ kind: "link", url: "javascript:alert(1)" }] })).status, 400);
  assert.equal((await call("DELETE", `/canvas/boards/${b.json.id}`)).status, 200);
  assert.equal((await call("GET", `/canvas/boards/${b.json.id}`)).status, 404);
});

test("add_items survives a save made in the meantime", async () => {
  const b = await call("POST", "/canvas/boards", { title: "Busy" });
  // Someone saves in the app between the agent's read and write: simulate by saving first with the session.
  const cur = await req(s.base, "GET", `/api/canvas/boards/${b.json.id}`, { cookie });
  await req(s.base, "PUT", `/api/canvas/boards/${b.json.id}`, { cookie, body: { data: { ...cur.json.data, background: "grid" }, baseUpdatedAt: cur.json.updatedAt } });
  const add = await call("POST", `/canvas/boards/${b.json.id}/items`, { items: [{ kind: "note", text: "Hi" }] });
  assert.equal(add.status, 200, add.text);
  const after = await req(s.base, "GET", `/api/canvas/boards/${b.json.id}`, { cookie });
  assert.equal(after.json.data.background, "grid", "the app's change is kept");
  assert.equal(after.json.data.items.length, 1);
});

test("isolation", async () => {
  const b = await call("POST", "/canvas/boards", { title: "Mine" });
  assert.equal((await call("GET", "/canvas/boards", undefined, other)).json.items.length, 0);
  assert.equal((await call("GET", `/canvas/boards/${b.json.id}`, undefined, other)).status, 404);
  assert.equal((await call("PATCH", `/canvas/boards/${b.json.id}`, { title: "x" }, other)).status, 404);
  assert.equal((await call("POST", `/canvas/boards/${b.json.id}/items`, { items: [{ kind: "text", text: "x" }] }, other)).status, 404);
  assert.equal((await call("DELETE", `/canvas/boards/${b.json.id}`, undefined, other)).status, 404);
});

test("ids can't climb out of the board routes", async () => {
  const ro = insertToken(s.dataDir, A, { scopes: { canvas: "read" } }).token;
  for (const id of ["../backup", "../preview?url=https://example.com/", "%2e%2e%2fbackup", "x#y"]) {
    const r = await call("GET", `/canvas/boards/${encodeURIComponent(id)}?full=true`, undefined, ro);
    assert.equal(r.status, 400, `${id}: ${r.text}`);
  }
  const b = await call("POST", "/canvas/boards", { title: "Safe" });
  assert.equal((await call("PATCH", `/canvas/boards/${encodeURIComponent(`../boards/${b.json.id}`)}`, { title: "x" })).status, 400);
});
