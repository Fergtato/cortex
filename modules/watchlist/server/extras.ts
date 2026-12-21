import type { Context, Hono } from "hono";
import type { AppEnv } from "@cortex/core/server";
import { availabilityOf, isAnime, type Availability, type MediaSummary, type MediaType, type TrailerItem } from "../shared/types";
import { bestTrailer, toCollection, toPaged, toProviders, toReleaseInfo, toSummary, toVideos, TTL } from "./tmdb";

/*
 * Watchlist's browsing extras on top of the core TMDB routes: collections,
 * keywords, release dates per region, streaming status for many titles at
 * once, and "New trailers". Everything comes from cached TMDB calls; most of
 * it from the same per-title details call the title page uses.
 */

export interface ExtrasDeps {
  tmdb: <T>(path: string, params: Record<string, string | number | undefined>, ttl: number) => Promise<T>;
  rawDetails: (type: MediaType, id: number) => Promise<any>;
  guard: (c: Context<AppEnv>, fn: () => Promise<Response>) => Promise<Response>;
  regionOf: (c: Context) => Promise<string>;
  langsOf: (c: Context) => Set<string> | null;
}

const MEDIA = new Set(["movie", "tv"]);
const KEY = /^(movie|tv):(\d{1,9})$/;

/** Runs `fn` over `items`, at most `limit` at a time, keeping order. Failures become null. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<(R | null)[]> {
  const out: (R | null)[] = new Array(items.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]);
      } catch {
        out[i] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** "New trailers" per region and language filter, rebuilt at most hourly. */
const trailerCache = new Map<string, { at: number; items: TrailerItem[] }>();
const TRAILER_TTL = 60 * 60_000;
const TRAILER_FRESH_DAYS = 120;

export function extraRoutes(app: Hono<AppEnv>, d: ExtrasDeps) {
  const bad = (c: Context, msg: string) => c.json({ error: msg }, 400);

  /** A film series and its films in release order. */
  app.get("/tmdb/collection/:id", (c) =>
    d.guard(c, async () => {
      const id = Number(c.req.param("id"));
      if (!Number.isInteger(id) || id <= 0) return bad(c, "Unknown collection");
      return c.json(toCollection(await d.tmdb<any>(`/collection/${id}`, {}, TTL.details)));
    }),
  );

  /** A keyword's name (titles with it come from /tmdb/discover?keyword=). */
  app.get("/tmdb/keyword/:id", (c) =>
    d.guard(c, async () => {
      const id = Number(c.req.param("id"));
      if (!Number.isInteger(id) || id <= 0) return bad(c, "Unknown keyword");
      const k = await d.tmdb<any>(`/keyword/${id}`, {}, TTL.genres);
      return c.json({ id: k.id ?? id, name: k.name ?? "Keyword" });
    }),
  );

  /** Release dates and age rating in the person's region. */
  app.get("/tmdb/releases/:type/:id", (c) =>
    d.guard(c, async () => {
      const type = c.req.param("type");
      if (!MEDIA.has(type)) return bad(c, "Unknown type");
      const raw = await d.rawDetails(type as MediaType, Number(c.req.param("id")));
      return c.json(toReleaseInfo(raw, type as MediaType, await d.regionOf(c)));
    }),
  );

  /**
   * Streaming status for up to 60 titles (`?items=movie:1,tv:2`) in one
   * region, for library badges and the "Streaming" filter. Titles TMDB
   * can't return are left out.
   */
  app.get("/tmdb/availability", (c) =>
    d.guard(c, async () => {
      const keys = [...new Set((c.req.query("items") ?? "").split(",").filter((k) => KEY.test(k)))].slice(0, 60);
      const region = await d.regionOf(c);
      const found = await mapLimit(keys, 8, async (k) => {
        const [, type, id] = KEY.exec(k)!;
        const raw = await d.rawDetails(type as MediaType, Number(id));
        return availabilityOf(toProviders(raw["watch/providers"], region));
      });
      const out: Record<string, Availability> = {};
      keys.forEach((k, i) => found[i] && (out[k] = found[i]!));
      return c.json({ region, items: out });
    }),
  );

  /**
   * New trailers: the newest official trailers (teasers if there's no
   * trailer) of films coming soon and in cinemas, and shows on the air.
   */
  app.get("/tmdb/trailers", (c) =>
    d.guard(c, async () => {
      const region = await d.regionOf(c);
      const langs = d.langsOf(c);
      const cacheKey = `${region}|${[...(langs ?? [])].sort().join(",")}`;
      const hit = trailerCache.get(cacheKey);
      if (hit && Date.now() - hit.at < TRAILER_TTL) return c.json(hit.items);

      const sources: [MediaType, string, Record<string, string | undefined>][] = [
        ["movie", "/movie/upcoming", { region }],
        ["movie", "/movie/now_playing", { region }],
        ["tv", "/tv/on_the_air", {}],
      ];
      const pages = await Promise.all(sources.map(([type, path, params]) => d.tmdb<any>(path, { ...params, page: 1 }, TTL.list).then((r) => toPaged(r, type).results).catch(() => [] as MediaSummary[])));
      const seen = new Set<string>();
      const candidates = pages
        .flatMap((list, i) => list.slice(0, i === 2 ? 10 : 16))
        .filter((m) => {
          const k = `${m.mediaType}:${m.id}`;
          if (seen.has(k) || isAnime(m) || (langs && !langs.has(m.originalLanguage))) return false;
          seen.add(k);
          return true;
        });
      const found = await mapLimit(candidates, 8, async (m) => {
        const raw = await d.rawDetails(m.mediaType, m.id);
        const video = bestTrailer(toVideos(raw.videos).filter((v) => v.type === "Trailer" || v.type === "Teaser"));
        // Details carry a fuller summary (backdrop, genres) than some list rows.
        return video ? { media: toSummary({ ...raw, media_type: m.mediaType }) ?? m, video } : null;
      });
      const all = found.filter((x): x is TrailerItem => !!x).sort((a, b) => (b.video.publishedAt ?? "").localeCompare(a.video.publishedAt ?? ""));
      const cutoff = new Date(Date.now() - TRAILER_FRESH_DAYS * 86_400_000).toISOString();
      const fresh = all.filter((t) => (t.video.publishedAt ?? "") >= cutoff);
      // Quiet weeks still fill a row: top up with the newest older ones.
      const items = (fresh.length >= 8 ? fresh : [...fresh, ...all.filter((t) => !fresh.includes(t))].slice(0, 8)).slice(0, 24);
      trailerCache.set(cacheKey, { at: Date.now(), items });
      while (trailerCache.size > 50) trailerCache.delete(trailerCache.keys().next().value!);
      return c.json(items);
    }),
  );
}
