import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let fake: Server;
let cookie: string;
let full: string;

const doc = { key: "/works/OL123W", title: "The Long Walk", author_name: ["Ada Writer"], cover_i: 42, first_publish_year: 1979, number_of_pages_median: 320 };

before(async () => {
  fake = createServer((rq, rs) => {
    const url = new URL(rq.url!, "http://x");
    const send = (code: number, body: unknown) => {
      rs.writeHead(code, { "content-type": "application/json" });
      rs.end(JSON.stringify(body));
    };
    if (url.pathname === "/search.json") return send(200, { numFound: 1, docs: [doc] });
    if (url.pathname === "/works/OL123W.json") return send(200, { title: "The Long Walk", description: "A walk.", subjects: ["Walking"] });
    return send(404, {});
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  // The owner is an admin with private networks allowed, so the fake (on 127.0.0.1) answers.
  s = await startServer({ OPEN_LIBRARY_BASE: `http://127.0.0.1:${(fake.address() as AddressInfo).port}`, PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { books: "write" }, allow_delete: 1 }).token;
});
after(async () => {
  await s.stop();
  fake.close();
});

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });

test("search, read, file and update a book", async () => {
  const r = await call("GET", "/books/search?q=long+walk");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.items[0].key, "OL123W");
  const w = await call("GET", "/books/works/OL123W");
  assert.equal(w.json.description, "A walk.");
  assert.equal(w.json.inLibrary, false);
  const add = await call("PUT", "/books/library/OL123W", { status: "reading" });
  assert.equal(add.status, 200, add.text);
  assert.equal(add.json.startedAt, (await call("GET", "/books/library")).json.items[0].startedAt);
  assert.equal(add.json.url, "/books/w/OL123W");
  const upd = await call("PATCH", "/books/library/OL123W", { rating: 4, pagesRead: 120 });
  assert.equal(upd.json.rating, 4);
  assert.equal(upd.json.pagesRead, 120);
  const done = await call("PATCH", "/books/library/OL123W", { status: "read", finished: "2026-12-20" });
  assert.equal(done.json.status, "read");
  assert.equal(done.json.finishedAt, "2026-12-20");
  assert.equal((await call("GET", "/books/library?status=read")).json.items.length, 1);
});

test("removing needs the tick and goes to Trash; others can't see it", async () => {
  await call("PUT", "/books/library/OL123W", { status: "want" });
  const b = insertToken(s.dataDir, B, { scopes: { books: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", "/books/library", undefined, b)).json.items.length, 0);
  assert.equal((await call("PATCH", "/books/library/OL123W", { rating: 1 }, b)).status, 404);
  assert.equal((await call("DELETE", "/books/library/OL123W", undefined, b)).status, 404);
  const w = insertToken(s.dataDir, A, { scopes: { books: "write" } }).token;
  assert.equal((await call("DELETE", "/books/library/OL123W", undefined, w)).status, 403);
  assert.equal((await call("DELETE", "/books/library/OL123W")).status, 200);
  const trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "The Long Walk"));
  assert.equal((await call("GET", "/books/works/nope")).status, 400);
});

test("collections: a book needn't be in the library; deleting one can be undone; others can't see it", async () => {
  await call("DELETE", "/books/library/OL123W");
  const c = await call("POST", "/books/collections", { name: "Holiday reading" });
  assert.equal(c.status, 200, c.text);
  const add = await call("PUT", `/books/collections/${c.json.id}/books/OL123W`);
  assert.equal(add.status, 200, add.text);
  assert.equal((await call("PUT", `/books/collections/${c.json.id}/books/OL123W`)).json.books.length, 1, "adding twice keeps one");
  assert.deepEqual(add.json.books[0].authors, ["Ada Writer"]);
  const mine = async () => (await req(s.base, "GET", "/api/books/collections", { cookie })).json.collections;
  const backup = (await req(s.base, "GET", "/api/books/backup", { cookie })).json;

  const b = insertToken(s.dataDir, B, { scopes: { books: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", "/books/collections", undefined, b)).json.items.length, 0);
  assert.equal((await call("PUT", `/books/collections/${c.json.id}/books/OL123W`, undefined, b)).status, 404);

  const gone = await req(s.base, "DELETE", `/api/books/collections/${c.json.id}`, { cookie });
  assert.equal(gone.status, 204);
  assert.equal((await mine()).length, 0);
  const t = ((await req(s.base, "GET", "/api/trash", { cookie })).json.items as any[]).find((x) => x.title === "Holiday reading");
  assert.equal((await req(s.base, "POST", `/api/trash/${t.id}/restore`, { cookie })).status, 200);
  assert.equal((await mine())[0].books.length, 1, "Undo brings its books back too");

  const back = await req(s.base, "POST", "/api/books/backup", { cookie, body: { mode: "replace", data: backup } });
  assert.equal(back.status, 200, back.text);
  assert.equal((await mine())[0].books[0].title, "The Long Walk", "a backup carries collections");
});

test("global search: the library first, and what isn't in it from the catalogue", async () => {
  const more = (apps: string) => req(s.base, "GET", `/api/search/catalogue?q=long+walk&apps=${apps}`, { cookie });
  assert.deepEqual((await more("books")).json.hits.map((h: any) => [h.title, h.href]), [["The Long Walk", "/books/w/OL123W"]]);
  assert.equal((await more("lists")).json.hits.length, 0, "only apps that are on are asked");
  await call("PUT", "/books/library/OL123W", {});
  assert.equal((await more("books")).json.hits.length, 0, "already saved");
  assert.ok((await req(s.base, "GET", "/api/search?q=long+walk", { cookie })).json.hits.some((h: any) => h.source === "books"));
});
