import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let full: string;
let page: Server;
let pageHits = 0;

before(async () => {
  page = createServer((_rq, rs) => {
    pageHits++;
    rs.writeHead(200, { "content-type": "text/html" });
    rs.end(`<script type="application/ld+json">{"@type":"Recipe","name":"Soup","recipeIngredient":["1 onion"]}</script>`);
  });
  await new Promise<void>((r) => page.listen(0, "127.0.0.1", r));
  // Private networks allowed for admins: the import must still refuse a LAN address for a token.
  s = await startServer({ PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { recipes: "write" }, allow_delete: 1 }).token;
});
after(async () => {
  await s.stop();
  page.close();
});

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });

test("create, read, update, cook and find a recipe", async () => {
  const r = await call("POST", "/recipes", { title: "Pancakes", servings: 4, tags: ["breakfast"], ingredients: ["200 g flour", "2 eggs"], steps: ["Whisk everything.", { text: "Fry.", minutes: 10 }] });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.ingredients[0].qty, 200);
  assert.equal(r.json.ingredients[0].unit, "g");
  assert.equal(r.json.steps[1].minutes, 10);
  assert.equal(r.json.url, `/recipes/r/${r.json.id}`);
  const id = r.json.id;
  assert.ok((await call("GET", "/recipes?q=flour")).json.items.some((x: any) => x.id === id), "ingredients are searched");
  assert.ok((await call("GET", "/recipes?tag=breakfast")).json.items.some((x: any) => x.id === id));
  const u = await call("PATCH", `/recipes/${id}`, { notes: "Rest the batter.", favourite: true });
  assert.equal(u.status, 200, u.text);
  assert.equal(u.json.notes, "Rest the batter.");
  assert.equal(u.json.favourite, true);
  assert.equal(u.json.ingredients.length, 2, "a patch keeps the rest");
  let trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Earlier version of Pancakes"));
  const before = trash.length;
  await call("PATCH", `/recipes/${id}`, { favourite: false });
  trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.equal(trash.length, before, "favourite alone keeps no version");
  const cooked = await call("POST", `/recipes/${id}/cooked`, {});
  assert.equal(cooked.json.cookCount, 1);
  assert.match(cooked.json.lastCooked, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal((await call("GET", `/recipes/${id}`)).json.title, "Pancakes");
});

test("meal plan", async () => {
  const r = await call("POST", "/recipes", { title: "Curry" });
  const m = await call("POST", "/recipes/plan", { date: "2026-12-28", recipeId: r.json.id });
  assert.equal(m.status, 200, m.text);
  assert.equal(m.json.title, "Curry");
  const n = await call("POST", "/recipes/plan", { date: "2026-12-29", title: "Eating out" });
  assert.equal(n.json.title, "Eating out");
  const week = await call("GET", "/recipes/plan?from=2026-12-28&to=2026-12-29");
  assert.equal(week.json.items.length, 2);
  const moved = await call("PATCH", `/recipes/plan/${n.json.id}`, { date: "2026-12-30" });
  assert.equal(moved.json.date, "2026-12-30");
  assert.equal((await call("DELETE", `/recipes/plan/${n.json.id}`)).status, 200);
  const trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Eating out"));
  assert.equal((await call("POST", "/recipes/plan", { date: "2026-12-28" })).status, 400);
  assert.equal((await call("POST", "/recipes/plan", { date: "2026-12-28", recipeId: "nope" })).status, 404);
});

test("importing a private address is refused, and nothing is fetched", async () => {
  const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}/soup`;
  const r = await call("POST", "/recipes/import", { url, save: true });
  assert.equal(r.status, 403, r.text);
  assert.equal(pageHits, 0);
  assert.ok(!(await call("GET", "/recipes?q=soup")).json.items.length);
});

test("deleting; another person's recipes", async () => {
  const r = await call("POST", "/recipes", { title: "Mine" });
  const b = insertToken(s.dataDir, B, { scopes: { recipes: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", `/recipes/${r.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("PATCH", `/recipes/${r.json.id}`, { title: "x" }, b)).status, 404);
  assert.equal((await call("DELETE", `/recipes/${r.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("POST", "/recipes/plan", { date: "2026-12-28", recipeId: r.json.id }, b)).status, 404);
  const w = insertToken(s.dataDir, A, { scopes: { recipes: "write" } }).token;
  assert.equal((await call("DELETE", `/recipes/${r.json.id}`, undefined, w)).status, 403);
  assert.equal((await call("DELETE", `/recipes/${r.json.id}`)).status, 200);
  assert.equal((await call("POST", "/recipes", { title: "" })).status, 400);
});
