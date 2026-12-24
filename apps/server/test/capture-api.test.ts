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
  full = insertToken(s.dataDir, A, { scopes: { capture: "write" }, allow_delete: 1 }).token;
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });
const trashTitles = async () => (await req(s.base, "GET", "/api/trash", { cookie })).json.items.map((t: any) => t.title) as string[];

test("add and list by token", async () => {
  const r = await call("POST", "/capture", { text: "https://example.com/a" });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.source, "api");
  assert.equal(r.json.url, "/capture");
  const l = await call("GET", "/capture");
  assert.equal(l.status, 200, l.text);
  assert.ok(l.json.items.some((c: any) => c.id === r.json.id));
  // The app sees it too.
  const app = await req(s.base, "GET", "/api/capture/items", { cookie });
  assert.ok(app.json.items.some((c: any) => c.id === r.json.id && c.source === "api"));
});

test("adding the same id again keeps one", async () => {
  await call("POST", "/capture", { id: "sc-1", text: "First" });
  const again = await call("POST", "/capture", { id: "sc-1", text: "Second" });
  assert.equal(again.json.text, "First");
});

test("delete needs the tick and goes to Trash", async () => {
  const r = await call("POST", "/capture", { text: "Gone soon\nmore" });
  const w = insertToken(s.dataDir, A, { scopes: { capture: "write" } }).token;
  assert.equal((await call("DELETE", `/capture/${r.json.id}`, undefined, w)).status, 403);
  assert.equal((await call("DELETE", `/capture/${r.json.id}`)).status, 200);
  assert.ok((await trashTitles()).includes("Gone soon"));
});

test("tokens see only their owner's captures", async () => {
  const r = await call("POST", "/capture", { text: "Owner only" });
  const b = insertToken(s.dataDir, B, { scopes: { capture: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("DELETE", `/capture/${r.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("GET", "/capture", undefined, b)).json.items.length, 0);
});

test("a read token can't add", async () => {
  const ro = insertToken(s.dataDir, A, { scopes: { capture: "read" } }).token;
  assert.equal((await call("POST", "/capture", { text: "nope" }, ro)).status, 403);
  assert.equal((await call("GET", "/capture", undefined, ro)).status, 200);
});

test("empty text is refused", async () => {
  assert.equal((await call("POST", "/capture", { text: "  " })).status, 400);
});
