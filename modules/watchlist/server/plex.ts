import type { ServerContext } from "@cortex/core/server";
import type { ExternalIds, SourceEpisode, SourceHistory, SourceMovie, SourceShow } from "./history";
import { call, IntegrationError, jsonOf } from "./net";

/*
 * Plex reader for the watch-history import. Works for your own server and
 * for a friend's server shared with you:
 *
 * - A shared server has its own access token for you (`accessToken` on the
 *   plex.tv resource); the account token is only for plex.tv.
 * - A friend's LAN addresses are meaningless from here (at best they time
 *   out, at worst they reach a different device on this network), so local
 *   connections are only tried when plex.tv says we share a public address.
 *   Every candidate is probed at once with a short timeout and checked
 *   against the server's machine id; the best one that answers wins
 *   (local, then direct remote, then Plex's relay).
 * - Shared users without Plex Pass often only reach a friend's server
 *   through the relay, which is slow and throttled. So we only ask for
 *   watched items (`unwatched=0`, the viewCount check still applies if a
 *   server ignores the filter), drop the heavy elements, read show details
 *   only for shows with watched episodes, and every request has an idle
 *   and a total timeout. The import runs as a background task with
 *   progress, so nothing waits on one long HTTP request.
 *
 * Watched state (`viewCount`, `lastViewedAt`) on library items is per user,
 * so this works with a shared user's token; the history endpoint
 * (/status/sessions/history/all) is for server admins only and isn't used.
 */

export interface PlexSection {
  id: string;
  title: string;
  type: "movie" | "show";
}

export type PlexIds = ExternalIds;

export interface PlexConnection {
  uri: string;
  local: boolean;
  relay: boolean;
}

export interface PlexServer {
  id: string;
  name: string;
  owned: boolean;
  /** Who shared it, for friends' servers. */
  owner: string | null;
  /** Token for this server (shared servers have their own). */
  accessToken: string;
  /** Plex says this Cortex and the server share a public address (same network). */
  sameNetwork: boolean;
  connections: PlexConnection[];
}

export type Progress = (step: string, done: number, total: number) => void;

export { IntegrationError as PlexError };

const SERVICE = "Plex";
/** Big enough to be quick, small enough to stay well under the 5 MB response cap with heavy metadata. */
const PAGE = 200;
const PROBE_MS = 5_000;
/** Elements a library listing carries that the import doesn't need (unknown names are ignored by Plex). */
const SLIM = "excludeElements=Media,Genre,Country,Director,Writer,Producer,Role,Similar,Collection,Label,Field,Mood,Image,UltraBlurColors,Chapter,Marker,Review";

/** Normalises what people paste: adds http:// and :32400 when missing, drops trailing slashes and paths. */
export function plexBase(raw: string): string {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new IntegrationError("That doesn't look like a server address.", 400);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new IntegrationError("That doesn't look like a server address.", 400);
  if (!u.port && u.protocol === "http:" && !u.hostname.endsWith("plex.direct")) u.port = "32400";
  return `${u.protocol}//${u.host}`;
}

const pmsHeaders = (token?: string) => ({ accept: "application/json", "x-plex-product": "Cortex", ...(token ? { "x-plex-token": token } : {}) });

async function get(ctx: ServerContext, base: string, token: string, path: string, opts: { idleMs?: number; totalMs?: number } = {}): Promise<any> {
  const res = await call(ctx, SERVICE, `${base}${path}`, pmsHeaders(token), { idleMs: opts.idleMs ?? 20_000, totalMs: opts.totalMs ?? 90_000 });
  if (res.status === 401) throw new IntegrationError("Plex rejected the token for this server. Sign in with Plex again.", 400, "auth");
  if (res.status === 403) throw new IntegrationError("This Plex account isn't allowed to read that server or library.", 400, "auth");
  if (res.status >= 400) throw new IntegrationError(`Plex answered HTTP ${res.status}.`, 502, "http");
  return jsonOf<any>(res, "a Plex server").MediaContainer ?? {};
}

/**
 * Every item of a listing, a page at a time. A page that's too large is
 * retried at half the size; `onPage` reports how far it got.
 */
async function getAll(ctx: ServerContext, base: string, token: string, path: string, onPage?: (n: number, total: number) => void): Promise<any[]> {
  const out: any[] = [];
  let size = PAGE;
  let start = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const sep = path.includes("?") ? "&" : "?";
    let mc: any;
    try {
      mc = await get(ctx, base, token, `${path}${sep}X-Plex-Container-Start=${start}&X-Plex-Container-Size=${size}`);
    } catch (e) {
      if (e instanceof IntegrationError && e.code === "too_large" && size > 10) {
        size = Math.floor(size / 2);
        continue;
      }
      throw e;
    }
    const items: any[] = mc.Metadata ?? [];
    out.push(...items);
    start += items.length;
    const total = Number(mc.totalSize ?? mc.size ?? out.length);
    onPage?.(out.length, Math.max(total, out.length));
    if (items.length === 0 || items.length < size || out.length >= total) break;
  }
  return out;
}

/** A filtered listing, or the unfiltered one if this server refuses the filter (older servers answer 400). */
async function getWatched(ctx: ServerContext, base: string, token: string, path: string, onPage?: (n: number, total: number) => void): Promise<any[]> {
  try {
    return await getAll(ctx, base, token, `${path}&unwatched=0`, onPage);
  } catch (e) {
    if (e instanceof IntegrationError && e.code === "http" && /HTTP 400/.test(e.message)) return getAll(ctx, base, token, path, onPage);
    throw e;
  }
}

/** External ids from the new agents' Guid array and the legacy agents' guid string. */
export function parseIds(item: any): PlexIds {
  const ids: PlexIds = {};
  const take = (g: string) => {
    let m = /^tmdb:\/\/(\d+)/.exec(g) ?? /themoviedb:\/\/(\d+)/.exec(g);
    if (m && !ids.tmdb) ids.tmdb = Number(m[1]);
    m = /^imdb:\/\/(tt\d+)/.exec(g) ?? /agents\.imdb:\/\/(tt\d+)/.exec(g);
    if (m && !ids.imdb) ids.imdb = m[1];
    m = /^tvdb:\/\/(\d+)/.exec(g) ?? /thetvdb:\/\/(\d+)/.exec(g);
    if (m && !ids.tvdb) ids.tvdb = Number(m[1]);
  };
  for (const g of (Array.isArray(item.Guid) ? item.Guid : []) as { id: string }[]) take(String(g?.id ?? ""));
  if (typeof item.guid === "string") take(item.guid);
  return ids;
}

const viewedAt = (item: any) => {
  const t = Number(item.lastViewedAt);
  return new Date(t > 0 ? t * 1000 : Date.now()).toISOString();
};
const minutes = (item: any) => Math.round((Number(item.duration) || 0) / 60_000);
const watched = (item: any) => Number(item.viewCount) > 0;

export async function plexSections(ctx: ServerContext, base: string, token: string): Promise<PlexSection[]> {
  const mc = await get(ctx, base, token, "/library/sections", { totalMs: 20_000 });
  return ((mc.Directory ?? []) as any[]).filter((d) => d.type === "movie" || d.type === "show").map((d) => ({ id: String(d.key), title: String(d.title), type: d.type }));
}

/** Watched movies, shows with watched episodes, and those episodes, for the chosen sections. */
export async function plexWatched(ctx: ServerContext, base: string, token: string, sections: PlexSection[], progress: Progress = () => {}): Promise<SourceHistory> {
  const movies: SourceMovie[] = [];
  const shows = new Map<string, SourceShow>();
  const episodes: SourceEpisode[] = [];
  for (const s of sections) {
    const label = `Reading ${s.title}`;
    progress(label, 0, 0);
    if (s.type === "movie") {
      const items = await getWatched(ctx, base, token, `/library/sections/${encodeURIComponent(s.id)}/all?type=1&includeGuids=1&${SLIM}`, (n, t) => progress(label, n, t));
      for (const m of items) {
        if (!watched(m)) continue;
        movies.push({ title: String(m.title ?? ""), year: m.year ? Number(m.year) : null, ids: parseIds(m), watchedAt: viewedAt(m), minutes: minutes(m) });
      }
      continue;
    }
    const eps = (await getWatched(ctx, base, token, `/library/sections/${encodeURIComponent(s.id)}/all?type=4&${SLIM}`, (n, t) => progress(label, n, t))).filter(watched);
    for (const e of eps) {
      if (e.parentIndex === undefined || e.index === undefined || e.grandparentRatingKey === undefined) continue;
      episodes.push({ showKey: String(e.grandparentRatingKey), season: Number(e.parentIndex), episode: Number(e.index), watchedAt: viewedAt(e), minutes: minutes(e) });
    }
    // Show details (for their ids) only for shows with something watched, a batch of keys per request.
    const keys = [...new Set(eps.map((e) => String(e.grandparentRatingKey)))].filter((k) => k !== "undefined" && !shows.has(k));
    for (let i = 0; i < keys.length; i += 40) {
      progress(`Reading shows in ${s.title}`, i, keys.length);
      const batch = keys.slice(i, i + 40);
      let items: any[];
      try {
        items = (await get(ctx, base, token, `/library/metadata/${batch.map(encodeURIComponent).join(",")}?includeGuids=1&${SLIM}`)).Metadata ?? [];
      } catch (e) {
        if (e instanceof IntegrationError && e.code === "auth") throw e;
        // Some servers refuse a list of keys: fall back to one at a time.
        items = [];
        for (const k of batch) {
          const one = await get(ctx, base, token, `/library/metadata/${encodeURIComponent(k)}?includeGuids=1&${SLIM}`).catch(() => null);
          if (one?.Metadata?.[0]) items.push(one.Metadata[0]);
        }
      }
      for (const sh of items) {
        const key = String(sh.ratingKey);
        shows.set(key, { key, title: String(sh.title ?? ""), year: sh.year ? Number(sh.year) : null, ids: parseIds(sh) });
      }
    }
    // A show the batch didn't return still gets matched by its title from the episodes.
    for (const e of eps) {
      const key = String(e.grandparentRatingKey);
      if (!shows.has(key) && e.grandparentTitle) shows.set(key, { key, title: String(e.grandparentTitle), year: null, ids: {} });
    }
  }
  return { movies, shows: [...shows.values()], episodes };
}

/* ------------------------------------------------------- reaching a server */

/** The order to try a server's addresses in; a friend's LAN addresses are left out unless we're on the same network. */
export function candidateUrls(conns: PlexConnection[], sameNetwork: boolean): string[] {
  const rank = (c: PlexConnection) => (c.relay ? 2 : c.local ? 0 : 1);
  return [...conns]
    .filter((c) => c.uri && (sameNetwork || !c.local || c.relay))
    .sort((a, b) => rank(a) - rank(b))
    .map((c) => c.uri)
    .filter((u, i, all) => all.indexOf(u) === i)
    .slice(0, 8);
}

export type Via = "local" | "remote" | "relay" | "manual";

/**
 * The best address of a server that answers as that server, with its
 * libraries. Every candidate is probed at once (5 s each), so a dead
 * address costs seconds, not minutes.
 */
export async function plexReach(
  ctx: ServerContext,
  input: { urls: string[]; token: string; machineId?: string; conns?: PlexConnection[] },
): Promise<{ base: string; sections: PlexSection[]; via: Via }> {
  if (!input.urls.length) throw new IntegrationError("Plex doesn't list an address this Cortex can use for that server. The owner may need to turn on remote access.", 400);
  const probes = await Promise.all(
    input.urls.map(async (u) => {
      try {
        const base = plexBase(u);
        const res = await call(ctx, SERVICE, `${base}/identity`, pmsHeaders(), { idleMs: PROBE_MS, totalMs: PROBE_MS });
        if (res.status >= 400) return { u, base, error: new IntegrationError(`Plex answered HTTP ${res.status}.`) };
        const id = String(jsonOf<any>(res, "a Plex server").MediaContainer?.machineIdentifier ?? "");
        if (input.machineId && id && id !== input.machineId) return { u, base, error: new IntegrationError("A different Plex server answered at that address.") };
        return { u, base, error: null };
      } catch (e) {
        return { u, base: "", error: e as Error };
      }
    }),
  );
  const ok = probes.filter((p) => !p.error);
  if (!ok.length) {
    const reasons = [...new Set(probes.map((p) => p.error?.message).filter(Boolean))];
    const relayOnly = input.conns?.length && input.conns.every((c) => c.relay || c.local);
    throw new IntegrationError(
      `Couldn't reach that server${reasons.length ? `: ${reasons.slice(0, 2).join(" ")}` : "."}${relayOnly ? " Plex only offers its relay for it right now; the owner can turn on remote access to make it reachable." : ""}`,
      502,
      "unreachable",
    );
  }
  let last: Error | null = null;
  for (const p of ok) {
    try {
      const sections = await plexSections(ctx, p.base, input.token);
      const conn = input.conns?.find((c) => c.uri === p.u);
      return { base: p.base, sections, via: !conn ? "manual" : conn.relay ? "relay" : conn.local ? "local" : "remote" };
    } catch (e) {
      if (e instanceof IntegrationError && e.code === "auth") throw e;
      last = e as Error;
    }
  }
  throw new IntegrationError(`Couldn't read that server's libraries${last ? `: ${last.message}` : "."}`);
}

/* ------------------------------------------------------- Plex account (PIN) */

const PLEX_TV = process.env.PLEX_TV_BASE ?? "https://plex.tv";

const plexHeaders = (clientId: string, token?: string) => ({
  accept: "application/json",
  "x-plex-product": "Cortex",
  "x-plex-client-identifier": clientId,
  ...(token ? { "x-plex-token": token } : {}),
});

/** Starts a sign-in: the person approves the PIN on plex.tv; we poll for the token. */
export async function plexPin(ctx: ServerContext, clientId: string): Promise<{ id: number; code: string; authUrl: string }> {
  const res = await call(ctx, "plex.tv", `${PLEX_TV}/api/v2/pins?strong=true`, { ...plexHeaders(clientId), "content-type": "application/x-www-form-urlencoded" }, { method: "POST", body: "strong=true", totalMs: 15_000 });
  if (res.status >= 400) throw new IntegrationError(`plex.tv answered HTTP ${res.status}.`);
  const j = jsonOf<{ id: number; code: string }>(res, "plex.tv");
  const q = new URLSearchParams({ clientID: clientId, code: j.code, "context[device][product]": "Cortex" });
  return { id: j.id, code: j.code, authUrl: `https://app.plex.tv/auth#?${q}` };
}

/** The account token once the PIN is approved, else null. */
export async function plexPinToken(ctx: ServerContext, clientId: string, id: number): Promise<string | null> {
  const res = await call(ctx, "plex.tv", `${PLEX_TV}/api/v2/pins/${id}`, plexHeaders(clientId), { totalMs: 15_000 });
  if (res.status === 404) throw new IntegrationError("That sign-in expired. Start again.", 400);
  if (res.status >= 400) throw new IntegrationError(`plex.tv answered HTTP ${res.status}.`);
  return jsonOf<{ authToken: string | null }>(res, "plex.tv").authToken ?? null;
}

/** Every server the account can reach: your own and ones shared with you. */
export async function plexServers(ctx: ServerContext, clientId: string, token: string): Promise<PlexServer[]> {
  const res = await call(ctx, "plex.tv", `${PLEX_TV}/api/v2/resources?includeHttps=1&includeRelay=1`, plexHeaders(clientId, token), { totalMs: 20_000 });
  if (res.status === 401) throw new IntegrationError("Plex signed you out. Sign in again.", 400, "auth");
  if (res.status >= 400) throw new IntegrationError(`plex.tv answered HTTP ${res.status}.`);
  const all = jsonOf<any[]>(res, "plex.tv");
  return (Array.isArray(all) ? all : [])
    .filter((r) => String(r.provides ?? "").split(",").includes("server") && r.accessToken)
    .map((r) => ({
      id: String(r.clientIdentifier),
      name: String(r.name),
      owned: !!r.owned,
      owner: r.owned ? null : (r.sourceTitle ?? null),
      accessToken: String(r.accessToken),
      sameNetwork: !!r.publicAddressMatches,
      connections: ((r.connections ?? []) as any[]).map((c) => ({ uri: String(c.uri ?? ""), local: !!c.local, relay: !!c.relay })).filter((c) => c.uri),
    }));
}
