import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import Database from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";
import { musicServer } from "../../../modules/music/server";
import { insertToken } from "./db";
import { createUser, req, signIn, signUp, startServer, type TestServer } from "./harness";

/*
 * Music through API tokens, against one fake answering for Deezer (/dz),
 * MusicBrainz (/mb) and Lidarr (/lidarr) on 127.0.0.1. The owner is an admin
 * with private networks allowed, so their saved Lidarr answers; a token's own
 * input addresses stay under deny.
 */

const A = "owner@example.test";
const B = "other@example.test";
const MBID = "11111111-2222-4333-8444-555555555555";
const RG = "66666666-7777-4888-8999-000000000000";
const SINGLE = "77777777-8888-4999-8aaa-111111111111";
let singles = false;
let s: TestServer;
let fake: Server;
let fakeBase: string;
let cookie: string;
let full: string;
const seen: { method: string; path: string; body?: any }[] = [];
const lidarrArtists: any[] = [];

before(async () => {
  fake = createServer(async (rq, rs) => {
    const url = new URL(rq.url!, "http://x");
    let raw = "";
    for await (const chunk of rq) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    seen.push({ method: rq.method!, path: url.pathname + url.search, body });
    const send = (code: number, j: unknown) => {
      rs.writeHead(code, { "content-type": "application/json" });
      rs.end(JSON.stringify(j));
    };
    const p = url.pathname;
    // Deezer
    if (p === "/dz/search/artist") return send(200, { data: [{ id: 1, name: "Test Band", nb_fan: 10, nb_album: 1 }] });
    if (p === "/dz/search/album" || p === "/dz/search/track") return send(200, { data: [] });
    if (p === "/dz/artist/1") return send(200, { id: 1, name: "Test Band", nb_fan: 10, nb_album: 1, picture_big: "https://img.test/p.jpg" });
    if (p === "/dz/artist/1/albums") return send(200, { data: [{ id: 10, title: "First", record_type: "album", release_date: "2020-01-01" }], total: 1 });
    if (p === "/dz/album/10") return send(200, { id: 10, title: "First", record_type: "album", release_date: "2020-01-01", artist: { id: 1, name: "Test Band" }, tracks: { data: [{ id: 100, title: "Opener", duration: 200, track_position: 1, disk_number: 1 }] }, genres: { data: [] }, duration: 200 });
    if (p === "/dz/album/11") return send(200, { id: 11, title: "Firstborn", record_type: "album", release_date: "2022-01-01", artist: { id: 1, name: "Test Band" }, tracks: { data: [] }, genres: { data: [] }, duration: 0 });
    // MusicBrainz
    if (p === "/mb/url") return send(200, { relations: [{ "target-type": "artist", artist: { id: MBID } }] });
    if (p === "/mb/release-group") return send(200, { "release-groups": [{ id: RG, title: "First", "primary-type": "Album" }, { id: SINGLE, title: "Opener", "primary-type": "Single" }] });
    // Lidarr
    if (p === "/lidarr/api/v1/system/status") return send(200, { appName: "Lidarr", version: "2.9.0" });
    if (p === "/lidarr/api/v1/qualityprofile") return send(200, [{ id: 1, name: "Any" }]);
    if (p === "/lidarr/api/v1/metadataprofile") return send(200, [{ id: 1, name: "Standard" }]);
    if (p === "/lidarr/api/v1/metadataprofile/1") return send(200, { id: 1, primaryAlbumTypes: [{ albumType: { name: "Single" }, allowed: singles }] });
    if (p === "/lidarr/api/v1/rootfolder") return send(200, [{ path: "/music" }]);
    if (p === "/lidarr/api/v1/artist/lookup") return send(200, [{ foreignArtistId: MBID, artistName: "Test Band" }]);
    if (p === "/lidarr/api/v1/artist" && rq.method === "GET") return send(200, lidarrArtists);
    if (p === "/lidarr/api/v1/artist" && rq.method === "POST") {
      const a = { ...body, id: 5, monitored: true, statistics: { albumCount: 1 } };
      lidarrArtists.push(a);
      return send(201, a);
    }
    if (p === "/lidarr/api/v1/artist/5" && rq.method === "DELETE") {
      lidarrArtists.length = 0;
      return send(200, {});
    }
    if (p === "/lidarr/api/v1/artist/5") return send(200, lidarrArtists[0] ?? {});
    if (p === "/lidarr/api/v1/album") return send(200, [{ id: 50, foreignAlbumId: RG, title: "First", monitored: false, statistics: {} }]);
    if (p === "/lidarr/api/v1/album/monitor" || p === "/lidarr/api/v1/command") return send(200, {});
    return send(404, {});
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  s = await startServer({ DEEZER_API_BASE: `${fakeBase}/dz`, MUSICBRAINZ_API_BASE: `${fakeBase}/mb`, PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  const conn = await req(s.base, "PUT", "/api/music/lidarr", { cookie, body: { url: `${fakeBase}/lidarr`, apiKey: "test-key" } });
  assert.equal(conn.status, 200, conn.text);
  full = insertToken(s.dataDir, A, { scopes: { music: "write", bookmarks: "write" }, allow_delete: 1 }).token;
});
after(async () => {
  await s.stop();
  fake.close();
});

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });

test("search, read and add an artist to Lidarr, request an album, remove", async () => {
  const r = await call("GET", "/music/search?q=test+band&type=artist");
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.artists[0].id, 1);
  const art = await call("GET", "/music/artists/1");
  assert.equal(art.status, 200, art.text);
  assert.equal(art.json.albums[0].title, "First");
  assert.equal(art.json.library, null);
  const alb = await call("GET", "/music/albums/10");
  assert.equal(alb.json.tracks[0].title, "Opener");

  const add = await call("POST", "/music/library/artists", { deezerId: 1, monitor: "none", search: false });
  assert.equal(add.status, 200, add.text);
  assert.equal(add.json.inLidarr, true);
  const post = seen.find((x) => x.method === "POST" && x.path.startsWith("/lidarr/api/v1/artist"));
  assert.ok(post, "the owner's Lidarr received the add");
  assert.equal(post!.body.addOptions.monitor, "none");
  assert.equal(post!.body.rootFolderPath, "/music");

  const lib = await call("GET", "/music/library");
  assert.equal(lib.json.items[0].name, "Test Band");
  assert.equal(lib.json.lidarr.connected, true);

  const reqA = await call("POST", "/music/albums/10/request");
  assert.equal(reqA.status, 200, reqA.text);
  assert.equal(reqA.json.result, "requested");
  assert.ok(seen.some((x) => x.path.startsWith("/lidarr/api/v1/album/monitor") && x.body.albumIds[0] === 50));

  const refused = await call("DELETE", `/music/library/artists/${add.json.id}`);
  assert.equal(refused.status, 400, "in Lidarr: needs fromLidarr");
  const del = await call("DELETE", `/music/library/artists/${add.json.id}?fromLidarr=true`);
  assert.equal(del.status, 200, del.text);
  const gone = seen.find((x) => x.method === "DELETE");
  assert.match(gone!.path, /deleteFiles=false/);
  assert.equal((await call("GET", "/music/library")).json.items.length, 0);
});

test("one song: its single is requested, never the album without asking", async () => {
  const ask = (title: string) => req(s.base, "POST", "/api/music/library/request-song", { cookie, body: { artistDeezerId: 1, artistName: "Test Band", title } });
  const adds = () => seen.filter((x) => x.method === "POST" && x.path === "/lidarr/api/v1/artist");
  const before = adds().length;
  const none = await ask("First");
  assert.equal(none.status, 200, none.text);
  assert.equal(none.json.result, "album-only", "an album of the same name isn't the song");
  assert.match((await ask("Opener")).json.reason, /metadata profile/);
  assert.equal(adds().length, before, "nothing sent yet");
  singles = true;
  const r = await ask("Opener (feat. Someone)");
  assert.deepEqual(r.json, { result: "requested", title: "Opener" });
  assert.deepEqual(adds().at(-1)!.body.addOptions.albumsToMonitor, [SINGLE]);
});

test("a token's own addresses are still refused on private networks", async () => {
  const before = seen.length;
  const r = await call("POST", "/bookmarks", { url: `${fakeBase}/dz/artist/1` });
  assert.equal(r.status, 403, r.text);
  assert.equal(seen.length, before);
});

test("someone who isn't an admin can't reach a private Lidarr through the API", async () => {
  const other = await signIn(s.base, B, "other-pass-123456");
  const conn = await req(s.base, "PUT", "/api/music/lidarr", { cookie: other, body: { url: `${fakeBase}/lidarr`, apiKey: "k" } });
  assert.notEqual(conn.status, 200, "their own policy refuses private addresses");
  const t = insertToken(s.dataDir, B, { scopes: { music: "write" } }).token;
  const before = seen.filter((x) => x.path.startsWith("/lidarr")).length;
  await call("POST", "/music/library/artists", { deezerId: 1 }, t);
  assert.equal(seen.filter((x) => x.path.startsWith("/lidarr")).length, before);
});

test("an album whose title only starts the same isn't requested instead", async () => {
  seen.length = 0;
  const r = await req(s.base, "POST", "/api/v1/music/albums/11/request", { token: full, body: {} });
  assert.equal(r.status, 400, r.text);
  assert.match(r.text, /match this album|doesn't list this album/);
  assert.ok(!seen.some((x) => x.method !== "GET" && x.path.startsWith("/lidarr")), "nothing is changed in Lidarr");
});

test("artists with names in other scripts stay separate", async () => {
  const other = await signIn(s.base, B, "other-pass-123456");
  for (const name of ["椎名林檎", "宇多田ヒカル"]) {
    const r = await req(s.base, "POST", "/api/music/library/artists", { cookie: other, body: { deezerId: null, name, picture: null, mbid: null, monitor: "none", albums: [], search: false } });
    assert.equal(r.status, 201, r.text);
  }
  const lib = await req(s.base, "GET", "/api/music/library", { cookie: other });
  assert.deepEqual(lib.json.artists.map((a: any) => a.name).filter((n: string) => n !== "Test Band").sort(), ["宇多田ヒカル", "椎名林檎"].sort());
});

test("saved name keys from before are worked out again", async () => {
  const db = new Kysely<any>({ dialect: new SqliteDialect({ database: new Database(":memory:") }) });
  await musicServer.migrations!["0001_init"].up(db);
  const row = (id: string, name: string, name_key: string) => ({ id, user_id: "u", name, name_key, origin: "lidarr", added_at: "", updated_at: "" });
  await db.insertInto("music_artists").values([row("1", "椎名林檎", ""), row("2", "The Beatles", "beatles")]).execute();
  await musicServer.migrations!["0002_name_keys"].up(db);
  const keys = await db.selectFrom("music_artists").select("name_key").orderBy("id").execute();
  assert.deepEqual(keys.map((k) => k.name_key), ["椎名林檎", "beatles"]);
  await db.destroy();
});
