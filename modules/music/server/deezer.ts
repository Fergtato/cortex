import type { ServerContext } from "@cortex/core/server";
import type { AlbumDetails, AlbumSummary, ArtistDetails, ArtistSummary, Genre, RecordType, SearchResults, Track } from "../shared/types";

/*
 * Deezer's public API: keyless, read-only, about 50 requests per 5 seconds
 * per server. Every call goes through ctx.outbound, is paced under that
 * limit and cached in memory, and comes back mapped to Music's own shapes.
 * Preview links carry a short-lived signature, so tracks are cached without
 * them and `/music/preview/:id` asks for a fresh one when someone presses
 * play. DEEZER_API_BASE points at a fake for tests.
 */

const BASE = () => (process.env.DEEZER_API_BASE || "https://api.deezer.com").replace(/\/+$/, "");

export class CatalogueError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

/* ---------------------------------------------------------------- pacing */

const WINDOW_MS = 5000;
const PER_WINDOW = 40;
const stamps: number[] = [];

async function slot() {
  for (;;) {
    const now = Date.now();
    while (stamps.length && now - stamps[0] > WINDOW_MS) stamps.shift();
    if (stamps.length < PER_WINDOW) {
      stamps.push(now);
      return;
    }
    await new Promise((r) => setTimeout(r, WINDOW_MS - (now - stamps[0]) + 20));
  }
}

/* ----------------------------------------------------------------- cache */

const cache = new Map<string, { at: number; ttl: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 3000;

export const TTL = { search: 10 * 60_000, short: 60 * 60_000, long: 12 * 60 * 60_000, preview: 5 * 60_000 } as const;

async function get<T>(ctx: ServerContext, path: string, ttl: number): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value as T;
  const running = inflight.get(path);
  if (running) return running as Promise<T>;
  const p = (async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await slot();
      let res;
      try {
        res = await ctx.outbound(`${BASE()}${path}`, { accept: "application/json", "accept-language": "en" }, { timeoutMs: 10_000, signal: AbortSignal.timeout(20_000) });
      } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === "EDEMOLIMIT") throw new CatalogueError(String((e as Error).message), 429);
        throw new CatalogueError("Couldn't reach Deezer for music data. Try again in a moment.");
      }
      if (res.status >= 500) throw new CatalogueError(`Deezer answered ${res.status}. Try again in a moment.`);
      let j: any;
      try {
        j = res.json<any>();
      } catch {
        throw new CatalogueError("Deezer sent something unexpected.");
      }
      if (j?.error) {
        const code = Number(j.error.code);
        if (code === 4 && attempt === 0) {
          // over the quota: wait out the window once
          await new Promise((r) => setTimeout(r, WINDOW_MS));
          continue;
        }
        if (code === 800 || code === 801 || code === 803) throw new CatalogueError("Not found.", 404);
        throw new CatalogueError(`Deezer refused: ${String(j.error.message ?? "unknown error").slice(0, 160)}`);
      }
      if (cache.size > MAX_ENTRIES) for (const k of [...cache.keys()].slice(0, 500)) cache.delete(k);
      cache.set(path, { at: Date.now(), ttl, value: j });
      return j as T;
    }
    throw new CatalogueError("Deezer is busy. Try again in a moment.", 503);
  })().finally(() => inflight.delete(path));
  inflight.set(path, p);
  return p as Promise<T>;
}

/* -------------------------------------------------------------- mappers */

const https = (u: unknown): string | null => (typeof u === "string" && /^https:\/\/\S+$/.test(u) && u.length < 1000 ? u : null);
const int = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
const TYPES: RecordType[] = ["album", "ep", "single", "compile"];

export function artist(a: any): ArtistSummary {
  return { id: int(a?.id), name: str(a?.name) || "Unknown artist", picture: https(a?.picture_big) ?? https(a?.picture_medium), fans: int(a?.nb_fan), albums: int(a?.nb_album) };
}

export function album(a: any, fallbackArtist?: { id: number; name: string }): AlbumSummary {
  const type = TYPES.includes(a?.record_type) ? (a.record_type as RecordType) : "album";
  return {
    id: int(a?.id),
    title: str(a?.title) || "Untitled",
    cover: https(a?.cover_big) ?? https(a?.cover_medium),
    artistId: a?.artist?.id ? int(a.artist.id) : (fallbackArtist?.id ?? null),
    artistName: str(a?.artist?.name) || fallbackArtist?.name || "",
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(a?.release_date ?? "") ? a.release_date : "",
    type,
    explicit: !!a?.explicit_lyrics,
  };
}

export function track(t: any, from?: { album?: AlbumSummary }): Track {
  return {
    id: int(t?.id),
    title: str(t?.title) || "Untitled",
    duration: int(t?.duration),
    position: int(t?.track_position),
    disc: int(t?.disk_number) || 1,
    explicit: !!t?.explicit_lyrics,
    hasPreview: typeof t?.preview === "string" && t.preview.length > 0,
    artistId: t?.artist?.id ? int(t.artist.id) : null,
    artistName: str(t?.artist?.name),
    albumId: t?.album?.id ? int(t.album.id) : (from?.album?.id ?? null),
    albumTitle: str(t?.album?.title) || from?.album?.title || "",
    cover: https(t?.album?.cover_medium) ?? https(t?.album?.cover_big) ?? from?.album?.cover ?? null,
  };
}

const list = (j: any): any[] => (Array.isArray(j?.data) ? j.data : []);

/* ---------------------------------------------------------------- reads */

const ID = (n: number) => {
  if (!Number.isInteger(n) || n <= 0 || n > 1e13) throw new CatalogueError("Not found.", 404);
  return n;
};

/** A genre id: 0 means all genres. */
const gid = (n: number) => {
  if (!Number.isInteger(n) || n < 0 || n > 1e9) throw new CatalogueError("Not found.", 404);
  return n;
};

export async function search(ctx: ServerContext, q: string, kind: "all" | "artist" | "album" | "track", limit: number): Promise<SearchResults> {
  const enc = encodeURIComponent(q.slice(0, 200));
  const want = (k: string) => kind === "all" || kind === k;
  const [ar, al, tr] = await Promise.all([
    want("artist") ? get<any>(ctx, `/search/artist?q=${enc}&limit=${limit}`, TTL.search) : null,
    want("album") ? get<any>(ctx, `/search/album?q=${enc}&limit=${limit}`, TTL.search) : null,
    want("track") ? get<any>(ctx, `/search/track?q=${enc}&limit=${limit}`, TTL.search) : null,
  ]);
  return { artists: list(ar).map(artist), albums: list(al).map((a) => album(a)), tracks: list(tr).map((t) => track(t)) };
}

export async function artistDetails(ctx: ServerContext, id: number): Promise<ArtistDetails> {
  const a = await get<any>(ctx, `/artist/${ID(id)}`, TTL.long);
  return { ...artist(a), pictureXl: https(a?.picture_xl) ?? https(a?.picture_big), link: https(a?.link) ?? `https://www.deezer.com/artist/${id}` };
}

export async function artistTop(ctx: ServerContext, id: number): Promise<Track[]> {
  return list(await get<any>(ctx, `/artist/${ID(id)}/top?limit=10`, TTL.short)).map((t) => track(t));
}

export async function artistAlbums(ctx: ServerContext, id: number): Promise<AlbumSummary[]> {
  const a = await artistDetails(ctx, id);
  const out: AlbumSummary[] = [];
  for (let index = 0; index < 500; index += 100) {
    const page = await get<any>(ctx, `/artist/${id}/albums?limit=100&index=${index}`, TTL.long);
    out.push(...list(page).map((x) => album(x, { id, name: a.name })));
    if (list(page).length < 100) break;
  }
  return out.sort((x, y) => y.releaseDate.localeCompare(x.releaseDate));
}

export async function related(ctx: ServerContext, id: number): Promise<ArtistSummary[]> {
  return list(await get<any>(ctx, `/artist/${ID(id)}/related?limit=20`, TTL.long)).map(artist);
}

export async function albumDetails(ctx: ServerContext, id: number): Promise<AlbumDetails> {
  const a = await get<any>(ctx, `/album/${ID(id)}`, TTL.long);
  const base = album(a);
  const tracks = Array.isArray(a?.tracks?.data) ? a.tracks.data : [];
  return {
    ...base,
    coverXl: https(a?.cover_xl) ?? base.cover,
    label: str(a?.label, 200),
    genres: (Array.isArray(a?.genres?.data) ? a.genres.data : []).map((g: any) => str(g?.name, 60)).filter(Boolean),
    tracks: tracks.map((t: any, i: number) => ({ ...track(t, { album: base }), position: int(t?.track_position) || i + 1 })),
    duration: int(a?.duration),
    link: https(a?.link) ?? `https://www.deezer.com/album/${id}`,
  };
}

/** A fresh preview link for one track (they expire after a few minutes). */
export async function preview(ctx: ServerContext, id: number): Promise<string | null> {
  const t = await get<any>(ctx, `/track/${ID(id)}`, TTL.preview);
  return https(t?.preview);
}

export async function chartArtists(ctx: ServerContext, genre = 0): Promise<ArtistSummary[]> {
  return list(await get<any>(ctx, `/chart/${gid(genre)}/artists?limit=30`, TTL.short)).map(artist);
}

export async function chartAlbums(ctx: ServerContext, genre = 0): Promise<AlbumSummary[]> {
  return list(await get<any>(ctx, `/chart/${gid(genre)}/albums?limit=30`, TTL.short)).map((a) => album(a));
}

export async function chartTracks(ctx: ServerContext, genre = 0): Promise<Track[]> {
  return list(await get<any>(ctx, `/chart/${gid(genre)}/tracks?limit=30`, TTL.short)).map((t) => track(t));
}

/** New releases; Deezer leaves this empty in some regions, so its picks stand in. */
export async function releases(ctx: ServerContext, genre = 0): Promise<AlbumSummary[]> {
  const g = gid(genre);
  const fresh = list(await get<any>(ctx, `/editorial/${g}/releases?limit=30`, TTL.short)).map((a) => album(a));
  if (fresh.length) return fresh;
  return list(await get<any>(ctx, `/editorial/${g}/selection`, TTL.short)).map((a) => album(a));
}

export async function genres(ctx: ServerContext): Promise<Genre[]> {
  return list(await get<any>(ctx, `/genre`, TTL.long))
    .filter((g) => int(g?.id) > 0)
    .map((g) => ({ id: int(g.id), name: str(g?.name, 60), picture: https(g?.picture_big) ?? https(g?.picture_medium) }));
}

export async function genreArtists(ctx: ServerContext, id: number): Promise<ArtistSummary[]> {
  return list(await get<any>(ctx, `/genre/${ID(id)}/artists`, TTL.long)).map(artist);
}

/** The best Deezer match for an artist name (exact name first, then most fans). */
export async function findArtist(ctx: ServerContext, name: string, norm: (s: string) => string): Promise<ArtistSummary | null> {
  const r = await search(ctx, name, "artist", 10);
  const want = norm(name);
  const exact = r.artists.filter((a) => norm(a.name) === want).sort((a, b) => b.fans - a.fans);
  return exact[0] ?? null;
}
