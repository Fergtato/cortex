import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { req, signUp, startServer, type TestServer } from "./harness";

// Search finds the things that hold other things (collections, lists, trips), so notes can link to them.

let s: TestServer;
let cookie: string;
before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, "owner@example.test", "owner-pass-123456");
});
after(() => s.stop());

const call = (method: string, path: string, body?: unknown) => req(s.base, method, `/api${path}`, { cookie, body });
const hrefs = async (q: string) => ((await call("GET", `/search?q=${q}`)).json.hits as { href: string }[]).map((h) => h.href);

test("bookmark collections, watchlist lists and trips are found by name", async () => {
  const made = [
    await call("POST", "/bookmarks/categories", { name: "Marmalade links" }),
    await call("POST", "/watchlist/lists", { name: "Marmalade films" }),
    await call("POST", "/outfits/trips", { name: "Marmalade trip", start: "2027-01-02", end: "2027-01-04", outfitIds: [], itemIds: [], packed: [], notes: "" }),
  ];
  for (const r of made) assert.ok(r.status < 300, r.text);
  const found = await hrefs("marmalade");
  for (const start of ["/bookmarks/c/", "/watchlist/lists/", "/outfits/t/"]) assert.ok(found.some((h) => h.startsWith(start)), `${start} in ${found}`);
});
