/**
 * Instagram posts: link previewers get a square crop of the first photo, but
 * the public embed page (/p/<code>/embed/captioned/) has every photo at full
 * size: a gallery ("sidecar") in its data, a single photo as the page's image.
 * Pure, so it can be tested without Instagram.
 */

const MAX_PHOTOS = 20;

/** The post's code from a /p/ link (with or without the account name in front), else null. */
export function instagramShortcode(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (host !== "instagram.com" && !host.endsWith(".instagram.com")) return null;
  return /^\/(?:[\w.]+\/)?p\/([\w-]{1,40})\/?$/.exec(u.pathname)?.[1] ?? null;
}

/** Only https pictures on Instagram's own picture hosts. */
function isPhoto(v: unknown): v is string {
  if (typeof v !== "string") return false;
  try {
    const u = new URL(v);
    const h = u.hostname.toLowerCase();
    return u.protocol === "https:" && (h.endsWith(".cdninstagram.com") || h.endsWith(".fbcdn.net"));
  } catch {
    return false;
  }
}

const unescape = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0?38;/g, "&").replace(/&quot;/g, '"');

/** The post's photos, largest available, in order; empty when the page has none (a login page, a video). */
export function parseInstagramEmbed(html: string): string[] {
  // A gallery: the embed's data is a JSON string inside a script.
  const m = /"contextJSON":"((?:\\.|[^"\\])*)"/.exec(html);
  if (m) {
    try {
      const data = JSON.parse(JSON.parse(`"${m[1]}"`)) as { gql_data?: { shortcode_media?: { edge_sidecar_to_children?: { edges?: { node?: { is_video?: boolean; display_url?: unknown } }[] } } } };
      const edges = data.gql_data?.shortcode_media?.edge_sidecar_to_children?.edges ?? [];
      const photos = edges.filter((e) => !e.node?.is_video).map((e) => e.node?.display_url).filter(isPhoto);
      if (photos.length) return [...new Set(photos)].slice(0, MAX_PHOTOS);
    } catch {
      // not the shape we know: fall back to the page's image
    }
  }
  // One photo: the embed's image, its widest source.
  const img = /<img[^>]*class="EmbeddedMediaImage"[^>]*>/.exec(html)?.[0];
  if (!img) return [];
  const srcset = /\ssrcset="([^"]*)"/.exec(img)?.[1];
  const sources = (srcset ? unescape(srcset).split(",") : [])
    .map((part) => {
      const [u, w] = part.trim().split(/\s+/);
      return { u, w: Number.parseInt(w ?? "0", 10) || 0 };
    })
    .filter((s) => isPhoto(s.u))
    .sort((a, b) => b.w - a.w);
  if (sources.length) return [sources[0].u];
  const src = /\ssrc="([^"]*)"/.exec(img)?.[1];
  return src && isPhoto(unescape(src)) ? [unescape(src)] : [];
}

/** The full-size first photo: Instagram redirects this to it even when the post's account turned off embedding. */
export const instagramMediaUrl = (code: string) => `https://www.instagram.com/p/${code}/media/?size=l`;

/**
 * A post's picture and gallery from its embed photos. With none (the account
 * turned off embedding, which hides the rest of a gallery from anyone not
 * signed in) the first photo still comes at full size, with the preview's
 * square crop to fall back on.
 */
export function instagramPictures(code: string, photos: string[], preview: string | null): { imageUrl: string; gallery?: string[]; imageFallback?: string } {
  if (photos.length) return photos.length > 1 ? { imageUrl: photos[0], gallery: photos.slice(1) } : { imageUrl: photos[0] };
  return preview ? { imageUrl: instagramMediaUrl(code), imageFallback: preview } : { imageUrl: instagramMediaUrl(code) };
}
