import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { insertToken, sql } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let full: string;
let fake: Server;
let fakeHits = 0;
let fakeBase: string;

before(async () => {
  fake = createServer((_rq, rs) => {
    fakeHits++;
    rs.writeHead(200, { "content-type": "text/html" });
    rs.end("<title>Private</title>");
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  // Admins may reach private networks here; copies and API adds still must not.
  s = await startServer({ PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { bookmarks: "write" }, allow_delete: 1 }).token;
});
after(async () => {
  await s.stop();
  fake.close();
});

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });

test("add, find, update and delete bookmarks", async () => {
  const col = await call("POST", "/bookmarks/collections", { name: "Reading" });
  assert.equal(col.status, 200, col.text);
  const add = await call("POST", "/bookmarks", { url: "https://unreachable.invalid/essay", title: "An essay", tags: ["Long-Read"], collectionIds: [col.json.id], note: "first" });
  assert.equal(add.status, 200, add.text);
  assert.equal(add.json.title, "An essay");
  assert.deepEqual(add.json.tags, ["long-read"]);
  assert.equal(add.json.url, "https://unreachable.invalid/essay");
  assert.equal(add.json.link, `/bookmarks?open=${add.json.id}`);
  const id = add.json.id;
  assert.ok((await call("GET", "/bookmarks?q=essay")).json.items.some((x: any) => x.id === id));
  assert.ok((await call("GET", `/bookmarks?collectionId=${col.json.id}`)).json.items.some((x: any) => x.id === id));
  assert.ok((await call("GET", "/bookmarks?tag=long-read")).json.items.some((x: any) => x.id === id));
  const again = await call("POST", "/bookmarks", { url: "https://unreachable.invalid/essay", tags: ["more"] });
  assert.equal(again.json.id, id, "saving again merges");
  assert.equal(again.json.existing, true);
  const u = await call("PATCH", `/bookmarks/${id}`, { note: "second", favourite: true });
  assert.equal(u.json.note, "second");
  const trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Earlier version of An essay"));
  assert.ok((await call("GET", "/bookmarks/tags")).json.items.some((t: any) => t.tag === "long-read" && t.count === 1));
  assert.equal((await call("POST", "/bookmarks/tags/rename", { from: "long-read", to: "essays" })).status, 200);
  assert.deepEqual((await call("GET", `/bookmarks/${id}`)).json.tags.sort(), ["essays", "more"]);
  assert.equal((await call("PATCH", `/bookmarks/collections/${col.json.id}`, { name: "Later" })).json.name, "Later");
  assert.ok((await call("GET", "/bookmarks/collections")).json.items.some((c: any) => c.name === "Later"));
  assert.equal((await call("DELETE", `/bookmarks/collections/${col.json.id}`)).status, 200);
  assert.equal((await call("DELETE", `/bookmarks/${id}`)).status, 200);
  assert.equal((await call("GET", `/bookmarks/${id}`)).status, 404);
});

test("a bookmark's saved page comes back as text", async () => {
  const add = await call("POST", "/bookmarks", { url: "https://unreachable.invalid/saved" });
  const uid = (sql(s.dataDir, "SELECT id FROM user WHERE email = ?", A) as any[])[0].id;
  sql(s.dataDir, "INSERT INTO bookmarks_content (user_id, item_id, html, text, words, created_at) VALUES (?, ?, ?, ?, 3, ?)", uid, add.json.id, "<h2>Title</h2><p>Some <b>bold</b> words</p>", "Title Some bold words", new Date().toISOString());
  const got = await call("GET", `/bookmarks/${add.json.id}?withText=true`);
  assert.match(got.json.text, /## Title/);
  assert.match(got.json.text, /Some \*\*bold\*\* words/);
  assert.equal((await call("GET", `/bookmarks/${add.json.id}`)).json.text, undefined);
});

test("adding a private address is refused and never fetched", async () => {
  const r = await call("POST", "/bookmarks", { url: `${fakeBase}/x` });
  assert.equal(r.status, 403, r.text);
  assert.equal(fakeHits, 0);
});

test("local copies fetch public addresses only, even for an admin", async () => {
  const uid = (sql(s.dataDir, "SELECT id FROM user WHERE email = ?", A) as any[])[0].id;
  const now = new Date().toISOString();
  sql(
    s.dataDir,
    "INSERT INTO bookmarks_items (id, user_id, url, url_key, title, description, kind, site, host, image, source_image, author, note, favourite, status, created_at, updated_at) VALUES ('cp1', ?, ?, 'k-cp1', 'Picture', '', 'image', '', '127.0.0.1', ?, ?, '', '', 0, 'saved', ?, ?)",
    uid,
    `${fakeBase}/page`,
    `${fakeBase}/x.png`,
    `${fakeBase}/x.png`,
    now,
    now,
  );
  const r = await req(s.base, "POST", "/api/bookmarks/items/cp1/copy", { cookie, body: { mode: "image" } });
  assert.equal(r.status, 202, r.text);
  let status = "";
  for (let i = 0; i < 50 && status !== "failed" && status !== "done"; i++) {
    await new Promise((res) => setTimeout(res, 100));
    status = (sql(s.dataDir, "SELECT copy_status FROM bookmarks_items WHERE id = 'cp1'") as any[])[0].copy_status;
  }
  assert.equal(status, "failed");
  assert.equal(fakeHits, 0);
});

test("another person's bookmarks; deleting needs the tick", async () => {
  const add = await call("POST", "/bookmarks", { url: "https://unreachable.invalid/mine" });
  const b = insertToken(s.dataDir, B, { scopes: { bookmarks: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", `/bookmarks/${add.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("PATCH", `/bookmarks/${add.json.id}`, { note: "x" }, b)).status, 404);
  assert.equal((await call("DELETE", `/bookmarks/${add.json.id}`, undefined, b)).status, 404);
  assert.equal((await call("GET", "/bookmarks", undefined, b)).json.items.length, 0);
  const w = insertToken(s.dataDir, A, { scopes: { bookmarks: "write" } }).token;
  assert.equal((await call("DELETE", `/bookmarks/${add.json.id}`, undefined, w)).status, 403);
});

test("saving a link again keeps the new note with the old one", async () => {
  const first = await call("POST", "/bookmarks", { url: "https://unreachable.invalid/shed-guide", note: "for the shed" });
  assert.equal(first.status, 200, first.text);
  const again = await call("POST", "/bookmarks", { url: "https://unreachable.invalid/shed-guide", note: "read section 3 before Friday" });
  assert.equal(again.json.existing, true);
  assert.equal(again.json.note, "for the shed\nread section 3 before Friday");
  const same = await call("POST", "/bookmarks", { url: "https://unreachable.invalid/shed-guide", note: "for the shed" });
  assert.equal(same.json.note, "for the shed\nread section 3 before Friday", "a note it already has isn't added twice");
});
