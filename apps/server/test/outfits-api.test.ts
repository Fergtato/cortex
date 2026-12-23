import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

/* Outfits through API tokens. */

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
  full = insertToken(s.dataDir, A, { scopes: { outfits: "write" }, allow_delete: 1 }).token;
  other = insertToken(s.dataDir, B, { scopes: { outfits: "write" }, allow_delete: 1 }).token;
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });
const trashTitles = async () => ((await req(s.base, "GET", "/api/trash", { cookie })).json.items as any[]).map((t) => t.title);

test("pieces, outfits, laundry, wears, plans and trips", async () => {
  const shirt = await call("POST", "/outfits/items", { name: "Oxford shirt", category: "tops", colours: ["white"], price: 4500, currency: "GBP" });
  assert.equal(shirt.status, 200, shirt.text);
  assert.equal(shirt.json.url, `/outfits/i/${shirt.json.id}`);
  assert.equal(shirt.json.status, "owned");
  const jeans = await call("POST", "/outfits/items", { name: "Jeans", category: "bottoms" });
  assert.equal((await call("POST", "/outfits/items", { name: "x", category: "hats-and-more" })).status, 400);
  const upd = await call("PATCH", `/outfits/items/${shirt.json.id}`, { notes: "Iron on low", favourite: true });
  assert.equal(upd.json.notes, "Iron on low");
  assert.equal(upd.json.favourite, true);
  assert.equal(upd.json.price, 4500);

  const fit = await call("POST", "/outfits/outfits", { name: "Weekend", itemIds: [shirt.json.id, jeans.json.id], tags: ["Casual"] });
  assert.equal(fit.status, 200, fit.text);
  assert.deepEqual(fit.json.tags, ["casual"]);
  await call("PATCH", `/outfits/outfits/${fit.json.id}`, { itemIds: [shirt.json.id] });
  assert.ok((await trashTitles()).includes("Earlier version of Weekend"));

  const w = await call("GET", "/outfits/wardrobe?favourite=true");
  assert.equal(w.json.items.length, 1);
  assert.equal((await call("GET", "/outfits/wardrobe?category=bottoms")).json.items[0].name, "Jeans");

  assert.equal((await call("POST", "/outfits/items/laundry", { ids: [shirt.json.id], laundry: "laundry" })).status, 200);
  assert.equal((await call("GET", "/outfits/wardrobe")).json.items.find((x: any) => x.id === shirt.json.id).laundry, "laundry");

  const wear = await call("POST", "/outfits/wears", { outfitId: fit.json.id });
  assert.equal(wear.status, 200, wear.text);
  assert.deepEqual(wear.json.itemIds, [shirt.json.id]);
  assert.equal((await call("GET", "/outfits/wears")).json.items.length, 1);
  assert.equal((await call("POST", "/outfits/wears", {})).status, 400);
  assert.equal((await call("DELETE", `/outfits/wears/${wear.json.id}`)).status, 200);

  const plan = await call("POST", "/outfits/plans", { date: "2099-01-02", outfitId: fit.json.id });
  assert.equal(plan.status, 200, plan.text);
  assert.equal((await call("PATCH", `/outfits/plans/${plan.json.id}`, { note: "Brunch" })).json.note, "Brunch");
  assert.equal((await call("GET", "/outfits/plans")).json.items.length, 1);
  const worn = await call("POST", `/outfits/plans/${plan.json.id}/wear`);
  assert.equal(worn.json.date, "2099-01-02");
  assert.equal((await call("GET", "/outfits/plans")).json.items.length, 0);

  const trip = await call("POST", "/outfits/trips", { name: "Lisbon", start: "2099-03-01", end: "2099-03-05", outfitIds: [fit.json.id] });
  assert.equal(trip.status, 200, trip.text);
  assert.equal((await call("PATCH", `/outfits/trips/${trip.json.id}`, { end: "2099-02-01" })).status, 400);
  assert.equal((await call("PATCH", `/outfits/trips/${trip.json.id}`, { packed: [shirt.json.id] })).json.packed[0], shirt.json.id);
  assert.equal((await call("GET", "/outfits/trips")).json.items.length, 1);
  assert.equal((await call("DELETE", `/outfits/trips/${trip.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/outfits/outfits/${fit.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/outfits/items/${jeans.json.id}`)).status, 200);
  const titles = await trashTitles();
  for (const t of ["Lisbon", "Weekend", "Jeans"]) assert.ok(titles.includes(t), t);
});

test("isolation and the delete tick", async () => {
  const mine = await call("POST", "/outfits/items", { name: "Coat", category: "outerwear" });
  assert.equal(mine.status, 200, mine.text);
  assert.equal((await call("GET", "/outfits/wardrobe", undefined, other)).json.items.length, 0);
  assert.equal((await call("PATCH", `/outfits/items/${mine.json.id}`, { name: "Mine" }, other)).status, 404);
  assert.equal((await call("DELETE", `/outfits/items/${mine.json.id}`, undefined, other)).status, 404);
  const noDelete = insertToken(s.dataDir, A, { scopes: { outfits: "write" } }).token;
  assert.equal((await call("DELETE", `/outfits/items/${mine.json.id}`, undefined, noDelete)).status, 403);
});

test("an id can't reach a different kind of thing", async () => {
  const piece = await call("POST", "/outfits/items", { name: "Coat", category: "outerwear" });
  assert.ok(piece.json.id, piece.text);
  const r = await call("PATCH", `/outfits/trips/${encodeURIComponent(`../items/${piece.json.id}`)}`, { notes: "changed" });
  assert.equal(r.status, 400, r.text);
  for (const p of [`/outfits/plans/${encodeURIComponent("../items")}`, `/outfits/wears/${encodeURIComponent("../plans")}`]) assert.equal((await call("DELETE", p)).status, 400, p);
});
