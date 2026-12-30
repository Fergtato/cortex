import type { Kysely } from "kysely";
import { forUser, newId, type ServerContext } from "@cortex/core/server";
import { findSingle, findTitle, type SongRequest, normName, type LibraryArtist, type LidarrInfo, type MonitorOption } from "../shared/types";
import * as dz from "./deezer";
import * as lid from "./lidarr";
import * as mb from "./musicbrainz";

/*
 * The library: one row per artist per person, added in Cortex or found in
 * Lidarr. When Lidarr is connected it is the source of truth for what is
 * monitored and downloaded; a sync copies its artists and counts here so the
 * library page is quick and works while Lidarr is down. Artists added in
 * Cortex before Lidarr was connected keep their row (origin "cortex") and
 * can be sent to Lidarr later.
 */

export const T = { lidarr: "music_lidarr", artists: "music_artists" } as const;

const now = () => new Date().toISOString();
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export class Invalid extends Error {}

/* --------------------------------------------------------- connection */

export async function lidarrRow(db: Kysely<any>, uid: string): Promise<any | null> {
  return (await forUser(db, uid).selectFrom(T.lidarr).selectAll().executeTakeFirst()) ?? null;
}

export function credsOf(ctx: ServerContext, row: any): lid.Creds {
  return { url: row.url, apiKey: ctx.secrets.decrypt(row.api_key) };
}

export async function creds(ctx: ServerContext, uid: string): Promise<lid.Creds | null> {
  const row = await lidarrRow(ctx.db, uid);
  return row ? credsOf(ctx, row) : null;
}

export function lidarrInfo(row: any | null): LidarrInfo | null {
  if (!row) return null;
  return {
    url: row.url,
    version: row.version ?? null,
    lastSyncAt: row.last_sync_at ?? null,
    lastError: row.last_error ?? null,
    qualityProfileId: row.quality_profile_id === null || row.quality_profile_id === undefined ? null : num(row.quality_profile_id),
    metadataProfileId: row.metadata_profile_id === null || row.metadata_profile_id === undefined ? null : num(row.metadata_profile_id),
    rootFolder: row.root_folder ?? null,
    monitor: (row.monitor as LidarrInfo["monitor"]) || "all",
    searchOnAdd: !!row.search_on_add,
  };
}

/* ---------------------------------------------------------------- rows */

export function toArtist(r: any): LibraryArtist {
  return {
    id: r.id,
    name: r.name,
    mbid: r.mbid ?? null,
    deezerId: r.deezer_id === null || r.deezer_id === undefined ? null : num(r.deezer_id),
    picture: r.picture ?? null,
    banner: r.banner ?? null,
    lidarrId: r.lidarr_id === null || r.lidarr_id === undefined ? null : num(r.lidarr_id),
    monitored: !!r.monitored,
    status: r.status ?? null,
    albums: num(r.album_count),
    downloaded: { files: num(r.track_files), wanted: num(r.track_wanted), total: num(r.track_total), size: num(r.size_on_disk) },
    addedAt: r.added_at,
    syncedAt: r.synced_at ?? null,
  };
}

export async function listArtists(db: Kysely<any>, uid: string): Promise<LibraryArtist[]> {
  const rows = (await forUser(db, uid).selectFrom(T.artists).selectAll().orderBy("name_key").execute()) as any[];
  return rows.map(toArtist);
}

/** The library row for an artist, by Deezer id, then MusicBrainz id, then name. */
export async function findRow(db: Kysely<any>, uid: string, by: { deezerId?: number | null; mbid?: string | null; name?: string }): Promise<any | null> {
  const u = forUser(db, uid);
  if (by.deezerId) {
    const r = await u.selectFrom(T.artists).selectAll().where("deezer_id", "=", by.deezerId).executeTakeFirst();
    if (r) return r;
  }
  if (by.mbid) {
    const r = await u.selectFrom(T.artists).selectAll().where("mbid", "=", by.mbid).executeTakeFirst();
    if (r) return r;
  }
  if (by.name) {
    const r = (await u.selectFrom(T.artists).selectAll().where("name_key", "=", normName(by.name)).execute()) as any[];
    // a name alone only counts when it's unambiguous and not already tied to another Deezer artist
    const free = r.filter((x) => !by.deezerId || !x.deezer_id);
    if (free.length === 1) return free[0];
  }
  return null;
}

/* ---------------------------------------------------------- resolving */

const mbidCache = new Map<number, string | null>();

/** The MusicBrainz id for a Deezer artist: the library first, then MusicBrainz's link, then Lidarr's search, then a name search. */
export async function resolveMbid(ctx: ServerContext, uid: string, deezerId: number, name: string): Promise<string | null> {
  const row = await findRow(ctx.db, uid, { deezerId });
  if (row?.mbid) return row.mbid;
  if (mbidCache.has(deezerId)) return mbidCache.get(deezerId)!;
  let id = await mb.artistForDeezer(ctx, deezerId).catch(() => null);
  if (!id && name) {
    const c = await creds(ctx, uid);
    if (c) {
      const found = await lidarrLookupByName(ctx, c, name).catch(() => null);
      if (found) id = found;
    }
  }
  if (!id && name) id = await mb.artistByName(ctx, name).catch(() => null);
  mbidCache.set(deezerId, id);
  if (mbidCache.size > 5000) mbidCache.delete(mbidCache.keys().next().value!);
  return id;
}

async function lidarrLookupByName(ctx: ServerContext, c: lid.Creds, name: string): Promise<string | null> {
  const res = await ctx.outbound(`${c.url}/api/v1/artist/lookup?term=${encodeURIComponent(name.slice(0, 150))}`, { accept: "application/json", "x-api-key": c.apiKey }, { timeoutMs: 15_000, signal: AbortSignal.timeout(20_000) });
  if (res.status >= 400) return null;
  const want = normName(name);
  const hits = (res.json<any[]>() ?? []).filter((a) => mb.isMbid(a?.foreignArtistId) && normName(String(a?.artistName ?? "")) === want);
  return hits.length === 1 ? hits[0].foreignArtistId : null;
}

/** The Deezer artist for a library row without one (artists found in Lidarr): MusicBrainz's link, then an exact name. */
export async function resolveDeezer(ctx: ServerContext, uid: string, rowId: string): Promise<number | null> {
  const row: any = await forUser(ctx.db, uid).selectFrom(T.artists).selectAll().where("id", "=", rowId).executeTakeFirst();
  if (!row) return null;
  if (row.deezer_id) return num(row.deezer_id);
  let id = row.mbid ? await mb.deezerForArtist(ctx, row.mbid).catch(() => null) : null;
  if (!id) id = (await dz.findArtist(ctx, row.name, normName).catch(() => null))?.id ?? null;
  if (id) await forUser(ctx.db, uid).updateTable(T.artists).set({ deezer_id: id, updated_at: now() }).where("id", "=", rowId).execute();
  return id;
}

/* ---------------------------------------------------------------- sync */

const syncing = new Map<string, Promise<void>>();

/** Copies Lidarr's artists and counts into the library. Records an error on the connection instead of throwing. */
export function sync(ctx: ServerContext, uid: string): Promise<void> {
  const running = syncing.get(uid);
  if (running) return running;
  const p = ctx.asUser(uid, () => runSync(ctx, uid)).finally(() => syncing.delete(uid));
  syncing.set(uid, p);
  return p;
}

async function runSync(ctx: ServerContext, uid: string) {
  const row = await lidarrRow(ctx.db, uid);
  if (!row) return;
  let artists: lid.LidarrArtist[];
  try {
    artists = await lid.artists(ctx, credsOf(ctx, row));
  } catch (e) {
    const msg = e instanceof lid.LidarrError ? e.message : "Couldn't read Lidarr's library.";
    if (!(e instanceof lid.LidarrError)) console.error("[music] lidarr sync:", e);
    await forUser(ctx.db, uid).updateTable(T.lidarr).set({ last_error: msg.slice(0, 500), updated_at: now() }).execute();
    return;
  }
  const t = now();
  const u = forUser(ctx.db, uid);
  const rows = (await u.selectFrom(T.artists).selectAll().execute()) as any[];
  const byMbid = new Map(rows.filter((r) => r.mbid).map((r) => [r.mbid, r]));
  const seen = new Set<string>();
  await ctx.db.transaction().execute(async (trx) => {
    const tu = forUser(trx, uid);
    for (const a of artists) {
      const fields = {
        name: a.name,
        name_key: normName(a.name),
        mbid: a.mbid,
        lidarr_id: a.id,
        monitored: a.monitored ? 1 : 0,
        status: a.status,
        album_count: a.albums,
        track_files: a.downloaded.files,
        track_wanted: a.downloaded.wanted,
        track_total: a.downloaded.total,
        size_on_disk: a.downloaded.size,
        synced_at: t,
        updated_at: t,
      };
      const have = byMbid.get(a.mbid) ?? rows.find((r) => !r.mbid && r.name_key === fields.name_key);
      if (have) {
        seen.add(have.id);
        // Cortex keeps a Deezer picture it already has; Lidarr's fills the gaps
        await tu.updateTable(T.artists).set({ ...fields, picture: have.picture || a.picture, banner: a.banner || have.banner }).where("id", "=", have.id).execute();
      } else {
        await tu.insertInto(T.artists, { id: newId(), ...fields, deezer_id: null, picture: a.picture, banner: a.banner, origin: "lidarr", added_at: t }).execute();
      }
    }
    // gone from Lidarr: rows that only mirrored it go; artists added here stay, unlinked
    for (const r of rows) {
      if (seen.has(r.id) || r.lidarr_id === null || r.lidarr_id === undefined) continue;
      if (r.origin === "lidarr") await tu.deleteFrom(T.artists).where("id", "=", r.id).execute();
      else await tu.updateTable(T.artists).set({ lidarr_id: null, track_files: 0, track_wanted: 0, track_total: 0, size_on_disk: 0, synced_at: t, updated_at: t }).where("id", "=", r.id).execute();
    }
  });
  await u.updateTable(T.lidarr).set({ last_sync_at: t, last_error: null, updated_at: t }).execute();
  const waiting = (await u.selectFrom(T.artists).select("id").where("pending", "is not", null).execute()) as any[];
  for (const r of waiting) await applyPending(ctx, uid, r.id).catch(() => {});
  // matching to the catalogue runs after the sync answers; it only reads a public API
  void matchMissing(ctx, uid).catch((e) => console.error("[music] match:", e));
}

/** Rows already tried this run of the server, so an artist the catalogue lacks isn't searched every sync. */
const tried = new Set<string>();

/**
 * Gives artists that came from Lidarr their catalogue id (and a picture
 * when they have none), so search results and charts can mark them as in
 * the library. Exact name matches only, a batch per sync, paced by the
 * catalogue client.
 */
export async function matchMissing(ctx: ServerContext, uid: string, limit = 40) {
  const u = forUser(ctx.db, uid);
  const rows = (await u.selectFrom(T.artists).select(["id", "name", "picture", "deezer_id"]).execute()) as any[];
  const taken = new Set(rows.filter((r) => r.deezer_id !== null && r.deezer_id !== undefined).map((r) => num(r.deezer_id)));
  const todo = rows.filter((r) => (r.deezer_id === null || r.deezer_id === undefined) && !tried.has(`${r.id}:${r.name}`)).slice(0, limit);
  // matched but without a picture (added from an album page, or Lidarr had none)
  for (const r of rows.filter((x) => !x.picture && x.deezer_id !== null && x.deezer_id !== undefined && !tried.has(`pic:${x.id}`)).slice(0, limit)) {
    tried.add(`pic:${r.id}`);
    const pic = (await dz.artistDetails(ctx, num(r.deezer_id)).catch(() => null))?.picture;
    if (pic) await u.updateTable(T.artists).set({ picture: pic, updated_at: now() }).where("id", "=", r.id).execute();
  }
  for (const r of todo) {
    tried.add(`${r.id}:${r.name}`);
    const hit = await dz.findArtist(ctx, r.name, normName).catch(() => null);
    if (!hit || taken.has(hit.id)) continue;
    taken.add(hit.id);
    await u
      .updateTable(T.artists)
      .set({ deezer_id: hit.id, ...(r.picture ? {} : { picture: hit.picture }), updated_at: now() })
      .where("id", "=", r.id)
      .where("deezer_id", "is", null)
      .execute();
  }
}

/** Refreshes one artist's counts from Lidarr (after adding or changing albums). */
export async function syncOne(ctx: ServerContext, uid: string, c: lid.Creds, rowId: string, lidarrId: number) {
  const a = await lid.artist(ctx, c, lidarrId).catch(() => null);
  if (!a) return;
  await forUser(ctx.db, uid)
    .updateTable(T.artists)
    .set({ monitored: a.monitored ? 1 : 0, status: a.status, album_count: a.albums, track_files: a.downloaded.files, track_wanted: a.downloaded.wanted, track_total: a.downloaded.total, size_on_disk: a.downloaded.size, banner: a.banner, synced_at: now(), updated_at: now() })
    .where("id", "=", rowId)
    .execute();
}

/* ------------------------------------------------------------- adding */

export interface AddInput {
  deezerId: number | null;
  name: string;
  picture: string | null;
  mbid: string | null;
  monitor: MonitorOption;
  albums: string[];
  search: boolean;
  qualityProfileId?: number;
  metadataProfileId?: number;
  rootFolder?: string;
}

/** Adds an artist to the library, and to Lidarr when it's connected. Returns the library row. */
export async function addArtist(ctx: ServerContext, uid: string, input: AddInput): Promise<LibraryArtist> {
  const u = forUser(ctx.db, uid);
  const t = now();
  const mbid = input.mbid ?? (input.deezerId ? await resolveMbid(ctx, uid, input.deezerId, input.name) : null);
  if (!input.picture && input.deezerId) input = { ...input, picture: (await dz.artistDetails(ctx, input.deezerId).catch(() => null))?.picture ?? null };
  let row = await findRow(ctx.db, uid, { deezerId: input.deezerId, mbid, name: input.name });
  if (!row) {
    const id = newId();
    await u.insertInto(T.artists, { id, name: input.name.slice(0, 300), name_key: normName(input.name), mbid, deezer_id: input.deezerId, picture: input.picture, banner: null, lidarr_id: null, monitored: 0, status: null, album_count: 0, track_files: 0, track_wanted: 0, track_total: 0, size_on_disk: 0, origin: "cortex", added_at: t, synced_at: null, updated_at: t }).execute();
    row = await u.selectFrom(T.artists).selectAll().where("id", "=", id).executeTakeFirst();
  } else {
    await u.updateTable(T.artists).set({ deezer_id: row.deezer_id ?? input.deezerId, mbid: row.mbid ?? mbid, picture: input.picture || row.picture, updated_at: t }).where("id", "=", row.id).execute();
  }
  const conn = await lidarrRow(ctx.db, uid);
  if (conn) {
    if (!mbid) throw new Invalid("Couldn't find this artist on MusicBrainz, which Lidarr needs. It's saved in your library; try sending it to Lidarr later.");
    try {
      await sendToLidarr(ctx, uid, conn, row.id, mbid, input);
    } catch (e) {
      // the artist stays in the library either way; say so, so the error doesn't read as "nothing happened"
      if (e instanceof Error && (e instanceof Invalid || e instanceof lid.LidarrError)) throw new Invalid(`${e.message} ${input.name} is saved in your library; send it to Lidarr again from its page.`);
      throw e;
    }
  }
  return toArtist(await u.selectFrom(T.artists).selectAll().where("id", "=", row.id).executeTakeFirst());
}

async function sendToLidarr(ctx: ServerContext, uid: string, conn: any, rowId: string, mbid: string, input: AddInput) {
  const c = credsOf(ctx, conn);
  const row: any = await forUser(ctx.db, uid).selectFrom(T.artists).selectAll().where("id", "=", rowId).executeTakeFirst();
  if (row?.lidarr_id) {
    // already in Lidarr: just change which albums are monitored
    if (input.monitor === "pick" && input.albums.length) await monitorByMbid(ctx, c, num(row.lidarr_id), input.albums, input.search);
    return;
  }
  const quality = input.qualityProfileId ?? (conn.quality_profile_id === null ? undefined : num(conn.quality_profile_id));
  const metadata = input.metadataProfileId ?? (conn.metadata_profile_id === null ? undefined : num(conn.metadata_profile_id));
  const root = input.rootFolder ?? conn.root_folder ?? undefined;
  if (!quality || !metadata || !root) throw new Invalid("Choose Lidarr's quality profile, metadata profile and root folder in Settings → Connections → Lidarr first.");
  const a = await lid.addArtist(ctx, c, mbid, {
    qualityProfileId: quality,
    metadataProfileId: metadata,
    rootFolder: root,
    monitor: input.monitor === "pick" ? "none" : input.monitor,
    albums: input.monitor === "pick" ? input.albums : [],
    search: input.search,
  });
  // Lidarr fills in a new artist's albums in the background; chosen albums are checked again until they're monitored
  const pending = input.monitor === "pick" && input.albums.length ? JSON.stringify({ albums: input.albums.slice(0, 500), search: input.search, at: now() }) : null;
  await forUser(ctx.db, uid)
    .updateTable(T.artists)
    .set({ lidarr_id: a.id, mbid: a.mbid, monitored: 1, status: a.status, banner: a.banner, picture: row?.picture || a.picture, pending, synced_at: now(), updated_at: now() })
    .where("id", "=", rowId)
    .execute();
  if (pending) for (const ms of [15_000, 60_000, 180_000]) setTimeout(() => void ctx.asUser(uid, () => applyPending(ctx, uid, rowId)).catch(() => {}), ms).unref?.();
}

/**
 * Makes sure albums chosen when the artist was added end up monitored (Lidarr
 * may not have listed them yet at the time). Gives up after a day.
 */
export async function applyPending(ctx: ServerContext, uid: string, rowId: string) {
  const row: any = await forUser(ctx.db, uid).selectFrom(T.artists).selectAll().where("id", "=", rowId).executeTakeFirst();
  if (!row?.pending || !row.lidarr_id) return;
  let p: { albums: string[]; search: boolean; at: string };
  try {
    p = JSON.parse(row.pending);
  } catch {
    p = { albums: [], search: false, at: now() };
  }
  const clear = () => forUser(ctx.db, uid).updateTable(T.artists).set({ pending: null, updated_at: now() }).where("id", "=", rowId).execute();
  if (!Array.isArray(p.albums) || !p.albums.length || Date.now() - Date.parse(p.at) > 24 * 60 * 60_000) return void (await clear());
  const c = await creds(ctx, uid);
  if (!c) return;
  const albums = await lid.albums(ctx, c, num(row.lidarr_id));
  const chosen = albums.filter((a) => p.albums.includes(a.mbid));
  if (!chosen.length) return; // not listed yet
  const todo = chosen.filter((a) => !a.monitored).map((a) => a.id);
  if (todo.length) await lid.setAlbumsMonitored(ctx, c, todo, true);
  if (p.search && todo.length) await lid.command(ctx, c, { name: "AlbumSearch", albumIds: todo });
  await clear();
  await syncOne(ctx, uid, c, rowId, num(row.lidarr_id));
}

/** Monitors the albums with these MusicBrainz ids (and searches for them). Lidarr may still be filling in a new artist's albums. */
export async function monitorByMbid(ctx: ServerContext, c: lid.Creds, lidarrId: number, mbids: string[], search: boolean): Promise<number> {
  const albums = await lid.albums(ctx, c, lidarrId);
  const ids = albums.filter((a) => mbids.includes(a.mbid)).map((a) => a.id);
  if (!ids.length) return 0;
  await lid.setAlbumsMonitored(ctx, c, ids, true);
  if (search) await lid.command(ctx, c, { name: "AlbumSearch", albumIds: ids });
  return ids.length;
}

/** Sends a library artist that isn't in Lidarr yet. */
export async function sendRow(ctx: ServerContext, uid: string, rowId: string, input: Pick<AddInput, "monitor" | "albums" | "search">) {
  const conn = await lidarrRow(ctx.db, uid);
  if (!conn) throw new Invalid("Connect Lidarr first.");
  const row: any = await forUser(ctx.db, uid).selectFrom(T.artists).selectAll().where("id", "=", rowId).executeTakeFirst();
  if (!row) throw new Invalid("That artist isn't in your library.");
  const mbid = row.mbid ?? (row.deezer_id ? await resolveMbid(ctx, uid, num(row.deezer_id), row.name) : await mb.artistByName(ctx, row.name).catch(() => null));
  if (!mbid) throw new Invalid("Couldn't find this artist on MusicBrainz, which Lidarr needs.");
  if (!row.mbid) await forUser(ctx.db, uid).updateTable(T.artists).set({ mbid, updated_at: now() }).where("id", "=", rowId).execute();
  await sendToLidarr(ctx, uid, conn, rowId, mbid, { deezerId: null, name: row.name, picture: row.picture, mbid, ...input });
}

/* ---------------------------------------------------------- albums */

/** Asks for one album: monitors it in Lidarr (adding the artist first if needed) and searches. */
export async function requestAlbum(ctx: ServerContext, uid: string, input: { artistDeezerId: number; artistName: string; title: string; type?: string; picture: string | null }): Promise<"requested" | "saved"> {
  const conn = await lidarrRow(ctx.db, uid);
  if (!conn) throw new Invalid("Connect Lidarr to request albums.");
  const c = credsOf(ctx, conn);
  const mbid = await resolveMbid(ctx, uid, input.artistDeezerId, input.artistName);
  if (!mbid) throw new Invalid("Couldn't find this artist on MusicBrainz, which Lidarr needs.");
  const row = await findRow(ctx.db, uid, { deezerId: input.artistDeezerId, mbid, name: input.artistName });
  if (row?.lidarr_id) {
    const albums = await lid.albums(ctx, c, num(row.lidarr_id));
    const hit = findTitle(albums, input.title, input.type);
    if (!hit) throw new Invalid("Lidarr doesn't list this album for the artist. Its metadata profile may leave out this kind of release.");
    await lid.setAlbumsMonitored(ctx, c, [hit.id], true);
    await lid.command(ctx, c, { name: "AlbumSearch", albumIds: [hit.id] });
    await syncOne(ctx, uid, c, row.id, num(row.lidarr_id));
    return "requested";
  }
  const groups = await mb.releaseGroups(ctx, mbid);
  const g = findTitle(groups, input.title, input.type);
  if (!g) throw new Invalid("Couldn't match this album on MusicBrainz. Add the artist and choose albums instead.");
  await addArtist(ctx, uid, { deezerId: input.artistDeezerId, name: input.artistName, picture: input.picture, mbid, monitor: "pick", albums: [g.mbid], search: true });
  return "requested";
}

/**
 * Asks for one song. Lidarr only fetches whole releases, so this finds the
 * single the song came out on. Without one (or when Lidarr's metadata profile
 * leaves singles out) nothing is requested and the answer says why, so the
 * person can choose the album instead.
 */
export async function requestSong(ctx: ServerContext, uid: string, input: { artistDeezerId: number; artistName: string; title: string }): Promise<SongRequest> {
  const conn = await lidarrRow(ctx.db, uid);
  if (!conn) throw new Invalid("Connect Lidarr to request songs.");
  const c = credsOf(ctx, conn);
  const mbid = await resolveMbid(ctx, uid, input.artistDeezerId, input.artistName);
  if (!mbid) throw new Invalid("Couldn't find this artist on MusicBrainz, which Lidarr needs.");
  const single = findSingle(await mb.releaseGroups(ctx, mbid), input.title);
  if (!single) return { result: "album-only", reason: "It wasn't released as a single, and Lidarr can only download whole releases." };
  const hidden: SongRequest = { result: "album-only", reason: "Your Lidarr metadata profile leaves out singles." };
  const row = await findRow(ctx.db, uid, { deezerId: input.artistDeezerId, mbid, name: input.artistName });
  if (row?.lidarr_id) {
    const n = await monitorByMbid(ctx, c, num(row.lidarr_id), [single.mbid], true);
    if (!n) return hidden;
    await syncOne(ctx, uid, c, row.id, num(row.lidarr_id));
  } else {
    if (conn.metadata_profile_id !== null && !(await lid.allowsSingles(ctx, c, num(conn.metadata_profile_id)))) return hidden;
    await addArtist(ctx, uid, { deezerId: input.artistDeezerId, name: input.artistName, picture: null, mbid, monitor: "pick", albums: [single.mbid], search: true });
  }
  return { result: "requested", title: single.title };
}
