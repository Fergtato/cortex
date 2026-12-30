import { normTag, urlKey } from "./types";

/*
 * Finds the links in whatever someone dumps on the Bookmarks inbox: pasted
 * text, a browser's bookmarks file, or another app's export (Pocket and
 * Raindrop CSV, Instagram and TikTok JSON or HTML, YouTube playlists). Pure,
 * so it runs in the browser and in tests; nothing here fetches anything.
 */

export interface FoundLink {
  url: string;
  title?: string;
  tags?: string[];
}

export interface FoundLinks {
  links: FoundLink[];
  /** Links left out because the same one came earlier. */
  repeats: number;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (all, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? all;
    const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });

/** A web link the server will take, or null. */
function clean(raw: string): string | null {
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s) || s.length > 2000) return null;
  try {
    const u = new URL(s);
    return u.hostname && !u.username && !u.password ? s : null;
  } catch {
    return null;
  }
}

const splitTags = (s: string) => [...new Set(s.split(/[,|]/).map(normTag).filter(Boolean))].slice(0, 50);

/** Links in running text, without the punctuation around them. */
function fromText(text: string): FoundLink[] {
  return (text.match(/https?:\/\/[^\s<>"'`]+/gi) ?? []).map((m) => {
    let u = m;
    for (;;) {
      const last = u.at(-1)!;
      const open = last === ")" ? "(" : last === "]" ? "[" : "";
      if (/[.,;:!?*]/.test(last) || (open && u.split(last).length > u.split(open).length)) u = u.slice(0, -1);
      else return { url: u };
    }
  });
}

function fromHtml(html: string): FoundLink[] {
  const out: FoundLink[] = [];
  for (const part of html.split(/<a\s/i).slice(1)) {
    const end = part.indexOf(">");
    if (end < 0) continue;
    const attrs = part.slice(0, end);
    const href = attrs.match(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!href) continue;
    const close = part.search(/<\/a/i);
    const title = close > end ? decode(part.slice(end + 1, close).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim() : "";
    const tags = attrs.match(/\stags\s*=\s*"([^"]*)"/i)?.[1];
    out.push({ url: decode(href[1] ?? href[2]), title, tags: tags ? splitTags(decode(tags)) : undefined });
  }
  return out;
}

/** Rows of a CSV file, quoted cells and all. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push(cell), (cell = "");
    else if (c === "\n") row.push(cell), rows.push(row), (row = []), (cell = "");
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows;
}

/** A table with a link column (or YouTube's "Video ID"), or null when it isn't one. */
function fromCsv(text: string): FoundLink[] | null {
  const head = text.slice(0, 2000).split("\n")[0].toLowerCase().replace(/["\r]/g, "").split(",").map((h) => h.trim());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const url = col("url", "link", "href", "address");
  const video = col("video id");
  if ((url < 0 && video < 0) || (head.length < 2 && video < 0)) return null;
  const title = col("title", "name");
  const tags = col("tags", "labels");
  return csvRows(text)
    .slice(1)
    .map((r) => {
      const id = video >= 0 ? (r[video] ?? "").trim() : "";
      return { url: url >= 0 ? (r[url] ?? "") : /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : "", title: title >= 0 ? r[title] : undefined, tags: tags >= 0 && r[tags] ? splitTags(r[tags]) : undefined };
    });
}

/** Values that are pictures of a thing, not the thing. */
const NOT_LINKS = /^(cover|image|img|thumb|thumbnail|icon|favicon|avatar|media|preview)/i;

function fromJson(data: unknown): FoundLink[] {
  // TikTok's export holds everything ever watched; only the saved videos were chosen
  const find = (v: unknown, depth = 0): unknown => {
    if (!v || typeof v !== "object" || depth > 6) return undefined;
    for (const [k, x] of Object.entries(v)) {
      if (/^favou?rite ?videos?$/i.test(k)) return x;
      const hit = find(x, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  };
  const out: FoundLink[] = [];
  const walk = (v: unknown, title: string | undefined, depth: number) => {
    if (depth > 30) return;
    if (typeof v === "string") {
      if (/^https?:\/\/\S+$/i.test(v.trim())) out.push({ url: v, title });
    } else if (Array.isArray(v)) for (const x of v) walk(x, title, depth + 1);
    else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      const own = [o.title, o.name].find((t): t is string => typeof t === "string" && !!t.trim() && !/^https?:/i.test(t)) ?? title;
      for (const [k, x] of Object.entries(o)) if (!NOT_LINKS.test(k)) walk(x, own, depth + 1);
    }
  };
  walk(find(data) ?? data, undefined, 0);
  return out;
}

/** Every link in some text or a file's contents, in order, each once. */
export function findLinks(text: string): FoundLinks {
  const t = text.replace(/^\uFEFF/, "");
  let found: FoundLink[] | null = null;
  if (/^\s*[[{]/.test(t)) {
    try {
      found = fromJson(JSON.parse(t));
    } catch {
      /* text that happens to start with a bracket */
    }
  }
  if (!found && /<a\s[^>]*href/i.test(t)) found = fromHtml(t);
  found ??= fromCsv(t) ?? fromText(t);
  const seen = new Set<string>();
  const links: FoundLink[] = [];
  let repeats = 0;
  for (const f of found) {
    const url = clean(f.url);
    if (!url) continue;
    const key = urlKey(url);
    if (seen.has(key)) {
      repeats++;
      continue;
    }
    seen.add(key);
    const title = f.title?.replace(/\s+/g, " ").trim().slice(0, 500);
    links.push({ url, ...(title && !/^https?:\/\//i.test(title) ? { title } : {}), ...(f.tags?.length ? { tags: f.tags } : {}) });
  }
  return { links, repeats };
}
