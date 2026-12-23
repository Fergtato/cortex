import { forUser, newId, type ServerContext } from "@cortex/core/server";
import type { ImportResult } from "../shared/integrations";
import type { LibraryEntry, MediaType, TrackStatus } from "../shared/types";
import { similarity } from "./fuzzy";
import { pool } from "./net";
import { TTL } from "./tmdb";

/*
 * Watch history from other apps (the Plex import, the Jellyfin sync) goes
 * through here, so every source logs watches the same way as the rest of
 * Watchlist: an entry per title (upsertEntry), one event per viewing,
 * recomputeTv for shows (status, catching up) and movies leaving Up next.
 * Watches already in Cortex are skipped.
 */

export interface ExternalIds {
  tmdb?: number;
  imdb?: string;
  tvdb?: number;
}

export interface SourceMovie {
  title: string;
  year: number | null;
  ids: ExternalIds;
  watchedAt: string;
  minutes: number;
}

export interface SourceShow {
  key: string;
  title: string;
  year: number | null;
  ids: ExternalIds;
}

export interface SourceEpisode {
  showKey: string;
  season: number;
  episode: number;
  watchedAt: string;
  minutes: number;
}

export interface SourceHistory {
  movies: SourceMovie[];
  shows: SourceShow[];
  episodes: SourceEpisode[];
}

/** What a run will add, worked out before anything is written. */
export interface WatchPlan {
  movies: { tmdbId: number; title: string; watchedAt: string; minutes: number }[];
  episodes: { tmdbId: number; show: string; season: number; episode: number; watchedAt: string; minutes: number }[];
  result: ImportResult;
}

/** Index.ts's own helpers, passed in so there's one way to file a title and log a watch. */
export interface HistoryDeps {
  upsertEntry: (ctx: ServerContext, uid: string, type: MediaType, id: number, status?: TrackStatus) => Promise<LibraryEntry>;
  recomputeTv: (ctx: ServerContext, uid: string, id: number) => Promise<void>;
  tmdb: <T>(ctx: ServerContext, path: string, params: Record<string, string | number | undefined>, ttl: number) => Promise<T>;
}

export type Progress = (step: string, done: number, total: number) => void;

const EVENTS = "watchlist_events";
const ENTRIES = "watchlist_entries";
const num = (v: unknown) => Number(v ?? 0);
const label = (title: string, year: number | null) => `${title}${year ? ` (${year})` : ""}`;

/**
 * Maps a source's ids to a TMDB id: tmdb directly, else TMDB's /find by
 * imdb or tvdb id, else a title (+ year) search that only accepts a close
 * match. Cached for the run.
 */
export function createResolver(ctx: ServerContext, deps: HistoryDeps) {
  const cache = new Map<string, Promise<number | null>>();
  const find = async (ids: ExternalIds, type: MediaType, title: string, year: number | null): Promise<number | null> => {
    if (ids.tmdb) return ids.tmdb;
    for (const [value, source] of [
      [ids.imdb, "imdb_id"],
      [ids.tvdb, "tvdb_id"],
    ] as const) {
      if (!value) continue;
      const r = await deps.tmdb<any>(ctx, `/find/${encodeURIComponent(String(value))}`, { external_source: source }, TTL.details).catch(() => null);
      const hit = (type === "movie" ? r?.movie_results : r?.tv_results)?.[0];
      if (hit?.id) return Number(hit.id);
    }
    const q = title.trim();
    if (!q) return null;
    const yearKey = type === "movie" ? "year" : "first_air_date_year";
    const tries = year ? [{ [yearKey]: year }, {}] : [{}];
    for (const extra of tries) {
      const r = await deps.tmdb<any>(ctx, `/search/${type}`, { query: q, include_adult: "false", ...extra }, TTL.search).catch(() => null);
      for (const hit of ((r?.results ?? []) as any[]).slice(0, 5)) {
        const name = String(hit.title ?? hit.name ?? "");
        const original = String(hit.original_title ?? hit.original_name ?? "");
        const hitYear = Number(String(hit.release_date ?? hit.first_air_date ?? "").slice(0, 4)) || null;
        const close = Math.max(similarity(q, name), similarity(q, original));
        const yearOk = !year || !hitYear || Math.abs(hitYear - year) <= 1;
        if (close >= 0.85 && yearOk) return Number(hit.id);
      }
    }
    return null;
  };
  return (ids: ExternalIds, type: MediaType, title: string, year: number | null) => {
    const key = `${type}|${ids.tmdb ?? ""}|${ids.imdb ?? ""}|${ids.tvdb ?? ""}|${ids.tmdb || ids.imdb || ids.tvdb ? "" : `${title}|${year ?? ""}`}`;
    let hit = cache.get(key);
    if (!hit) {
      hit = find(ids, type, title, year).catch(() => null);
      cache.set(key, hit);
    }
    return hit;
  };
}

/**
 * Works out what to add. `rewatchHours`: null = skip anything already
 * logged (imports, a first sync); a number = log another viewing unless one
 * is already logged within that many hours (later syncs see real rewatches).
 */
export async function planWatches(ctx: ServerContext, deps: HistoryDeps, uid: string, src: SourceHistory, opts: { rewatchHours?: number | null; progress?: Progress } = {}): Promise<WatchPlan> {
  const progress = opts.progress ?? (() => {});
  const resolve = createResolver(ctx, deps);
  const unmatched: string[] = [];
  const rows = (await forUser(ctx.db, uid).selectFrom(EVENTS).select(["media_type", "tmdb_id", "season", "episode", "watched_at"]).execute()) as any[];
  const have = new Map<string, number[]>();
  for (const e of rows) {
    const k = `${e.media_type}:${num(e.tmdb_id)}:${e.season ?? ""}:${e.episode ?? ""}`;
    const list = have.get(k) ?? [];
    list.push(Date.parse(e.watched_at));
    have.set(k, list);
  }
  const window = opts.rewatchHours === null || opts.rewatchHours === undefined ? null : opts.rewatchHours * 3_600_000;
  const known = (k: string, at: string) => {
    const list = have.get(k);
    if (!list?.length) return false;
    if (window === null) return true;
    const t = Date.parse(at);
    return list.some((x) => Math.abs(x - t) <= window);
  };
  const remember = (k: string, at: string) => have.set(k, [...(have.get(k) ?? []), Date.parse(at)]);

  // Match every distinct title once, a few at a time.
  const total = src.movies.length + src.shows.length;
  let done = 0;
  const tick = () => progress("Matching titles to TMDB", ++done, total);
  progress("Matching titles to TMDB", 0, total);
  const movieIds = await pool(src.movies, 6, async (m) => {
    const id = await resolve(m.ids, "movie", m.title, m.year);
    tick();
    return id;
  });
  const showIds = new Map<string, { id: number; title: string }>();
  await pool(src.shows, 6, async (sh) => {
    const id = await resolve(sh.ids, "tv", sh.title, sh.year);
    if (id) showIds.set(sh.key, { id, title: sh.title });
    else unmatched.push(label(sh.title, sh.year));
    tick();
  });

  const plan: WatchPlan = {
    movies: [],
    episodes: [],
    result: { movies: { watched: src.movies.length, added: 0 }, shows: { watched: src.shows.length, added: 0 }, episodes: { watched: src.episodes.length, added: 0 }, unmatched },
  };
  src.movies.forEach((m, i) => {
    const id = movieIds[i];
    if (!id) return void unmatched.push(label(m.title, m.year));
    const k = `movie:${id}::`;
    if (known(k, m.watchedAt)) return;
    remember(k, m.watchedAt);
    plan.movies.push({ tmdbId: id, title: m.title, watchedAt: m.watchedAt, minutes: m.minutes });
  });
  for (const e of src.episodes) {
    const show = showIds.get(e.showKey);
    if (!show) continue;
    const k = `tv:${show.id}:${e.season}:${e.episode}`;
    if (known(k, e.watchedAt)) continue;
    remember(k, e.watchedAt);
    plan.episodes.push({ tmdbId: show.id, show: show.title, season: e.season, episode: e.episode, watchedAt: e.watchedAt, minutes: e.minutes });
  }
  plan.result.movies.added = plan.movies.length;
  plan.result.episodes.added = plan.episodes.length;
  plan.result.shows.added = new Set(plan.episodes.map((e) => e.tmdbId)).size;
  return plan;
}

/** Flows events, for watches that just happened (never a bulk backfill). At most `cap` per run. */
export function emitWatched(ctx: ServerContext, uid: string, items: { type: MediaType; tmdbId: number; title: string; season?: number; episode?: number; watchedAt: string }[], source: string, cap = 25) {
  for (const it of items.slice(0, cap)) {
    // Same shape as automation.ts's movieWatched / episodesWatched (Flows reads these keys).
    if (it.type === "movie") ctx.events.emit(uid, "watchlist.movie_watched", { title: it.title, tmdbId: it.tmdbId, rewatch: false, watchedAt: it.watchedAt, source, url: `/watchlist/movie/${it.tmdbId}` });
    else ctx.events.emit(uid, "watchlist.episode_watched", { title: it.title, tmdbId: it.tmdbId, season: it.season ?? 0, episode: it.episode ?? 0, label: `S${it.season ?? 0} E${it.episode ?? 0}`, watchedAt: it.watchedAt, source, url: `/watchlist/tv/${it.tmdbId}` });
  }
}

/** Writes a plan: files each title, logs its watches, then lets recomputeTv settle each show. */
export async function applyPlan(ctx: ServerContext, deps: HistoryDeps, uid: string, plan: WatchPlan, opts: { progress?: Progress; emit?: string | null } = {}): Promise<ImportResult> {
  const progress = opts.progress ?? (() => {});
  const u = forUser(ctx.db, uid);
  const result: ImportResult = JSON.parse(JSON.stringify(plan.result));
  const shows = [...new Set(plan.episodes.map((e) => e.tmdbId))];
  const total = new Set(plan.movies.map((m) => m.tmdbId)).size + shows.length;
  let done = 0;
  const logged: Parameters<typeof emitWatched>[2] = [];
  progress("Adding to your library", 0, total);

  const byMovie = new Map<number, WatchPlan["movies"]>();
  for (const m of plan.movies) byMovie.set(m.tmdbId, [...(byMovie.get(m.tmdbId) ?? []), m]);
  await pool([...byMovie.entries()], 3, async ([id, views]) => {
    try {
      const entry = await deps.upsertEntry(ctx, uid, "movie", id, "completed");
      await u.insertInto(EVENTS, views.map((m) => ({ id: newId(), media_type: "movie", tmdb_id: id, season: null, episode: null, watched_at: m.watchedAt, runtime: m.minutes || entry.runtime }))).execute();
      // Watched leaves Up next, like logging it by hand.
      await u.updateTable(ENTRIES).set({ queue_pos: null }).where("media_type", "=", "movie").where("tmdb_id", "=", id).execute();
      for (const m of views) logged.push({ type: "movie", tmdbId: id, title: entry.title || m.title, watchedAt: m.watchedAt });
    } catch {
      result.unmatched.push(views[0].title);
      result.movies.added -= views.length;
    }
    progress("Adding to your library", ++done, total);
  });

  await pool(shows, 3, async (showId) => {
    const eps = plan.episodes.filter((e) => e.tmdbId === showId);
    try {
      const entry = await deps.upsertEntry(ctx, uid, "tv", showId);
      // Episodes run different lengths; take each one's runtime from TMDB when Plex/Jellyfin didn't say.
      const lengths = new Map<string, number>();
      for (const season of new Set(eps.filter((e) => !e.minutes).map((e) => e.season))) {
        const raw = await deps.tmdb<any>(ctx, `/tv/${showId}/season/${season}`, {}, TTL.details).catch(() => null);
        for (const e of (raw?.episodes ?? []) as any[]) if (e.runtime) lengths.set(`${season}x${e.episode_number}`, e.runtime);
      }
      const rows = eps.map((e) => ({ id: newId(), media_type: "tv", tmdb_id: showId, season: e.season, episode: e.episode, watched_at: e.watchedAt, runtime: e.minutes || lengths.get(`${e.season}x${e.episode}`) || entry.runtime }));
      for (let i = 0; i < rows.length; i += 100) await u.insertInto(EVENTS, rows.slice(i, i + 100)).execute();
      await deps.recomputeTv(ctx, uid, showId);
      for (const e of eps) logged.push({ type: "tv", tmdbId: showId, title: entry.title || e.show, season: e.season, episode: e.episode, watchedAt: e.watchedAt });
    } catch {
      result.shows.added--;
      result.episodes.added -= eps.length;
      result.unmatched.push(eps[0]?.show ?? "A show");
    }
    progress("Adding to your library", ++done, total);
  });

  if (opts.emit) emitWatched(ctx, uid, logged.sort((a, b) => a.watchedAt.localeCompare(b.watchedAt)), opts.emit);
  return result;
}
