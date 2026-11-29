import { toPng, toSvg } from "html-to-image";
import { boundsOf, type Box } from "./geometry";

/*
 * Board export (PNG or SVG), loaded only when someone exports. html-to-image
 * copies the live board DOM with its styles, so stickies, Mermaid, icons and
 * images come out as they look. The copy is shifted so the content (or the
 * selection) starts at the padding, at 100% zoom; selection boxes, handles
 * and guides are left out. The SVG wraps HTML in a foreignObject: it opens in
 * browsers but isn't editable vector art.
 */

const PAD = 40;
/** Keep the canvas inside what browsers will allocate. */
const MAX_PX = 8000;
const UI = ".cv-selbox, .cv-handle, .cv-anchor, .cv-bend, .cv-guide, .cv-marquee, .cv-edge__hit";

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
  const width = Math.ceil(b.w + PAD * 2);
  const height = Math.ceil(b.h + PAD * 2);
  const background = getComputedStyle(stage).backgroundColor || "#ffffff";
  // Overlays size themselves by the zoom; at export they're hidden, and 1 keeps any leftovers sane.
  const z = world.style.getPropertyValue("--z");
  world.style.setProperty("--z", "1");
  try {
    const opts = {
      width,
      height,
      backgroundColor: background,
      pixelRatio: Math.max(1, Math.min(2, MAX_PX / Math.max(width, height))),
      style: { transform: `translate(${PAD - b.x}px, ${PAD - b.y}px)`, willChange: "auto" },
      filter: (n: HTMLElement) => !(n instanceof Element && n.matches(UI)),
    };
    const url = format === "png" ? await toPng(world, opts) : await toSvg(world, opts);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(name || "Board").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Board"}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    world.style.setProperty("--z", z);
  }
}
