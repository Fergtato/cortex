/*
 * Watchlist types shared by server and web. TMDB responses are mapped to
 * these on the server; the browser never sees raw TMDB shapes or the key.
 */

export type MediaType = "movie" | "tv";
/** "dropped" = stopped watching: kept with its history, out of the way. */
export type TrackStatus = "watchlist" | "watching" | "completed" | "dropped";

export const STATUS_LABELS: Record<TrackStatus, string> = { watchlist: "Watchlist", watching: "Watching", completed: "Watched", dropped: "Stopped" };

/** Every aired episode watched, but the show isn't over: waiting for new episodes, not "continue watching". */
export const isCaughtUp = (e: { mediaType: MediaType; status: TrackStatus; watchedCount: number; airedEpisodes: number | null }) =>
  e.mediaType === "tv" && e.status === "watching" && !!e.airedEpisodes && e.watchedCount >= e.airedEpisodes;

/** In progress with something left to watch. */
export const isContinuing = (e: { mediaType: MediaType; status: TrackStatus; watchedCount: number; airedEpisodes: number | null }) => e.status === "watching" && !isCaughtUp(e);

export interface Genre {
  id: number;
  name: string;
}

/** The light shape used for cards, rows and lists. */
export interface MediaSummary {
  id: number;
  mediaType: MediaType;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  overview: string;
  /** YYYY-MM-DD or "". */
  releaseDate: string;
  rating: number;
  voteCount: number;
  genreIds: number[];
  originalLanguage: string;
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profilePath: string | null;
  episodeCount?: number;
}

export interface SeasonSummary {
  seasonNumber: number;
  name: string;
  episodeCount: number;
  airDate: string | null;
  posterPath: string | null;
}

export interface Episode {
  id: number;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  runtime: number | null;
  stillPath: string | null;
}

export interface NextEpisode {
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  airDate: string;
  episodeType: string;
}

export interface MediaDetails extends MediaSummary {
  tagline: string;
  genres: Genre[];
  /** Minutes: the movie, or a typical episode. */
  runtime: number;
  /** TMDB status: "Released", "Returning Series", "Ended", "Canceled"… */
  status: string;
  imdbId: string | null;
  cast: CastMember[];
  trailerKey: string | null;
  /** YouTube trailers, teasers and clips, best first. */
  videos: Video[];
  keywords: Keyword[];
  /** The film series it belongs to (movies only). */
  collection: CollectionRef | null;
  recommendations: MediaSummary[];
  seasons: SeasonSummary[];
  numberOfEpisodes: number | null;
  lastAiredEpisode: { seasonNumber: number; episodeNumber: number } | null;
  nextEpisode: NextEpisode | null;
}

export interface Paged<T> {
  page: number;
  totalPages: number;
  totalResults: number;
  results: T[];
}

export interface PersonCredit extends MediaSummary {
  character: string;
  episodeCount: number | null;
}

export interface CrewCredit extends MediaSummary {
  /** Every job on the title, joined ("Director, Writer"). */
  job: string;
  department: string;
}

export interface PersonDetails {
  id: number;
  name: string;
  profilePath: string | null;
  biography: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  knownForDepartment: string;
  alsoKnownAs: string[];
  /** TMDB: 0 unknown, 1 female, 2 male, 3 non-binary. */
  gender: number;
  homepage: string | null;
  imdbId: string | null;
  socials: { kind: "instagram" | "x" | "tiktok" | "facebook" | "youtube"; url: string }[];
  /** More profile photos (file paths). */
  photos: string[];
  /** The best-known roles, most voted first. */
  knownFor: PersonCredit[];
  /** Every acting credit (talk shows and "Self" cameos left out), newest first. */
  credits: PersonCredit[];
  /** Behind-the-camera credits, newest first. */
  crew: CrewCredit[];
}

/* ------------------------------------------------------- where to watch */

export interface Provider {
  id: number;
  name: string;
  logoPath: string | null;
}

export interface WatchProviders {
  region: string;
  /** TMDB's page for this title's offers (data from JustWatch). */
  link: string | null;
  stream: Provider[];
  free: Provider[];
  ads: Provider[];
  rent: Provider[];
  buy: Provider[];
  /** Regions with any offers, for switching country. */
  regions: string[];
}

/* ---------------------------------------------------------------- prefs */

/** Per-person Watchlist preferences (UserSettings.modules.watchlist). */
export interface WatchlistPrefs extends Record<string, unknown> {
  /** ISO 3166-1 country for release dates and where to watch; "" = this Cortex's default. */
  region: string;
  /** Original languages (ISO 639-1) counted as "yours". */
  languages: string[];
  /** Leave titles in other languages out of feeds (not search or anime). */
  hideForeign: boolean;
  /** Leave titles you've watched out of feeds and rows. */
  hideWatched: boolean;
  /** Leave titles already on your watchlist out of feeds and rows. */
  hideWatchlist?: boolean;
  /** Poster size in grids. */
  gridSize?: GridSize;
  /** How the library sorts when the address doesn't say (a LIBRARY_SORTS key). */
  defaultSort?: string;
  /** Show where each title streams on library and list posters. */
  streamBadges?: boolean;
}

export type GridSize = "s" | "m" | "l";

export const DEFAULT_PREFS: WatchlistPrefs = { region: "", languages: ["en"], hideForeign: false, hideWatched: false, hideWatchlist: false, gridSize: "m", defaultSort: "updated", streamBadges: false };

/** Library sort orders (the comparators live in the web code). */
export const LIBRARY_SORTS: { value: string; label: string }[] = [
  { value: "updated", label: "Recently changed" },
  { value: "added", label: "Date added" },
  { value: "watched", label: "Last watched" },
  { value: "title", label: "Title A–Z" },
  { value: "release", label: "Release date" },
  { value: "rating", label: "Your rating" },
  { value: "runtime", label: "Shortest first" },
];

export const LANGUAGES: { code: string; name: string }[] = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" },
  { code: "nl", name: "Dutch" },
  { code: "sv", name: "Swedish" },
  { code: "da", name: "Danish" },
  { code: "no", name: "Norwegian" },
  { code: "fi", name: "Finnish" },
  { code: "pl", name: "Polish" },
  { code: "ru", name: "Russian" },
  { code: "tr", name: "Turkish" },
  { code: "ar", name: "Arabic" },
  { code: "he", name: "Hebrew" },
  { code: "hi", name: "Hindi" },
  { code: "ta", name: "Tamil" },
  { code: "te", name: "Telugu" },
  { code: "ml", name: "Malayalam" },
  { code: "ja", name: "Japanese" },
  { code: "ko", name: "Korean" },
  { code: "zh", name: "Chinese (Mandarin)" },
  { code: "cn", name: "Chinese (Cantonese)" },
  { code: "th", name: "Thai" },
  { code: "id", name: "Indonesian" },
  { code: "tl", name: "Tagalog" },
];

export const REGIONS: { code: string; name: string }[] = [
  { code: "GB", name: "United Kingdom" },
  { code: "IE", name: "Ireland" },
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "AU", name: "Australia" },
  { code: "NZ", name: "New Zealand" },
  { code: "DE", name: "Germany" },
  { code: "AT", name: "Austria" },
  { code: "CH", name: "Switzerland" },
  { code: "FR", name: "France" },
  { code: "BE", name: "Belgium" },
  { code: "NL", name: "Netherlands" },
  { code: "ES", name: "Spain" },
  { code: "PT", name: "Portugal" },
  { code: "IT", name: "Italy" },
  { code: "SE", name: "Sweden" },
  { code: "NO", name: "Norway" },
  { code: "DK", name: "Denmark" },
  { code: "FI", name: "Finland" },
  { code: "PL", name: "Poland" },
  { code: "BR", name: "Brazil" },
  { code: "MX", name: "Mexico" },
  { code: "AR", name: "Argentina" },
  { code: "IN", name: "India" },
  { code: "JP", name: "Japan" },
  { code: "KR", name: "South Korea" },
  { code: "SG", name: "Singapore" },
  { code: "ZA", name: "South Africa" },
];

/* --------------------------------------------------------------- genres */

/**
 * TMDB keeps separate genre ids for movies and TV, and TV merges a few
 * ("Action & Adventure"). Searching "All" with a genre uses the nearest
 * match on the other side; null = the other side has nothing like it.
 */
export const MOVIE_TO_TV: Record<number, string | null> = {
  28: "10759", 12: "10759", 878: "10765", 14: "10765", 10752: "10768",
  16: "16", 35: "35", 80: "80", 99: "99", 18: "18", 10751: "10751", 9648: "9648", 37: "37",
  27: null, 10402: null, 36: null, 10749: null, 53: null, 10770: null,
};
export const TV_TO_MOVIE: Record<number, string | null> = {
  10759: "28|12", 10765: "878|14", 10768: "10752", 10762: "10751",
  16: "16", 35: "35", 80: "80", 99: "99", 18: "18", 10751: "10751", 9648: "9648", 37: "37",
  10763: null, 10764: null, 10766: null, 10767: null,
};

/* ------------------------------------------------------------- library */

/** A tracked title, with the metadata needed to show it without calling TMDB. */
export interface LibraryEntry {
  mediaType: MediaType;
  tmdbId: number;
  status: TrackStatus;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseDate: string;
  genreIds: number[];
  originalLanguage: string;
  /** Minutes per movie / per episode. */
  runtime: number;
  /** TV: episodes that have aired so far (excluding specials). */
  airedEpisodes: number | null;
  showStatus: string;
  /** Your rating, 1–10. */
  rating: number | null;
  addedAt: string;
  updatedAt: string;
  /** TV: distinct episodes watched; movies: number of watches. */
  watchedCount: number;
  lastWatchedAt: string | null;
  /** Place in "Up next" (smaller first); null when not queued. */
  queuePos: number | null;
}

export interface WatchEvent {
  id: string;
  mediaType: MediaType;
  tmdbId: number;
  season: number | null;
  episode: number | null;
  watchedAt: string;
  runtime: number;
}

export interface CustomListItem {
  mediaType: MediaType;
  tmdbId: number;
  title: string;
  posterPath: string | null;
  releaseDate: string;
  addedAt: string;
}

export interface CustomList {
  id: string;
  name: string;
  description: string;
  items: CustomListItem[];
  createdAt: string;
}

export interface LibraryState {
  entries: LibraryEntry[];
  lists: CustomList[];
}

export interface PeriodStats {
  count: number;
  minutes: number;
}

export interface TypeStats {
  week: PeriodStats;
  sixMonths: PeriodStats;
  year: PeriodStats;
  lifetime: PeriodStats;
  /** Last 12 months, oldest first. */
  monthly: { month: string; minutes: number; count: number }[];
  topGenres: { id: number; count: number }[];
  /** Distinct titles with at least one watch. */
  titles: number;
}

export interface Stats {
  movie: TypeStats;
  tv: TypeStats;
  recent: (WatchEvent & { title: string; posterPath: string | null })[];
}

export interface UpcomingItem {
  tmdbId: number;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  next: NextEpisode;
}

export interface WatchlistConfig {
  /** A TMDB key is set (env or Settings). */
  configured: boolean;
  /** Where poster/backdrop images load from. */
  imageBase: string;
  /** The person may set the key (admin, and not fixed by env). */
  canConfigure: boolean;
  fromEnv: boolean;
  /** The person may change instance settings such as the region. */
  isAdmin: boolean;
  region: string;
}

/** Is it anime? (Japanese animation: kept out of Movies/TV, shown on its own page.) */
export const isAnime = (m: { genreIds: number[]; originalLanguage: string }) => m.genreIds.includes(16) && m.originalLanguage === "ja";

/* ------------------------------------------- videos, keywords, collections */

export interface Video {
  /** YouTube video id. */
  key: string;
  name: string;
  /** TMDB type: Trailer, Teaser, Clip, Featurette… */
  type: string;
  official: boolean;
  /** ISO time or null. */
  publishedAt: string | null;
}

export interface Keyword {
  id: number;
  name: string;
}

export interface CollectionRef {
  id: number;
  name: string;
  posterPath: string | null;
  backdropPath: string | null;
}

export interface CollectionDetails extends CollectionRef {
  overview: string;
  /** Films in release order (unreleased and undated last). */
  parts: MediaSummary[];
}

/** A recently published trailer and its title, for "New trailers". */
export interface TrailerItem {
  media: MediaSummary;
  video: Video;
}

/** Release dates and age rating in one region. Dates are YYYY-MM-DD. */
export interface ReleaseInfo {
  region: string;
  theatrical: string | null;
  digital: string | null;
  physical: string | null;
  certification: string | null;
}

/* ------------------------------------------------------ streaming status */

/** Whether a title streams in a region (JustWatch data via TMDB), boiled down for badges and filters. */
export interface Availability {
  /** Subscription services, then free and ad-supported ones. */
  stream: Provider[];
  /** Only free or ad-supported services carry it. */
  freeOnly: boolean;
  /** Can be rented or bought digitally. */
  rentOrBuy: boolean;
}

export function availabilityOf(p: Pick<WatchProviders, "stream" | "free" | "ads" | "rent" | "buy">): Availability {
  const seen = new Set<number>();
  const stream = [...p.stream, ...p.free, ...p.ads].filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
  return { stream, freeOnly: !p.stream.length && stream.length > 0, rentOrBuy: p.rent.length + p.buy.length > 0 };
}

/** "Streaming on Netflix", "Streaming on Netflix +2", "Free on Pluto TV", "Not streaming in IE". */
export function availabilityLabel(a: Availability, region: string): string {
  if (!a.stream.length) return `Not streaming in ${region}`;
  const more = a.stream.length > 1 ? ` +${a.stream.length - 1}` : "";
  return `${a.freeOnly ? "Free on" : "Streaming on"} ${a.stream[0].name}${more}`;
}
