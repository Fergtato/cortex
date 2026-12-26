import type { ServerContext } from "@cortex/core/server";
import { hostOf, onDomain, type Kind, type Unfurled } from "../shared/types";
import { find, parse, plain, readMeta, type PageMeta } from "./html";
import { pngFromIco, sniffImage, type ImageInfo } from "./images";
import { instagramPictures, instagramShortcode, parseInstagramEmbed } from "./instagram";

/*
 * Reading a link: fetch it through ctx.outbound (the guarded socket, so no
 * private addresses and no DNS rebinding), then gather what the page says
 * about itself (Open Graph, Twitter cards, JSON-LD, oEmbed), work out what
 * kind of thing it is and which site it's from, and pick its icon. Sites
 * that hide their pages from robots (TikTok, X) are read from their public
 * oEmbed endpoints instead.
 */

/** Identifies us, and is recognised by sites that only show link previews to known crawlers. */
export const BOT_UA = "Mozilla/5.0 (compatible; CortexBookmarks/1.0; +link preview; like facebookexternalhit/1.1)";
const BROWSER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const HTML_ACCEPT = "text/html,application/xhtml+xml;q=0.9,image/avif,image/webp,image/*;q=0.8,*/*;q=0.5";

export class BlockedError extends Error {}

/** Runs ctx.outbound, turning the private-address refusal into a BlockedError. */
export async function get(ctx: ServerContext, url: string, headers: Record<string, string>, timeoutMs = 12_000) {
  try {
    return await ctx.outbound(url, headers, { timeoutMs });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/private|blocked/i.test(msg)) throw new BlockedError("That address isn't allowed.");
    throw e;
  }
}

const header = (h: Record<string, string | string[] | undefined>, k: string) => {
  const v = h[k];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

/** Bytes → text in the page's own encoding (header, then <meta charset>, then UTF-8). */
export function decodeHtml(bytes: Uint8Array, contentType: string): string {
  let charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  if (!charset) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 4096));
    charset = head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
  }
  try {
    return new TextDecoder(charset && charset.toLowerCase() !== "utf8" ? charset : "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/* ---------------------------------------------------------- sites */

const SITE_NAMES: [string, string][] = [
  ["youtube.com", "YouTube"],
  ["youtu.be", "YouTube"],
  ["tiktok.com", "TikTok"],
  ["instagram.com", "Instagram"],
  ["pin.it", "Pinterest"],
  ["x.com", "X"],
  ["twitter.com", "X"],
  ["reddit.com", "Reddit"],
  ["redd.it", "Reddit"],
  ["vimeo.com", "Vimeo"],
  ["facebook.com", "Facebook"],
  ["fb.watch", "Facebook"],
  ["threads.net", "Threads"],
  ["threads.com", "Threads"],
  ["bsky.app", "Bluesky"],
  ["github.com", "GitHub"],
  ["medium.com", "Medium"],
  ["wikipedia.org", "Wikipedia"],
  ["linkedin.com", "LinkedIn"],
  ["etsy.com", "Etsy"],
  ["spotify.com", "Spotify"],
  ["twitch.tv", "Twitch"],
  ["dailymotion.com", "Dailymotion"],
  ["substack.com", "Substack"],
  ["dribbble.com", "Dribbble"],
  ["behance.net", "Behance"],
  ["imdb.com", "IMDb"],
  ["news.ycombinator.com", "Hacker News"],
];

export const isPinterest = (host: string) => host === "pin.it" || /(^|\.)pinterest\.[a-z.]+$/.test(host);
const isAmazon = (host: string) => /(^|\.)amazon\.[a-z.]+$/.test(host);

export function siteName(host: string, fromPage = ""): string {
  if (isPinterest(host)) return "Pinterest";
  if (isAmazon(host)) return "Amazon";
  const known = SITE_NAMES.find(([d]) => onDomain(host, d));
  if (known) return known[1];
  const page = fromPage.trim();
  if (page && page.length <= 40 && !/^https?:/i.test(page)) return page;
  return host;
}

/** What kind of thing a link is, from its address first and its page second. */
export function detectKind(url: string, meta: Partial<PageMeta> | null, isImage: boolean): Kind {
  if (isImage) return "image";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "website";
  }
  const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, "");
  const path = u.pathname;
  if (onDomain(host, "tiktok.com")) return /\/(video|photo)\/\d+|^\/t\//.test(path) || /^v[mt]\./.test(host) ? "tiktok" : "website";
  if (onDomain(host, "instagram.com")) {
    if (/^\/(?:[\w.]+\/)?(reels?|tv)\//.test(path)) return "reel";
    if (/^\/(?:[\w.]+\/)?p\//.test(path)) return meta?.video ? "reel" : "post";
    return "website";
  }
  if (isPinterest(host)) return host === "pin.it" || /\/pin\//.test(path) ? "pin" : "website";
  if (onDomain(host, "youtu.be") || (onDomain(host, "youtube.com") && /^\/(watch|shorts|live|embed)/.test(path))) return "video";
  if (onDomain(host, "vimeo.com") && /^\/(?:video\/)?\d+/.test(path)) return "video";
  if ((onDomain(host, "x.com") || onDomain(host, "twitter.com")) && /\/status(es)?\/\d+/.test(path)) return "post";
  if ((onDomain(host, "threads.net") || onDomain(host, "threads.com")) && /\/post\//.test(path)) return "post";
  if (onDomain(host, "bsky.app") && /\/post\//.test(path)) return "post";
  if ((onDomain(host, "reddit.com") && /\/comments\//.test(path)) || host === "redd.it") return "post";
  if (onDomain(host, "facebook.com") || host === "fb.watch") {
    if (/\/reels?\//.test(path)) return "reel";
    if (/\/(watch|videos)\b/.test(path) || host === "fb.watch") return "video";
    if (/\/posts\/|\/permalink/.test(path)) return "post";
  }
  if (onDomain(host, "linkedin.com") && /\/posts\/|\/feed\/update\//.test(path)) return "post";
  if (onDomain(host, "twitch.tv") && /\/(videos|clip)\//.test(path)) return "video";
  if (onDomain(host, "dailymotion.com") && /\/video\//.test(path)) return "video";
  if (!meta) return "website";
  const types = meta.ldTypes ?? [];
  const og = meta.ogType ?? "";
  if (og.startsWith("video") || (types.includes("videoobject") && !types.some((t) => /article/.test(t)))) return "video";
  if (og === "product" || og.startsWith("product") || og === "og:product" || types.includes("product") || meta.price || (isAmazon(host) && /\/(dp|gp\/product)\//.test(path))) return "product";
  if (og === "article" || types.some((t) => /article|blogposting|newsarticle|report|socialmediaposting/.test(t)) || (meta.hasArticleTag && meta.publishedAt)) return "article";
  return "website";
}

/** Drops " - YouTube" / " | The Verge" style suffixes that repeat the site's name. */
export function cleanTitle(title: string, site: string): string {
  let t = title.replace(/\s+/g, " ").trim();
  if (site) {
    const s = site.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`\\s*[|\\-–—:·•]\\s*${s}\\s*$`, "i"), "").replace(new RegExp(`^${s}\\s*[|\\-–—:·•]\\s*`, "i"), "");
  }
  return t.trim() || title.trim();
}

/* ------------------------------------------------------------ oEmbed */

interface OEmbed {
  title?: string;
  author_name?: string;
  provider_name?: string;
  thumbnail_url?: string;
  html?: string;
  type?: string;
}

/** Public, keyless oEmbed endpoints for sites whose pages hide from robots. */
function knownOembed(url: string): string | null {
  const host = hostOf(url);
  const e = encodeURIComponent(url);
  if (onDomain(host, "youtube.com") || host === "youtu.be") return `https://www.youtube.com/oembed?format=json&url=${e}`;
  if (onDomain(host, "tiktok.com")) return `https://www.tiktok.com/oembed?url=${e}`;
  if (onDomain(host, "vimeo.com")) return `https://vimeo.com/api/oembed.json?url=${e}`;
  if (onDomain(host, "x.com") || onDomain(host, "twitter.com")) return `https://publish.twitter.com/oembed?omit_script=1&dnt=true&url=${e}`;
  if (onDomain(host, "reddit.com")) return `https://www.reddit.com/oembed?url=${e}`;
  if (isPinterest(host) && host !== "pin.it") return `https://www.pinterest.com/oembed.json?url=${e}`;
  if (onDomain(host, "dailymotion.com")) return `https://www.dailymotion.com/services/oembed?format=json&url=${e}`;
  if (onDomain(host, "bsky.app")) return `https://embed.bsky.app/oembed?url=${e}`;
  return null;
}

async function oembed(ctx: ServerContext, endpoint: string): Promise<OEmbed | null> {
  try {
    const res = await get(ctx, endpoint, { "user-agent": BOT_UA, accept: "application/json" }, 8000);
    if (res.status >= 400) return null;
    const v = res.json<OEmbed>();
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** A post's text from embed HTML (X's blockquote), without the trailing date and link. */
function postText(html: string): string {
  const p = html.match(/<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? html;
  return plain(p.replace(/<br\s*\/?>/gi, "\n")).slice(0, 2000);
}

/* ------------------------------------------------------------ unfurl */

export interface UnfurlResult extends Omit<Unfurled, "existingId"> {
  /** A post's other pictures after `imageUrl` (an Instagram gallery). */
  gallery?: string[];
  /** A picture to store when `imageUrl` can't be read (an Instagram post's square crop). */
  imageFallback?: string;
  /** Picture bytes when the link itself is a picture. */
  imageBytes?: Uint8Array;
  imageInfo?: ImageInfo | null;
}

/** Reads a link. Never throws for an unreachable page (a plain card is still useful); throws BlockedError for private addresses. */
export async function unfurl(ctx: ServerContext, url: string): Promise<UnfurlResult> {
  const host = hostOf(url);
  const out: UnfurlResult = { url, title: "", description: "", kind: "website", site: siteName(host), host, imageUrl: null, faviconUrl: null, author: "", publishedAt: null, isImage: false };
  let meta: PageMeta | null = null;

  const fetchPage = async (ua: string) => get(ctx, url, { "user-agent": ua, accept: HTML_ACCEPT, "accept-language": "en;q=0.9,*;q=0.5" });
  try {
    let res = await fetchPage(BOT_UA);
    if (res.status === 403 || res.status === 429 || res.status === 503) res = await fetchPage(BROWSER_UA).catch(() => res);
    const type = header(res.headers, "content-type").toLowerCase();
    if (res.status < 400 && type.startsWith("image/")) {
      const bytes = res.bytes();
      const info = sniffImage(bytes);
      if (info) {
        out.isImage = true;
        out.kind = "image";
        out.imageUrl = url;
        out.imageBytes = bytes;
        out.imageInfo = info;
        out.title = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "") || host;
      }
    } else if (res.status < 400 && /html|xml/.test(type)) {
      const doc = parse(decodeHtml(res.bytes(), type), 1_500_000);
      meta = readMeta(doc, url);
      out.title = meta.title;
      out.description = meta.description;
      out.imageUrl = meta.image;
      out.author = meta.author;
      out.publishedAt = meta.publishedAt;
      out.site = siteName(host, meta.siteName);
      out.faviconUrl = pickIcon(meta, url);
      // a body with nothing but a JS app shell: lean on oEmbed below
      if (!out.title && find(doc, (e) => e.tag === "noscript")) out.title = "";
    }
  } catch (e) {
    if (e instanceof BlockedError) throw e;
    // unreachable or slow: oEmbed may still know it, else a plain card
  }

  if (!out.isImage) {
    const endpoint = knownOembed(url) ?? meta?.oembed ?? null;
    const needs = !out.title || !out.imageUrl || (!out.author && !!knownOembed(url)) || ["tiktok.com", "x.com", "twitter.com"].some((d) => onDomain(host, d));
    if (endpoint && needs) {
      const o = await oembed(ctx, endpoint);
      if (o) {
        const isX = onDomain(host, "x.com") || onDomain(host, "twitter.com");
        if (isX && o.html) {
          out.description = postText(o.html);
          out.title = o.author_name ? `${o.author_name} on X` : out.title;
        } else if (o.title && (!out.title || onDomain(host, "tiktok.com"))) out.title = plain(o.title);
        if (!out.imageUrl && o.thumbnail_url && /^https?:/i.test(o.thumbnail_url)) out.imageUrl = o.thumbnail_url;
        if (!out.author && o.author_name) out.author = plain(o.author_name);
        if (o.provider_name && out.site === host) out.site = siteName(host, o.provider_name);
      }
    }
    out.kind = detectKind(url, meta, false);
  }

  // TikTok shows link previewers a landscape share card; the portrait cover is in the page it serves browsers.
  if (out.kind === "tiktok") out.imageUrl = (await tiktokCover(ctx, url)) ?? out.imageUrl;
  // Instagram shows them a square crop of the first photo; the embed page has every photo at full size.
  const igCode = out.kind === "post" ? instagramShortcode(url) : null;
  if (igCode) Object.assign(out, instagramPictures(igCode, await instagramPhotos(ctx, igCode), out.imageUrl));

  // TikTok's share card: "Watch the full video now! TikTok · <author>"
  const tt = onDomain(host, "tiktok.com") ? /^(?:watch the full video now!?\s*)?tiktok\s*·\s*(.+)$/i.exec(out.title.trim()) : null;
  if (tt?.[1]) {
    out.author ||= tt[1];
    out.title = `${tt[1]} on TikTok`;
  }
  out.title = cleanTitle(out.title || out.site || host, out.site).slice(0, 500);
  if (out.description === out.title) out.description = "";
  if (!out.faviconUrl) out.faviconUrl = new URL("/favicon.ico", url).toString();
  return out;
}

/**
 * The video's own cover (portrait, like the video) from the data TikTok embeds
 * in the page it serves browsers. Its links are signed, so the share card's
 * link can't just be rewritten. Null when the page or its data can't be read.
 */
async function tiktokCover(ctx: ServerContext, url: string): Promise<string | null> {
  try {
    const res = await get(ctx, url, { "user-agent": BROWSER_UA, accept: HTML_ACCEPT, "accept-language": "en;q=0.9,*;q=0.5" });
    if (res.status >= 400) return null;
    const html = decodeHtml(res.bytes(), header(res.headers, "content-type"));
    const m = /<script[^>]+id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
    if (!m) return null;
    const data = JSON.parse(m[1]) as { __DEFAULT_SCOPE__?: Record<string, { itemInfo?: { itemStruct?: { video?: { cover?: unknown; originCover?: unknown } } } }> };
    const video = data.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct?.video;
    for (const c of [video?.cover, video?.originCover]) {
      if (typeof c !== "string" || !/^https:\/\//.test(c)) continue;
      const h = hostOf(c);
      if (/(^|\.)tiktokcdn(-[a-z]+)?\.com$/.test(h)) return c;
    }
    return null;
  } catch (e) {
    if (e instanceof BlockedError) throw e;
    return null;
  }
}

/** An Instagram post's photos from its public embed page; empty when it can't be read (or the account turned embedding off). */
async function instagramPhotos(ctx: ServerContext, code: string): Promise<string[]> {
  try {
    const res = await get(ctx, `https://www.instagram.com/p/${code}/embed/captioned/`, { "user-agent": BOT_UA, accept: HTML_ACCEPT, "accept-language": "en;q=0.9,*;q=0.5" });
    if (res.status >= 400) return [];
    return parseInstagramEmbed(decodeHtml(res.bytes(), header(res.headers, "content-type")));
  } catch (e) {
    if (e instanceof BlockedError) throw e;
    return [];
  }
}

/** The best icon a page offers: a PNG apple-touch-icon, then the largest PNG icon, then whatever's left. */
function pickIcon(meta: PageMeta, url: string): string | null {
  const ok = meta.icons.filter((i) => !/\.svg(\?|$)/i.test(i.href) && i.type !== "image/svg+xml");
  const score = (i: PageMeta["icons"][number]) => {
    let s = Math.min(i.sizes || (i.rel.includes("apple") ? 180 : 32), 256);
    if (i.rel.includes("apple")) s += 40;
    if (/\.ico(\?|$)/i.test(i.href) || i.type.includes("icon")) s -= 60;
    return s;
  };
  const best = ok.sort((a, b) => score(b) - score(a))[0];
  return best?.href ?? (url ? new URL("/favicon.ico", url).toString() : null);
}

/** Downloads a picture through the guard and checks its bytes. Null when it isn't one we keep. */
export async function fetchImage(ctx: ServerContext, url: string, referer?: string, retry = true): Promise<{ bytes: Uint8Array; info: ImageInfo } | null> {
  try {
    const res = await get(ctx, url, { "user-agent": BROWSER_UA, accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8", ...(referer ? { referer } : {}) }, 15_000);
    if ((res.status === 429 || res.status >= 500) && retry) {
      await new Promise((r) => setTimeout(r, 900));
      return fetchImage(ctx, url, referer, false);
    }
    if (res.status >= 400) return null;
    let bytes = res.bytes();
    const png = pngFromIco(bytes);
    if (png) bytes = png;
    const info = sniffImage(bytes);
    return info ? { bytes, info } : null;
  } catch (e) {
    if (e instanceof BlockedError || !retry) return null;
    // a dropped connection or timeout: one more go
    await new Promise((r) => setTimeout(r, 900));
    return fetchImage(ctx, url, referer, false);
  }
}

/** Pinterest serves a smaller size in og:image; the original lives under /originals/. */
export function largerImage(url: string): string[] {
  const m = url.match(/^(https:\/\/i\.pinimg\.com\/)(\d+x|\d+x\d+)(\/.+)$/);
  return m ? [`${m[1]}originals${m[3]}`, `${m[1]}736x${m[3]}`, url] : [url];
}
