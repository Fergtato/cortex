import { musicApi } from "./api";
import { Hono, type Context, type Next } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, newId, rowsWhere, textMatch, trash, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import { MONITOR_OPTIONS, normName, type ArtistLibraryView, type MonitorOption, type MusicState } from "../shared/types";
import * as dz from "./deezer";
import * as lib from "./library";
import * as lid from "./lidarr";
import * as mb from "./musicbrainz";

/*
 * Music: browse any artist, album or track (Deezer's catalogue), keep a
 * library of artists, and hand them to Lidarr, which downloads them. The
 * library mirrors Lidarr (job every 15 minutes, and when the page asks) so
 * it shows how much of each artist is on disk. Lidarr is refused for the
 * demo account; browsing isn't.
 */

const { T } = lib;
const now = () => new Date().toISOString();

const migrations: Record<string, { up: (db: Kysely<any>) => Promise<void> }> = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.lidarr)
        .addColumn("user_id", "text", (c) => c.primaryKey())
        .addColumn("url", "text", (c) => c.notNull())
        .addColumn("api_key", "text", (c) => c.notNull())
        .addColumn("version", "text")
        .addColumn("quality_profile_id", "integer")
        .addColumn("metadata_profile_id", "integer")
        .addColumn("root_folder", "text")
        .addColumn("monitor", "text", (c) => c.notNull())
        .addColumn("search_on_add", "integer", (c) => c.notNull().defaultTo(1))
        .addColumn("last_sync_at", "text")
        .addColumn("last_error", "text")
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
      await db.schema
        .createTable(T.artists)
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("name_key", "text", (c) => c.notNull())
        .addColumn("mbid", "text")
        .addColumn("deezer_id", "bigint")
        .addColumn("picture", "text")
        .addColumn("banner", "text")
        .addColumn("lidarr_id", "integer")
        .addColumn("monitored", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("status", "text")
        .addColumn("album_count", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("track_files", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("track_wanted", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("track_total", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("size_on_disk", "bigint", (c) => c.notNull().defaultTo(0))
        .addColumn("pending", "text")
        .addColumn("origin", "text", (c) => c.notNull())
        .addColumn("added_at", "text", (c) => c.notNull())
        .addColumn("synced_at", "text")
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("music_artists_user_mbid").on(T.artists).columns(["user_id", "mbid"]).execute();
      await db.schema.createIndex("music_artists_user_deezer").on(T.artists).columns(["user_id", "deezer_id"]).execute();
    },
  },
  // normName used to drop every non-Latin letter, so those artists all shared a blank key
  "0002_name_keys": {
    async up(db: Kysely<any>) {
      for (const r of await db.selectFrom(T.artists).select(["id", "name", "name_key"]).execute()) {
        const key = normName(r.name);
        if (key !== r.name_key) await db.updateTable(T.artists).set({ name_key: key }).where("id", "=", r.id).execute();
      }
    },
  },
};

const MONITORS = MONITOR_OPTIONS.map((m) => m.id) as [MonitorOption, ...MonitorOption[]];
const DEFAULT_MONITORS = MONITORS.filter((m) => m !== "pick") as [Exclude<MonitorOption, "pick">, ...Exclude<MonitorOption, "pick">[]];
const MBID = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const DEEZER_ID = z.number().int().positive().max(1e13);
const HTTPS = z.string().max(1000).regex(/^https:\/\/\S+$/);

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const uid = (c: Context<AppEnv>) => c.get("userId");
  const body = async <S extends z.ZodTypeAny>(c: Context, schema: S): Promise<z.output<S>> => {
    const r = schema.safeParse(await c.req.json().catch(() => null));
    if (!r.success) throw new lib.Invalid(r.error.issues[0]?.message ?? "Invalid request");
    return r.data;
  };
  const intParam = (c: Context, name: string) => {
    const n = Number(c.req.param(name));
    if (!Number.isInteger(n) || n < 0 || n > 1e13) throw new dz.CatalogueError("Not found.", 404);
    return n;
  };
  const rowId = (c: Context) => (c.req.param("id") ?? "").slice(0, 64);
  const noDemo = async (c: Context<AppEnv>, next: Next) => {
    if (c.get("isDemo")) return c.json({ error: "Lidarr isn't available on the demo account." }, 403);
    await next();
  };
  const need = async (c: Context<AppEnv>) => {
    const cr = await lib.creds(ctx, uid(c));
    if (!cr) throw new lib.Invalid("Connect Lidarr first, in Settings → Connections → Lidarr.");
    return cr;
  };

  app.onError((err, c) => {
    if (err instanceof lib.Invalid) return c.json({ error: err.message }, 400);
    if (err instanceof dz.CatalogueError || err instanceof lid.LidarrError || err instanceof mb.MusicBrainzError) return c.json({ error: err.message }, err.status as 400);
    console.error("[music]", err);
    return c.json({ error: "Something went wrong" }, 500);
  });

  /* ---- catalogue (Deezer) ---- */
  app.get("/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    const type = z.enum(["all", "artist", "album", "track"]).catch("all").parse(c.req.query("type"));
    if (q.length < 1) return c.json({ artists: [], albums: [], tracks: [] });
    return c.json(await dz.search(ctx, q, type, type === "all" ? 12 : 50));
  });
  app.get("/artist/:id", async (c) => c.json(await dz.artistDetails(ctx, intParam(c, "id"))));
  app.get("/artist/:id/top", async (c) => c.json(await dz.artistTop(ctx, intParam(c, "id"))));
  app.get("/artist/:id/albums", async (c) => c.json(await dz.artistAlbums(ctx, intParam(c, "id"))));
  app.get("/artist/:id/related", async (c) => c.json(await dz.related(ctx, intParam(c, "id"))));
  app.get("/album/:id", async (c) => c.json(await dz.albumDetails(ctx, intParam(c, "id"))));
  app.get("/preview/:id", async (c) => {
    const url = await dz.preview(ctx, intParam(c, "id"));
    return url ? c.json({ url }) : c.json({ error: "No preview for this track." }, 404);
  });
  app.get("/charts", async (c) => {
    const genre = Number(c.req.query("genre") ?? 0) || 0;
    const [artists, albums, tracks, releases] = await Promise.all([dz.chartArtists(ctx, genre), dz.chartAlbums(ctx, genre), dz.chartTracks(ctx, genre), dz.releases(ctx, genre).catch(() => [])]);
    return c.json({ artists, albums, tracks, releases });
  });
  app.get("/genres", async (c) => c.json(await dz.genres(ctx)));
  app.get("/genre/:id", async (c) => {
    const id = intParam(c, "id");
    const [artists, albums, releases] = await Promise.all([dz.genreArtists(ctx, id), dz.chartAlbums(ctx, id), dz.releases(ctx, id).catch(() => [])]);
    const name = (await dz.genres(ctx)).find((g) => g.id === id)?.name ?? "Genre";
    return c.json({ id, name, artists, albums, releases });
  });

  /* ---- Lidarr connection ---- */
  app.get("/state", async (c) => {
    const s: MusicState = { allowed: !c.get("isDemo"), lidarr: c.get("isDemo") ? null : lib.lidarrInfo(await lib.lidarrRow(ctx.db, uid(c))) };
    return c.json(s);
  });
  app.use("/lidarr/*", noDemo);
  app.use("/lidarr", noDemo);
  const credsBody = z.object({ url: z.string().trim().max(500).optional(), apiKey: z.string().trim().max(200).optional() });
  /** Address and key from the form, falling back to the saved ones. */
  const formCreds = async (c: Context<AppEnv>, b: z.infer<typeof credsBody>): Promise<lid.Creds> => {
    const saved = await lib.creds(ctx, uid(c));
    const url = b.url ? lid.lidarrBase(b.url) : saved?.url;
    const apiKey = b.apiKey || (saved && (!b.url || lid.lidarrBase(b.url) === saved.url) ? saved.apiKey : undefined);
    if (!url || !apiKey) throw new lib.Invalid("Enter Lidarr's address and API key.");
    return { url, apiKey };
  };
  app.post("/lidarr/test", async (c) => {
    const cr = await formCreds(c, await body(c, credsBody));
    return c.json(await lid.status(ctx, cr));
  });
  app.put("/lidarr", async (c) => {
    const b = await body(
      c,
      credsBody.extend({
        qualityProfileId: z.number().int().positive().nullable().optional(),
        metadataProfileId: z.number().int().positive().nullable().optional(),
        rootFolder: z.string().max(500).nullable().optional(),
        monitor: z.enum(DEFAULT_MONITORS).optional(),
        searchOnAdd: z.boolean().optional(),
      }),
    );
    const existing = await lib.lidarrRow(ctx.db, uid(c));
    const cr = await formCreds(c, b);
    const changed = !existing || cr.url !== existing.url || !!b.apiKey;
    const version = changed ? (await lid.status(ctx, cr)).version : existing.version;
    const set: Record<string, unknown> = { url: cr.url, api_key: ctx.secrets.encrypt(cr.apiKey), version, updated_at: now() };
    if (b.qualityProfileId !== undefined) set.quality_profile_id = b.qualityProfileId;
    if (b.metadataProfileId !== undefined) set.metadata_profile_id = b.metadataProfileId;
    if (b.rootFolder !== undefined) set.root_folder = b.rootFolder;
    if (b.monitor !== undefined) set.monitor = b.monitor;
    if (b.searchOnAdd !== undefined) set.search_on_add = b.searchOnAdd ? 1 : 0;
    if (existing) await forUser(ctx.db, uid(c)).updateTable(T.lidarr).set(set).execute();
    else {
      // first connection: pick Lidarr's first profiles and root folder so adding works straight away
      const o = await lid.options(ctx, cr).catch(() => null);
      await forUser(ctx.db, uid(c))
        .insertInto(T.lidarr, {
          quality_profile_id: o?.qualityProfiles[0]?.id ?? null,
          metadata_profile_id: o?.metadataProfiles[0]?.id ?? null,
          root_folder: o?.rootFolders[0]?.path ?? null,
          monitor: "all",
          search_on_add: 1,
          ...set,
          created_at: now(),
        })
        .execute();
    }
    if (changed) void lib.sync(ctx, uid(c)).catch(() => {});
    return c.json(lib.lidarrInfo(await lib.lidarrRow(ctx.db, uid(c))));
  });
  app.delete("/lidarr", async (c) => {
    await forUser(ctx.db, uid(c)).deleteFrom(T.lidarr).execute();
    // artists that only came from Lidarr go with it; ones added here stay
    await forUser(ctx.db, uid(c)).deleteFrom(T.artists).where("origin", "=", "lidarr").execute();
    await forUser(ctx.db, uid(c)).updateTable(T.artists).set({ lidarr_id: null, pending: null, updated_at: now() }).execute();
    return c.json({ ok: true });
  });
  app.get("/lidarr/options", async (c) => c.json(await lid.options(ctx, await need(c))));
  app.get("/lidarr/queue", async (c) => c.json(await lid.queue(ctx, await need(c))));

  /* ---- library ---- */
  const libraryState = async (c: Context<AppEnv>) => {
    const row = c.get("isDemo") ? null : await lib.lidarrRow(ctx.db, uid(c));
    return { artists: await lib.listArtists(ctx.db, uid(c)), lidarr: { connected: !!row, lastSyncAt: row?.last_sync_at ?? null, lastError: row?.last_error ?? null } };
  };
  app.get("/library", async (c) => c.json(await libraryState(c)));
  app.post("/library/sync", noDemo, async (c) => {
    await lib.sync(ctx, uid(c));
    return c.json(await libraryState(c));
  });
  /** The library side of an artist page: the row, the MusicBrainz id and Lidarr's albums. */
  app.get("/library/artist/:deezerId", async (c) => {
    const deezerId = intParam(c, "deezerId");
    const name = (c.req.query("name") ?? "").slice(0, 300);
    const mbid = await lib.resolveMbid(ctx, uid(c), deezerId, name).catch(() => null);
    let row = await lib.findRow(ctx.db, uid(c), { deezerId, mbid, name: mbid ? undefined : name });
    if (row && !row.deezer_id) {
      await forUser(ctx.db, uid(c)).updateTable(T.artists).set({ deezer_id: deezerId, updated_at: now() }).where("id", "=", row.id).execute();
      row = { ...row, deezer_id: deezerId };
    }
    let albums = null;
    const cr = c.get("isDemo") ? null : await lib.creds(ctx, uid(c));
    if (row?.lidarr_id && cr) albums = await lid.albums(ctx, cr, Number(row.lidarr_id)).catch(() => null);
    const view: ArtistLibraryView = { mbid: row?.mbid ?? mbid, entry: row ? lib.toArtist(row) : null, albums };
    return c.json(view);
  });
  /** A library artist without a Deezer page yet (found in Lidarr): find it. */
  app.get("/library/:id/deezer", async (c) => {
    const id = await lib.resolveDeezer(ctx, uid(c), rowId(c));
    return id ? c.json({ deezerId: id }) : c.json({ error: "Couldn't find this artist in the catalogue." }, 404);
  });
  app.get("/release-groups/:mbid", async (c) => {
    const m = MBID.safeParse(c.req.param("mbid"));
    if (!m.success) return c.json({ error: "Not found." }, 404);
    return c.json(await mb.releaseGroups(ctx, m.data));
  });
  const addBody = z.object({
    deezerId: DEEZER_ID.nullable(),
    name: z.string().trim().min(1).max(300),
    picture: HTTPS.nullable(),
    mbid: MBID.nullable(),
    monitor: z.enum(MONITORS),
    albums: z.array(MBID).max(500).default([]),
    search: z.boolean(),
    qualityProfileId: z.number().int().positive().optional(),
    metadataProfileId: z.number().int().positive().optional(),
    rootFolder: z.string().max(500).optional(),
  });
  app.post("/library/artists", async (c) => {
    const b = await body(c, addBody);
    if (c.get("isDemo") && (b.qualityProfileId || b.rootFolder)) return c.json({ error: "Lidarr isn't available on the demo account." }, 403);
    return c.json(await lib.addArtist(ctx, uid(c), b), 201);
  });
  app.post("/library/artists/:id/send", noDemo, async (c) => {
    const b = await body(c, z.object({ monitor: z.enum(MONITORS), albums: z.array(MBID).max(500).default([]), search: z.boolean() }));
    await lib.sendRow(ctx, uid(c), rowId(c), b);
    return c.json(await libraryState(c));
  });
  /** Monitor or stop monitoring albums of an artist in Lidarr, and search for the newly monitored ones. */
  app.post("/library/artists/:id/albums", noDemo, async (c) => {
    const b = await body(c, z.object({ albumIds: z.array(z.number().int().positive()).min(1).max(500), monitored: z.boolean(), search: z.boolean().default(false) }));
    const cr = await need(c);
    const row: any = await forUser(ctx.db, uid(c)).selectFrom(T.artists).selectAll().where("id", "=", rowId(c)).executeTakeFirst();
    if (!row?.lidarr_id) throw new lib.Invalid("That artist isn't in Lidarr.");
    // only albums that belong to this artist
    const mine = new Set((await lid.albums(ctx, cr, Number(row.lidarr_id))).map((a) => a.id));
    const ids = b.albumIds.filter((id) => mine.has(id));
    await lid.setAlbumsMonitored(ctx, cr, ids, b.monitored);
    if (b.monitored && b.search && ids.length) await lid.command(ctx, cr, { name: "AlbumSearch", albumIds: ids });
    await lib.syncOne(ctx, uid(c), cr, row.id, Number(row.lidarr_id));
    return c.json({ ok: true, changed: ids.length });
  });
  app.post("/library/artists/:id/search", noDemo, async (c) => {
    const cr = await need(c);
    const row: any = await forUser(ctx.db, uid(c)).selectFrom(T.artists).selectAll().where("id", "=", rowId(c)).executeTakeFirst();
    if (!row?.lidarr_id) throw new lib.Invalid("That artist isn't in Lidarr.");
    await lid.command(ctx, cr, { name: "ArtistSearch", artistId: Number(row.lidarr_id) });
    return c.json({ ok: true });
  });
  app.post("/library/artists/:id/monitor", noDemo, async (c) => {
    const b = await body(c, z.object({ monitored: z.boolean() }));
    const cr = await need(c);
    const row: any = await forUser(ctx.db, uid(c)).selectFrom(T.artists).selectAll().where("id", "=", rowId(c)).executeTakeFirst();
    if (!row?.lidarr_id) throw new lib.Invalid("That artist isn't in Lidarr.");
    await lid.setArtistMonitored(ctx, cr, Number(row.lidarr_id), b.monitored);
    await lib.syncOne(ctx, uid(c), cr, row.id, Number(row.lidarr_id));
    return c.json({ ok: true });
  });
  /** Removes an artist from the library; `lidarr` also removes it from Lidarr (files stay on disk). */
  app.delete("/library/artists/:id", async (c) => {
    const fromLidarr = c.req.query("lidarr") === "1";
    const id = rowId(c);
    const rows = await rowsWhere(ctx.db, uid(c), T.artists, "id", [id]);
    const row: any = rows[0];
    if (!row) return c.json({ error: "Not found." }, 404);
    if (row.lidarr_id) {
      if (!fromLidarr) throw new lib.Invalid("This artist is in Lidarr. Remove it there too, or stop monitoring it instead.");
      if (c.get("isDemo")) return c.json({ error: "Lidarr isn't available on the demo account." }, 403);
      await lid.deleteArtist(ctx, await need(c), Number(row.lidarr_id));
    }
    trash({ module: "music", kind: "artist", title: String(row.name), rows: { [T.artists]: rows.map((r) => ({ ...r, lidarr_id: null, origin: "cortex" })) } });
    await forUser(ctx.db, uid(c)).deleteFrom(T.artists).where("id", "=", id).execute();
    return c.json(await libraryState(c));
  });
  app.post("/library/request-album", noDemo, async (c) => {
    const b = await body(c, z.object({ artistDeezerId: DEEZER_ID, artistName: z.string().trim().min(1).max(300), title: z.string().trim().min(1).max(300), type: z.enum(["album", "ep", "single", "compile"]).optional(), picture: HTTPS.nullable().default(null) }));
    return c.json({ result: await lib.requestAlbum(ctx, uid(c), b) });
  });

  app.post("/library/request-song", noDemo, async (c) => {
    const b = await body(c, z.object({ artistDeezerId: DEEZER_ID, artistName: z.string().trim().min(1).max(300), title: z.string().trim().min(1).max(300) }));
    return c.json(await lib.requestSong(ctx, uid(c), b));
  });

  /* ---- backup (Settings → Backup): the artists you added ---- */
  app.get("/backup", async (c) => {
    const rows = (await forUser(ctx.db, uid(c)).selectFrom(T.artists).select(["name", "mbid", "deezer_id", "picture", "added_at"]).execute()) as any[];
    return c.json({ artists: rows.map((r) => ({ name: r.name, mbid: r.mbid, deezerId: r.deezer_id === null ? null : Number(r.deezer_id), picture: r.picture, addedAt: r.added_at })) });
  });
  app.post("/backup", async (c) => {
    const b = await body(
      c,
      z.object({
        mode: z.enum(["merge", "replace"]),
        data: z.object({ artists: z.array(z.object({ name: z.string().trim().min(1).max(300), mbid: MBID.nullable().catch(null), deezerId: DEEZER_ID.nullable().catch(null), picture: HTTPS.nullable().catch(null), addedAt: z.string().max(40).catch(now()) })).max(20_000).default([]) }),
      }),
    );
    const u = forUser(ctx.db, uid(c));
    if (b.mode === "replace") await u.deleteFrom(T.artists).where("origin", "=", "cortex").where("lidarr_id", "is", null).execute();
    let added = 0;
    for (const a of b.data.artists) {
      if (await lib.findRow(ctx.db, uid(c), { deezerId: a.deezerId, mbid: a.mbid, name: a.name })) continue;
      await u.insertInto(T.artists, { id: newId(), name: a.name, name_key: normName(a.name), mbid: a.mbid, deezer_id: a.deezerId, picture: a.picture, banner: null, lidarr_id: null, monitored: 0, status: null, album_count: 0, track_files: 0, track_wanted: 0, track_total: 0, size_on_disk: 0, origin: "cortex", added_at: a.addedAt, synced_at: null, updated_at: now() }).execute();
      added++;
    }
    return c.json({ added });
  });

  return app;
}

/** Global search: artists in the library. */
async function search(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const rows = (await forUser(ctx.db, userId).selectFrom(T.artists).select(["id", "name", "deezer_id", "track_files", "track_wanted"]).where(textMatch("name", q)).limit(limit).execute()) as any[];
  return rows.map((r) => ({
    source: "music",
    id: r.id,
    title: r.name,
    snippet: Number(r.track_wanted) > 0 ? `${Number(r.track_files)} of ${Number(r.track_wanted)} tracks downloaded` : "In your library",
    href: r.deezer_id ? `/music/artist/${Number(r.deezer_id)}` : `/music/library/${r.id}`,
    icon: "music",
    score: r.name.toLowerCase().startsWith(q.toLowerCase()) ? 2 : 1,
  }));
}

/** Global search beyond the library: artists, albums and songs on Deezer. A song opens its album. */
async function searchCatalogue(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const r = await dz.search(ctx, q, "all", 4);
  const rows = (await forUser(ctx.db, userId).selectFrom(T.artists).select(["deezer_id"]).execute()) as any[];
  const have = new Set(rows.map((x) => Number(x.deezer_id)));
  const hit = (id: string, title: string, snippet: string, href: string): SearchHit => ({ source: "music", id, title, snippet, href, icon: "music" });
  const artists = r.artists.filter((a) => !have.has(a.id)).slice(0, 2);
  const albums = r.albums.slice(0, 2);
  const songs = r.tracks.filter((t) => t.albumId).slice(0, limit - artists.length - albums.length);
  return [
    ...artists.map((a) => hit(`artist:${a.id}`, a.name, "Artist", `/music/artist/${a.id}`)),
    ...albums.map((a) => hit(`album:${a.id}`, a.title, `Album · ${a.artistName}`, `/music/album/${a.id}`)),
    ...songs.map((t) => hit(`track:${t.id}`, t.title, `Song · ${t.artistName}`, `/music/album/${t.albumId}`)),
  ];
}

export const musicServer: CortexServerModule = {
  id: "music",
  api: musicApi,
  migrations,
  routes,
  search,
  searchCatalogue,
  jobs: [
    {
      // keep the library in step with Lidarr: what's monitored and what's on disk
      id: "lidarr-sync",
      everyMinutes: 15,
      run: async (ctx) => {
        const rows = (await ctx.db.selectFrom(T.lidarr).select("user_id").execute()) as any[];
        for (const r of rows) {
          if (await ctx.isDemo(r.user_id)) continue;
          await lib.sync(ctx, r.user_id).catch((e) => console.error("[music] sync:", e));
        }
      },
    },
  ],
};
