import { z } from "zod";
import { ApiError, defineOp, forUser, paged, page, trash, type ApiCall, type ApiOperation } from "@cortex/core/server";
import type { LibraryEntry, LibraryState, MediaDetails, MediaSummary, Paged, Stats, UpcomingItem } from "../shared/types";

/*
 * Watchlist for API tokens, through the module's own routes (the logic lives
 * there): searching TMDB, the library, watches, Up next and custom lists.
 * Titles are (type, tmdbId). Filing a title on the watchlist still asks the
 * owner's Seerr when they turned that on.
 */

const TYPE = z.enum(["movie", "tv"]);
const STATUS = z.enum(["watchlist", "watching", "completed", "dropped"]);
const TMDB_ID = z.coerce.number().int().positive().max(100_000_000);
const STATUS_WORDS: Record<string, string> = { watchlist: "To watch", watching: "Watching", completed: "Watched", dropped: "Stopped" };

const url = (type: string, id: number) => `/watchlist/${type}/${id}`;
const year = (d: string) => (d ? d.slice(0, 4) : null);

const summaryOut = (m: MediaSummary) => ({ type: m.mediaType, tmdbId: m.id, title: m.title, year: year(m.releaseDate), overview: m.overview, rating: m.rating, url: url(m.mediaType, m.id) });

const entryOut = (e: LibraryEntry) => ({
  type: e.mediaType,
  tmdbId: e.tmdbId,
  title: e.title,
  status: e.status,
  statusLabel: STATUS_WORDS[e.status],
  year: year(e.releaseDate),
  rating: e.rating,
  watchedCount: e.watchedCount,
  airedEpisodes: e.airedEpisodes,
  lastWatchedAt: e.lastWatchedAt,
  upNext: e.queuePos !== null,
  addedAt: e.addedAt,
  url: url(e.mediaType, e.tmdbId),
});

const library = (call: ApiCall) => call.module<LibraryState>("GET", "/library");

async function entryOf(call: ApiCall, type: string, id: number): Promise<LibraryEntry | undefined> {
  return (await library(call)).entries.find((e) => e.mediaType === type && e.tmdbId === id);
}

async function mustEntry(call: ApiCall, type: string, id: number): Promise<LibraryEntry> {
  const e = await entryOf(call, type, id);
  if (!e) throw new ApiError("not_found", "That title isn't in the library");
  return e;
}

async function mustList(call: ApiCall, id: string) {
  const l = (await library(call)).lists.find((x) => x.id === id);
  if (!l) throw new ApiError("not_found", "That list doesn't exist");
  return l;
}

const listOut = (l: LibraryState["lists"][number]) => ({ id: l.id, name: l.name, description: l.description, titles: l.items.map((i) => ({ type: i.mediaType, tmdbId: i.tmdbId, title: i.title, year: year(i.releaseDate), url: url(i.mediaType, i.tmdbId) })) });

const LIST_ID = z.string().min(1).max(64).regex(/^[\w-]+$/);

export const watchlistApi: ApiOperation[] = [
  defineOp({
    id: "watchlist.search",
    app: "watchlist",
    access: "read",
    method: "GET",
    path: "/watchlist/search",
    title: "Search films and shows",
    description: "Searches TMDB for films and TV shows. type narrows it to movie or tv.",
    input: z.object({ q: z.string().trim().min(1).max(200), type: TYPE.optional() }),
    async run(i, call) {
      const qs = new URLSearchParams({ q: i.q, ...(i.type ? { type: i.type } : {}) });
      const r = await call.module<Paged<MediaSummary>>("GET", `/tmdb/search?${qs}`);
      return { items: r.results.filter((m) => m.mediaType === "movie" || m.mediaType === "tv").slice(0, 20).map(summaryOut) };
    },
  }),
  defineOp({
    id: "watchlist.get_title",
    app: "watchlist",
    access: "read",
    method: "GET",
    path: "/watchlist/titles/{type}/{tmdbId}",
    title: "Read a film or show",
    description: "Details from TMDB (overview, runtime, genres, seasons, next episode) plus where it stands in the library.",
    input: z.object({ type: TYPE, tmdbId: TMDB_ID }),
    async run(i, call) {
      const d = await call.module<MediaDetails>("GET", `/tmdb/details/${i.type}/${i.tmdbId}`);
      const e = await entryOf(call, i.type, i.tmdbId);
      return {
        ...summaryOut(d),
        tagline: d.tagline,
        genres: d.genres.map((g) => g.name),
        runtime: d.runtime,
        tmdbStatus: d.status,
        seasons: d.seasons.filter((x) => x.seasonNumber > 0).map((x) => ({ season: x.seasonNumber, episodes: x.episodeCount, airDate: x.airDate })),
        nextEpisode: d.nextEpisode,
        inLibrary: !!e,
        library: e ? entryOut(e) : null,
      };
    },
  }),
  defineOp({
    id: "watchlist.list_library",
    app: "watchlist",
    access: "read",
    method: "GET",
    path: "/watchlist/library",
    title: "List the watchlist library",
    description: "Titles in the library, most recently changed first. status: watchlist (to watch), watching, completed (watched) or dropped (stopped).",
    input: page.extend({ status: STATUS.optional(), type: TYPE.optional() }),
    async run(i, call) {
      const entries = (await library(call)).entries.filter((e) => (!i.status || e.status === i.status) && (!i.type || e.mediaType === i.type));
      return paged(entries.map(entryOut), i);
    },
  }),
  defineOp({
    id: "watchlist.add",
    app: "watchlist",
    access: "write",
    method: "PUT",
    path: "/watchlist/library/{type}/{tmdbId}",
    title: "File a film or show",
    description: "Adds a title to the library, or changes its status (default watchlist). completed on a film logs a viewing if there is none.",
    input: z.object({ type: TYPE, tmdbId: TMDB_ID, status: STATUS.default("watchlist") }),
    async run(i, call) {
      return entryOut(await call.module<LibraryEntry>("PUT", `/library/${i.type}/${i.tmdbId}`, { status: i.status }));
    },
    summary: (i, o) => `Filed "${o.title}" as ${STATUS_WORDS[i.status].toLowerCase()}`,
  }),
  defineOp({
    id: "watchlist.update",
    app: "watchlist",
    access: "write",
    method: "PATCH",
    path: "/watchlist/library/{type}/{tmdbId}",
    title: "Update a library title",
    description: "Change a title's status or rating (1–10, null to clear).",
    input: z.object({ type: TYPE, tmdbId: TMDB_ID, status: STATUS.optional(), rating: z.number().int().min(1).max(10).nullable().optional() }),
    async run(i, call) {
      await mustEntry(call, i.type, i.tmdbId);
      if (i.status) await call.module("PUT", `/library/${i.type}/${i.tmdbId}`, { status: i.status });
      if (i.rating !== undefined) await call.module("PATCH", `/library/${i.type}/${i.tmdbId}`, { rating: i.rating });
      return entryOut(await mustEntry(call, i.type, i.tmdbId));
    },
    summary: (_i, o) => `Updated "${o.title}"`,
  }),
  defineOp({
    id: "watchlist.mark_watched",
    app: "watchlist",
    access: "write",
    method: "POST",
    path: "/watchlist/library/{type}/{tmdbId}/watched",
    title: "Log a watch",
    description:
      "Films: logs a viewing (a rewatch if already seen). Shows: season + episode logs one episode; season alone marks every aired episode of that season; upToSeason marks seasons 1 to N; neither marks the whole show. Files the title if it's new.",
    input: z.object({ type: TYPE, tmdbId: TMDB_ID, season: z.number().int().min(0).max(1000).optional(), episode: z.number().int().min(1).max(10_000).optional(), upToSeason: z.number().int().min(1).max(1000).optional() }),
    async run(i, call) {
      if (i.type === "movie") {
        if (i.season !== undefined || i.episode !== undefined || i.upToSeason !== undefined) throw new ApiError("invalid", "Seasons and episodes are for shows");
        await call.module("POST", `/library/movie/${i.tmdbId}/watch`, {});
      } else if (i.episode !== undefined) {
        if (i.season === undefined) throw new ApiError("invalid", "Give the season with the episode");
        await call.module("POST", `/library/tv/${i.tmdbId}/watch`, { episodes: [{ season: i.season, episode: i.episode }] });
      } else {
        await call.module("POST", `/library/tv/${i.tmdbId}/mark-all`, { ...(i.season !== undefined ? { season: i.season } : {}), ...(i.upToSeason !== undefined ? { upTo: i.upToSeason } : {}) });
      }
      return entryOut(await mustEntry(call, i.type, i.tmdbId));
    },
    summary: (i, o) => `Watched ${i.episode !== undefined ? `S${i.season}E${i.episode} of ` : ""}"${o.title}"`,
  }),
  defineOp({
    id: "watchlist.unwatch",
    app: "watchlist",
    access: "write",
    method: "POST",
    path: "/watchlist/library/tv/{tmdbId}/unwatch",
    title: "Unmark an episode",
    description: "Marks a show's episode as not watched. Its viewings go to Trash.",
    input: z.object({ tmdbId: TMDB_ID, season: z.number().int().min(0).max(1000), episode: z.number().int().min(1).max(10_000) }),
    async run(i, call) {
      const entry = await mustEntry(call, "tv", i.tmdbId);
      // The route deletes the viewings outright; keep them in Trash so an agent's mistake can be undone.
      const viewings = await forUser(call.ctx.db, call.userId)
        .selectFrom("watchlist_events")
        .selectAll()
        .where("media_type", "=", "tv")
        .where("tmdb_id", "=", i.tmdbId)
        .where("season", "=", i.season)
        .where("episode", "=", i.episode)
        .execute();
      if (viewings.length) trash({ module: "watchlist", kind: "viewing", title: `${entry.title} S${i.season} E${i.episode}`, rows: { watchlist_events: viewings } });
      await call.module("POST", `/library/tv/${i.tmdbId}/unwatch`, { episodes: [{ season: i.season, episode: i.episode }] });
      return entryOut(await mustEntry(call, "tv", i.tmdbId));
    },
  }),
  defineOp({
    id: "watchlist.remove",
    app: "watchlist",
    access: "delete",
    method: "DELETE",
    path: "/watchlist/library/{type}/{tmdbId}",
    title: "Remove a library title",
    description: "Moves a title and its watch history to Trash.",
    input: z.object({ type: TYPE, tmdbId: TMDB_ID }),
    async run(i, call) {
      const e = await mustEntry(call, i.type, i.tmdbId);
      await call.module("DELETE", `/library/${i.type}/${i.tmdbId}`);
      return { deleted: true, title: e.title };
    },
    summary: (_i, o) => `Removed "${o.title}"`,
  }),
  defineOp({
    id: "watchlist.up_next",
    app: "watchlist",
    access: "read",
    method: "GET",
    path: "/watchlist/up-next",
    title: "Read Up next",
    description: "The Up next queue, in order.",
    input: z.object({}),
    async run(_i, call) {
      const q = (await library(call)).entries.filter((e) => e.queuePos !== null).sort((a, b) => a.queuePos! - b.queuePos!);
      return { items: q.map(entryOut) };
    },
  }),
  defineOp({
    id: "watchlist.queue_add",
    app: "watchlist",
    access: "write",
    method: "POST",
    path: "/watchlist/up-next",
    title: "Add to Up next",
    description: "Puts a title at the end of Up next (filing it on the watchlist if it's new).",
    input: z.object({ type: TYPE, tmdbId: TMDB_ID }),
    async run(i, call) {
      await call.module("POST", `/queue/${i.type}/${i.tmdbId}`);
      return entryOut(await mustEntry(call, i.type, i.tmdbId));
    },
    summary: (_i, o) => `Added "${o.title}" to Up next`,
  }),
  defineOp({
    id: "watchlist.queue_remove",
    app: "watchlist",
    access: "write",
    method: "DELETE",
    path: "/watchlist/up-next/{type}/{tmdbId}",
    title: "Take off Up next",
    description: "Takes a title off Up next; it stays in the library.",
    input: z.object({ type: TYPE, tmdbId: TMDB_ID }),
    async run(i, call) {
      const e = await mustEntry(call, i.type, i.tmdbId);
      await call.module("DELETE", `/queue/${i.type}/${i.tmdbId}`);
      return { removed: true, title: e.title };
    },
  }),
  defineOp({
    id: "watchlist.list_lists",
    app: "watchlist",
    access: "read",
    method: "GET",
    path: "/watchlist/lists",
    title: "List watchlist lists",
    description: "The owner's own lists of films and shows, with their titles.",
    input: z.object({}),
    async run(_i, call) {
      return { items: (await library(call)).lists.map(listOut) };
    },
  }),
  defineOp({
    id: "watchlist.create_list",
    app: "watchlist",
    access: "write",
    method: "POST",
    path: "/watchlist/lists",
    title: "Create a watchlist list",
    description: "A new list of films and shows.",
    input: z.object({ name: z.string().trim().min(1).max(100), description: z.string().max(500).optional() }),
    async run(i, call) {
      const r = await call.module<{ id: string }>("POST", "/lists", i);
      return listOut(await mustList(call, r.id));
    },
    summary: (i) => `Created list "${i.name}"`,
  }),
  defineOp({
    id: "watchlist.rename_list",
    app: "watchlist",
    access: "write",
    method: "PATCH",
    path: "/watchlist/lists/{id}",
    title: "Rename a watchlist list",
    description: "Changes a list's name or description.",
    input: z.object({ id: LIST_ID, name: z.string().trim().min(1).max(100).optional(), description: z.string().max(500).optional() }),
    async run(i, call) {
      await mustList(call, i.id);
      const { id, ...patch } = i;
      await call.module("PATCH", `/lists/${id}`, patch);
      return listOut(await mustList(call, id));
    },
  }),
  defineOp({
    id: "watchlist.delete_list",
    app: "watchlist",
    access: "delete",
    method: "DELETE",
    path: "/watchlist/lists/{id}",
    title: "Delete a watchlist list",
    description: "Moves a list to Trash. Its titles stay in the library.",
    input: z.object({ id: LIST_ID }),
    async run(i, call) {
      const l = await mustList(call, i.id);
      await call.module("DELETE", `/lists/${i.id}`);
      return { deleted: true, name: l.name };
    },
    summary: (_i, o) => `Deleted list "${o.name}"`,
  }),
  defineOp({
    id: "watchlist.list_add_title",
    app: "watchlist",
    access: "write",
    method: "PUT",
    path: "/watchlist/lists/{id}/titles",
    title: "Add a title to a list",
    description: "Adds a film or show to one of the owner's lists.",
    input: z.object({ id: LIST_ID, type: TYPE, tmdbId: TMDB_ID }),
    async run(i, call) {
      await mustList(call, i.id);
      const d = await call.module<MediaDetails>("GET", `/tmdb/details/${i.type}/${i.tmdbId}`);
      await call.module("PUT", `/lists/${i.id}/items`, { mediaType: i.type, tmdbId: i.tmdbId, title: d.title.slice(0, 300), posterPath: d.posterPath, releaseDate: d.releaseDate.slice(0, 10) });
      return listOut(await mustList(call, i.id));
    },
    summary: (_i, o) => `Added a title to "${o.name}"`,
  }),
  defineOp({
    id: "watchlist.list_remove_title",
    app: "watchlist",
    access: "delete",
    method: "DELETE",
    path: "/watchlist/lists/{id}/titles/{type}/{tmdbId}",
    title: "Take a title off a list",
    description: "Removes a film or show from a list (not from the library).",
    input: z.object({ id: LIST_ID, type: TYPE, tmdbId: TMDB_ID }),
    async run(i, call) {
      const l = await mustList(call, i.id);
      if (!l.items.some((x) => x.mediaType === i.type && x.tmdbId === i.tmdbId)) throw new ApiError("not_found", "That title isn't on the list");
      await call.module("DELETE", `/lists/${i.id}/items/${i.type}/${i.tmdbId}`);
      return { removed: true };
    },
  }),
  defineOp({
    id: "watchlist.upcoming",
    app: "watchlist",
    access: "read",
    method: "GET",
    path: "/watchlist/upcoming",
    title: "Upcoming episodes",
    description: "Next episodes of shows being watched, soonest first.",
    input: z.object({}),
    async run(_i, call) {
      const r = await call.module<UpcomingItem[]>("GET", "/upcoming");
      return { items: r.map((u) => ({ tmdbId: u.tmdbId, title: u.title, next: u.next, url: url("tv", u.tmdbId) })) };
    },
  }),
  defineOp({
    id: "watchlist.stats",
    app: "watchlist",
    access: "read",
    method: "GET",
    path: "/watchlist/stats",
    title: "Watching stats",
    description: "Counts and minutes watched (last week, six months, year, lifetime) for films and shows, plus recent watches.",
    input: z.object({}),
    async run(_i, call) {
      const s = await call.module<Stats>("GET", "/stats");
      const pick = (t: Stats["movie"]) => ({ week: t.week, sixMonths: t.sixMonths, year: t.year, lifetime: t.lifetime, titles: t.titles });
      return { movie: pick(s.movie), tv: pick(s.tv), recent: s.recent.slice(0, 10).map((e) => ({ type: e.mediaType, tmdbId: e.tmdbId, title: e.title, season: e.season, episode: e.episode, watchedAt: e.watchedAt })) };
    },
  }),
];
