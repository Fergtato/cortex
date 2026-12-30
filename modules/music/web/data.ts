import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";
import type {
  AlbumDetails,
  AlbumSummary,
  ArtistDetails,
  ArtistLibraryView,
  ArtistSummary,
  Genre,
  LibraryArtist,
  LibraryState,
  LidarrInfo,
  LidarrOptions,
  MonitorOption,
  MusicState,
  QueueItem,
  ReleaseGroup,
  SearchResults,
  SongRequest,
  Track,
} from "../shared/types";

export const KEY = ["music"] as const;
export const BASE = "/music";
const A = "/music";
const LONG = 30 * 60_000;

/* ------------------------------------------------------------ catalogue */

export interface Charts {
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  tracks: Track[];
  releases: AlbumSummary[];
}

export const useCharts = () => useQuery({ queryKey: [...KEY, "charts"], queryFn: () => api<Charts>(`${A}/charts`), staleTime: LONG });
export const useGenres = () => useQuery({ queryKey: [...KEY, "genres"], queryFn: () => api<Genre[]>(`${A}/genres`), staleTime: LONG });
export const useGenre = (id: number) =>
  useQuery({ queryKey: [...KEY, "genre", id], queryFn: () => api<{ id: number; name: string; artists: ArtistSummary[]; albums: AlbumSummary[]; releases: AlbumSummary[] }>(`${A}/genre/${id}`), staleTime: LONG });
export const useSearch = (q: string, type: "all" | "artist" | "album" | "track") =>
  useQuery({ queryKey: [...KEY, "search", type, q], queryFn: () => api<SearchResults>(`${A}/search?q=${encodeURIComponent(q)}&type=${type}`), enabled: q.length >= 1, staleTime: 5 * 60_000, placeholderData: (prev) => prev });
export const useArtist = (id: number) => useQuery({ queryKey: [...KEY, "artist", id], queryFn: () => api<ArtistDetails>(`${A}/artist/${id}`), staleTime: LONG });
export const useArtistTop = (id: number) => useQuery({ queryKey: [...KEY, "artist", id, "top"], queryFn: () => api<Track[]>(`${A}/artist/${id}/top`), enabled: id > 0, staleTime: LONG });
export const useArtistAlbums = (id: number) => useQuery({ queryKey: [...KEY, "artist", id, "albums"], queryFn: () => api<AlbumSummary[]>(`${A}/artist/${id}/albums`), enabled: id > 0, staleTime: LONG });
export const useRelated = (id: number) => useQuery({ queryKey: [...KEY, "artist", id, "related"], queryFn: () => api<ArtistSummary[]>(`${A}/artist/${id}/related`), staleTime: LONG });
export const useAlbum = (id: number) => useQuery({ queryKey: [...KEY, "album", id], queryFn: () => api<AlbumDetails>(`${A}/album/${id}`), staleTime: LONG });

/* -------------------------------------------------------------- library */

export const useMusicState = () => useQuery({ queryKey: [...KEY, "state"], queryFn: () => api<MusicState>(`${A}/state`), staleTime: 60_000 });
export const useLibrary = () => useQuery({ queryKey: [...KEY, "library"], queryFn: () => api<LibraryState>(`${A}/library`), staleTime: 30_000 });
export const useArtistLibrary = (deezerId: number, name: string | undefined) =>
  useQuery({
    queryKey: [...KEY, "library", "artist", deezerId],
    queryFn: () => api<ArtistLibraryView>(`${A}/library/artist/${deezerId}?name=${encodeURIComponent(name ?? "")}`),
    enabled: !!name,
    staleTime: 30_000,
    // while Lidarr is working on an artist, keep its numbers fresh
    refetchInterval: (q) => (q.state.data?.albums?.some((a) => a.monitored && a.state !== "downloaded") ? 30_000 : false),
  });
export const useReleaseGroups = (mbid: string | null, enabled = true) =>
  useQuery({ queryKey: [...KEY, "release-groups", mbid], queryFn: () => api<ReleaseGroup[]>(`${A}/release-groups/${mbid}`), enabled: !!mbid && enabled, staleTime: LONG });
export const useLidarrOptions = (enabled: boolean) => useQuery({ queryKey: [...KEY, "lidarr", "options"], queryFn: () => api<LidarrOptions>(`${A}/lidarr/options`), enabled, staleTime: 5 * 60_000 });
export const useQueue = (enabled: boolean) => useQuery({ queryKey: [...KEY, "queue"], queryFn: () => api<QueueItem[]>(`${A}/lidarr/queue`), enabled, refetchInterval: 10_000 });

/** Library lookups for cards: is this Deezer artist (or this name) in the library? */
export function useLibraryIndex() {
  const lib = useLibrary();
  const byDeezer = new Map<number, LibraryArtist>();
  for (const a of lib.data?.artists ?? []) if (a.deezerId) byDeezer.set(a.deezerId, a);
  return byDeezer;
}

export interface AddArtistInput {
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

export function useMusicActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: [...KEY, "library"] });
  const setLibrary = (s: LibraryState) => {
    qc.setQueryData([...KEY, "library"], s);
    void qc.invalidateQueries({ queryKey: [...KEY, "library", "artist"] });
  };
  return {
    refresh,
    add: async (input: AddArtistInput) => {
      const a = await api<LibraryArtist>(`${A}/library/artists`, { method: "POST", json: input });
      await refresh();
      return a;
    },
    send: async (id: string, input: { monitor: MonitorOption; albums: string[]; search: boolean }) => setLibrary(await api<LibraryState>(`${A}/library/artists/${id}/send`, { method: "POST", json: input })),
    setAlbums: async (id: string, albumIds: number[], monitored: boolean, search: boolean) => {
      await api(`${A}/library/artists/${id}/albums`, { method: "POST", json: { albumIds, monitored, search } });
      await refresh();
    },
    searchArtist: (id: string) => api(`${A}/library/artists/${id}/search`, { method: "POST" }),
    monitorArtist: async (id: string, monitored: boolean) => {
      await api(`${A}/library/artists/${id}/monitor`, { method: "POST", json: { monitored } });
      await refresh();
    },
    remove: async (id: string, fromLidarr: boolean) => setLibrary(await api<LibraryState>(`${A}/library/artists/${id}${fromLidarr ? "?lidarr=1" : ""}`, { method: "DELETE" })),
    requestAlbum: async (input: { artistDeezerId: number; artistName: string; title: string; type?: string; picture: string | null }) => {
      const r = await api<{ result: string }>(`${A}/library/request-album`, { method: "POST", json: input });
      await refresh();
      return r.result;
    },
    requestSong: async (input: { artistDeezerId: number; artistName: string; title: string }) => {
      const r = await api<SongRequest>(`${A}/library/request-song`, { method: "POST", json: input });
      await refresh();
      return r;
    },
    sync: async () => setLibrary(await api<LibraryState>(`${A}/library/sync`, { method: "POST" })),
    deezerFor: (id: string) => api<{ deezerId: number }>(`${A}/library/${id}/deezer`),
  };
}

export function useLidarrActions() {
  const qc = useQueryClient();
  const done = async () => {
    await qc.invalidateQueries({ queryKey: [...KEY] });
  };
  return {
    test: (creds: { url?: string; apiKey?: string }) => api<{ version: string | null }>(`${A}/lidarr/test`, { method: "POST", json: creds }),
    save: async (patch: Record<string, unknown>) => {
      const info = await api<LidarrInfo>(`${A}/lidarr`, { method: "PUT", json: patch });
      await done();
      return info;
    },
    remove: async () => {
      await api(`${A}/lidarr`, { method: "DELETE" });
      await done();
    },
  };
}

/* -------------------------------------------------------------- format */

export const year = (d: string) => (d ? d.slice(0, 4) : "");
export const duration = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export function longDuration(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
export function bytes(n: number) {
  if (n <= 0) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i >= 3 ? 1 : 0)} ${u[i]}`;
}
export function fans(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M fans`;
  if (n >= 1000) return `${Math.round(n / 1000)}K fans`;
  return `${n} ${n === 1 ? "fan" : "fans"}`;
}
export const TYPE_LABEL: Record<string, string> = { album: "Album", ep: "EP", single: "Single", compile: "Compilation" };
export const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong.");
