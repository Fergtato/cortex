import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken, sql } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
});
after(() => s.stop());

test("create, append and read a page", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { notes: "write" } });
  const c = await req(s.base, "POST", "/api/v1/notes/pages", { token, body: { title: "Garden shed", markdown: "First line" } });
  assert.equal(c.status, 200, c.text);
  const id = c.json.id;
  assert.equal(c.json.url, `/notes/id/${id}`);
  const a = await req(s.base, "POST", `/api/v1/notes/pages/${id}/append`, { token, body: { markdown: "- [ ] buy felt" } });
  assert.equal(a.status, 200, a.text);
  const g = await req(s.base, "GET", `/api/v1/notes/pages/${id}`, { token });
  assert.equal(g.json.title, "Garden shed");
  assert.equal(g.json.content, "First line\n\n- [ ] buy felt");
  const list = await req(s.base, "GET", "/api/v1/notes/pages?q=shed", { token });
  assert.ok(list.json.items.some((p: any) => p.id === id));
});

test("markdown with HTML is stored harmlessly", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { notes: "write" } });
  const c = await req(s.base, "POST", "/api/v1/notes/pages", { token, body: { title: "x", markdown: "<script>alert(1)</script> [a](javascript:alert(1))" } });
  const row = (sql(s.dataDir, "SELECT data FROM notes_pages WHERE id = ?", c.json.id) as any[])[0];
  const page = JSON.parse(row.data);
  assert.ok(!page.content.includes("<script"));
  assert.ok(!page.content.includes("javascript:"));
});

test("replacing the text keeps the earlier version in Trash, restorable exactly", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { notes: "write" } });
  const c = await req(s.base, "POST", "/api/v1/notes/pages", { token, body: { title: "Recipe ideas", markdown: "Old text" } });
  const id = c.json.id;
  // Give it HTML the converter can't produce (as the editor would).
  const original = '<p>Old text</p><p><span data-page-id="p9">a link</span></p>';
  const row = JSON.parse((sql(s.dataDir, "SELECT data FROM notes_pages WHERE id = ?", id) as any[])[0].data);
  sql(s.dataDir, "UPDATE notes_pages SET data = ? WHERE id = ?", JSON.stringify({ ...row, content: original }), id);
  const r = await req(s.base, "PUT", `/api/v1/notes/pages/${id}/content`, { token, body: { markdown: "New text" } });
  assert.equal(r.status, 200, r.text);
  const trash = await req(s.base, "GET", "/api/trash", { cookie });
  const entry = (trash.json.items ?? trash.json).find((t: any) => t.title === "Earlier version of Recipe ideas");
  assert.ok(entry, JSON.stringify(trash.json).slice(0, 300));
  const restore = await req(s.base, "POST", `/api/trash/${entry.id}/restore`, { cookie, body: {} });
  assert.ok(restore.status < 300, restore.text);
  const back = JSON.parse((sql(s.dataDir, "SELECT data FROM notes_pages WHERE id = ?", id) as any[])[0].data);
  assert.equal(back.content, original);
});

test("updating the title keeps no version", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { notes: "write" } });
  const c = await req(s.base, "POST", "/api/v1/notes/pages", { token, body: { title: "Rename me" } });
  const u = await req(s.base, "PATCH", `/api/v1/notes/pages/${c.json.id}`, { token, body: { title: "Renamed", favourite: true } });
  assert.equal(u.status, 200, u.text);
  assert.equal(u.json.title, "Renamed");
  const trash = await req(s.base, "GET", "/api/trash", { cookie });
  assert.ok(!(trash.json.items ?? trash.json).some((t: any) => t.title === "Earlier version of Rename me"));
});

test("deleting needs the tick and takes subpages to Trash", async () => {
  const w = insertToken(s.dataDir, A, { scopes: { notes: "write" } });
  const parent = await req(s.base, "POST", "/api/v1/notes/pages", { token: w.token, body: { title: "Parent" } });
  const child = await req(s.base, "POST", "/api/v1/notes/pages", { token: w.token, body: { title: "Child", parentId: parent.json.id } });
  assert.equal((await req(s.base, "DELETE", `/api/v1/notes/pages/${parent.json.id}`, { token: w.token })).status, 403);
  const d = insertToken(s.dataDir, A, { scopes: { notes: "write" }, allow_delete: 1 });
  const r = await req(s.base, "DELETE", `/api/v1/notes/pages/${parent.json.id}`, { token: d.token });
  assert.equal(r.status, 200, r.text);
  assert.equal((sql(s.dataDir, "SELECT id FROM notes_pages WHERE id IN (?, ?)", parent.json.id, child.json.id) as any[]).length, 0);
  const trash = await req(s.base, "GET", "/api/trash", { cookie });
  assert.ok((trash.json.items ?? trash.json).some((t: any) => t.title === "Parent"));
});

test("folders", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { notes: "write" }, allow_delete: 1 });
  const f = await req(s.base, "POST", "/api/v1/notes/folders", { token, body: { name: "Work" } });
  assert.equal(f.status, 200, f.text);
  const p = await req(s.base, "POST", "/api/v1/notes/pages", { token, body: { title: "In folder", folderId: f.json.id } });
  assert.equal((await req(s.base, "GET", "/api/v1/notes/folders", { token })).json.items.some((x: any) => x.name === "Work"), true);
  assert.equal((await req(s.base, "PATCH", `/api/v1/notes/folders/${f.json.id}`, { token, body: { name: "Office" } })).json.name, "Office");
  assert.equal((await req(s.base, "DELETE", `/api/v1/notes/folders/${f.json.id}`, { token })).status, 200);
  const page = await req(s.base, "GET", `/api/v1/notes/pages/${p.json.id}`, { token });
  assert.equal(page.status, 200);
  assert.equal(page.json.folderId, null);
});

test("another person's page is not found", async () => {
  const a = insertToken(s.dataDir, A, { scopes: { notes: "write" } });
  const c = await req(s.base, "POST", "/api/v1/notes/pages", { token: a.token, body: { title: "Private" } });
  const b = insertToken(s.dataDir, B, { scopes: { notes: "write" }, allow_delete: 1 });
  assert.equal((await req(s.base, "GET", `/api/v1/notes/pages/${c.json.id}`, { token: b.token })).status, 404);
  assert.equal((await req(s.base, "POST", `/api/v1/notes/pages/${c.json.id}/append`, { token: b.token, body: { markdown: "x" } })).status, 404);
  assert.equal((await req(s.base, "DELETE", `/api/v1/notes/pages/${c.json.id}`, { token: b.token })).status, 404);
});
