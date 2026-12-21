import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, ServerContext } from "@cortex/core/server";

/*
 * Pictures for image columns and gallery covers, from a link or an image
 * search. Everything is fetched through `ctx.outbound` (the private-network
 * guard and the demo cap apply) and kept with `ctx.files.save`, so a list
 * never depends on someone else's server staying up. Search is Openverse:
 * openly licensed images, public and keyless. OPENVERSE_API_BASE points
 * tests at a fake.
 */

const OPENVERSE = (process.env.OPENVERSE_API_BASE ?? "https://api.openverse.org").replace(/\/+$/, "");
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
  id: string;
  title: string;
  thumb: string;
  width: number | null;
  height: number | null;
  creator: string | null;
  licence: string;
  licenceUrl: string | null;
  source: string | null;
  /** Openverse's ready-made attribution sentence. */
  attribution: string;
}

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
    id: r.id,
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

const errorFor = (e: unknown, what: string) => {
  const msg = e instanceof Error ? e.message : "";
  const code = (e as { code?: string })?.code;
  // Demo limits (outbound cap, file quota) explain themselves.
  if (code === "EDEMOLIMIT" || /demo account/i.test(msg)) return msg;
  if (/private/i.test(msg)) return "That address isn't allowed.";
  if (/large/i.test(msg)) return "That picture is too big.";
  return `Couldn't reach ${what}.`;
};

export function imageRoutes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();

  /** Fetches a picture and stores it for the person; null when the link isn't a picture. */
  async function save(userId: string, url: string, name: string): Promise<string | null> {
    const res = await ctx.outbound(url, { "user-agent": UA, accept: "image/avif,image/webp,image/*;q=0.9" });
    const type = String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (res.status >= 400 || !IMAGE_TYPES.test(type)) return null;
    const safe = name.replace(/[^\w .-]+/g, "").trim().slice(0, 60) || "image";
    return ctx.files.save(userId, res.bytes(), `${safe}.${type.split("/")[1]}`, type);
  }

  // ---- search: GET /images/search?q=&page=
  app.get("/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 120);
    const page = Math.min(20, Math.max(1, Number(c.req.query("page")) || 1));
    if (!q) return c.json({ results: [], hasMore: false });
    const url = `${OPENVERSE}/v1/images/?q=${encodeURIComponent(q)}&page=${page}&page_size=20&mature=false`;
    try {
      const res = await ctx.outbound(url, { "user-agent": UA, accept: "application/json" });
      if (res.status === 429) return c.json({ error: "Image search is busy. Try again in a minute." }, 503);
      if (res.status >= 400) return c.json({ error: "Image search isn't answering right now." }, 502);
      const data = res.json<{ results?: OvResult[]; page_count?: number }>();
      const results = (data.results ?? []).map(toHit).filter((h): h is ImageHit => !!h);
      return c.json({ results, hasMore: page < (data.page_count ?? 1) });
    } catch (e) {
      return c.json({ error: errorFor(e, "image search") }, 502);
    }
  });

  // ---- keep a search result: POST /images/openverse { id }
  // The server looks the image up again by id, so the client can't make it fetch anything else.
  app.post("/openverse", async (c) => {
    const b = z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/i) }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: "Unknown image" }, 400);
    try {
      const res = await ctx.outbound(`${OPENVERSE}/v1/images/${b.data.id}/`, { "user-agent": UA, accept: "application/json" });
      if (res.status >= 400) return c.json({ error: "That image is no longer available." }, 404);
      const r = res.json<OvResult>();
      const hit = toHit(r);
      const name = r.title || "image";
      let id: string | null = null;
      const original = httpsOnly(r.url);
      // The original first; Openverse's own thumbnail when the source is slow, huge or gone.
      if (original) id = await save(c.get("userId"), original, name).catch(() => null);
      if (!id && hit) id = await save(c.get("userId"), hit.thumb, name).catch(() => null);
      if (!id) return c.json({ error: "Couldn't download that image. Try another." }, 502);
      return c.json({ ref: `cortex-file:${id}`, credit: hit?.attribution ?? "" });
    } catch (e) {
      return c.json({ error: errorFor(e, "image search") }, 502);
    }
  });

  // ---- a picture from a link: POST /images/url { url }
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
      const id = await save(c.get("userId"), b.data.url, name.replace(/\.\w+$/, ""));
      if (!id) return c.json({ error: "That link isn't a picture (JPEG, PNG, WebP, GIF or AVIF)." }, 422);
      return c.json({ ref: `cortex-file:${id}` });
    } catch (e) {
      return c.json({ error: errorFor(e, "that link") }, 502);
    }
  });

  return app;
}
