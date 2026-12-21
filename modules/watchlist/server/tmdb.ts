import type { CastMember, CollectionDetails, CollectionRef, CrewCredit, Episode, Genre, Keyword, MediaDetails, MediaSummary, MediaType, NextEpisode, Paged, PersonDetails, Provider, ReleaseInfo, SeasonSummary, Video, WatchProviders } from "../shared/types";

/*
 * TMDB client for the Watchlist server. The key never reaches the browser:
 * the server calls TMDB, caches responses in memory, and maps them to the
 * clean types in ../shared/types. Both key kinds work: a v4 "API Read Access
 * Token" (sent as a Bearer header) or a v3 API key (sent as ?api_key=).
 */

export const TMDB_BASE = (process.env.TMDB_API_BASE ?? "https://api.themoviedb.org/3").replace(/\/+$/, "");
export const TMDB_IMAGE_BASE = (process.env.TMDB_IMAGE_BASE ?? "https://image.tmdb.org/t/p").replace(/\/+$/, "");

export class TmdbError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- cache

interface CacheEntry {
  at: number;
  ttl: number;
  value: unknown;
}
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 3000;

function cacheGet(key: string): unknown | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > hit.ttl) {
    cache.delete(key);
    return undefined;
  }
  // refresh LRU position
  cache.delete(key);
  cache.set(key, hit);
  return hit.value;
}

function cacheSet(key: string, value: unknown, ttl: number) {
  cache.set(key, { at: Date.now(), ttl, value });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

export const TTL = { list: 60 * 60_000, details: 12 * 60 * 60_000, genres: 7 * 24 * 60 * 60_000, search: 15 * 60_000 };

/** GET a TMDB path (with query), cached. `key` is the configured TMDB credential. */
export async function tmdbGet<T>(apiKey: string, path: string, params: Record<string, string | number | undefined>, ttl: number): Promise<T> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
  const isBearer = apiKey.startsWith("eyJ");
  if (!isBearer) qs.set("api_key", apiKey);
  const url = `${TMDB_BASE}${path}?${qs}`;
  const cacheKey = `${path}?${[...qs.entries()].filter(([k]) => k !== "api_key").map(([k, v]) => `${k}=${v}`).sort().join("&")}`;
  const hit = cacheGet(cacheKey);
  if (hit !== undefined) return hit as T;
  const pending = inflight.get(cacheKey);
  if (pending) return pending as Promise<T>;
  const p = (async () => {
    const res = await fetch(url, {
      headers: { accept: "application/json", ...(isBearer ? { authorization: `Bearer ${apiKey}` } : {}) },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { status_message?: string };
      throw new TmdbError(res.status, body.status_message ?? `TMDB error ${res.status}`);
    }
    const json = await res.json();
    cacheSet(cacheKey, json, ttl);
    return json;
  })().finally(() => inflight.delete(cacheKey));
  inflight.set(cacheKey, p);
  return p as Promise<T>;
}

// -------------------------------------------------------------- mappers

type Raw = Record<string, any>;

export function toSummary(r: Raw, fallbackType?: MediaType): MediaSummary | null {
  const mediaType: MediaType | undefined = r.media_type === "movie" || r.media_type === "tv" ? r.media_type : fallbackType;
  if (!mediaType) return null; // people in multi-search, etc.
  return {
    id: r.id,
    mediaType,
    title: (mediaType === "movie" ? r.title : r.name) ?? r.title ?? r.name ?? "Untitled",
    posterPath: r.poster_path ?? null,
    backdropPath: r.backdrop_path ?? null,
    overview: r.overview ?? "",
    releaseDate: (mediaType === "movie" ? r.release_date : r.first_air_date) ?? "",
    rating: Math.round((r.vote_average ?? 0) * 10) / 10,
    voteCount: r.vote_count ?? 0,
    genreIds: r.genre_ids ?? (r.genres ?? []).map((g: Genre) => g.id),
    originalLanguage: r.original_language ?? "",
  };
}

export function toPaged(r: Raw, fallbackType?: MediaType, filter?: (m: MediaSummary) => boolean): Paged<MediaSummary> {
  const results = ((r.results ?? []) as Raw[]).map((x) => toSummary(x, fallbackType)).filter((x): x is MediaSummary => !!x && (!filter || filter(x)));
  return { page: r.page ?? 1, totalPages: Math.min(r.total_pages ?? 1, 500), totalResults: r.total_results ?? results.length, results };
}

const toSeason = (s: Raw): SeasonSummary => ({
  seasonNumber: s.season_number,
  name: s.name ?? `Season ${s.season_number}`,
  episodeCount: s.episode_count ?? 0,
  airDate: s.air_date ?? null,
  posterPath: s.poster_path ?? null,
});

export const toEpisode = (e: Raw): Episode => ({
  id: e.id,
  seasonNumber: e.season_number,
  episodeNumber: e.episode_number,
  name: e.name ?? `Episode ${e.episode_number}`,
  overview: e.overview ?? "",
  airDate: e.air_date ?? null,
  runtime: e.runtime ?? null,
  stillPath: e.still_path ?? null,
});

const toNext = (e: Raw | null | undefined): NextEpisode | null =>
  e && e.air_date ? { seasonNumber: e.season_number, episodeNumber: e.episode_number, name: e.name ?? "", airDate: e.air_date, episodeType: e.episode_type ?? "standard" } : null;

export function toDetails(r: Raw, mediaType: MediaType): MediaDetails {
  const base = toSummary({ ...r, media_type: mediaType })!;
  const credits = mediaType === "tv" ? (r.aggregate_credits ?? r.credits) : r.credits;
  const cast: CastMember[] = ((credits?.cast ?? []) as Raw[]).slice(0, 20).map((c) => ({
    id: c.id,
    name: c.name,
    character: c.character ?? c.roles?.[0]?.character ?? "",
    profilePath: c.profile_path ?? null,
    ...(c.total_episode_count ? { episodeCount: c.total_episode_count } : {}),
  }));
  const videos = toVideos(r.videos);
  const trailer = bestTrailer(videos);
  const runtime = mediaType === "movie" ? (r.runtime ?? 0) : (r.episode_run_time?.[0] ?? r.last_episode_to_air?.runtime ?? 0);
  return {
    ...base,
    tagline: r.tagline ?? "",
    genres: r.genres ?? [],
    runtime: runtime || (mediaType === "movie" ? 100 : 40),
    status: r.status ?? "",
    imdbId: r.imdb_id ?? r.external_ids?.imdb_id ?? null,
    cast,
    trailerKey: trailer?.key ?? null,
    videos,
    keywords: ((r.keywords?.keywords ?? r.keywords?.results ?? []) as Raw[]).filter((k) => k && typeof k.name === "string").map((k): Keyword => ({ id: k.id, name: k.name })),
    collection: mediaType === "movie" ? toCollectionRef(r.belongs_to_collection) : null,
    recommendations: toPaged(r.recommendations ?? {}, mediaType).results.slice(0, 18),
    seasons: mediaType === "tv" ? ((r.seasons ?? []) as Raw[]).map(toSeason) : [],
    numberOfEpisodes: mediaType === "tv" ? (r.number_of_episodes ?? null) : null,
    lastAiredEpisode: r.last_episode_to_air ? { seasonNumber: r.last_episode_to_air.season_number, episodeNumber: r.last_episode_to_air.episode_number } : null,
    nextEpisode: toNext(r.next_episode_to_air),
  };
}

/* ---------------------------------------------- videos and collections */

const VIDEO_RANK: Record<string, number> = { Trailer: 0, Teaser: 1, Clip: 2, Featurette: 3 };

/** YouTube videos only (the embed plays those), trailers first, then newest first. */
export function toVideos(raw: Raw | undefined): Video[] {
  return ((raw?.results ?? []) as Raw[])
    .filter((v) => v.site === "YouTube" && typeof v.key === "string" && /^[\w-]{6,20}$/.test(v.key))
    .map((v): Video => ({ key: v.key, name: v.name ?? "Video", type: v.type ?? "", official: !!v.official, publishedAt: v.published_at ?? null }))
    .sort((a, b) => (VIDEO_RANK[a.type] ?? 9) - (VIDEO_RANK[b.type] ?? 9) || Number(b.official) - Number(a.official) || (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
}

/** The trailer to play: an official trailer, else any trailer, else a teaser. */
export function bestTrailer(videos: Video[]): Video | undefined {
  return videos.find((v) => v.type === "Trailer" && v.official) ?? videos.find((v) => v.type === "Trailer") ?? videos.find((v) => v.type === "Teaser") ?? videos[0];
}

export function toCollectionRef(c: Raw | null | undefined): CollectionRef | null {
  return c && typeof c.id === "number" ? { id: c.id, name: c.name ?? "Collection", posterPath: c.poster_path ?? null, backdropPath: c.backdrop_path ?? null } : null;
}

export function toCollection(r: Raw): CollectionDetails {
  const parts = ((r.parts ?? []) as Raw[])
    .map((p) => toSummary(p, "movie"))
    .filter((p): p is MediaSummary => !!p)
    // Release order; undated (announced) films last.
    .sort((a, b) => (a.releaseDate || "9999").localeCompare(b.releaseDate || "9999"));
  return { ...toCollectionRef(r)!, overview: r.overview ?? "", parts };
}

/** Movie release dates (theatrical, digital, physical) and the age rating in one region; TV gets its rating. */
export function toReleaseInfo(r: Raw, mediaType: MediaType, region: string): ReleaseInfo {
  const out: ReleaseInfo = { region, theatrical: null, digital: null, physical: null, certification: null };
  if (mediaType === "tv") {
    const hit = ((r.content_ratings?.results ?? []) as Raw[]).find((x) => x.iso_3166_1 === region);
    out.certification = hit?.rating || null;
    return out;
  }
  const hit = ((r.release_dates?.results ?? []) as Raw[]).find((x) => x.iso_3166_1 === region);
  const dates = ((hit?.release_dates ?? []) as Raw[]).filter((d) => typeof d.release_date === "string");
  const first = (types: number[]) =>
    dates
      .filter((d) => types.includes(d.type))
      .map((d) => String(d.release_date).slice(0, 10))
      .sort()[0] ?? null;
  out.theatrical = first([3, 2]);
  out.digital = first([4]);
  out.physical = first([5]);
  out.certification = dates.map((d) => d.certification).find((c) => typeof c === "string" && c.trim()) ?? null;
  return out;
}

/** Episodes aired so far, specials (season 0) excluded. */
export function airedEpisodeCount(d: MediaDetails): number | null {
  if (d.mediaType !== "tv") return null;
  const last = d.lastAiredEpisode;
  if (!last) return 0;
  let n = 0;
  for (const s of d.seasons) {
    if (s.seasonNumber <= 0) continue;
    if (s.seasonNumber < last.seasonNumber) n += s.episodeCount;
    else if (s.seasonNumber === last.seasonNumber) n += last.episodeNumber;
  }
  return n;
}

const SOCIALS = [
  ["instagram_id", "instagram", "https://www.instagram.com/"],
  ["twitter_id", "x", "https://x.com/"],
  ["tiktok_id", "tiktok", "https://www.tiktok.com/@"],
  ["facebook_id", "facebook", "https://www.facebook.com/"],
  ["youtube_id", "youtube", "https://www.youtube.com/"],
] as const;

const byDateDesc = (a: { releaseDate: string }, b: { releaseDate: string }) => (b.releaseDate || "9999").localeCompare(a.releaseDate || "9999");

export function toPerson(r: Raw): PersonDetails {
  const seen = new Set<string>();
  const credits = ((r.combined_credits?.cast ?? []) as Raw[])
    // Talk shows, award shows and "Himself" cameos crowd out real roles.
    .filter((c) => !/^(himself|herself|themselves|self)\b/i.test(c.character ?? "") && !(c.genre_ids ?? []).some((g: number) => g === 10767 || g === 10763))
    .map((c) => {
      const s = toSummary(c);
      return s ? { ...s, character: c.character ?? "", episodeCount: c.episode_count ?? null } : null;
    })
    .filter((c): c is NonNullable<typeof c> => {
      if (!c) return false;
      const k = `${c.mediaType}:${c.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  // One crew row per title, jobs joined.
  const crewMap = new Map<string, CrewCredit>();
  for (const c of (r.combined_credits?.crew ?? []) as Raw[]) {
    const s = toSummary(c);
    if (!s) continue;
    const k = `${s.mediaType}:${s.id}`;
    const cur = crewMap.get(k);
    if (cur) {
      if (c.job && !cur.job.split(", ").includes(c.job)) cur.job += `, ${c.job}`;
    } else crewMap.set(k, { ...s, job: c.job ?? "", department: c.department ?? "" });
  }
  const ext = r.external_ids ?? {};
  return {
    id: r.id,
    name: r.name,
    profilePath: r.profile_path ?? null,
    biography: r.biography ?? "",
    birthday: r.birthday ?? null,
    deathday: r.deathday ?? null,
    placeOfBirth: r.place_of_birth ?? null,
    knownForDepartment: r.known_for_department ?? "",
    alsoKnownAs: ((r.also_known_as ?? []) as string[]).slice(0, 8),
    gender: r.gender ?? 0,
    homepage: typeof r.homepage === "string" && /^https?:\/\//i.test(r.homepage) ? r.homepage : null,
    imdbId: r.imdb_id ?? ext.imdb_id ?? null,
    socials: SOCIALS.filter(([k]) => typeof ext[k] === "string" && ext[k]).map(([k, kind, base]) => ({ kind, url: base + encodeURIComponent(ext[k]) })),
    photos: ((r.images?.profiles ?? []) as Raw[]).map((p) => p.file_path as string).filter((p) => p && p !== r.profile_path).slice(0, 12),
    knownFor: [...credits].sort((a, b) => b.voteCount - a.voteCount).slice(0, 20),
    credits: [...credits].sort(byDateDesc).slice(0, 400),
    crew: [...crewMap.values()].sort(byDateDesc).slice(0, 200),
  };
}

const toProvider = (p: Raw): Provider => ({ id: p.provider_id, name: p.provider_name ?? "", logoPath: p.logo_path ?? null });

/** The `watch/providers` block for one region (data from JustWatch, via TMDB). */
export function toProviders(raw: Raw | undefined, region: string): WatchProviders {
  const all = (raw?.results ?? {}) as Record<string, Raw>;
  const r = all[region] ?? {};
  const list = (k: string) => ((r[k] ?? []) as Raw[]).sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99)).map(toProvider);
  return { region, link: r.link ?? null, stream: list("flatrate"), free: list("free"), ads: list("ads"), rent: list("rent"), buy: list("buy"), regions: Object.keys(all).sort() };
}
