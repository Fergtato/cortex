import type { ServerContext } from "@cortex/core/server";
import type { ExternalIds, SourceEpisode, SourceHistory, SourceMovie, SourceShow } from "./history";
import { call, IntegrationError, jsonOf, normaliseUrl } from "./net";

/*
 * Jellyfin client for the watch sync: test a connection, list users, and
 * read one user's played movies and episodes, newest first, stopping at the
 * last sync. Through ctx.outbound with the person's API key (stored
 * encrypted, never sent to the browser).
 */

const SERVICE = "Jellyfin";
const PAGE = 200;
/** A first sync reads at most this many played items. */
const MAX_ITEMS = 25_000;

export interface JellyfinCreds {
  url: string;
  apiKey: string;
}

/** Keeps a sub-path (Jellyfin is often behind a reverse proxy at /jellyfin). */
export const jellyfinBase = (raw: string) => normaliseUrl(raw, /\/web(\/index\.html)?$/i);

const headers = (key: string) => ({
  accept: "application/json",
  // The current scheme, plus the legacy header older servers read.
  authorization: `MediaBrowser Client="Cortex", Device="Cortex", DeviceId="cortex-watchlist", Version="2", Token="${key.replace(/"/g, "")}"`,
  "x-emby-token": key,
});

async function get(ctx: ServerContext, c: JellyfinCreds, path: string, totalMs = 30_000): Promise<any> {
  const res = await call(ctx, SERVICE, `${c.url}${path}`, headers(c.apiKey), { idleMs: 15_000, totalMs });
  if (res.status === 401) throw new IntegrationError("Jellyfin rejected the API key.", 400, "auth");
  if (res.status === 403) throw new IntegrationError("That API key can't read this. Use a key from Dashboard → API keys.", 400, "auth");
  if (res.status >= 400) throw new IntegrationError(`Jellyfin answered HTTP ${res.status}.`, res.status === 404 ? 404 : 502, "http");
  return jsonOf<any>(res, "Jellyfin");
}

export interface JellyfinUser {
  id: string;
  name: string;
}

/** Checks the address and key, and lists the server's users to choose from. */
export async function jellyfinTest(ctx: ServerContext, c: JellyfinCreds): Promise<{ serverName: string; version: string | null; users: JellyfinUser[] }> {
  const info = await get(ctx, c, "/System/Info", 15_000);
  if (!info || typeof info !== "object" || (!info.Id && !info.ServerName)) throw new IntegrationError("That address answered, but not like Jellyfin. Check the address.", 502, "bad_reply");
  const users = await get(ctx, c, "/Users", 15_000);
  return {
    serverName: String(info.ServerName ?? "Jellyfin"),
    version: info.Version ? String(info.Version) : null,
    users: (Array.isArray(users) ? users : []).map((u: any) => ({ id: String(u.Id), name: String(u.Name ?? "User") })),
  };
}

/** A user's items: the per-user route older servers have, else the newer `?userId=` one. */
async function userItems(ctx: ServerContext, c: JellyfinCreds, userId: string, query: URLSearchParams): Promise<any> {
  const uid = encodeURIComponent(userId);
  try {
    return await get(ctx, c, `/Users/${uid}/Items?${query}`);
  } catch (e) {
    if (!(e instanceof IntegrationError && e.status === 404)) throw e;
    const q = new URLSearchParams(query);
    q.set("userId", userId);
    return get(ctx, c, `/Items?${q}`);
  }
}

const ids = (p: any): ExternalIds => {
  const out: ExternalIds = {};
  const get = (k: string) => p?.[k] ?? p?.[k.toLowerCase()] ?? p?.[k.toUpperCase()];
  const tmdb = Number(get("Tmdb"));
  if (tmdb > 0) out.tmdb = tmdb;
  const imdb = String(get("Imdb") ?? "");
  if (/^tt\d+$/.test(imdb)) out.imdb = imdb;
  const tvdb = Number(get("Tvdb"));
  if (tvdb > 0) out.tvdb = tvdb;
  return out;
};

const minutes = (item: any) => Math.round((Number(item.RunTimeTicks) || 0) / 600_000_000);

/**
 * Played movies and episodes for one user, newest first, back to `since`
 * (exclusive, ISO; null = everything). `latest` is the newest play seen,
 * the next sync's cursor.
 */
export async function jellyfinPlayed(
  ctx: ServerContext,
  c: JellyfinCreds,
  userId: string,
  since: string | null,
  progress: (step: string, done: number, total: number) => void = () => {},
): Promise<SourceHistory & { latest: string | null }> {
  const sinceMs = since ? Date.parse(since) : null;
  const movies: SourceMovie[] = [];
  const episodes: SourceEpisode[] = [];
  const seriesIds = new Set<string>();
  const seriesNames = new Map<string, string>();
  let latest: string | null = null;
  let read = 0;
  for (let start = 0; start < MAX_ITEMS; start += PAGE) {
    const q = new URLSearchParams({
      IsPlayed: "true",
      Recursive: "true",
      IncludeItemTypes: "Movie,Episode",
      Fields: "ProviderIds,UserData,RunTimeTicks",
      EnableUserData: "true",
      EnableImages: "false",
      SortBy: "DatePlayed",
      SortOrder: "Descending",
      StartIndex: String(start),
      Limit: String(PAGE),
    });
    const page = await userItems(ctx, c, userId, q);
    const items: any[] = page?.Items ?? [];
    const total = Number(page?.TotalRecordCount ?? 0);
    let reachedCursor = false;
    for (const it of items) {
      read++;
      const played = it.UserData?.LastPlayedDate ? String(it.UserData.LastPlayedDate) : null;
      const playedMs = played ? Date.parse(played) : NaN;
      // Sorted newest first: once we're at the last sync, the rest is old news.
      if (sinceMs !== null && (Number.isNaN(playedMs) || playedMs <= sinceMs)) {
        reachedCursor = true;
        break;
      }
      const at = Number.isNaN(playedMs) ? new Date().toISOString() : new Date(playedMs).toISOString();
      if (!latest || at > latest) latest = at;
      if (it.Type === "Movie") {
        movies.push({ title: String(it.Name ?? ""), year: it.ProductionYear ? Number(it.ProductionYear) : null, ids: ids(it.ProviderIds), watchedAt: at, minutes: minutes(it) });
      } else if (it.Type === "Episode" && it.SeriesId && it.ParentIndexNumber !== undefined && it.ParentIndexNumber !== null && it.IndexNumber) {
        const key = String(it.SeriesId);
        seriesIds.add(key);
        if (it.SeriesName) seriesNames.set(key, String(it.SeriesName));
        // A double episode file (IndexNumberEnd) counts as each episode.
        const last = Math.max(Number(it.IndexNumber), Number(it.IndexNumberEnd) || 0);
        for (let n = Number(it.IndexNumber); n <= last && n - Number(it.IndexNumber) < 10; n++) {
          episodes.push({ showKey: key, season: Number(it.ParentIndexNumber), episode: n, watchedAt: at, minutes: minutes(it) });
        }
      }
    }
    progress("Reading Jellyfin", read, sinceMs === null ? total : read);
    if (reachedCursor || items.length < PAGE) break;
  }

  // Series ids (TMDB, TVDB, IMDb) for the shows those episodes belong to.
  const shows: SourceShow[] = [];
  const keys = [...seriesIds];
  for (let i = 0; i < keys.length; i += 50) {
    const batch = keys.slice(i, i + 50);
    const q = new URLSearchParams({ Ids: batch.join(","), Fields: "ProviderIds", EnableImages: "false", EnableUserData: "false" });
    const page = await userItems(ctx, c, userId, q).catch(() => null);
    const found = new Map(((page?.Items ?? []) as any[]).map((s) => [String(s.Id), s]));
    for (const k of batch) {
      const s = found.get(k);
      shows.push({ key: k, title: String(s?.Name ?? seriesNames.get(k) ?? ""), year: s?.ProductionYear ? Number(s.ProductionYear) : null, ids: ids(s?.ProviderIds) });
    }
  }
  return { movies, shows, episodes, latest };
}
