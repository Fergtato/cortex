import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, ServerContext } from "@cortex/core/server";

/*
 * Pictures for anything in Cortex that takes one, from a link or an image
 * search (core's `pickImage`, `packages/core/src/images`). Everything is
 * fetched through `ctx.outbound` (the private-network guard and the demo cap
 * apply) and kept with `ctx.files.save`, so nothing depends on someone
 * else's server staying up. Search asks Openverse and Wikimedia Commons:
 * openly licensed, public and keyless. One not answering leaves the other's
 * results. OPENVERSE_API_BASE and WIKIMEDIA_API_BASE point tests at a fake.
 */

const OPENVERSE = (process.env.OPENVERSE_API_BASE ?? "https://api.openverse.org").replace(/\/+$/, "");
const WIKIMEDIA = (process.env.WIKIMEDIA_API_BASE ?? "https://commons.wikimedia.org").replace(/\/+$/, "");
const UA = "Mozilla/5.0 (compatible; Cortex image picker)";
const IMAGE_TYPES = /^image\/(jpeg|png|webp|gif|avif)$/;
const LICENCE_NAMES: Record<string, string> = {
  by: "CC BY",
  "by-sa": "CC BY-SA",
  "by-nd": "CC BY-ND",
  "by-nc": "CC BY-NC",
  "by-nc-sa": "CC BY-NC-SA",
  "by-nc-nd": "CC BY-NC-ND",
  cc0: "CC0",
  pdm: "Public domain",
  sampling: "Sampling+",
  "sampling+": "Sampling+",
  "nc-sampling+": "NC Sampling+",
};

export interface ImageHit {
  /** `openverse:<uuid>` or `wikimedia:<page id>`. */
  id: string;
  title: string;
  thumb: string;
  width: number | null;
  height: number | null;
  creator: string | null;
  licence: string;
  licenceUrl: string | null;
  source: string | null;
  attribution: string;
}

export type ImageKind = "any" | "photo" | "drawing";
export type ImageSource = "all" | "openverse" | "wikimedia";
type Page = { results: ImageHit[]; hasMore: boolean };
/** A search result's picture: the original, and a smaller copy for when that's slow, huge or gone. */
type Found = { urls: string[]; title: string; credit: string };

interface OvResult {
  id: string;
  title?: string | null;
  url?: string;
  thumbnail?: string;
  width?: number | null;
  height?: number | null;
  creator?: string | null;
  license?: string;
  license_version?: string | null;
  license_url?: string | null;
  foreign_landing_url?: string | null;
  attribution?: string | null;
}

const httpsOnly = (u: unknown): string | null => (typeof u === "string" && /^https:\/\//i.test(u) ? u : null);

function toHit(r: OvResult): ImageHit | null {
  const thumb = httpsOnly(r.thumbnail);
  if (!r.id || !thumb) return null;
  const name = LICENCE_NAMES[String(r.license ?? "").toLowerCase()] ?? String(r.license ?? "").toUpperCase();
  const licence = r.license_version && !/^(cc0|pdm)$/i.test(String(r.license)) ? `${name} ${r.license_version}` : name;
  return {
    id: `openverse:${r.id}`,
    title: (r.title ?? "").slice(0, 200),
    thumb,
    width: typeof r.width === "number" ? r.width : null,
    height: typeof r.height === "number" ? r.height : null,
    creator: r.creator ? r.creator.slice(0, 120) : null,
    licence,
    licenceUrl: httpsOnly(r.license_url),
    source: httpsOnly(r.foreign_landing_url),
    attribution: (r.attribution ?? "").slice(0, 600),
  };
}

interface WmPage {
  pageid: number;
  index?: number;
  title?: string;
  imageinfo?: { url?: string; thumburl?: string; width?: number; height?: number; descriptionurl?: string; extmetadata?: Record<string, { value?: unknown }> }[];
}

/** Commons gives its credits as HTML. */
const plain = (v: unknown): string =>
  String(v ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|#0?39|nbsp);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " })[e] ?? "'")
    .replace(/\s+/g, " ")
    .trim();

export function commonsHit(p: WmPage): ImageHit | null {
  const i = p.imageinfo?.[0];
  const thumb = httpsOnly(i?.thumburl);
  if (!p.pageid || !i || !thumb) return null;
  const title = plain(p.title).replace(/^File:/, "").replace(/\.\w+$/, "").slice(0, 200);
  const creator = plain(i.extmetadata?.Artist?.value).slice(0, 120) || null;
  const licence = plain(i.extmetadata?.LicenseShortName?.value).slice(0, 60) || "See source";
  return { id: `wikimedia:${p.pageid}`, title, thumb, width: i.width ?? null, height: i.height ?? null, creator, licence, licenceUrl: httpsOnly(i.extmetadata?.LicenseUrl?.value), source: httpsOnly(i.descriptionurl), attribution: `"${title}"${creator ? ` by ${creator}` : ""}, ${licence}, Wikimedia Commons` };
}

/** Takes turns between sources, so each one's best results are near the top. */
export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

/** The picture a page offers for sharing (og:image, twitter:image), as an absolute address. */
export function pagePicture(html: string, base: string): string | null {
  for (const tag of html.slice(0, 600_000).match(/<meta\b[^>]*>/gi) ?? []) {
    const attr = (n: string) => new RegExp(`\\b${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((x) => x !== undefined);
    if (!/^(og:image(:secure_url|:url)?|twitter:image(:src)?)$/i.test(attr("property") ?? attr("name") ?? "")) continue;
    try {
      const u = new URL(plain(attr("content")), base);
      if (/^https?:$/.test(u.protocol)) return u.href;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

class Busy extends Error {}

const errorFor = (e: unknown, what: string) => {
  const msg = e instanceof Error ? e.message : "";
  if (e instanceof Busy) return "Image search is busy. Try again in a minute.";
  const code = (e as { code?: string })?.code;
  // Demo limits (outbound cap, file quota) explain themselves.
  if (code === "EDEMOLIMIT" || /demo account/i.test(msg)) return msg;
  if (/private/i.test(msg)) return "That address isn't allowed.";
  if (/large/i.test(msg)) return "That picture is too big.";
  return `Couldn't reach ${what}.`;
};

export function imageRoutes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();

  const get = (url: string, accept: string) => ctx.outbound(url, { "user-agent": UA, accept });
  const typeOf = (h: Record<string, unknown>) => String(h["content-type"] ?? "").split(";")[0].trim().toLowerCase();

  /** Fetches a picture and stores it for the person; null when the link isn't a picture. With `page`, a web page's own picture counts. */
  async function save(userId: string, url: string, name: string, page = false): Promise<string | null> {
    let res = await get(url, page ? "image/avif,image/webp,image/*;q=0.9,text/html;q=0.8" : "image/avif,image/webp,image/*;q=0.9");
    if (page && res.status < 400 && /html/.test(typeOf(res.headers))) {
      const found = pagePicture(res.text(), url);
      if (!found) return null;
      res = await get(found, "image/avif,image/webp,image/*;q=0.9");
    }
    const type = typeOf(res.headers);
    if (res.status >= 400 || !IMAGE_TYPES.test(type)) return null;
    const safe = name.replace(/[^\w .-]+/g, "").trim().slice(0, 60) || "image";
    return ctx.files.save(userId, res.bytes(), `${safe}.${type.split("/")[1]}`, type);
  }

  async function json<T>(url: string): Promise<T> {
    const res = await get(url, "application/json");
    if (res.status === 429 || res.status === 503) throw new Busy();
    if (res.status >= 400) throw new Error(`status ${res.status}`);
    return res.json<T>();
  }

  const commons = (params: Record<string, string>) =>
    json<{ error?: { code?: string }; continue?: unknown; query?: { pages?: Record<string, WmPage> } }>(
      `${WIKIMEDIA}/w/api.php?${new URLSearchParams({ action: "query", format: "json", prop: "imageinfo", iiprop: "url|size|extmetadata", iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl", ...params })}`,
    ).then((d) => {
      if (d.error) throw /busy|ratelimit|maxlag/i.test(d.error.code ?? "") ? new Busy() : new Error("Commons error");
      return d;
    });

  const SOURCES: Record<Exclude<ImageSource, "all">, { search: (q: string, page: number, kind: ImageKind) => Promise<Page>; find: (id: string) => Promise<Found | null> }> = {
    openverse: {
      async search(q, page, kind) {
        const p = new URLSearchParams({ q, page: String(page), page_size: "20", mature: "false" });
        if (kind !== "any") p.set("category", kind === "photo" ? "photograph" : "illustration,digitized_artwork");
        const d = await json<{ results?: OvResult[]; page_count?: number }>(`${OPENVERSE}/v1/images/?${p}`);
        return { results: (d.results ?? []).map(toHit).filter((h): h is ImageHit => !!h), hasMore: page < (d.page_count ?? 1) };
      },
      async find(id) {
        if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
        const r = await json<OvResult>(`${OPENVERSE}/v1/images/${id}/`);
        return { urls: [httpsOnly(r.url), httpsOnly(r.thumbnail)].filter((u): u is string => !!u), title: r.title || "image", credit: toHit(r)?.attribution ?? "" };
      },
    },
    wikimedia: {
      async search(q, page, kind) {
        const d = await commons({ generator: "search", gsrnamespace: "6", gsrlimit: "20", gsroffset: String((page - 1) * 20), gsrsearch: `filetype:${kind === "photo" ? "bitmap" : kind === "drawing" ? "drawing" : "bitmap|drawing"} ${q}`, iiurlwidth: "330" });
        const pages = Object.values(d.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        return { results: pages.map(commonsHit).filter((h): h is ImageHit => !!h), hasMore: !!d.continue };
      },
      async find(id) {
        if (!/^\d{1,12}$/.test(id)) return null;
        // A copy up to 1920px: originals can be enormous, and drawings are SVG, which isn't kept.
        const p = (await commons({ pageids: id, iiurlwidth: "1920" })).query?.pages?.[id];
        const hit = p && commonsHit(p);
        return hit ? { urls: [hit.thumb], title: hit.title, credit: hit.attribution } : null;
      },
    },
  };

  // ---- search: GET /images/search?q=&page=&source=&kind=
  app.get("/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 120);
    const page = Math.min(20, Math.max(1, Number(c.req.query("page")) || 1));
    const source = z.enum(["all", "openverse", "wikimedia"]).catch("all").parse(c.req.query("source"));
    const kind = z.enum(["any", "photo", "drawing"]).catch("any").parse(c.req.query("kind"));
    if (!q) return c.json({ results: [], hasMore: false });
    const ask = source === "all" ? Object.values(SOURCES) : [SOURCES[source]];
    const got = await Promise.allSettled(ask.map((s) => s.search(q, page, kind)));
    const ok = got.flatMap((g) => (g.status === "fulfilled" ? [g.value] : []));
    if (!ok.length) {
      const e = (got[0] as PromiseRejectedResult).reason;
      return c.json({ error: errorFor(e, "image search") }, e instanceof Busy ? 503 : 502);
    }
    return c.json({ results: interleave(ok.map((p) => p.results)), hasMore: ok.some((p) => p.hasMore) });
  });

  // ---- keep a search result: POST /images/keep { id }
  // The server looks the image up again by id, so the client can't make it fetch anything else.
  app.post("/keep", async (c) => {
    const b = z.object({ id: z.string().max(80) }).safeParse(await c.req.json().catch(() => null));
    const [, source, id] = (b.success && /^(openverse|wikimedia):(.+)$/.exec(b.data.id)) || [];
    if (!source) return c.json({ error: "Unknown image" }, 400);
    try {
      const found = await SOURCES[source as "openverse" | "wikimedia"].find(id);
      if (!found) return c.json({ error: "That image is no longer available." }, 404);
      for (const url of found.urls) {
        const file = await save(c.get("userId"), url, found.title).catch(() => null);
        if (file) return c.json({ ref: `cortex-file:${file}`, credit: found.credit });
      }
      return c.json({ error: "Couldn't download that image. Try another." }, 502);
    } catch (e) {
      return c.json({ error: errorFor(e, "image search") }, 502);
    }
  });

  // ---- a picture from a link, or a page's own picture: POST /images/url { url }
  app.post("/url", async (c) => {
    const b = z.object({ url: z.string().trim().url().max(2000) }).safeParse(await c.req.json().catch(() => null));
    if (!b.success || !/^https?:\/\//i.test(b.data.url)) return c.json({ error: "Paste a full link, starting with https://" }, 400);
    try {
      let name = new URL(b.data.url).pathname.split("/").pop() ?? "";
      try {
        name = decodeURIComponent(name);
      } catch {
        /* keep it encoded */
      }
      const id = await save(c.get("userId"), b.data.url, name.replace(/\.\w+$/, ""), true);
      if (!id) return c.json({ error: "No picture found at that link." }, 422);
      return c.json({ ref: `cortex-file:${id}` });
    } catch (e) {
      return c.json({ error: errorFor(e, "that link") }, 502);
    }
  });

  return app;
}
