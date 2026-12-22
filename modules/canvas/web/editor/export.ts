import { toSvg } from "html-to-image";
import { boundsOf, type Box } from "./geometry";

/*
 * Board export (PNG or SVG), loaded only when someone exports. html-to-image
 * copies the live board DOM with its styles, so stickies, Mermaid, icons and
 * images come out as they look. The copy is shifted so the content (or the
 * selection) starts at the padding, at 100% zoom; selection boxes, handles
 * and guides are left out. The SVG wraps HTML in a foreignObject: it opens in
 * browsers but isn't editable vector art.
 *
 * html-to-image copies an <svg> wholesale: its children skip both the
 * `filter` and the computed-style inlining, and the copy carries no
 * stylesheet. So the invisible hit area along each line (styled by class)
 * came out with SVG defaults, a black fill that showed as a wedge under
 * curved connectors. For the duration of the export, SVG chrome is hidden
 * inline and every SVG shape's paint is written onto its style attribute.
 */

const PAD = 40;
/** A transparent pixel for any picture that still can't be read. */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
/** Keep the canvas inside what every browser will allocate (side and area). */
const MAX_SIDE = 16000;
const MAX_AREA = 64_000_000;
/** An export that hasn't finished by now has hung somewhere: say so instead of doing nothing. */
const TIMEOUT_MS = 90_000;
const UI = ".cv-selbox, .cv-handle, .cv-anchor, .cv-bend, .cv-guide, .cv-marquee, .cv-edge__hit, .cv-edge__halo, .cv-end, .cv-edge--draft, .cv-pen-draft";
const SVG_PAINT = ["fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "opacity", "paint-order"];

/** Hides SVG chrome and writes each SVG shape's computed paint onto its inline style; returns the undo. */
function inlineSvgPaint(root: Element): () => void {
  const saved: [SVGElement, string | null][] = [];
  root.querySelectorAll<SVGElement>("svg *").forEach((el) => {
    if (el instanceof SVGStyleElement || el.closest("style, defs, clipPath, mask, marker, symbol")) return;
    saved.push([el, el.getAttribute("style")]);
    if (el.matches(UI)) {
      el.style.setProperty("display", "none");
      return;
    }
    const cs = getComputedStyle(el);
    for (const p of SVG_PAINT) if (!el.style.getPropertyValue(p)) el.style.setProperty(p, cs.getPropertyValue(p));
  });
  return () => saved.forEach(([el, style]) => (style === null ? el.removeAttribute("style") : el.setAttribute("style", style)));
}

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Couldn't read a picture"));
    r.readAsDataURL(blob);
  });

/**
 * The page may only fetch its own origin (CSP connect-src), so html-to-image
 * can't read pictures from other sites (pasted image links, video posters).
 * Fetch those through the server and swap them in as data URLs for the
 * export; returns the undo. A picture that still fails is left for the
 * placeholder.
 */
async function inlineForeignImages(root: Element): Promise<() => void> {
  const saved: [HTMLImageElement, string, string][] = [];
  const imgs = [...root.querySelectorAll<HTMLImageElement>("img")].filter((img) => {
    const src = img.currentSrc || img.src;
    if (!/^https?:/i.test(src)) return false;
    try {
      return new URL(src).origin !== location.origin;
    } catch {
      return false;
    }
  });
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.currentSrc || img.src;
      try {
        const res = await fetch(`/api/canvas/image?url=${encodeURIComponent(src)}`, { credentials: "same-origin" });
        if (!res.ok) return;
        const data = await toDataUrl(await res.blob());
        saved.push([img, img.getAttribute("src") ?? "", img.getAttribute("srcset") ?? ""]);
        img.removeAttribute("srcset");
        img.src = data;
        await img.decode().catch(() => {});
      } catch {
        /* left to the placeholder */
      }
    }),
  );
  return () =>
    saved.forEach(([img, src, srcset]) => {
      img.setAttribute("src", src);
      if (srcset) img.setAttribute("srcset", srcset);
    });
}

const TOO_BIG = "The board is too big to draw as a PNG. Try SVG, or export a selection.";

/**
 * Draws the SVG export onto a canvas ourselves. html-to-image's own toPng
 * waits on `img.decode()` with no catch, and decode rejects for large
 * foreignObject SVGs in some browsers, so the export never settled and the
 * button did nothing. Here a failed decode is ignored (onload already means
 * the image is usable) and a failed load is an error.
 */
async function rasterise(svgUrl: string, width: number, height: number, ratio: number, background: string): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(TOO_BIG));
    el.src = svgUrl;
  });
  await img.decode().catch(() => {});
  // Pictures inside a foreignObject can paint a moment after load. A timer, not
  // a frame: frames stop while the tab is in the background.
  await new Promise((r) => setTimeout(r, 60));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(TOO_BIG);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error(TOO_BIG);
  return blob;
}

/** Sharp (2x) where the browser allows, scaled down for very large boards. Half steps keep 1px lines on whole pixels. */
function ratioFor(width: number, height: number): number {
  const fit = Math.min(2, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_AREA / (width * height)));
  return fit >= 1 ? Math.floor(fit * 2) / 2 : fit;
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("It took too long. Try exporting a selection.")), TIMEOUT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * html-to-image paints the background on the PNG's canvas, but in an SVG it
 * would sit on the (shifted) board element and leave a strip uncovered, so
 * the SVG gets a full-size rect behind the content instead.
 */
function withBackground(url: string, color: string): string {
  const comma = url.indexOf(",");
  const svg = decodeURIComponent(url.slice(comma + 1));
  const fill = color.replace(/"/g, "");
  const out = svg.replace(/^(<svg\b[^>]*>)/, `$1<rect width="100%" height="100%" fill="${fill}"/>`);
  return `${url.slice(0, comma + 1)}${encodeURIComponent(out)}`;
}

export async function exportBoard(stage: HTMLElement, boxes: Box[], format: "png" | "svg", name: string): Promise<void> {
  const world = stage.querySelector<HTMLElement>(".cv-world");
  if (!world) throw new Error("Nothing to export");
  let b = boundsOf(boxes);
  // Lines can reach past the items (bends, loose ends): include them for a whole-board export.
  const edges = world.querySelector<SVGSVGElement>(".cv-edges");
  if (edges && boxes.length && edges.childElementCount) {
    try {
      const e = edges.getBBox();
      if (e.width || e.height) b = boundsOf([...(b ? [b] : []), { x: e.x, y: e.y, w: e.width, h: e.height }]);
    } catch {
      /* not rendered */
    }
  }
  if (!b) throw new Error("The board is empty");
  // Whole pixels: a fractional shift blurs every edge and opens hairline seams between shapes.
  b = { x: Math.floor(b.x), y: Math.floor(b.y), w: Math.ceil(b.w + (b.x - Math.floor(b.x))), h: Math.ceil(b.h + (b.y - Math.floor(b.y))) };
  const width = Math.ceil(b.w + PAD * 2);
  const height = Math.ceil(b.h + PAD * 2);
  const background = getComputedStyle(stage).backgroundColor || "#ffffff";
  // Overlays size themselves by the zoom; at export they're hidden, and 1 keeps any leftovers sane.
  const z = world.style.getPropertyValue("--z");
  world.style.setProperty("--z", "1");
  const restorePaint = inlineSvgPaint(world);
  let restoreImages = () => {};
  try {
    restoreImages = await inlineForeignImages(world);
    const opts = {
      width,
      height,
      style: { transform: `translate(${PAD - b.x}px, ${PAD - b.y}px)`, willChange: "auto" },
      filter: (n: HTMLElement) => !(n instanceof Element && n.matches(UI)),
      // A picture that can't be read becomes blank instead of failing the export.
      imagePlaceholder: BLANK,
      onImageErrorHandler: () => undefined,
    };
    const svgUrl = await withTimeout(toSvg(world, opts));
    const blob =
      format === "png"
        ? await withTimeout(rasterise(svgUrl, width, height, ratioFor(width, height), background))
        : // Not fetch(): the page's CSP doesn't allow fetching data: URLs.
          (() => {
            const url = withBackground(svgUrl, background);
            return new Blob([decodeURIComponent(url.slice(url.indexOf(",") + 1))], { type: "image/svg+xml" });
          })();
    download(blob, `${(name || "Board").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Board"}.${format}`);
  } catch (e) {
    // html-to-image can reject with a bare DOM Event, which has no message.
    throw e instanceof Error ? e : new Error("Part of the board couldn't be drawn.");
  } finally {
    restoreImages();
    restorePaint();
    world.style.setProperty("--z", z);
  }
}
