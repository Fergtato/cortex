import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { seerrSeasons } from "../../../modules/watchlist/server/seerr";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

/*
 * Watchlist over the API, against one fake that answers as both TMDB and a
 * Seerr on 127.0.0.1. The owner is an admin with private networks allowed,
 * so their saved Seerr connection works even though API tokens are always
 * denied private addresses.
 */

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let fake: Server;
let fakeBase: string;
let cookie: string;
let full: string;
const seerrRequests: any[] = [];

const movie = { id: 550, title: "Fight Club", release_date: "1999-10-15", runtime: 139, genres: [{ id: 18, name: "Drama" }], original_language: "en", status: "Released", poster_path: "/p.jpg", overview: "A film." };
const show = {
  id: 1399,
  name: "Shoreline",
  first_air_date: "2024-01-01",
  episode_run_time: [50],
  genres: [{ id: 18, name: "Drama" }],
  original_language: "en",
  status: "Returning Series",
  seasons: [{ season_number: 1, episode_count: 3, air_date: "2024-01-01", name: "Season 1" }],
  last_episode_to_air: { season_number: 1, episode_number: 3, air_date: "2024-01-15", runtime: 50 },
  next_episode_to_air: null,
  number_of_episodes: 3,
  overview: "A show.",
};
const episodes = [1, 2, 3].map((n) => ({ episode_number: n, air_date: `2024-01-0${n}`, runtime: 50, name: `E${n}` }));

before(async () => {
  fake = createServer((rq, rs) => {
    const url = new URL(rq.url!, "http://x");
    const send = (code: number, body: unknown) => {
      rs.writeHead(code, { "content-type": "application/json" });
      rs.end(JSON.stringify(body));
    };
    const p = url.pathname;
    if (p.startsWith("/api/v1/")) {
      if (p === "/api/v1/auth/me") return send(200, { id: 1, displayName: "Owner" });
      if (p === "/api/v1/status") return send(200, { version: "2.0.0" });
      if (p === "/api/v1/request" && rq.method === "POST") {
        let body = "";
        rq.on("data", (d) => (body += d));
        rq.on("end", () => {
          seerrRequests.push(JSON.parse(body));
          send(201, { id: 1 });
        });
        return;
      }
      return send(404, { message: "Not found" });
    }
    if (p === "/movie/550") return send(200, movie);
    if (p === "/tv/1399") return send(200, show);
    if (p === "/tv/1399/season/1") return send(200, { episodes });
    if (p.startsWith("/search/")) return send(200, { page: 1, total_pages: 1, total_results: 2, results: [{ ...movie, media_type: "movie", genre_ids: [18] }, { ...show, media_type: "tv", genre_ids: [18] }] });
    if (p.startsWith("/genre/")) return send(200, { genres: [{ id: 18, name: "Drama" }] });
    return send(404, { status_message: "Not found" });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  s = await startServer({ TMDB_API_BASE: fakeBase, TMDB_API_KEY: "test-key", PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { watchlist: "write" }, allow_delete: 1 }).token;
});
after(async () => {
  await s.stop();
  fake.close();
});

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });

test("search and read a title", async () => {
  const r = await call("GET", "/watchlist/search?q=fight");
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.items.some((m: any) => m.type === "movie" && m.tmdbId === 550 && m.title === "Fight Club"));
  const t = await call("GET", "/watchlist/titles/movie/550");
  assert.equal(t.status, 200, t.text);
  assert.equal(t.json.title, "Fight Club");
  assert.equal(t.json.inLibrary, false);
  assert.equal(t.json.url, "/watchlist/movie/550");
});

test("file, rate, watch and remove a film", async () => {
  const add = await call("PUT", "/watchlist/library/movie/550", {});
  assert.equal(add.status, 200, add.text);
  assert.equal(add.json.status, "watchlist");
  const lib = await call("GET", "/watchlist/library?status=watchlist");
  assert.ok(lib.json.items.some((e: any) => e.tmdbId === 550));
  const rated = await call("PATCH", "/watchlist/library/movie/550", { rating: 8 });
  assert.equal(rated.json.rating, 8);
  const w = await call("POST", "/watchlist/library/movie/550/watched", {});
  assert.equal(w.status, 200, w.text);
  assert.equal(w.json.status, "completed");
  assert.equal(w.json.watchedCount, 1);
  const stats = await call("GET", "/watchlist/stats");
  assert.equal(stats.json.movie.lifetime.count, 1);
  assert.equal((await call("DELETE", "/watchlist/library/movie/550")).status, 200);
  assert.equal((await call("GET", "/watchlist/titles/movie/550")).json.inLibrary, false);
  const trash = (await req(s.base, "GET", "/api/trash", { cookie })).json.items;
  assert.ok(trash.some((t: any) => t.title === "Fight Club"));
  assert.equal((await call("PATCH", "/watchlist/library/movie/550", { rating: 3 })).status, 404, "not in the library");
});

test("episodes: watch one, unwatch it, mark a season", async () => {
  await call("PUT", "/watchlist/library/tv/1399", { status: "watching" });
  const one = await call("POST", "/watchlist/library/tv/1399/watched", { season: 1, episode: 1 });
  assert.equal(one.status, 200, one.text);
  assert.equal(one.json.watchedCount, 1);
  const un = await call("POST", "/watchlist/library/tv/1399/unwatch", { season: 1, episode: 1 });
  assert.equal(un.json.watchedCount, 0);
  // The viewing goes to Trash, and restoring it brings it back.
  const t = ((await req(s.base, "GET", "/api/trash", { cookie })).json.items as any[]).find((x) => /S1 E1/.test(x.title));
  assert.ok(t, "unwatching trashes the viewing");
  assert.equal((await req(s.base, "POST", `/api/trash/${t.id}/restore`, { cookie })).status, 200);
  const lib = (await req(s.base, "GET", "/api/watchlist/library", { cookie })).json.entries as any[];
  assert.equal(lib.find((e) => e.tmdbId === 1399).watchedCount, 1, "restored viewing");
  await call("POST", "/watchlist/library/tv/1399/unwatch", { season: 1, episode: 1 });
  const all = await call("POST", "/watchlist/library/tv/1399/watched", { season: 1 });
  assert.equal(all.json.watchedCount, 3);
  assert.equal(all.json.status, "watching", "caught up on a running show");
  const bad = await call("POST", "/watchlist/library/tv/1399/watched", { episode: 2 });
  assert.equal(bad.status, 400);
});

test("up next and lists", async () => {
  const q = await call("POST", "/watchlist/up-next", { type: "movie", tmdbId: 550 });
  assert.equal(q.status, 200, q.text);
  assert.ok((await call("GET", "/watchlist/up-next")).json.items.some((e: any) => e.tmdbId === 550));
  assert.equal((await call("DELETE", "/watchlist/up-next/movie/550")).status, 200);
  assert.ok(!(await call("GET", "/watchlist/up-next")).json.items.some((e: any) => e.tmdbId === 550));
  const l = await call("POST", "/watchlist/lists", { name: "Rainy days" });
  assert.equal(l.status, 200, l.text);
  const added = await call("PUT", `/watchlist/lists/${l.json.id}/titles`, { type: "movie", tmdbId: 550 });
  assert.equal(added.status, 200, added.text);
  let lists = await call("GET", "/watchlist/lists");
  assert.equal(lists.json.items.find((x: any) => x.id === l.json.id).titles[0].title, "Fight Club");
  assert.equal((await call("PATCH", `/watchlist/lists/${l.json.id}`, { name: "Sundays" })).json.name, "Sundays");
  assert.equal((await call("DELETE", `/watchlist/lists/${l.json.id}/titles/movie/550`)).status, 200);
  assert.equal((await call("DELETE", `/watchlist/lists/${l.json.id}`)).status, 200);
  lists = await call("GET", "/watchlist/lists");
  assert.ok(!lists.json.items.some((x: any) => x.id === l.json.id));
  assert.equal((await call("PATCH", "/watchlist/lists/nope", { name: "x" })).status, 404);
  assert.equal((await call("GET", "/watchlist/upcoming")).status, 200);
});

test("filing a title asks the owner's saved Seerr, despite the token's network rules", async () => {
  const put = await req(s.base, "PUT", "/api/watchlist/integrations/seerr", { cookie, body: { url: fakeBase, apiKey: "seerr-key", autoRequest: true } });
  assert.equal(put.status, 200, put.text);
  await call("DELETE", "/watchlist/library/movie/550");
  seerrRequests.length = 0;
  await call("PUT", "/watchlist/library/movie/550", { status: "watchlist" });
  for (let i = 0; i < 40 && !seerrRequests.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(seerrRequests.length, 1);
  assert.equal(seerrRequests[0].mediaId, 550);
});

test("one season can be requested on Seerr, and nothing vaguer", async () => {
  seerrRequests.length = 0;
  const ask = (body: unknown) => req(s.base, "POST", "/api/watchlist/integrations/seerr/request/tv/1399", { cookie, body });
  const r = await ask({ seasons: 2 });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(seerrRequests[0].seasons, [2]);
  assert.equal((await ask({ seasons: 0 })).status, 400, "a bad season isn't taken as all of them");
  assert.equal(seerrRequests.length, 1);
});

test("season states come from Seerr's library first, then its newest request", () => {
  const raw = {
    mediaInfo: {
      seasons: [{ seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 4 }, { seasonNumber: 3, status: 1 }],
      requests: [
        { createdAt: "2026-02-01", status: 1, seasons: [{ seasonNumber: 3, status: 1 }] },
        { createdAt: "2026-01-01", status: 3, seasons: [{ seasonNumber: 3, status: 1 }, { seasonNumber: 4, status: 1 }] },
        { createdAt: "2026-03-01", status: 2, is4k: true, seasons: [{ seasonNumber: 5, status: 2 }] },
      ],
    },
  };
  assert.deepEqual(seerrSeasons(raw), { 1: "available", 2: "partial", 3: "pending", 4: "declined" });
  assert.deepEqual(seerrSeasons({}), {});
});

test("another person's library; deleting needs the tick", async () => {
  await call("PUT", "/watchlist/library/movie/550", {});
  const b = insertToken(s.dataDir, B, { scopes: { watchlist: "write" }, allow_delete: 1 }).token;
  assert.equal((await call("GET", "/watchlist/library", undefined, b)).json.items.length, 0);
  assert.equal((await call("DELETE", "/watchlist/library/movie/550", undefined, b)).status, 404);
  const w = insertToken(s.dataDir, A, { scopes: { watchlist: "write" } }).token;
  assert.equal((await call("DELETE", "/watchlist/library/movie/550", undefined, w)).status, 403);
});
