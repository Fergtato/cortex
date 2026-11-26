/*
 * Link cards: reads a page's title, description and preview picture from
 * its Open Graph / Twitter / <title> tags. The caller fetches through
 * ctx.outbound (the guarded socket), never fetch().
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };

export function decode(s: string): string {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** `<meta property|name="…" content="…">` in either attribute order. */
function meta(html: string, names: string[]): string {
  for (const name of names) {
    const n = name.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&");
    const a = html.match(new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${n}["'][^>]*content\\s*=\\s*["']([^"']*)["']`, "i"));
    const b = html.match(new RegExp(`<meta[^>]+content\\s*=\\s*["']([^"']*)["'][^>]*(?:property|name)\\s*=\\s*["']${n}["']`, "i"));
    const v = a?.[1] ?? b?.[1];
    if (v) return decode(v);
  }
  return "";
}

export function readPreview(html: string, url: string): { title: string; description: string; imageUrl: string | null } {
  const head = html.slice(0, 400_000);
  const title = meta(head, ["og:title", "twitter:title"]) || decode(head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") || new URL(url).hostname;
  const description = meta(head, ["og:description", "twitter:description", "description"]);
  let imageUrl: string | null = meta(head, ["og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"]) || null;
  if (imageUrl) {
    try {
      imageUrl = new URL(imageUrl, url).toString();
      if (!/^https?:/i.test(imageUrl)) imageUrl = null;
    } catch {
      imageUrl = null;
    }
  }
  return { title: title.slice(0, 300), description: description.slice(0, 600), imageUrl };
}
