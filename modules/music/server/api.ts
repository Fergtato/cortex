import { z } from "zod";
import { ApiError, defineOp, flag, page, paged, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { MONITOR_OPTIONS, type AlbumDetails, type AlbumSummary, type ArtistDetails, type ArtistLibraryView, type LibraryArtist, type MusicState, type SearchResults } from "../shared/types";

/*
 * Music for API tokens, through the module's own routes: the catalogue
 * (Deezer), the library and Lidarr. Lidarr is the owner's own saved
 * connection and the catalogue addresses are the operator's, so these run
 * under the owner's network rules (ctx.savedConnection). Callers never give
 * an address: names and pictures come from the catalogue. Removing an artist
 * never deletes music files.
 */

const DEEZER_ID = z.coerce.number().int().positive().max(1e13);
const MONITORS = MONITOR_OPTIONS.map((m) => m.id).filter((m) => m !== "pick") as [string, ...string[]];

/** Every Music route call runs under the owner's own network rules (Lidarr, Deezer, MusicBrainz). */
const mod = <T>(call: ApiCall, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) => call.ctx.savedConnection(() => call.module<T>(method, path, body));

const artistUrl = (deezerId: number) => `/music/artist/${deezerId}`;
const albumUrl = (id: number) => `/music/album/${id}`;
const albumOut = (a: AlbumSummary) => ({ id: a.id, title: a.title, artist: { id: a.artistId, name: a.artistName }, releaseDate: a.releaseDate || null, type: a.type, url: albumUrl(a.id) });
const libOut = (a: LibraryArtist) => ({
  id: a.id,
  name: a.name,
  deezerId: a.deezerId,
  inLidarr: a.lidarrId !== null,
  monitored: a.monitored,
  status: a.status,
  albums: a.albums,
  downloaded: a.downloaded,
  addedAt: a.addedAt,
  url: a.deezerId ? artistUrl(a.deezerId) : `/music/library/${a.id}`,
});

export const musicApi: ApiOperation[] = [
  defineOp({
    id: "music.search",
    app: "music",
    access: "read",
    method: "GET",
    path: "/music/search",
    title: "Search music",
    description: "Searches the catalogue for artists, albums and tracks. type narrows it.",
    input: z.object({ q: z.string().trim().min(1).max(100), type: z.enum(["all", "artist", "album", "track"]).default("all") }),
    async run(i, call) {
      const r = await mod<SearchResults>(call, "GET", `/search?q=${encodeURIComponent(i.q)}&type=${i.type}`);
      return {
        artists: r.artists.map((a) => ({ id: a.id, name: a.name, fans: a.fans, albums: a.albums, url: artistUrl(a.id) })),
        albums: r.albums.map(albumOut),
        tracks: r.tracks.map((t) => ({ id: t.id, title: t.title, artist: { id: t.artistId, name: t.artistName }, album: { id: t.albumId, title: t.albumTitle }, duration: t.duration })),
      };
    },
  }),
  defineOp({
    id: "music.get_artist",
    app: "music",
    access: "read",
    method: "GET",
    path: "/music/artists/{deezerId}",
    title: "Read an artist",
    description: "An artist from the catalogue with their albums, and whether they're in your library and Lidarr (with Lidarr's albums and what's downloaded).",
    input: z.object({ deezerId: DEEZER_ID }),
    async run(i, call) {
      const a = await mod<ArtistDetails>(call, "GET", `/artist/${i.deezerId}`);
      const [albums, lib] = await Promise.all([mod<AlbumSummary[]>(call, "GET", `/artist/${i.deezerId}/albums`), mod<ArtistLibraryView>(call, "GET", `/library/artist/${i.deezerId}?name=${encodeURIComponent(a.name)}`)]);
      return { id: a.id, name: a.name, fans: a.fans, albums: albums.map(albumOut), library: lib.entry ? libOut(lib.entry) : null, lidarrAlbums: lib.albums, url: artistUrl(a.id) };
    },
  }),
  defineOp({
    id: "music.get_album",
    app: "music",
    access: "read",
    method: "GET",
    path: "/music/albums/{id}",
    title: "Read an album",
    description: "An album from the catalogue with its tracks.",
    input: z.object({ id: DEEZER_ID }),
    async run(i, call) {
      const a = await mod<AlbumDetails>(call, "GET", `/album/${i.id}`);
      return { ...albumOut(a), label: a.label, genres: a.genres, duration: a.duration, tracks: a.tracks.map((t) => ({ id: t.id, title: t.title, duration: t.duration, position: t.position, disc: t.disc })) };
    },
  }),
  defineOp({
    id: "music.list_library",
    app: "music",
    access: "read",
    method: "GET",
    path: "/music/library",
    title: "List the music library",
    description: "Artists in your library (added in Cortex or found in Lidarr) with what's downloaded.",
    input: page.extend({ q: z.string().trim().max(100).optional() }),
    async run(i, call) {
      const r = await mod<{ artists: LibraryArtist[]; lidarr: { connected: boolean; lastSyncAt: string | null; lastError: string | null } }>(call, "GET", "/library");
      const q = i.q?.toLowerCase();
      return { ...paged(r.artists.filter((a) => !q || a.name.toLowerCase().includes(q)).map(libOut), i), lidarr: r.lidarr };
    },
  }),
  defineOp({
    id: "music.add_artist",
    app: "music",
    access: "write",
    method: "POST",
    path: "/music/library/artists",
    title: "Add an artist",
    description: `Adds a catalogue artist (deezerId from search) to your library and, when Lidarr is connected, to Lidarr. monitor is what Lidarr downloads: ${MONITORS.join(", ")} (default: your Lidarr setting). search starts looking straight away (default: your setting).`,
    input: z.object({ deezerId: DEEZER_ID, monitor: z.enum(MONITORS).optional(), search: z.boolean().optional() }),
    async run(i, call) {
      const [a, s] = await Promise.all([mod<ArtistDetails>(call, "GET", `/artist/${i.deezerId}`), mod<MusicState>(call, "GET", "/state")]);
      const r = await mod<LibraryArtist>(call, "POST", "/library/artists", {
        deezerId: a.id,
        name: a.name,
        picture: null,
        mbid: null,
        monitor: i.monitor ?? s.lidarr?.monitor ?? "all",
        albums: [],
        search: i.search ?? s.lidarr?.searchOnAdd ?? true,
      });
      return libOut(r);
    },
    summary: (_i, o) => `Added ${o.name}${o.inLidarr ? " (sent to Lidarr)" : ""}`,
  }),
  defineOp({
    id: "music.request_album",
    app: "music",
    access: "write",
    method: "POST",
    path: "/music/albums/{id}/request",
    title: "Request an album",
    description: "Asks Lidarr for an album (id from search or get_artist): monitors and searches it, adding the artist with just that album if needed. Needs Lidarr connected.",
    input: z.object({ id: DEEZER_ID }),
    async run(i, call) {
      const a = await mod<AlbumDetails>(call, "GET", `/album/${i.id}`);
      if (!a.artistId) throw new ApiError("invalid", "This album has no artist in the catalogue");
      const r = await mod<{ result: string }>(call, "POST", "/library/request-album", { artistDeezerId: a.artistId, artistName: a.artistName, title: a.title, type: a.type, picture: null });
      return { result: r.result, album: albumOut(a) };
    },
    summary: (_i, o) => `Requested "${o.album.title}" by ${o.album.artist.name}`,
  }),
  defineOp({
    id: "music.remove_artist",
    app: "music",
    access: "delete",
    method: "DELETE",
    path: "/music/library/artists/{id}",
    title: "Remove an artist",
    description: "Removes an artist (id from list_library) from your library, to Trash. If they're in Lidarr, set fromLidarr: true to remove them there too; music files are never deleted.",
    input: z.object({ id: z.string().min(1).max(64).regex(/^[\w-]+$/, "That id isn't valid"), fromLidarr: flag.optional() }),
    async run(i, call) {
      const before = (await mod<{ artists: LibraryArtist[] }>(call, "GET", "/library")).artists.find((a) => a.id === i.id);
      if (!before) throw new ApiError("not_found", "That artist isn't in your library");
      await mod(call, "DELETE", `/library/artists/${i.id}${i.fromLidarr ? "?lidarr=1" : ""}`);
      return { removed: true, name: before.name, fromLidarr: !!i.fromLidarr && before.lidarrId !== null };
    },
    summary: (_i, o) => `Removed ${o.name}${o.fromLidarr ? " (and from Lidarr; files kept)" : ""}`,
  }),
];
