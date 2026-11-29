import type { CSSProperties } from "react";
import { HEX_RE, isAttached, type Color, type Edge, type End, type Font, type Item, type ShapeKind, type Side, type TextStyle, type ThemeColor } from "../../shared/types";

/*
 * Canvas geometry. World units are board pixels at 100%. The viewport maps
 * world to screen: screen = world × zoom + (x, y).
 */

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type Viewport = { x: number; y: number; zoom: number };

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const GRID = 8;

export const toWorld = (vp: Viewport, sx: number, sy: number): Pt => ({ x: (sx - vp.x) / vp.zoom, y: (sy - vp.y) / vp.zoom });

/** Zooms by `factor` keeping the screen point (sx, sy) still. */
export function zoomAt(vp: Viewport, sx: number, sy: number, factor: number): Viewport {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, vp.zoom * factor));
  const k = zoom / vp.zoom;
  return { zoom, x: sx - (sx - vp.x) * k, y: sy - (sy - vp.y) * k };
}

/** A viewport showing `box` inside a w × h screen with some padding. */
export function fitBox(box: Box, w: number, h: number, pad = 64, maxZoom = 1): Viewport {
  const zoom = Math.min(maxZoom, Math.max(MIN_ZOOM, Math.min((w - pad * 2) / Math.max(1, box.w), (h - pad * 2) / Math.max(1, box.h))));
  return { zoom, x: w / 2 - (box.x + box.w / 2) * zoom, y: h / 2 - (box.y + box.h / 2) * zoom };
}

export function boundsOf(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const b of boxes) {
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w);
    y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export const contains = (b: Box, p: Pt) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
export const intersects = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const inside = (inner: Box, outer: Box) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
export const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const snap = (v: number, step = GRID) => Math.round(v / step) * step;

/** Topmost item under a world point, for attaching lines. Frames don't count (they're grabbed by their title). */
export function itemAt(items: Item[], p: Pt, skip?: Set<string>): Item | null {
  let best: Item | null = null;
  for (const i of items) {
    if (i.kind === "frame" || skip?.has(i.id) || !contains(i, p)) continue;
    if (!best || i.z >= best.z) best = i;
  }
  return best;
}

/* ------------------------------------------------------------------ edges */

const NORMAL: Record<Side, Pt> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };

export function sidePoint(b: Box, s: Side): Pt {
  if (s === "top") return { x: b.x + b.w / 2, y: b.y };
  if (s === "bottom") return { x: b.x + b.w / 2, y: b.y + b.h };
  if (s === "left") return { x: b.x, y: b.y + b.h / 2 };
  return { x: b.x + b.w, y: b.y + b.h / 2 };
}

/** The side of `b` facing `p`, judged relative to the box's shape. */
export function facingSide(b: Box, p: Pt): Side {
  const c = centre(b);
  const dx = (p.x - c.x) / Math.max(1, b.w);
  const dy = (p.y - c.y) / Math.max(1, b.h);
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top";
}

/** The side of `b` nearest to `p`: the closest edge when p is inside, else the facing side. */
export function nearestSide(b: Box, p: Pt): Side {
  if (!contains(b, p)) return facingSide(b, p);
  const d: [Side, number][] = [["top", p.y - b.y], ["bottom", b.y + b.h - p.y], ["left", p.x - b.x], ["right", b.x + b.w - p.x]];
  return d.reduce((m, x) => (x[1] < m[1] ? x : m))[0];
}

type Resolved = { p: Pt; dir: Pt | null };

function refPoint(e: End, items: Map<string, Item>): Pt | null {
  if (!isAttached(e)) return { x: e.x, y: e.y };
  const i = items.get(e.item);
  return i ? centre(i) : null;
}

function resolve(e: End, other: Pt, items: Map<string, Item>, fixed: boolean): Resolved | null {
  if (!isAttached(e)) return { p: { x: e.x, y: e.y }, dir: null };
  const i = items.get(e.item);
  if (!i) return null;
  const side = (fixed && e.side) || facingSide(i, other);
  return { p: sidePoint(i, side), dir: NORMAL[side] };
}

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Pt, b: Pt, k = 1): Pt => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const len = (v: Pt) => Math.hypot(v.x, v.y);
const unit = (v: Pt): Pt => {
  const l = len(v) || 1;
  return { x: v.x / l, y: v.y / l };
};

export interface EdgeGeom {
  d: string;
  a: Pt;
  b: Pt;
  /** Unit direction of travel arriving at a (pointing into a) and at b. */
  inA: Pt;
  inB: Pt;
  mid: Pt;
  /** The bend handle (curve and elbow routes) and which way it can move. */
  handle?: Pt;
  axis?: "x" | "y" | "xy";
}

/** An edge's path. With `fixed`, attached ends use their stored side; otherwise the side facing the other end. */
export function edgeGeom(edge: Pick<Edge, "from" | "to" | "route" | "bend">, items: Map<string, Item>, fixed = false): EdgeGeom | null {
  const ra = refPoint(edge.from, items);
  const rb = refPoint(edge.to, items);
  if (!ra || !rb) return null;
  const A = resolve(edge.from, rb, items, fixed);
  const B = resolve(edge.to, ra, items, fixed);
  if (!A || !B) return null;
  const a = A.p;
  const b = B.p;
  const ab = unit(sub(b, a));

  if (edge.route === "curve") {
    const k = Math.max(30, Math.min(160, len(sub(b, a)) / 2.5));
    const da = A.dir ?? ab;
    const db = B.dir ?? { x: -ab.x, y: -ab.y };
    // A bend moves the curve's midpoint by `bend`: shifting both control points
    // by δ moves the midpoint by 0.75δ, so they move by bend / 0.75.
    const bx = (edge.bend?.x ?? 0) / 0.75, by = (edge.bend?.y ?? 0) / 0.75;
    const c1 = { x: a.x + da.x * k + bx, y: a.y + da.y * k + by };
    const c2 = { x: b.x + db.x * k + bx, y: b.y + db.y * k + by };
    const t = 0.5;
    const mt = 1 - t;
    const mid = {
      x: mt * mt * mt * a.x + 3 * mt * mt * t * c1.x + 3 * mt * t * t * c2.x + t * t * t * b.x,
      y: mt * mt * mt * a.y + 3 * mt * mt * t * c1.y + 3 * mt * t * t * c2.y + t * t * t * b.y,
    };
    return { d: `M${a.x} ${a.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`, a, b, inA: unit(sub(a, c1)), inB: unit(sub(b, c2)), mid, handle: mid, axis: "xy" };
  }

  if (edge.route === "elbow") {
    const horiz = (v: Pt) => Math.abs(v.x) >= Math.abs(v.y);
    const da = A.dir ?? (horiz(ab) ? { x: Math.sign(ab.x) || 1, y: 0 } : { x: 0, y: Math.sign(ab.y) || 1 });
    const db = B.dir ?? { x: -da.x, y: -da.y };
    const a1 = add(a, da, 20);
    const b1 = add(b, db, 20);
    // The bend slides the middle run: sideways when both ends leave the same
    // way (|_| or Z shapes); for an L it pulls the corner out into a step.
    const bx = edge.bend?.x ?? 0, by = edge.bend?.y ?? 0;
    let pts: Pt[];
    let seg: [number, number];
    let axis: "x" | "y";
    if (horiz(da) && horiz(db)) {
      const mx = (a1.x + b1.x) / 2 + bx;
      pts = [a, a1, { x: mx, y: a1.y }, { x: mx, y: b1.y }, b1, b];
      seg = [2, 3];
      axis = "x";
    } else if (!horiz(da) && !horiz(db)) {
      const my = (a1.y + b1.y) / 2 + by;
      pts = [a, a1, { x: a1.x, y: my }, { x: b1.x, y: my }, b1, b];
      seg = [2, 3];
      axis = "y";
    } else if (horiz(da)) {
      const my = a1.y + by;
      pts = [a, a1, { x: a1.x, y: my }, { x: b1.x, y: my }, b1, b];
      seg = [2, 3];
      axis = "y";
    } else {
      const mx = a1.x + bx;
      pts = [a, a1, { x: mx, y: a1.y }, { x: mx, y: b1.y }, b1, b];
      seg = [2, 3];
      axis = "x";
    }
    const handle = { x: (pts[seg[0]].x + pts[seg[1]].x) / 2, y: (pts[seg[0]].y + pts[seg[1]].y) / 2 };
    pts = pts.filter((p, i) => i === 0 || len(sub(p, pts[i - 1])) > 0.5);
    const mid = polyMid(pts);
    const before = pts[pts.length - 2] ?? a;
    return { d: `M${pts.map((p) => `${p.x} ${p.y}`).join("L")}`, a, b, inA: unit(sub(a, pts[1] ?? b)), inB: unit(sub(b, before)), mid, handle, axis };
  }

  return { d: `M${a.x} ${a.y}L${b.x} ${b.y}`, a, b, inA: { x: -ab.x, y: -ab.y }, inB: ab, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

function polyMid(pts: Pt[]): Pt {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += len(sub(pts[i], pts[i - 1]));
  let half = total / 2;
  for (let i = 1; i < pts.length; i++) {
    const seg = len(sub(pts[i], pts[i - 1]));
    if (half <= seg) return add(pts[i - 1], unit(sub(pts[i], pts[i - 1])), half);
    half -= seg;
  }
  return pts[0];
}

/** A filled arrowhead with its tip at p, pointing along u. */
export function arrowHead(p: Pt, u: Pt, width: number): string {
  const s = 7 + width * 2;
  const base = add(p, u, -s);
  const n = { x: -u.y, y: u.x };
  const l = add(base, n, s * 0.5);
  const r = add(base, n, -s * 0.5);
  return `M${p.x} ${p.y}L${l.x} ${l.y}L${r.x} ${r.y}Z`;
}

/* ----------------------------------------------------------------- shapes */

/** The outline of a shape in its own box (0,0 to w,h). */
export function shapePath(shape: ShapeKind, w: number, h: number): string {
  const r = Math.min(16, w / 4, h / 4);
  switch (shape) {
    case "rounded":
      return `M${r} 0H${w - r}Q${w} 0 ${w} ${r}V${h - r}Q${w} ${h} ${w - r} ${h}H${r}Q0 ${h} 0 ${h - r}V${r}Q0 0 ${r} 0Z`;
    case "ellipse":
      return `M${w / 2} 0A${w / 2} ${h / 2} 0 1 1 ${w / 2} ${h}A${w / 2} ${h / 2} 0 1 1 ${w / 2} 0Z`;
    case "diamond":
      return `M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`;
    case "triangle":
      return `M${w / 2} 0L${w} ${h}H0Z`;
    case "hexagon": {
      const k = Math.min(w / 4, h / 2);
      return `M${k} 0H${w - k}L${w} ${h / 2}L${w - k} ${h}H${k}L0 ${h / 2}Z`;
    }
    case "cylinder": {
      const e = Math.min(h / 5, 18);
      return `M0 ${e}A${w / 2} ${e} 0 0 1 ${w} ${e}V${h - e}A${w / 2} ${e} 0 0 1 0 ${h - e}Z M0 ${e}A${w / 2} ${e} 0 0 0 ${w} ${e}`;
    }
    case "parallelogram": {
      const k = Math.min(w / 4, 32);
      return `M${k} 0H${w}L${w - k} ${h}H0Z`;
    }
    default:
      return `M0 0H${w}V${h}H0Z`;
  }
}

/* ----------------------------------------------------------------- colour */

const VAR: Record<ThemeColor, string> = {
  ink: "var(--ink-100)",
  muted: "var(--ink-300)",
  accent: "var(--accent)",
  positive: "var(--positive)",
  negative: "var(--negative)",
  info: "var(--info)",
  blue: "var(--data-3)",
  sand: "var(--data-4)",
};

/** A colour as CSS: theme tokens become theme variables; fixed colours are validated hex. */
export const css = (c: Color | "none") => (c === "none" ? "transparent" : c.startsWith("#") ? (HEX_RE.test(c) ? c : VAR.muted) : (VAR[c as ThemeColor] ?? VAR.muted));
/** A soft fill of a colour over the board's surface. */
export const tint = (c: Color | "none", pct = 18) => (c === "none" ? "transparent" : `color-mix(in srgb, ${css(c)} ${pct}%, var(--bg-300))`);

/**
 * Text that reads on a solid fill of `c`: black or white. Fixed colours are
 * worked out here; theme colours use CSS relative colour (browsers without it
 * keep the inherited ink).
 */
export function onColor(c: Color | "none"): string | undefined {
  if (c === "none") return undefined;
  if (c.startsWith("#") && HEX_RE.test(c)) {
    const n = c.length === 4 ? c.slice(1).split("").map((x) => parseInt(x + x, 16)) : [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const lin = n.map((v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    const L = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    // Pick whichever of black or white has the better contrast.
    return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? "#111111" : "#ffffff";
  }
  return `oklch(from ${css(c)} clamp(0, (0.68 - l) * 1000, 1) 0 0)`;
}

/** The edge of a solid fill: the same colour, a little darker. */
export const edgeOf = (c: Color | "none") => (c === "none" ? "transparent" : `color-mix(in srgb, ${css(c)} 82%, #000)`);

/** Smooth SVG path through flat [x, y, …] points (quadratic midpoints). */
export function smoothPath(pts: number[]): string {
  if (pts.length < 4) return pts.length === 2 ? `M${pts[0]} ${pts[1]}l0.01 0` : "";
  let d = `M${pts[0]} ${pts[1]}`;
  for (let i = 2; i < pts.length - 2; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2;
    const my = (pts[i + 1] + pts[i + 3]) / 2;
    d += `Q${pts[i]} ${pts[i + 1]} ${mx} ${my}`;
  }
  return `${d}L${pts[pts.length - 2]} ${pts[pts.length - 1]}`;
}

/* ------------------------------------------------------------------- text */

const FONT_CSS: Record<Font, string> = {
  sans: "var(--font-sans)",
  mono: "var(--font-mono)",
  display: "var(--font-display)",
  serif: 'ui-serif, "Iowan Old Style", Georgia, "Times New Roman", serif',
  hand: '"Caveat", "Segoe Print", "Comic Sans MS", cursive',
};
export const FONT_LABEL: Record<Font, string> = { sans: "Sans", mono: "Mono", display: "Display", serif: "Serif", hand: "Handwritten" };

/** CSS for whole-item text styling. Handwriting runs small, so it's scaled up a little. */
export function textCss(s: TextStyle, size?: number): CSSProperties {
  const deco = [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ");
  return {
    fontFamily: s.font ? FONT_CSS[s.font] : undefined,
    fontSize: size ? (s.font === "hand" ? size * 1.25 : size) : undefined,
    fontWeight: s.bold ? 700 : undefined,
    fontStyle: s.italic ? "italic" : undefined,
    textDecorationLine: deco || undefined,
    color: s.ink ? css(s.ink) : undefined,
    textAlign: s.align,
  };
}
