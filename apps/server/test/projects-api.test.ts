import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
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
  full = insertToken(s.dataDir, A, { scopes: { projects: "write" }, allow_delete: 1 }).token;
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });
const trashTitles = async () => (await req(s.base, "GET", "/api/trash", { cookie })).json.items.map((t: any) => t.title);

test("projects: create, find, update, move, reference", async () => {
  const cat = await call("POST", "/projects/categories", { name: "Home", colour: "green" });
  assert.equal(cat.status, 200, cat.text);
  const p = await call("POST", "/projects", { name: "Shed", categoryId: cat.json.id, deadline: "2027-03-01", tags: ["Garden"], description: "A new shed." });
  assert.equal(p.status, 200, p.text);
  assert.equal(p.json.stage, "idea");
  assert.deepEqual(p.json.tags, ["garden"]);
  assert.equal(p.json.url, `/projects/p/${p.json.id}`);
  assert.equal(p.json.category.name, "Home");
  assert.ok((await call("GET", "/projects?tag=garden")).json.items.some((x: any) => x.id === p.json.id));
  assert.ok((await call("GET", `/projects?categoryId=${cat.json.id}&stage=idea`)).json.items.some((x: any) => x.id === p.json.id));
  assert.equal((await call("GET", "/projects?q=nothing-like-it")).json.items.length, 0);
  const m = await call("POST", `/projects/${p.json.id}/move`, { stage: "development" });
  assert.equal(m.json.stage, "development");
  assert.ok(!(await trashTitles()).includes("Earlier version of Shed"), "moving keeps no version");
  const u = await call("PATCH", `/projects/${p.json.id}`, { description: "A bigger shed." });
  assert.equal(u.json.description, "A bigger shed.");
  assert.ok((await trashTitles()).includes("Earlier version of Shed"));
  const r = await call("POST", `/projects/${p.json.id}/references`, { kind: "link", url: "https://example.com/plans", title: "Plans" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.references[0].title, "Plans");
  assert.equal((await call("POST", `/projects/${p.json.id}/references`, { kind: "link", url: "http://example.com" })).status, 400, "https only");
  assert.equal((await call("POST", `/projects/${p.json.id}/references`, { kind: "link", url: "javascript:alert(1)" })).status, 400);
  const got = await call("GET", `/projects/${p.json.id}`);
  assert.equal(got.json.references.length, 1);
  assert.equal(got.json.todoList, null);
  assert.equal((await call("POST", "/projects", { name: "x", categoryId: "nope" })).status, 400);
});

test("categories and deleting", async () => {
  const cat = await call("POST", "/projects/categories", { name: "Work" });
  const p = await call("POST", "/projects", { name: "Report", categoryId: cat.json.id });
  assert.equal((await call("PATCH", `/projects/categories/${cat.json.id}`, { name: "Job" })).json.name, "Job");
  assert.ok((await call("GET", "/projects/categories")).json.items.some((c: any) => c.name === "Job"));
  assert.equal((await call("DELETE", `/projects/categories/${cat.json.id}`)).status, 200);
  assert.equal((await call("GET", `/projects/${p.json.id}`)).json.categoryId, null, "projects stay, uncategorised");
  const w = insertToken(s.dataDir, A, { scopes: { projects: "write" } }).token;
  assert.equal((await call("DELETE", `/projects/${p.json.id}`, undefined, w)).status, 403);
  assert.equal((await call("DELETE", `/projects/${p.json.id}`)).status, 200);
  assert.ok((await trashTitles()).includes("Report"));
});

test("another person's projects", async () => {
  const p = await call("POST", "/projects", { name: "Mine" });
  const b = insertToken(s.dataDir, B, { scopes: { projects: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", `/projects/${p.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("PATCH", `/projects/${p.json.id}`, { name: "x" }, b)).status, 404);
  assert.equal((await call("POST", `/projects/${p.json.id}/move`, { stage: "planning" }, b)).status, 404);
  assert.equal((await call("DELETE", `/projects/${p.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("GET", "/projects", undefined, b)).json.items.length, 0);
});
