import { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useModulePrefs } from "@cortex/core";
import type {
  Availability,
  CollectionDetails,
  Episode,
  Keyword,
  Genre,
  LibraryEntry,
  LibraryState,
  MediaDetails,
  MediaSummary,
  MediaType,
  Paged,
  PersonDetails,
  ReleaseInfo,
  Stats,
  TrailerItem,
  TrackStatus,
  UpcomingItem,
  WatchEvent,
  WatchlistConfig,
  WatchlistPrefs,
  WatchProviders,
} from "../shared/types";
import { DEFAULT_PREFS } from "../shared/types";

/*
 * Watchlist data on the client. TMDB lookups are cached generously (they
 * rarely change); library writes invalidate ["watchlist","lib"] so cards,
 * shelves, stats and widgets all refresh together.
 */

const W = "/watchlist";
const LIB = ["watchlist", "lib"] as const;

export function useConfig() {
  return useQuery({ queryKey: ["watchlist", "config"], queryFn: () => api<WatchlistConfig>(`${W}/config`), staleTime: 5 * 60_000 });
}

export function useLibrary() {
  return useQuery({ queryKey: [...LIB, "state"], queryFn: () => api<LibraryState>(`${W}/library`) });
}

/** Map of `${type}:${id}` → entry, for status badges on cards. */
export function useEntryMap(): Map<string, LibraryEntry> {
  const entries = useLibrary().data?.entries;
  return useMemo(() => new Map((entries ?? []).map((e) => [`${e.mediaType}:${e.tmdbId}`, e])), [entries]);
}

const TMDB_STALE = 30 * 60_000;

/** This person's Watchlist preferences (region, languages, what to hide). */
export function usePrefs() {
  return useModulePrefs<WatchlistPrefs>("watchlist", DEFAULT_PREFS);
}

/**
 * Query-string additions for feed endpoints: the person's region, and their
 * languages when foreign titles are hidden. The server ignores them where
 * they don't apply (search, anime).
 */
export function useFeedQuery(): string {
  const { prefs } = usePrefs();
  const p = new URLSearchParams();
  if (prefs.region) p.set("region", prefs.region);
  if (prefs.hideForeign && prefs.languages.length) p.set("langs", prefs.languages.join(","));
  return p.toString();
}

const withQuery = (path: string, extra: string) => (extra ? `${path}${path.includes("?") ? "&" : "?"}${extra}` : path);

/** Hides watched titles from feeds when the person asked to (never their own library or lists). */
export function useWatchedFilter(): (items: MediaSummary[]) => MediaSummary[] {
  const { prefs } = usePrefs();
  const entries = useEntryMap();
  const hide = new Set([...(prefs.hideWatched ? ["completed"] : []), ...(prefs.hideWatchlist ? ["watchlist"] : [])]);
  return (items) => (hide.size ? items.filter((m) => !hide.has(entries.get(`${m.mediaType}:${m.id}`)?.status ?? "")) : items);
}

/** Infinite pages from any Paged TMDB endpoint. */
export function useInfinite(key: unknown[], path: (page: number) => string, enabled = true) {
  const feed = useFeedQuery();
  return useInfiniteQuery({
    queryKey: ["watchlist", "tmdb", ...key, feed],
    queryFn: ({ pageParam }) => api<Paged<MediaSummary>>(withQuery(path(pageParam), feed)),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    staleTime: TMDB_STALE,
    // Keep loaded pages around, so going back to a list rebuilds it (and its scroll position) instantly.
    gcTime: TMDB_STALE,
    enabled,
  });
}

export const listPath = (type: MediaType, category: string) => (page: number) => `${W}/tmdb/list/${type}/${category}?page=${page}`;

export interface DiscoverFilters {
  genre?: string;
  keyword?: string;
  year?: string;
  minRating?: string;
  sort?: string;
  anime?: boolean;
  airing?: boolean;
}

export const discoverPath = (type: MediaType | "all", f: DiscoverFilters) => (page: number) => {
  const p = new URLSearchParams({ page: String(page) });
  if (f.genre) p.set("genre", f.genre);
  if (f.keyword) p.set("keyword", f.keyword);
  if (f.year) p.set("year", f.year);
  if (f.minRating) p.set("minRating", f.minRating);
  if (f.sort) p.set("sort", f.sort);
  if (f.anime) p.set("anime", "1");
  if (f.airing) p.set("airing", "1");
  return `${W}/tmdb/discover/${type}?${p}`;
};

export const searchPath = (q: string, type: string) => (page: number) => `${W}/tmdb/search?q=${encodeURIComponent(q)}&type=${type}&page=${page}`;

export function useFirstPage(key: unknown[], path: string) {
  const feed = useFeedQuery();
  return useQuery({ queryKey: ["watchlist", "tmdb", ...key, feed], queryFn: () => api<Paged<MediaSummary>>(withQuery(path, feed)), staleTime: TMDB_STALE });
}

export function useGenres(type: MediaType) {
  return useQuery({ queryKey: ["watchlist", "tmdb", "genres", type], queryFn: () => api<Genre[]>(`${W}/tmdb/genres/${type}`), staleTime: Infinity });
}

/** Every genre name by id, movie and TV merged. */
export function useGenreNames(): Map<number, string> {
  const m = useGenres("movie");
  const t = useGenres("tv");
  return new Map([...(m.data ?? []), ...(t.data ?? [])].map((g) => [g.id, g.name]));
}

export function useDetails(type: MediaType, id: number) {
  return useQuery({ queryKey: ["watchlist", "tmdb", "details", type, id], queryFn: () => api<MediaDetails>(`${W}/tmdb/details/${type}/${id}`), staleTime: TMDB_STALE, enabled: id > 0 });
}

export function useSeason(id: number, season: number, enabled: boolean) {
  return useQuery({ queryKey: ["watchlist", "tmdb", "season", id, season], queryFn: () => api<Episode[]>(`${W}/tmdb/season/${id}/${season}`), staleTime: TMDB_STALE, enabled });
}

export function useProviders(type: MediaType, id: number, region: string) {
  return useQuery({
    queryKey: ["watchlist", "tmdb", "providers", type, id, region],
    queryFn: () => api<WatchProviders>(`${W}/tmdb/providers/${type}/${id}${region ? `?region=${region}` : ""}`),
    staleTime: TMDB_STALE,
  });
}

/** The person's region: their own choice, else this Cortex's default. */
export function useRegion(): string {
  const { prefs } = usePrefs();
  const cfg = useConfig().data;
  return prefs.region || cfg?.region || "";
}

/** Release dates and age rating in the person's region. */
export function useReleases(type: MediaType, id: number, enabled = true) {
  const region = useRegion();
  return useQuery({
    queryKey: ["watchlist", "tmdb", "releases", type, id, region],
    queryFn: () => api<ReleaseInfo>(`${W}/tmdb/releases/${type}/${id}${region ? `?region=${region}` : ""}`),
    staleTime: TMDB_STALE,
    enabled: enabled && !!region,
  });
}

export function useCollection(id: number) {
  return useQuery({ queryKey: ["watchlist", "tmdb", "collection", id], queryFn: () => api<CollectionDetails>(`${W}/tmdb/collection/${id}`), staleTime: TMDB_STALE });
}

export function useKeyword(id: number) {
  return useQuery({ queryKey: ["watchlist", "tmdb", "keyword", id], queryFn: () => api<Keyword>(`${W}/tmdb/keyword/${id}`), staleTime: Infinity });
}

/** Newest trailers (films coming soon and in cinemas, shows on the air). */
export function useTrailers() {
  const feed = useFeedQuery();
  return useQuery({ queryKey: ["watchlist", "tmdb", "trailers", feed], queryFn: () => api<TrailerItem[]>(withQuery(`${W}/tmdb/trailers`, feed)), staleTime: TMDB_STALE });
}

const AVAIL_CHUNK = 60;

/**
 * Streaming status for many titles in the person's region, fetched in
 * chunks of 60 (one cached TMDB call per title on the server). Returns a
 * map keyed `${type}:${id}` and whether everything asked for has arrived.
 */
export function useAvailability(items: { mediaType: MediaType; id: number }[], enabled: boolean) {
  const region = useRegion();
  const keys = useMemo(() => [...new Set(items.map((m) => `${m.mediaType}:${m.id}`))].sort(), [items]);
  const chunks = useMemo(() => {
    const out: string[][] = [];
    for (let i = 0; i < keys.length; i += AVAIL_CHUNK) out.push(keys.slice(i, i + AVAIL_CHUNK));
    return out;
  }, [keys]);
  const results = useQueries({
    queries: chunks.map((chunk) => ({
      queryKey: ["watchlist", "tmdb", "availability", region, chunk.join(",")],
      queryFn: () => api<{ region: string; items: Record<string, Availability> }>(`${W}/tmdb/availability?items=${chunk.join(",")}${region ? `&region=${region}` : ""}`),
      staleTime: TMDB_STALE,
      gcTime: TMDB_STALE,
      enabled: enabled && !!region,
    })),
  });
  const map = useMemo(() => {
    const m = new Map<string, Availability>();
    for (const r of results) for (const [k, v] of Object.entries(r.data?.items ?? {})) m.set(k, v);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.map((r) => r.dataUpdatedAt).join()]);
  return { map, region, ready: enabled && results.every((r) => r.isSuccess), loading: enabled && results.some((r) => r.isPending) };
}

export function usePerson(id: number | null) {
  return useQuery({ queryKey: ["watchlist", "tmdb", "person", id], queryFn: () => api<PersonDetails>(`${W}/tmdb/person/${id}`), staleTime: TMDB_STALE, enabled: id !== null });
}

export function useEvents(type: MediaType, id: number) {
  return useQuery({ queryKey: [...LIB, "events", type, id], queryFn: () => api<WatchEvent[]>(`${W}/library/${type}/${id}/events`) });
}

export function useStats() {
  return useQuery({ queryKey: [...LIB, "stats"], queryFn: () => api<Stats>(`${W}/stats`) });
}

export function useUpcoming(enabled = true) {
  return useQuery({ queryKey: [...LIB, "upcoming"], queryFn: () => api<UpcomingItem[]>(`${W}/upcoming`), staleTime: 15 * 60_000, enabled });
}

export function useRecommended(enabled = true) {
  const feed = useFeedQuery();
  return useQuery({ queryKey: [...LIB, "recommended", feed], queryFn: () => api<MediaSummary[]>(withQuery(`${W}/recommended`, feed)), staleTime: 15 * 60_000, enabled });
}

/** A write to the library that refreshes everything built from it. */
export function useLibMutation<A>(fn: (a: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: LIB }) });
}

export const libApi = {
  setStatus: (type: MediaType, id: number, status: TrackStatus) => api<LibraryEntry>(`${W}/library/${type}/${id}`, { method: "PUT", json: { status } }),
  rate: (type: MediaType, id: number, rating: number | null) => api(`${W}/library/${type}/${id}`, { method: "PATCH", json: { rating } }),
  remove: (type: MediaType, id: number) => api(`${W}/library/${type}/${id}`, { method: "DELETE" }),
  watchMovie: (id: number) => api(`${W}/library/movie/${id}/watch`, { method: "POST", json: {} }),
  watchEpisodes: (id: number, episodes: { season: number; episode: number }[]) => api(`${W}/library/tv/${id}/watch`, { method: "POST", json: { episodes } }),
  unwatchEpisodes: (id: number, episodes: { season: number; episode: number }[]) => api(`${W}/library/tv/${id}/unwatch`, { method: "POST", json: { episodes } }),
  /** Marks seasons 1…upTo watched (Discover's quick progress). */
  markUpTo: (id: number, upTo: number) => api<{ added: number }>(`${W}/library/tv/${id}/mark-all`, { method: "POST", json: { upTo } }),
  queueAdd: (type: MediaType, id: number) => api(`${W}/queue/${type}/${id}`, { method: "POST" }),
  queueRemove: (type: MediaType, id: number) => api(`${W}/queue/${type}/${id}`, { method: "DELETE" }),
  queueOrder: (order: string[]) => api(`${W}/queue`, { method: "PUT", json: { order } }),
  markAll: (id: number, season?: number) => api<{ added: number }>(`${W}/library/tv/${id}/mark-all`, { method: "POST", json: season === undefined ? {} : { season } }),
  deleteEvent: (id: string) => api(`${W}/events/${id}`, { method: "DELETE" }),
  createList: (name: string) => api<{ id: string }>(`${W}/lists`, { method: "POST", json: { name } }),
  renameList: (id: string, name: string) => api(`${W}/lists/${id}`, { method: "PATCH", json: { name } }),
  describeList: (id: string, description: string) => api(`${W}/lists/${id}`, { method: "PATCH", json: { description } }),
  deleteList: (id: string) => api(`${W}/lists/${id}`, { method: "DELETE" }),
  addToList: (listId: string, m: { mediaType: MediaType; tmdbId: number; title: string; posterPath: string | null; releaseDate: string }) =>
    api(`${W}/lists/${listId}/items`, { method: "PUT", json: m }),
  removeFromList: (listId: string, type: MediaType, tmdbId: number) => api(`${W}/lists/${listId}/items/${type}/${tmdbId}`, { method: "DELETE" }),
};

/** "Up next": queued library entries in order. */
export function useQueue(): LibraryEntry[] {
  const lib = useLibrary();
  return useMemo(() => (lib.data?.entries ?? []).filter((e) => e.queuePos !== null).sort((a, b) => a.queuePos! - b.queuePos!), [lib.data]);
}

/** Add to / remove from "Up next", for menus and the title page. */
export function useQueueToggle(m: { mediaType: MediaType; id: number }, entry?: LibraryEntry) {
  const queued = entry?.queuePos !== null && entry?.queuePos !== undefined;
  const toggle = useLibMutation(() => (queued ? libApi.queueRemove(m.mediaType, m.id) : libApi.queueAdd(m.mediaType, m.id)));
  return { queued, toggle: () => toggle.mutate(undefined), busy: toggle.isPending };
}

/** "Watched" for a whole title: movies log a viewing; TV marks every aired episode (smart status follows). */
export async function markWatched(m: { mediaType: MediaType; id: number }) {
  if (m.mediaType === "movie") return libApi.setStatus("movie", m.id, "completed");
  return libApi.markAll(m.id);
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** First page of a multi search, for the topbar's live results. */
export function useQuickSearch(q: string) {
  return useQuery({
    queryKey: ["watchlist", "tmdb", "search", q, "multi", "quick"],
    queryFn: () => api<Paged<MediaSummary>>(searchPath(q, "multi")(1)),
    staleTime: TMDB_STALE,
    enabled: q.length >= 2,
    placeholderData: (prev) => prev,
  });
}
