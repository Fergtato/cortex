import { storedSrc } from "@cortex/core";

/*
 * Second line of defence for saved pages: the server already builds them
 * from an allowlist, and this rebuilds them again in the browser before
 * they're shown. DOMParser documents are inert (no scripts run, nothing
 * loads), and only allowlisted tags and attributes are copied out.
 */

const TAGS = new Set(["p", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "em", "i", "strong", "b", "a", "img", "figure", "figcaption", "br", "hr", "table", "thead", "tbody", "tr", "th", "td", "sup", "sub", "dl", "dt", "dd", "mark", "s", "del", "ins", "small", "q", "cite", "abbr", "kbd", "div"]);
/** Dropped with everything inside them. */
const DROP = new Set(["script", "style", "iframe", "object", "embed", "form", "input", "button", "textarea", "select", "svg", "math", "template", "noscript", "link", "meta", "base", "frame", "frameset", "video", "audio", "canvas"]);

const safeHref = (v: string) => /^https?:\/\//i.test(v.trim());
/** Stored copies (cortex-file:) or plain https pictures only. */
function safeSrc(v: string): string | null {
  const s = v.trim();
  if (/^cortex-file:[0-9a-f-]{36}$/.test(s)) return storedSrc(s) ?? null;
  return /^https:\/\//i.test(s) ? s : null;
}

export function sanitize(html: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  const out = document.implementation.createHTMLDocument("");
  const copy = (from: Node, to: Node) => {
    for (const n of Array.from(from.childNodes)) {
      if (n.nodeType === Node.TEXT_NODE) {
        to.appendChild(out.createTextNode(n.textContent ?? ""));
        continue;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const el = n as Element;
      const tag = el.tagName.toLowerCase();
      if (DROP.has(tag)) continue;
      if (!TAGS.has(tag)) {
        copy(el, to);
        continue;
      }
      if (tag === "img") {
        const src = safeSrc(el.getAttribute("src") ?? "");
        if (!src) continue;
        const img = out.createElement("img");
        img.setAttribute("src", src);
        img.setAttribute("alt", (el.getAttribute("alt") ?? "").slice(0, 300));
        img.setAttribute("loading", "lazy");
        img.setAttribute("referrerpolicy", "no-referrer");
        to.appendChild(img);
        continue;
      }
      const clean = out.createElement(tag);
      if (tag === "a") {
        const href = el.getAttribute("href") ?? "";
        if (!safeHref(href)) {
          copy(el, to);
          continue;
        }
        clean.setAttribute("href", href);
        clean.setAttribute("target", "_blank");
        clean.setAttribute("rel", "noopener noreferrer nofollow");
      }
      if ((tag === "td" || tag === "th") && /^\d{1,2}$/.test(el.getAttribute("colspan") ?? "")) clean.setAttribute("colspan", el.getAttribute("colspan")!);
      copy(el, clean);
      to.appendChild(clean);
    }
  };
  const root = out.createElement("div");
  copy(doc.body, root);
  return root.innerHTML;
}
