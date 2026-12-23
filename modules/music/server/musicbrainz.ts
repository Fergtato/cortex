import type { ServerContext } from "@cortex/core/server";
import { normName, type ReleaseGroup } from "../shared/types";

/*
 * MusicBrainz: the ids Lidarr uses. Its rules are one request a second and a
 * User-Agent that names the app, so calls go through one queue with a gap
 * between them, and answers are cached for a day. Mostly used to turn a
 * Deezer artist into a MusicBrainz id (MusicBrainz links many artists to
 * their Deezer page) and to list an artist's albums before Lidarr has them.
 * MUSICBRAINZ_API_BASE points at a fake for tests.
 */

const BASE = () => (process.env.MUSICBRAINZ_API_BASE || "https://musicbrainz.org/ws/2").replace(/\/+$/, "");
const UA = "Cortex/2.0 ( https://github.com/Fergtato/cortex )";
const GAP_MS = 1100;
const DAY = 24 * 60 * 60_000;

let chain: Promise<unknown> = Promise.resolve();
let last = 0;
const cache = new Map<string, { at: number; ttl: number; value: unknown }>();

/** MusicBrainz is down or asking for less: shown as is. */
export class MusicBrainzError extends Error {
  status = 503;
}

/** One request at a time, a second apart. Resolves null on 404. */
function get<T>(ctx: ServerContext, path: string, ttl = DAY): Promise<T | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < hit.ttl) return Promise.resolve(hit.value as T | null);
  const run = chain.then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = last + GAP_MS - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      last = Date.now();
      const sep = path.includes("?") ? "&" : "?";
      let res;
      try {
        res = await ctx.outbound(`${BASE()}${path}${sep}fmt=json`, { accept: "application/json", "user-agent": UA }, { timeoutMs: 10_000, signal: AbortSignal.timeout(20_000) });
      } catch {
        if (attempt < 2) continue;
        throw new MusicBrainzError("Couldn't reach MusicBrainz, which Lidarr uses to name artists. Try again in a moment.");
      }
      if (res.status === 404) {
        cache.set(path, { at: Date.now(), ttl: ttl / 4, value: null });
        return null;
      }
      // 503 is MusicBrainz asking us to slow down
      if (res.status === 503 || res.status === 429) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      if (res.status >= 400) throw new MusicBrainzError(`MusicBrainz answered HTTP ${res.status}. Try again in a moment.`);
      const j = res.json<T>();
      if (cache.size > 2000) for (const k of [...cache.keys()].slice(0, 300)) cache.delete(k);
      cache.set(path, { at: Date.now(), ttl, value: j });
      return j;
    }
    throw new MusicBrainzError("MusicBrainz is busy. Try again in a moment.");
  });
  chain = run.catch(() => {});
  return run as Promise<T | null>;
}

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isMbid = (s: unknown): s is string => typeof s === "string" && MBID.test(s);

/** The MusicBrainz artist linked to a Deezer artist page, if MusicBrainz has the link. */
export async function artistForDeezer(ctx: ServerContext, deezerId: number): Promise<string | null> {
  const j = await get<any>(ctx, `/url?resource=${encodeURIComponent(`https://www.deezer.com/artist/${deezerId}`)}&inc=artist-rels`);
  const rel = (j?.relations ?? []).find((r: any) => r?.["target-type"] === "artist" && isMbid(r?.artist?.id));
  return rel?.artist?.id ?? null;
}

/** The best MusicBrainz match for an artist name: an exact name with a high score. */
export async function artistByName(ctx: ServerContext, name: string): Promise<string | null> {
  const q = `artist:"${name.replace(/["\\]/g, " ").slice(0, 150)}"`;
  const j = await get<any>(ctx, `/artist?query=${encodeURIComponent(q)}&limit=5`);
  const want = normName(name);
  const hit = (j?.artists ?? []).find((a: any) => isMbid(a?.id) && Number(a?.score ?? 0) >= 90 && (normName(String(a?.name ?? "")) === want || (a?.aliases ?? []).some((x: any) => normName(String(x?.name ?? "")) === want)));
  return hit?.id ?? null;
}

/** The Deezer artist id MusicBrainz links to an artist, if any. */
export async function deezerForArtist(ctx: ServerContext, mbid: string): Promise<number | null> {
  if (!isMbid(mbid)) return null;
  const j = await get<any>(ctx, `/artist/${mbid}?inc=url-rels`);
  for (const r of j?.relations ?? []) {
    const m = /^https?:\/\/(?:www\.)?deezer\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/.exec(String(r?.url?.resource ?? ""));
    if (m) return Number(m[1]);
  }
  return null;
}

/** An artist's release groups (albums, EPs, singles), newest first. */
export async function releaseGroups(ctx: ServerContext, mbid: string): Promise<ReleaseGroup[]> {
  if (!isMbid(mbid)) return [];
  const out: ReleaseGroup[] = [];
  for (let offset = 0; offset < 400; offset += 100) {
    const j = await get<any>(ctx, `/release-group?artist=${mbid}&type=album|ep|single&limit=100&offset=${offset}`);
    const page: any[] = j?.["release-groups"] ?? [];
    for (const g of page) {
      if (!isMbid(g?.id)) continue;
      out.push({
        mbid: g.id,
        title: String(g.title ?? "Untitled").slice(0, 300),
        type: String(g["primary-type"] ?? "Other"),
        secondaryTypes: Array.isArray(g["secondary-types"]) ? g["secondary-types"].map(String).slice(0, 6) : [],
        releaseDate: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(g["first-release-date"] ?? "") ? g["first-release-date"] : "",
      });
    }
    if (page.length < 100 || out.length >= Number(j?.["release-group-count"] ?? 0)) break;
  }
  return out.sort((a, b) => b.releaseDate.localeCompare(a.releaseDate));
}
