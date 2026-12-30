import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { commonsHit, interleave, pagePicture } from "../src/images";
import { req, signUp, startServer, type TestServer } from "./harness";

/* Core's image search and "from a link", with one fake answering for Openverse (/ov), Commons (/wm) and a web page. */

const UUID = "11111111-2222-4333-8444-555555555555";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
let s: TestServer;
let fake: Server;
let base: string;
let cookie: string;
let commonsDown = false;
const seen: string[] = [];

const wm = (id: number) => ({ pageid: id, index: 1, title: "File:Old lighthouse.jpg", imageinfo: [{ url: "https://img.test/o.jpg", thumburl: "https://img.test/t.jpg", width: 10, height: 10, descriptionurl: "https://commons.test/p", extmetadata: { Artist: { value: '<a href="x">Ann &amp; Bo</a>' }, LicenseShortName: { value: "CC BY 4.0" } } }] });

before(async () => {
  fake = createServer((rq, rs) => {
    const u = new URL(rq.url!, "http://x");
    seen.push(decodeURIComponent(rq.url!));
    const json = (j: unknown, code = 200) => (rs.writeHead(code, { "content-type": "application/json" }), rs.end(JSON.stringify(j)));
    if (u.pathname === "/ov/v1/images/") return json({ page_count: 2, results: [{ id: UUID, title: "Lighthouse", thumbnail: "https://img.test/a.jpg", license: "by", license_version: "4.0" }] });
    if (u.pathname === "/wm/w/api.php") return commonsDown ? json({ error: { code: "cirrussearch-too-busy-error" } }) : json({ query: { pages: { 7: wm(7) } } });
    if (u.pathname === "/page") return rs.writeHead(200, { "content-type": "text/html" }), rs.end('<head><meta content="/pic.png" property="og:image"></head>');
    if (u.pathname === "/pic.png") return rs.writeHead(200, { "content-type": "image/png" }), rs.end(PNG);
    rs.writeHead(200, { "content-type": "text/html" });
    rs.end("<p>No picture</p>");
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  s = await startServer({ OPENVERSE_API_BASE: `${base}/ov`, WIKIMEDIA_API_BASE: `${base}/wm`, PROXY_PRIVATE_NETWORKS: "true" });
  cookie = await signUp(s.base, "owner@example.test", "owner-pass-123456");
});
after(async () => {
  await s?.stop();
  fake?.close();
});
const call = (method: string, path: string, body?: unknown) => req(s.base, method, `/api/images${path}`, { cookie, body });

test("search needs a session", async () => assert.equal((await req(s.base, "GET", "/api/images/search?q=x", {})).status, 401));

test("search takes turns between sources, and a filter reaches each one", async () => {
  const r = await call("GET", "/search?q=lighthouse&kind=drawing");
  assert.deepEqual(r.json.results.map((h: any) => h.id), [`openverse:${UUID}`, "wikimedia:7"]);
  assert.deepEqual([r.json.results[1].title, r.json.results[1].creator, r.json.hasMore], ["Old lighthouse", "Ann & Bo", true]);
  assert.ok(seen.some((x) => x.includes("category=illustration,digitized_artwork")));
  assert.ok(seen.some((x) => x.includes("filetype:drawing")));
});

test("one source being busy leaves the other's results; only that one asked says so", async () => {
  commonsDown = true;
  assert.equal((await call("GET", "/search?q=lighthouse")).json.results.length, 1);
  const r = await call("GET", "/search?q=lighthouse&source=wikimedia");
  assert.deepEqual([r.status, r.json.error], [503, "Image search is busy. Try again in a minute."]);
  commonsDown = false;
});

test("a link keeps the picture, and a page link keeps the page's picture", async () => {
  for (const p of ["/pic.png", "/page"]) {
    const r = await call("POST", "/url", { url: base + p });
    assert.match(r.json.ref, /^cortex-file:/, p);
  }
  assert.equal((await call("POST", "/url", { url: `${base}/nothing` })).status, 422);
});

test("only known results can be kept, by id", async () => {
  for (const id of ["https://evil.test/x.png", "openverse:../../x", "wikimedia:7|8", "other:1", 5]) assert.ok((await call("POST", "/keep", { id })).status >= 400, String(id));
});

test("page pictures are found in any attribute order and made absolute", () => {
  assert.equal(pagePicture(`<meta property='og:image' content='/a.png?x=1&amp;y=2'>`, "https://x.test/p/q"), "https://x.test/a.png?x=1&y=2");
  assert.equal(pagePicture(`<meta property="og:image" content="javascript:alert(1)"><meta name="twitter:image" content="b.png">`, "https://x.test/p/"), "https://x.test/p/b.png");
  assert.equal(pagePicture(`<meta property="og:title" content="x">`, "https://x.test"), null);
});

test("helpers", () => {
  assert.deepEqual(interleave([[1, 2, 3], [9]]), [1, 9, 2, 3]);
  assert.equal(commonsHit({ pageid: 1, title: "File:x.jpg", imageinfo: [{ thumburl: "http://plain.test/x" }] }), null);
});
