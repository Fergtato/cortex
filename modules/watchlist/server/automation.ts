import { forUser, type AutomationField, type JobDef, type ServerContext, type TriggerDef } from "@cortex/core/server";
import type { MediaDetails, MediaType } from "../shared/types";

/*
 * Watchlist in Flows. Watching and filing titles emit events from the
 * routes (see `watched` / `added` below). Releases and new episodes are
 * found by an hourly job, only for people with a flow listening
 * (`ctx.automation.watchers`), and fire once per title or episode
 * (`ctx.events.emitOnce`).
 */

const TITLE: AutomationField[] = [
  { key: "title", label: "Title", type: "text" },
  { key: "url", label: "Link", type: "text" },
  { key: "tmdbId", label: "TMDB id", type: "number" },
];

export const watchlistTriggers: TriggerDef[] = [
  {
    type: "watchlist.movie_released",
    label: "Film released",
    phrase: "a film on my watchlist is released",
    description: "A film on your watchlist reaches its release date. Fires once per film.",
    outputs: [...TITLE, { key: "releaseDate", label: "Release date", type: "date" }],
  },
  {
    type: "watchlist.episode_aired",
    label: "Episode aired",
    phrase: "a new episode airs",
    description: "A show you're watching airs a new episode (needs TMDB). Fires once per episode.",
    outputs: [...TITLE, { key: "episodeTitle", label: "Episode title", type: "text" }, { key: "label", label: "Episode (S1 E2)", type: "text" }, { key: "season", label: "Season", type: "number" }, { key: "episode", label: "Episode", type: "number" }, { key: "airDate", label: "Air date", type: "date" }],
  },
  {
    type: "watchlist.episode_watched",
    label: "Episode watched",
    phrase: "an episode is watched",
    description: "You log an episode. Logging a whole season at once counts as its last episode.",
    outputs: [...TITLE, { key: "label", label: "Episode (S1 E2)", type: "text" }, { key: "season", label: "Season", type: "number" }, { key: "episode", label: "Episode", type: "number" }, { key: "watchedAt", label: "Watched at", type: "text" }],
  },
  {
    type: "watchlist.movie_watched",
    label: "Film watched",
    phrase: "a film is watched",
    outputs: [...TITLE, { key: "rewatch", label: "Rewatch", type: "boolean" }, { key: "watchedAt", label: "Watched at", type: "text" }],
  },
  {
    type: "watchlist.title_added",
    label: "Title added",
    phrase: "a title is added to Watchlist",
    outputs: [...TITLE, { key: "kind", label: "Film or show", type: "text" }, { key: "status", label: "Status", type: "text" }, { key: "releaseDate", label: "Release date", type: "date" }],
    params: [
      {
        key: "mediaType",
        label: "Kind",
        type: "select",
        options: [
          { value: "movie", label: "Films" },
          { value: "tv", label: "Shows" },
        ],
        hint: "Leave empty for both.",
      },
    ],
  },
];

const url = (type: MediaType, id: number) => `/watchlist/${type}/${id}`;
const STATUS_LABEL: Record<string, string> = { watchlist: "Watchlist", watching: "Watching", completed: "Watched", dropped: "Stopped" };

/** A title was filed for the first time. */
export function added(ctx: ServerContext, userId: string, e: { mediaType: MediaType; tmdbId: number; title: string; status: string; releaseDate: string }) {
  ctx.events.emit(userId, "watchlist.title_added", { tmdbId: e.tmdbId, mediaType: e.mediaType, kind: e.mediaType === "tv" ? "Show" : "Film", title: e.title, status: STATUS_LABEL[e.status] ?? e.status, releaseDate: e.releaseDate || null, url: url(e.mediaType, e.tmdbId) });
}

/** A film viewing was logged. */
export function movieWatched(ctx: ServerContext, userId: string, e: { tmdbId: number; title: string; rewatch: boolean; at: string }) {
  ctx.events.emit(userId, "watchlist.movie_watched", { tmdbId: e.tmdbId, title: e.title, rewatch: e.rewatch, watchedAt: e.at, url: url("movie", e.tmdbId) });
}

/** Episodes were logged: one event each, or only the last when there are more than five (a season at once). */
export function episodesWatched(ctx: ServerContext, userId: string, e: { tmdbId: number; title: string; at: string; episodes: { season: number; episode: number }[] }) {
  const sorted = [...e.episodes].sort((a, b) => a.season - b.season || a.episode - b.episode);
  for (const ep of sorted.length > 5 ? sorted.slice(-1) : sorted) {
    ctx.events.emit(userId, "watchlist.episode_watched", { tmdbId: e.tmdbId, title: e.title, season: ep.season, episode: ep.episode, label: `S${ep.season} E${ep.episode}`, watchedAt: e.at, url: url("tv", e.tmdbId) });
  }
}

interface Deps {
  details: (ctx: ServerContext, type: MediaType, id: number) => Promise<MediaDetails>;
  hasKey: (ctx: ServerContext) => Promise<boolean>;
  /** A season's episodes (cached), for an episode's air date and name. */
  season: (ctx: ServerContext, id: number, season: number) => Promise<{ episode: number; name: string; airDate: string | null }[]>;
}

const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const num = (v: unknown) => Number(v ?? 0);

/** Hourly: releases and new episodes for people with a flow waiting for them. */
export function releaseJob(deps: Deps): JobDef {
  return {
    id: "automation",
    everyMinutes: 60,
    async run(ctx) {
      const today = day();
      const keyed = await deps.hasKey(ctx).catch(() => false);
      for (const uid of await ctx.automation.watchers("watchlist.movie_released")) {
        const u = forUser(ctx.db, uid);
        const films = (await u.selectFrom("watchlist_entries").select(["tmdb_id", "title", "release_date"]).where("media_type", "=", "movie").where("status", "=", "watchlist").execute()) as any[];
        for (const f of films) {
          let date = String(f.release_date ?? "");
          // Release dates move; refresh the ones near today (cached by TMDB access).
          if (keyed && (!date || (date >= day(-30) && date <= day(60)))) {
            try {
              const d = await deps.details(ctx, "movie", num(f.tmdb_id));
              if (d.releaseDate && d.releaseDate !== date) {
                date = d.releaseDate;
                await u.updateTable("watchlist_entries").set({ release_date: date }).where("media_type", "=", "movie").where("tmdb_id", "=", num(f.tmdb_id)).execute();
              }
            } catch {
              /* TMDB unreachable: keep the snapshot */
            }
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today || date < day(-3)) continue;
          await ctx.events.emitOnce(uid, "watchlist.movie_released", `movie:${num(f.tmdb_id)}`, { tmdbId: num(f.tmdb_id), title: f.title, releaseDate: date, url: url("movie", num(f.tmdb_id)) });
        }
      }
      if (!keyed) return;
      for (const uid of await ctx.automation.watchers("watchlist.episode_aired")) {
        const shows = ((await forUser(ctx.db, uid).selectFrom("watchlist_entries").select(["tmdb_id", "title", "show_status"]).where("media_type", "=", "tv").where("status", "in", ["watching", "completed"]).execute()) as any[]).filter((s) => !["Ended", "Canceled"].includes(s.show_status));
        for (const s of shows) {
          try {
            const d = await deps.details(ctx, "tv", num(s.tmdb_id));
            const candidates: { season: number; episode: number; name: string; airDate: string | null }[] = [];
            if (d.nextEpisode) candidates.push({ season: d.nextEpisode.seasonNumber, episode: d.nextEpisode.episodeNumber, name: d.nextEpisode.name, airDate: d.nextEpisode.airDate });
            if (d.lastAiredEpisode) {
              const eps = await deps.season(ctx, d.id, d.lastAiredEpisode.seasonNumber);
              const ep = eps.find((x) => x.episode === d.lastAiredEpisode!.episodeNumber);
              if (ep) candidates.push({ season: d.lastAiredEpisode.seasonNumber, episode: ep.episode, name: ep.name, airDate: ep.airDate });
            }
            for (const ep of candidates) {
              if (!ep.airDate || ep.airDate > today || ep.airDate < day(-2)) continue;
              await ctx.events.emitOnce(uid, "watchlist.episode_aired", `tv:${d.id}:${ep.season}x${ep.episode}`, {
                tmdbId: d.id,
                title: d.title,
                episodeTitle: ep.name,
                season: ep.season,
                episode: ep.episode,
                label: `S${ep.season} E${ep.episode}`,
                airDate: ep.airDate,
                url: url("tv", d.id),
              });
            }
          } catch {
            /* one show failing doesn't stop the rest */
          }
        }
      }
    },
  };
}
