/*
 * A small, tolerant HTML toolkit for the Bookmarks server: a tree parser
 * (no scripts ever run; it only reads text), the page's metadata (Open
 * Graph, Twitter cards, JSON-LD, icons, oEmbed discovery) and a
 * readability pass that keeps an article's main text. Output HTML is built
 * from an allowlist of tags and attributes, so nothing active survives; the
 * reader view sanitises it again in the browser.
 */

export interface El {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
  parent: El | null;
  /** Raw text of a script/style element (JSON-LD is read from it). */
  raw?: string;
}
export type Node = El | string;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "noscript", "template", "textarea", "title", "xmp", "iframe", "svg", "math"]);
/** Opening one of these closes an open <p> (the browser does the same). */
const CLOSES_P = new Set(["address", "article", "aside", "blockquote", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"]);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•", laquo: "«", raquo: "»", eacute: "é", egrave: "è", aacute: "á", agrave: "à", oacute: "ó", uacute: "ú", iacute: "í", ntilde: "ñ", ccedil: "ç", uuml: "ü", ouml: "ö", auml: "ä", szlig: "ß", times: "×", deg: "°", euro: "€", pound: "£", yen: "¥", cent: "¢", shy: "" };

export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);?/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : m;
    }
    const v = ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

/** Text with tags stripped, entities decoded and whitespace collapsed. */
export function plain(s: string): string {
  return decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function parseAttrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const name = m[1].toLowerCase();
    if (name in out) continue;
    out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Parses HTML into a loose tree. Never throws; malformed markup is closed as it goes. */
export function parse(html: string, maxLength = 3_000_000): El {
  const src = html.length > maxLength ? html.slice(0, maxLength) : html;
  const root: El = { tag: "#root", attrs: {}, children: [], parent: null };
  let cur = root;
  const re = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>|<\?[^>]*>|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const text = (t: string) => {
    if (t) cur.children.push(decodeEntities(t));
  };
  while ((m = re.exec(src))) {
    text(src.slice(last, m.index));
    last = re.lastIndex;
    if (m[1]) {
      // closing tag: pop to the nearest open element of that name, if any
      const tag = m[1].toLowerCase();
      let el: El | null = cur;
      while (el && el.tag !== tag) el = el.parent;
      if (el && el.parent) cur = el.parent;
      continue;
    }
    if (!m[2]) continue; // comment, doctype, CDATA, processing instruction
    const tag = m[2].toLowerCase();
    const attrs = parseAttrs(m[3] ?? "");
    if (CLOSES_P.has(tag)) {
      let el: El | null = cur;
      while (el && el.tag !== "p" && !CLOSES_P.has(el.tag) && el.tag !== "#root") el = el.parent;
      if (el?.tag === "p" && el.parent) cur = el.parent;
    }
    if (tag === "li" || tag === "dt" || tag === "dd" || tag === "tr" || tag === "td" || tag === "th" || tag === "option") {
      // a new list item / cell closes the previous one at the same level
      let el: El | null = cur;
      const stop = tag === "li" ? ["ul", "ol"] : tag === "tr" ? ["table", "tbody", "thead", "tfoot"] : tag === "option" ? ["select"] : ["tr", "dl"];
      while (el && el.tag !== "#root" && !stop.includes(el.tag)) {
        if (el.tag === tag || (tag !== "tr" && (el.tag === "td" || el.tag === "th") && (tag === "td" || tag === "th"))) {
          cur = el.parent!;
          break;
        }
        el = el.parent;
      }
    }
    const el: El = { tag, attrs, children: [], parent: cur };
    cur.children.push(el);
    const selfClosing = /\/\s*$/.test(m[3] ?? "");
    if (RAW.has(tag) && !selfClosing) {
      const close = new RegExp(`</${tag}\\s*>`, "ig");
      close.lastIndex = last;
      const end = close.exec(src);
      const stop = end ? end.index : src.length;
      el.raw = src.slice(last, stop);
      if (tag === "title" || tag === "textarea") el.children.push(decodeEntities(el.raw));
      last = re.lastIndex = end ? close.lastIndex : src.length;
      continue;
    }
    if (!VOID.has(tag) && !selfClosing) cur = el;
  }
  text(src.slice(last));
  return root;
}

export function* walk(el: El): Generator<El> {
  for (const c of el.children) {
    if (typeof c === "string") continue;
    yield c;
    yield* walk(c);
  }
}

export const findAll = (el: El, pred: (e: El) => boolean) => [...walk(el)].filter(pred);
export const find = (el: El, pred: (e: El) => boolean): El | null => {
  for (const e of walk(el)) if (pred(e)) return e;
  return null;
};

export function textOf(el: Node): string {
  if (typeof el === "string") return el;
  if (el.tag === "script" || el.tag === "style" || el.tag === "noscript" || el.tag === "template") return "";
  let s = "";
  for (const c of el.children) s += typeof c === "string" ? c : ` ${textOf(c)} `;
  return s;
}
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------ metadata */

export interface PageMeta {
  title: string;
  description: string;
  siteName: string;
  ogType: string;
  image: string | null;
  video: boolean;
  author: string;
  publishedAt: string | null;
  icons: { href: string; rel: string; sizes: number; type: string }[];
  oembed: string | null;
  canonical: string | null;
  /** schema.org @type values seen in JSON-LD (lower case). */
  ldTypes: string[];
  /** JSON-LD articleBody when the page carries one. */
  ldBody: string;
  hasArticleTag: boolean;
  price: string;
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const str = (v: unknown): string => (typeof v === "string" ? clean(decodeEntities(v)) : typeof v === "number" ? String(v) : "");

function absolute(href: string | undefined | null, base: string): string | null {
  if (!href) return null;
  try {
    const u = new URL(href.trim(), base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Every JSON-LD node on the page (arrays and @graph flattened). */
export function jsonLd(doc: El): any[] {
  const out: any[] = [];
  for (const s of findAll(doc, (e) => e.tag === "script" && /ld\+json/i.test(e.attrs.type ?? ""))) {
    let data: unknown;
    try {
      data = JSON.parse((s.raw ?? "").trim().replace(/^<!--|-->$/g, "").replace(/^\/\/<!\[CDATA\[|\/\/\]\]>$/g, ""));
    } catch {
      continue;
    }
    const stack = [data];
    let guard = 0;
    while (stack.length && guard++ < 500) {
      const n: any = stack.shift();
      if (!n || typeof n !== "object") continue;
      if (Array.isArray(n)) {
        stack.push(...n);
        continue;
      }
      out.push(n);
      if (n["@graph"]) stack.push(n["@graph"]);
      if (n.mainEntity && typeof n.mainEntity === "object") stack.push(n.mainEntity);
    }
  }
  return out;
}

const ldImage = (v: unknown): string => {
  for (const x of list(v)) {
    if (typeof x === "string") return x;
    if (x && typeof x === "object") {
      const u = (x as any).url ?? (x as any).contentUrl;
      if (typeof u === "string") return u;
    }
  }
  return "";
};
const ldName = (v: unknown): string =>
  list(v)
    .map((x) => (typeof x === "string" ? x : x && typeof x === "object" ? str((x as any).name) : ""))
    .filter(Boolean)
    .slice(0, 3)
    .join(", ");

export function readMeta(doc: El, url: string): PageMeta {
  const metas = new Map<string, string>();
  for (const m of findAll(doc, (e) => e.tag === "meta")) {
    const key = (m.attrs.property ?? m.attrs.name ?? m.attrs.itemprop ?? "").toLowerCase();
    if (key && m.attrs.content !== undefined && !metas.has(key)) metas.set(key, m.attrs.content);
  }
  const meta = (...keys: string[]) => {
    for (const k of keys) {
      const v = metas.get(k);
      if (v && v.trim()) return clean(v);
    }
    return "";
  };
  const ld = jsonLd(doc);
  const ldTypes = ld.flatMap((n) => list(n["@type"]).filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase()));
  const article = ld.find((n) => list(n["@type"]).some((t) => typeof t === "string" && /article|posting|report|blog/i.test(t)));
  const product = ld.find((n) => list(n["@type"]).some((t) => t === "Product"));
  const video = ld.find((n) => list(n["@type"]).some((t) => t === "VideoObject"));
  const main = article ?? product ?? video;

  const titleEl = find(doc, (e) => e.tag === "title");
  const title = meta("og:title", "twitter:title") || str(main?.headline ?? main?.name) || clean(titleEl ? textOf(titleEl) : "");
  const description = meta("og:description", "twitter:description", "description") || str(main?.description);
  const image = absolute(meta("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src") || ldImage(main?.image ?? main?.thumbnailUrl) || null, url);

  const icons: PageMeta["icons"] = [];
  let oembed: string | null = null;
  let canonical: string | null = null;
  for (const l of findAll(doc, (e) => e.tag === "link")) {
    const rel = (l.attrs.rel ?? "").toLowerCase();
    const href = absolute(l.attrs.href, url);
    if (!href) continue;
    if (/\bicon\b|apple-touch-icon/.test(rel) && !/mask-icon/.test(rel)) {
      const sizes = Math.max(0, ...(l.attrs.sizes ?? "").split(/\s+/).map((s) => Number(s.split("x")[0]) || 0));
      icons.push({ href, rel, sizes, type: (l.attrs.type ?? "").toLowerCase() });
    }
    if (rel.includes("alternate") && /json\+oembed/i.test(l.attrs.type ?? "") && !oembed) oembed = href;
    if (rel === "canonical" && !canonical) canonical = href;
  }

  const published = meta("article:published_time", "og:article:published_time", "datepublished", "date", "pubdate", "dc.date") || str(main?.datePublished ?? main?.uploadDate);
  const publishedAt = /^\d{4}-\d{2}-\d{2}/.test(published) && !Number.isNaN(Date.parse(published)) ? new Date(published).toISOString() : null;
  const price = meta("product:price:amount", "og:price:amount") ? `${meta("product:price:amount", "og:price:amount")} ${meta("product:price:currency", "og:price:currency")}`.trim() : "";

  return {
    title: title.slice(0, 500),
    description: description.slice(0, 2000),
    siteName: meta("og:site_name", "application-name", "apple-mobile-web-app-title") || str(ld.find((n) => list(n["@type"]).includes("WebSite"))?.name),
    ogType: meta("og:type").toLowerCase(),
    image,
    video: !!meta("og:video", "og:video:url", "og:video:secure_url", "twitter:player") || !!video,
    author: (meta("author", "article:author", "twitter:creator") || ldName(main?.author ?? main?.creator)).replace(/^@/, "").slice(0, 200),
    publishedAt,
    icons,
    oembed,
    canonical,
    ldTypes,
    ldBody: str(article?.articleBody).slice(0, 200_000),
    hasArticleTag: !!find(doc, (e) => e.tag === "article"),
    price,
  };
}

/* --------------------------------------------------------- readability */

const UNLIKELY = /comment|sidebar|footer|foot|\bnav|menu|share|social|related|promo|sponsor|advert|\bads?\b|ad-|cookie|consent|newsletter|subscribe|signup|popup|modal|breadcrumb|banner|masthead|toolbar|author-bio|byline-share|recommend|outbrain|taboola|paywall|disqus|skip-link|infobox|navbox|hatnote|mw-editsection|reflist|noprint|metadata|mw-jump|sistersitebox|ambox|shortdescription|\btoc\b/i;
const LIKELY = /article|body|content|main|post|entry|story|text|prose|blog/i;
const DROP = new Set(["script", "style", "noscript", "template", "nav", "footer", "aside", "form", "button", "input", "select", "textarea", "iframe", "svg", "math", "canvas", "object", "embed", "video", "audio", "dialog", "header", "menu", "link", "meta"]);

function unlikely(el: El): boolean {
  if (el.tag === "body" || el.tag === "article" || el.tag === "main") return false;
  const sig = `${el.attrs.class ?? ""} ${el.attrs.id ?? ""} ${el.attrs.role ?? ""}`;
  if (/^(navigation|complementary|banner|contentinfo|dialog|menu)$/.test(el.attrs.role ?? "")) return true;
  if (el.attrs.hidden !== undefined || el.attrs["aria-hidden"] === "true" || /display:\s*none|visibility:\s*hidden/i.test(el.attrs.style ?? "")) return true;
  return UNLIKELY.test(sig) && !LIKELY.test(sig);
}

function prune(el: El): void {
  el.children = el.children.filter((c) => typeof c === "string" || !(DROP.has(c.tag) || unlikely(c)));
  for (const c of el.children) if (typeof c !== "string") prune(c);
}

function linkDensity(el: El): number {
  const total = clean(textOf(el)).length || 1;
  let links = 0;
  for (const a of findAll(el, (e) => e.tag === "a")) links += clean(textOf(a)).length;
  return links / total;
}

/** Picks the element holding the article: <article>, articleBody, <main>, or the best-scoring paragraph parent. */
function candidate(body: El): El {
  const byText = (els: El[]) => els.map((e) => ({ e, n: clean(textOf(e)).length })).sort((a, b) => b.n - a.n)[0];
  const itemprop = byText(findAll(body, (e) => /articleBody/i.test(e.attrs.itemprop ?? "")));
  if (itemprop && itemprop.n > 400) return itemprop.e;
  const article = byText(findAll(body, (e) => e.tag === "article"));
  if (article && article.n > 400) return article.e;

  const scores = new Map<El, number>();
  for (const p of findAll(body, (e) => e.tag === "p" || e.tag === "pre" || (e.tag === "div" && !e.children.some((c) => typeof c !== "string" && CLOSES_P.has(c.tag))))) {
    const t = clean(textOf(p));
    if (t.length < 25) continue;
    const s = 1 + (t.match(/[,،、]/g)?.length ?? 0) + Math.min(Math.floor(t.length / 100), 3);
    let parent = p.parent;
    for (let depth = 0; parent && parent.tag !== "#root" && depth < 3; depth++, parent = parent.parent) {
      scores.set(parent, (scores.get(parent) ?? 0) + s / (depth === 0 ? 1 : depth * 2));
    }
  }
  let best: El | null = null;
  let top = 0;
  for (const [e, s] of scores) {
    const adj = s * (1 - linkDensity(e)) + (LIKELY.test(`${e.attrs.class ?? ""} ${e.attrs.id ?? ""}`) ? 5 : 0);
    if (adj > top) {
      top = adj;
      best = e;
    }
  }
  const main = byText(findAll(body, (e) => e.tag === "main"));
  if (!best || (main && main.n > 400 && top < 10)) return main?.e ?? best ?? body;
  return best;
}

const BLOCKS = new Set(["div", "section", "p", "ul", "ol", "li", "table", "figure", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "article", "main", "aside", "dl"]);

/** Removes link farms and empty boxes left inside the chosen element. */
function tidy(el: El): void {
  el.children = el.children.filter((c) => {
    if (typeof c === "string") return true;
    if (c.tag === "img" || c.tag === "br" || c.tag === "hr") return true;
    const t = clean(textOf(c));
    const imgs = findAll(c, (e) => e.tag === "img").length;
    // inline elements may hold just a space (Wikipedia's <span> </span>): keep them
    if (!t && !imgs && BLOCKS.has(c.tag)) return false;
    if (["div", "section", "ul", "ol", "table"].includes(c.tag) && t.length < 200 && linkDensity(c) > 0.5 && !imgs) return false;
    return true;
  });
  for (const c of el.children) if (typeof c !== "string") tidy(c);
}

/** The best picture address on an <img>: lazy-loading attributes, then the largest srcset entry. */
export function imgSrc(el: El, base: string): string | null {
  const a = el.attrs;
  const set = a.srcset ?? a["data-srcset"];
  let fromSet: string | null = null;
  if (set) {
    const parts = set
      .split(/,\s+/)
      .map((p) => p.trim().split(/\s+/))
      .map(([u, d]) => ({ u, w: Number.parseFloat(d ?? "1") || 1 }))
      .sort((x, y) => y.w - x.w);
    // the largest one under ~1600px wide, or the smallest if all are bigger
    fromSet = (parts.find((p) => p.w <= 1600) ?? parts[parts.length - 1])?.u ?? null;
  }
  const raw = a["data-src"] ?? a["data-lazy-src"] ?? a["data-original"] ?? fromSet ?? a.src;
  if (!raw || raw.startsWith("data:")) return null;
  return absolute(raw, base);
}

export interface Readable {
  root: El;
  images: string[];
  text: string;
  words: number;
}

/** The main content of a page, or null when there's too little text to call it one. */
export function readable(doc: El, base: string): Readable | null {
  const body = find(doc, (e) => e.tag === "body") ?? doc;
  prune(body);
  const root = candidate(body);
  tidy(root);
  const text = clean(textOf(root));
  if (text.length < 200) return null;
  const images = [
    ...new Set(
      findAll(root, (e) => e.tag === "img")
        .map((i) => imgSrc(i, base))
        .filter((s): s is string => !!s),
    ),
  ];
  return { root, images, text, words: text.split(/\s+/).length };
}

/* ---------------------------------------------------------- serialiser */

const KEEP = new Set(["p", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "i", "strong", "b", "a", "img", "figure", "figcaption", "br", "hr", "table", "thead", "tbody", "tr", "th", "td", "sup", "sub", "dl", "dt", "dd", "mark", "s", "del", "ins", "small", "q", "cite", "abbr", "kbd", "div"]);
const RENAME: Record<string, string> = { h1: "h2", section: "div", article: "div", main: "div", center: "div", u: "em", strike: "s", tt: "code" };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Allowlisted HTML for a readable tree: only text, structural tags and
 * http(s) links survive. `src` maps a picture's address to the one to
 * store (a `cortex-file:` ref), or null to drop it.
 */
export function serialize(root: El, base: string, src: (url: string) => string | null): string {
  const out: string[] = [];
  const visit = (n: Node, inPre: boolean) => {
    if (typeof n === "string") {
      out.push(esc(inPre ? n : n.replace(/\s+/g, " ")));
      return;
    }
    const tag = RENAME[n.tag] ?? n.tag;
    if (tag === "img") {
      const u = imgSrc(n, base);
      const s = u ? src(u) : null;
      if (s) out.push(`<img src="${esc(s)}" alt="${esc(clean(n.attrs.alt ?? "").slice(0, 300))}">`);
      return;
    }
    if (tag === "picture") {
      const img = find(n, (e) => e.tag === "img");
      if (img) visit(img, inPre);
      return;
    }
    if (tag === "br" || tag === "hr") {
      out.push(`<${tag}>`);
      return;
    }
    if (!KEEP.has(tag)) {
      for (const c of n.children) visit(c, inPre);
      return;
    }
    let attrs = "";
    if (tag === "a") {
      const href = absolute(n.attrs.href, base);
      if (!href) {
        for (const c of n.children) visit(c, inPre);
        return;
      }
      attrs = ` href="${esc(href)}"`;
    }
    if ((tag === "td" || tag === "th") && /^\d{1,2}$/.test(n.attrs.colspan ?? "")) attrs += ` colspan="${n.attrs.colspan}"`;
    out.push(`<${tag}${attrs}>`);
    for (const c of n.children) visit(c, inPre || tag === "pre");
    out.push(`</${tag}>`);
  };
  for (const c of root.children) visit(c, root.tag === "pre");
  return out
    .join("")
    .replace(/<(p|div|li|figure|blockquote|h\d)>\s*<\/\1>/g, "");
}

/** Plain paragraphs as HTML (for JSON-LD articleBody or a post's text). */
export function textToHtml(text: string): string {
  return text
    .split(/\n{2,}|\r\n\r\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}
