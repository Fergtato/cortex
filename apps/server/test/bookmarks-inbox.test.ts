import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { findLinks } from "../../../modules/bookmarks/shared/links";
import { createUser, req, signIn, signUp, startServer, type TestServer } from "./harness";

const urls = (t: string) => findLinks(t).links.map((l) => l.url);

test("links come out of running text, once each, without the punctuation", () => {
  const r = findLinks("Look (https://a.example/one), https://a.example/two.\nhttps://www.a.example/one?utm_source=x and https://en.example/wiki/Fish_(food) https://user:pw@b.example/ ftp://c.example");
  assert.deepEqual(r.links.map((l) => l.url), ["https://a.example/one", "https://a.example/two", "https://en.example/wiki/Fish_(food)"]);
  assert.equal(r.repeats, 1);
  assert.deepEqual(urls("nothing here"), []);
  assert.deepEqual(urls("[see this] https://a.example/x"), ["https://a.example/x"], "text that starts like JSON");
});

test("a browser's bookmarks file keeps titles and tags", () => {
  const r = findLinks(`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Food</H3><DL><DT><A HREF="https://a.example/?a=1&amp;b=2" ADD_DATE="1" TAGS="Tea,Quick">Tea &amp; <b>cake</b></A><DT><A HREF="javascript:void(0)">x</A></DL>`);
  assert.deepEqual(r.links, [{ url: "https://a.example/?a=1&b=2", title: "Tea & cake", tags: ["tea", "quick"] }]);
});

test("CSV exports: Raindrop, Pocket and a YouTube playlist", () => {
  assert.deepEqual(findLinks('id,title,note,url,tags,cover\n1,"One, ""two""","line\nbreak",https://a.example/1,"x, y",https://img.example/c.png\n').links, [{ url: "https://a.example/1", title: 'One, "two"', tags: ["x", "y"] }]);
  assert.deepEqual(findLinks("title,url,time_added,tags,status\r\nA,https://a.example/2,1,p|q,unread\r\n").links, [{ url: "https://a.example/2", title: "A", tags: ["p", "q"] }]);
  assert.deepEqual(urls("Video ID,Playlist Video Creation Timestamp\ndQw4w9WgXcQ,2026-01-01\nbad,2026\n"), ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
});

test("JSON exports: Instagram's saved posts, and only the saved videos from TikTok", () => {
  const ig = { saved_saved_media: [{ title: "someone", string_map_data: { "Saved on": { href: "https://www.instagram.com/p/abc/", timestamp: 1 } } }] };
  assert.deepEqual(findLinks(JSON.stringify(ig)).links, [{ url: "https://www.instagram.com/p/abc/", title: "someone" }]);
  const tt = { Activity: { "Video Browsing History": { VideoList: [{ Link: "https://www.tiktokv.com/share/video/1/" }] }, "Favorite Videos": { FavoriteVideoList: [{ Date: "x", Link: "https://www.tiktokv.com/share/video/2/" }] } } };
  assert.deepEqual(urls(JSON.stringify(tt)), ["https://www.tiktokv.com/share/video/2/"]);
});

let s: TestServer;
let cookie: string;
let fake: Server;
let hits = 0;
before(async () => {
  fake = createServer((_q, r) => {
    hits++;
    r.end("<title>Private</title>");
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  s = await startServer({ PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, "owner@example.test", "owner-pass-123456");
});
after(async () => {
  await s.stop();
  fake.close();
});
const call = (method: string, path: string, body?: unknown, c = cookie) => req(s.base, method, `/api/bookmarks${path}`, { cookie: c, body });

test("a dump lands in the inbox in order, is read afterwards, and leaves known links alone", async () => {
  const known = await call("POST", "/items", { url: "https://unreachable.invalid/known", title: "Known", tags: ["mine"] });
  assert.equal(known.status, 201, known.text);
  const priv = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/x`;
  const r = await call("POST", "/inbox/import", {
    links: [{ url: "https://unreachable.invalid/1", title: "First", tags: ["Tea"] }, { url: "https://unreachable.invalid/2" }, { url: "https://unreachable.invalid/known", tags: ["other"] }, { url: "https://www.unreachable.invalid/1?utm_source=a" }, { url: priv }],
  });
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(r.json, { added: 3, existing: 2 });
  let items: any[] = [];
  for (let i = 0; i < 100; i++) {
    items = (await call("GET", "/library")).json.items;
    if (!items.some((x) => x.reading)) break;
    await new Promise((res) => setTimeout(res, 100));
  }
  assert.ok(!items.some((x) => x.reading), "every link gets read, even ones that can't be");
  assert.equal(hits, 0, "private addresses are never fetched");
  const inbox = items.filter((x) => x.status === "inbox").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  assert.equal(inbox.length, 3);
  const first = inbox.find((x) => x.title === "First");
  assert.deepEqual(first.tags, ["tea"]);
  const kept = items.find((x) => x.id === known.json.item.id);
  assert.equal(kept.status, "saved");
  assert.deepEqual(kept.tags, ["mine"]);

  const col = (await call("POST", "/categories", { name: "Food" })).json.id;
  const done = await call("PATCH", `/items/${first.id}`, { status: "saved", categoryIds: [col], tags: ["tea", "quick"] });
  assert.equal(done.json.status, "saved");
  assert.deepEqual(done.json.categoryIds, [col]);
  const backup = (await call("GET", "/backup")).json;
  assert.equal((await call("POST", "/backup", { mode: "replace", data: backup })).status, 200);
  assert.equal((await call("GET", "/library")).json.items.filter((x: any) => x.status === "inbox").length, 2, "a backup keeps the inbox");
});

test("imports are checked and belong to one person", async () => {
  assert.equal((await call("POST", "/inbox/import", { links: [{ url: "javascript:alert(1)" }] })).status, 400);
  assert.equal((await call("POST", "/inbox/import", { links: [] })).status, 400);
  assert.equal((await req(s.base, "POST", "/api/bookmarks/inbox/import", { body: { links: [{ url: "https://a.example" }] } })).status, 401);
  await createUser(s.base, cookie, "other@example.test", "other-pass-123456");
  const other = await signIn(s.base, "other@example.test", "other-pass-123456");
  assert.equal((await call("GET", "/library", undefined, other)).json.items.length, 0);
});
