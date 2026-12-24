import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { newId } from "@cortex/core";
import { isAttached, type BoardData, type Color, type Edge, type End, type Item, type ShapeKind, type Side } from "../../shared/types";
import { arrowHead, boundsOf, css, edgeGeom, intersects, itemAt, nearestSide, sidePoint, smoothPath, snap, onColor, textCss, toWorld, zoomAt, type Box, type EdgeGeom, type Pt, type Viewport } from "./geometry";
import { defaultItem, KINDS } from "./items";
import { withDefaults, type StyleDefaults } from "./defaults";
import { addContent, frameContents, maxZ, minZ, updateEdges, updateItems, type EditorApi, type EditorState } from "./state";

/*
 * The board surface. One transformed layer holds the items (HTML) with the
 * edges (SVG) above them in the same coordinates, plus the selection
 * overlay. All gestures start here: pan (right or middle drag, space, hand
 * tool, touch on empty space), wheel and pinch zoom, select, marquee, move
 * and resize with guides, connect, draw lines and pen strokes.
 */

export type Tool = "select" | "hand" | "note" | "text" | "shape" | "frame" | "mermaid" | "line" | "arrow" | "pen";

interface StageProps {
  state: EditorState;
  api: EditorApi;
  vp: Viewport;
  setVp: (fn: (v: Viewport) => Viewport) => void;
  tool: Tool;
  setTool: (t: Tool) => void;
  shapeKind: ShapeKind;
  editing: string | null;
  setEditing: (id: string | null) => void;
  snapOn: boolean;
  /** Attached line ends keep the side they were drawn to. */
  fixedSides: boolean;
  background: BoardData["background"];
  onDropData: (data: DataTransfer, at: Pt) => void;
  /** The person's saved style for new items of each kind. */
  defaults?: StyleDefaults;
}

type Dir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
type Gesture =
  | { t: "pan"; sx: number; sy: number; vp0: Viewport }
  | { t: "move"; start: Pt; ids: string[]; orig: Map<string, Pt>; edgeOrig: Map<string, { from?: Pt; to?: Pt }>; bbox: Box; others: Box[]; began: boolean }
  | { t: "resize"; id: string; dir: Dir; orig: Item; start: Pt; others: Box[]; began: boolean }
  | { t: "marquee"; start: Pt; base: string[] }
  | { t: "create"; kind: "note" | "text" | "shape" | "frame" | "mermaid"; start: Pt }
  | { t: "line"; from: End; fromPt: Pt; arrow: boolean }
  | { t: "connect"; from: string; side: Side }
  | { t: "end"; edge: string; which: "from" | "to"; began: boolean }
  | { t: "bend"; edge: string; start: Pt; orig: { x: number; y: number }; axis: "x" | "y" | "xy"; began: boolean }
  | { t: "pen"; pts: number[] };

interface Ui {
  marquee?: Box;
  draftBox?: Box;
  draftEdge?: { from: End; to: End; arrow: boolean };
  pen?: number[];
  guides?: { x?: number; y?: number };
  target?: string | null;
  targetSide?: Side;
}

const HANDLES: Dir[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const TEXT_HANDLES: Dir[] = ["e", "w"];

export function Stage(p: StageProps) {
  const { state, api, vp, setVp, tool, editing, setEditing } = p;

  // `will-change: transform` makes pans and zooms cheap, but the browser then
  // scales a bitmap, so text and shapes blur when zoomed in. Keep the hint only
  // while the view is moving and drop it once it settles, which redraws sharp.
  const worldRef = useRef<HTMLDivElement>(null);
  const settled = useRef(true);
  useEffect(() => {
    const el = worldRef.current;
    if (!el) return;
    if (settled.current) {
      settled.current = false;
      return;
    }
    el.style.willChange = "transform";
    const t = setTimeout(() => (el.style.willChange = "auto"), 180);
    return () => clearTimeout(t);
  }, [vp.x, vp.y, vp.zoom]);
  const stage = useRef<HTMLDivElement>(null);
  const g = useRef<Gesture | null>(null);
  const touches = useRef(new Map<number, Pt>());
  const pinch = useRef<{ d: number; mid: Pt; vp0: Viewport } | null>(null);
  const space = useRef(false);
  const [spaceDown, setSpaceDown] = useState(false);
  const [ui, setUi] = useState<Ui>({});
  const [dragPan, setDragPan] = useState(false);
  const live = useRef(p);
  live.current = p;

  const items = state.data.items;
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const sorted = useMemo(() => [...items].sort((a, b) => (a.kind === "frame" ? 0 : 1) - (b.kind === "frame" ? 0 : 1) || a.z - b.z), [items]);
  const sel = useMemo(() => new Set(state.sel), [state.sel]);
  const geoms = useMemo(() => {
    const m = new Map<string, EdgeGeom>();
    for (const e of state.data.edges) {
      const geo = edgeGeom(e, byId, p.fixedSides);
      if (geo) m.set(e.id, geo);
    }
    return m;
  }, [state.data.edges, byId, p.fixedSides]);

  const local = useCallback((e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }, []);
  const world = useCallback((e: { clientX: number; clientY: number }) => {
    const l = local(e);
    return toWorld(live.current.vp, l.x, l.y);
  }, [local]);

  /* ---------------------------------------------------------- wheel zoom */
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest("[data-ui], .cv-edit")) return;
      e.preventDefault();
      // The wheel always zooms, around the pointer. Panning is a right or middle drag.
      const l = local(e);
      const px = (e.deltaY || e.deltaX) * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 400 : 1);
      setVp((v) => zoomAt(v, l.x, l.y, Math.exp(-Math.max(-120, Math.min(120, px)) * 0.002)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [local, setVp]);

  /* ------------------------------------------------------- space to pan */
  useEffect(() => {
    const typing = (e: KeyboardEvent) => (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]");
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing(e)) {
        e.preventDefault();
        if (!space.current) setSpaceDown((space.current = true));
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpaceDown((space.current = false));
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  /* ------------------------------------------------------------ gestures */
  const onMove = useCallback(
    (e: PointerEvent) => {
      const P = live.current;
      if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, local(e));
      if (pinch.current && touches.current.size >= 2) {
        const [a, b] = [...touches.current.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const { vp0, d: d0, mid: m0 } = pinch.current;
        const z = zoomAt(vp0, m0.x, m0.y, d / d0);
        setVp(() => ({ ...z, x: z.x + mid.x - m0.x, y: z.y + mid.y - m0.y }));
        return;
      }
      const ges = g.current;
      if (!ges) return;
      const w = world(e);
      const zoom = P.vp.zoom;
      switch (ges.t) {
        case "pan": {
          const l = local(e);
          setVp(() => ({ ...ges.vp0, x: ges.vp0.x + l.x - ges.sx, y: ges.vp0.y + l.y - ges.sy }));
          break;
        }
        case "move": {
          let dx = w.x - ges.start.x;
          let dy = w.y - ges.start.y;
          if (!ges.began) {
            if (Math.hypot(dx, dy) * zoom < 3) return;
            ges.began = true;
            P.api.checkpoint();
          }
          const guides: Ui["guides"] = {};
          if (P.snapOn) {
            dx = snap(ges.bbox.x + dx) - ges.bbox.x;
            dy = snap(ges.bbox.y + dy) - ges.bbox.y;
          } else if (!e.altKey) {
            const thr = 6 / zoom;
            const b = ges.bbox;
            let bx = thr, by = thr;
            for (const o of ges.others) {
              for (const ox of [o.x, o.x + o.w / 2, o.x + o.w]) for (const mx of [b.x, b.x + b.w / 2, b.x + b.w]) {
                const d = ox - (mx + dx);
                if (Math.abs(d) < Math.abs(bx)) { bx = d; guides.x = ox; }
              }
              for (const oy of [o.y, o.y + o.h / 2, o.y + o.h]) for (const my of [b.y, b.y + b.h / 2, b.y + b.h]) {
                const d = oy - (my + dy);
                if (Math.abs(d) < Math.abs(by)) { by = d; guides.y = oy; }
              }
            }
            if (guides.x !== undefined) dx += bx;
            if (guides.y !== undefined) dy += by;
          }
          setUi((u) => ({ ...u, guides }));
          P.api.change((d) => {
            let n = updateItems(d, ges.ids, (i) => ({ ...i, x: ges.orig.get(i.id)!.x + dx, y: ges.orig.get(i.id)!.y + dy }));
            if (ges.edgeOrig.size)
              n = updateEdges(n, ges.edgeOrig.keys(), (ed) => {
                const o = ges.edgeOrig.get(ed.id)!;
                return { ...ed, from: o.from ? { x: o.from.x + dx, y: o.from.y + dy } : ed.from, to: o.to ? { x: o.to.x + dx, y: o.to.y + dy } : ed.to };
              });
            return n;
          }, false);
          break;
        }
        case "resize": {
          if (!ges.began) {
            ges.began = true;
            P.api.checkpoint();
          }
          const o = ges.orig;
          const def = KINDS[o.kind];
          const dx = w.x - ges.start.x;
          const dy = w.y - ges.start.y;
          let { x, y, w: bw, h: bh } = o;
          if (ges.dir.includes("e")) bw = o.w + dx;
          if (ges.dir.includes("w")) { bw = o.w - dx; x = o.x + dx; }
          if (ges.dir.includes("s")) bh = o.h + dy;
          if (ges.dir.includes("n")) { bh = o.h - dy; y = o.y + dy; }
          const aspect = ges.dir.length === 2 && !!def.keepAspect !== e.shiftKey;
          const guides: Ui["guides"] = {};
          if (P.snapOn) {
            if (ges.dir.includes("e")) bw = snap(x + bw) - x;
            if (ges.dir.includes("w")) { const nx = snap(x); bw += x - nx; x = nx; }
            if (ges.dir.includes("s")) bh = snap(y + bh) - y;
            if (ges.dir.includes("n")) { const ny = snap(y); bh += y - ny; y = ny; }
          } else if (!e.altKey && !aspect) {
            // The edges being dragged line up with other items' edges and centres.
            const thr = 6 / zoom;
            const near = (v: number, axis: "x" | "y") => {
              let best: number | undefined, bd = thr;
              for (const o of ges.others) for (const ov of axis === "x" ? [o.x, o.x + o.w / 2, o.x + o.w] : [o.y, o.y + o.h / 2, o.y + o.h]) {
                const d = Math.abs(ov - v);
                if (d < bd) { bd = d; best = ov; }
              }
              return best;
            };
            if (ges.dir.includes("e")) { const v = near(x + bw, "x"); if (v !== undefined && v - x >= def.minW) { bw = v - x; guides.x = v; } }
            if (ges.dir.includes("w")) { const v = near(x, "x"); if (v !== undefined && x + bw - v >= def.minW) { bw += x - v; x = v; guides.x = v; } }
            if (!def.autoHeight && ges.dir.includes("s")) { const v = near(y + bh, "y"); if (v !== undefined && v - y >= def.minH) { bh = v - y; guides.y = v; } }
            if (!def.autoHeight && ges.dir.includes("n")) { const v = near(y, "y"); if (v !== undefined && y + bh - v >= def.minH) { bh += y - v; y = v; guides.y = v; } }
          }
          setUi((u) => ({ ...u, guides }));
          bw = Math.max(def.minW, bw);
          bh = Math.max(def.minH, bh);
          if (aspect) {
            const ratio = o.w / o.h;
            if (bw / bh > ratio) bh = bw / ratio;
            else bw = bh * ratio;
          }
          if (ges.dir.includes("w")) x = o.x + o.w - bw;
          if (ges.dir.includes("n")) y = o.y + o.h - bh;
          P.api.change((d) => updateItems(d, [ges.id], (i) => ({ ...i, x, y, w: bw, h: def.autoHeight ? i.h : bh })), false);
          break;
        }
        case "marquee": {
          const box = { x: Math.min(ges.start.x, w.x), y: Math.min(ges.start.y, w.y), w: Math.abs(w.x - ges.start.x), h: Math.abs(w.y - ges.start.y) };
          setUi((u) => ({ ...u, marquee: box }));
          const hit = P.state.data.items.filter((i) => (i.kind === "frame" ? box.w > 0 && box.x <= i.x && box.y <= i.y && box.x + box.w >= i.x + i.w && box.y + box.h >= i.y + i.h : intersects(i, box))).map((i) => i.id);
          P.api.select([...new Set([...ges.base, ...hit])]);
          break;
        }
        case "create":
          setUi((u) => ({ ...u, draftBox: { x: Math.min(ges.start.x, w.x), y: Math.min(ges.start.y, w.y), w: Math.abs(w.x - ges.start.x), h: Math.abs(w.y - ges.start.y) } }));
          break;
        case "bend": {
          if (!ges.began) {
            ges.began = true;
            P.api.checkpoint();
          }
          const dx = ges.axis === "y" ? 0 : w.x - ges.start.x;
          const dy = ges.axis === "x" ? 0 : w.y - ges.start.y;
          const bend = { x: Math.round(ges.orig.x + dx), y: Math.round(ges.orig.y + dy) };
          P.api.change((d) => updateEdges(d, [ges.edge], (ed) => ({ ...ed, bend })), false);
          break;
        }
        case "line":
        case "connect":
        case "end": {
          const skip = new Set<string>();
          if (ges.t === "connect") skip.add(ges.from);
          const over = itemAt(P.state.data.items, w, skip);
          const side = over ? nearestSide(over, w) : undefined;
          const to: End = over ? { item: over.id, side } : { x: w.x, y: w.y };
          if (ges.t === "end") {
            if (!ges.began) {
              ges.began = true;
              P.api.checkpoint();
            }
            P.api.change((d) => updateEdges(d, [ges.edge], (ed) => {
              const other = ed[ges.which === "from" ? "to" : "from"];
              if (over && isAttached(other) && other.item === over.id) return { ...ed, [ges.which]: { x: w.x, y: w.y } };
              return { ...ed, [ges.which]: to };
            }), false);
          } else {
            const from: End = ges.t === "connect" ? { item: ges.from, side: ges.side } : ges.from;
            setUi((u) => ({ ...u, draftEdge: { from, to, arrow: ges.t === "connect" || ges.arrow } }));
          }
          setUi((u) => ({ ...u, target: over?.id ?? null, targetSide: side }));
          break;
        }
        case "pen": {
          const n = ges.pts.length;
          if (!n || Math.hypot(w.x - ges.pts[n - 2], w.y - ges.pts[n - 1]) * zoom > 1.5) {
            ges.pts.push(w.x, w.y);
            setUi((u) => ({ ...u, pen: [...ges.pts] }));
          }
          break;
        }
      }
    },
    [local, world, setVp],
  );

  const onUp = useCallback(
    (e: PointerEvent) => {
      const P = live.current;
      touches.current.delete(e.pointerId);
      if (pinch.current) {
        if (touches.current.size < 2) pinch.current = null;
        if (!touches.current.size) cleanup();
        return;
      }
      const ges = g.current;
      g.current = null;
      cleanup();
      setUi({});
      setDragPan(false);
      if (!ges) return;
      const w = world(e);
      const d = P.state.data;
      switch (ges.t) {
        case "move":
        case "resize":
        case "end":
        case "bend":
          if (ges.began) P.api.endGesture();
          break;
        case "create": {
          const box = { x: Math.min(ges.start.x, w.x), y: Math.min(ges.start.y, w.y), w: Math.abs(w.x - ges.start.x), h: Math.abs(w.y - ges.start.y) };
          const dragged = box.w * P.vp.zoom > 12 && box.h * P.vp.zoom > 12;
          const made = defaultItem(ges.kind, ges.start, { shape: P.shapeKind, box: dragged ? (P.snapOn ? { x: snap(box.x), y: snap(box.y), w: snap(box.w) || 8, h: snap(box.h) || 8 } : box) : undefined });
          const base = ges.kind === "mermaid" ? made : withDefaults(ges.kind, made, P.defaults);
          const id = newId();
          const item = { ...base, id, z: ges.kind === "frame" ? minZ(d) - 1 : maxZ(d) + 1 } as Item;
          P.api.change((dd) => addContent(dd, [item]));
          P.api.select([id]);
          P.setTool("select");
          if (ges.kind === "text" || ges.kind === "note") P.setEditing(id);
          break;
        }
        case "line":
        case "connect": {
          const over = itemAt(d.items, w, ges.t === "connect" ? new Set([ges.from]) : undefined);
          const from: End = ges.t === "connect" ? { item: ges.from, side: ges.side } : ges.from;
          const to: End = over ? { item: over.id, side: nearestSide(over, w) } : { x: w.x, y: w.y };
          const start = ges.t === "connect" ? sidePoint(P.state.data.items.find((i) => i.id === ges.from)!, ges.side) : ges.fromPt;
          const far = Math.hypot(w.x - start.x, w.y - start.y) * P.vp.zoom > 16;
          if ((ges.t === "connect" && (over || far)) || (ges.t === "line" && far)) {
            const edge: Edge = withDefaults("line", { id: newId(), from, to, route: ges.t === "connect" ? "curve" : "straight", startArrow: false, endArrow: ges.t === "connect" || ges.arrow, label: "", color: "muted", dash: false, width: 2 } as Edge, P.defaults);
            P.api.change((dd) => addContent(dd, [], [edge]));
            P.api.select([edge.id]);
          }
          if (ges.t === "line") P.setTool("select");
          break;
        }
        case "pen": {
          if (ges.pts.length < 2) break;
          const xs = ges.pts.filter((_, i) => i % 2 === 0);
          const ys = ges.pts.filter((_, i) => i % 2 === 1);
          const pad = 3;
          const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
          const bw = Math.max(...xs) - x + pad, bh = Math.max(...ys) - y + pad;
          const points = ges.pts.map((v, i) => Math.round((v - (i % 2 === 0 ? x : y)) * 10) / 10);
          const item: Item = { id: newId(), kind: "draw", x, y, w: Math.max(4, bw), h: Math.max(4, bh), z: maxZ(d) + 1, points, vw: Math.max(4, bw), vh: Math.max(4, bh), ...withDefaults("draw", { color: "ink" as const, width: 3 }, P.defaults) };
          P.api.change((dd) => addContent(dd, [item]));
          break;
        }
      }
    },
    [world], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const cleanup = useCallback(() => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  }, [onMove, onUp]);

  const listen = () => {
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-ui], .cv-edit")) return;
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, local(e));
      if (touches.current.size === 2) {
        // A second finger turns whatever started into a pinch.
        if (g.current && (g.current.t === "move" || g.current.t === "resize") && g.current.began) api.endGesture();
        g.current = null;
        setUi({});
        const [a, b] = [...touches.current.values()];
        pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, vp0: live.current.vp };
        return;
      }
    }
    if (editing && e.button === 0) setEditing(null);
    const w = world(e);
    const l = local(e);
    const itemEl = target.closest<HTMLElement>("[data-item]");
    const onThing = target.closest("[data-item], [data-edge], [data-handle], [data-anchor], [data-end]");
    listen();

    // Right or middle drag pans; the left button selects.
    if (e.button === 1 || e.button === 2 || space.current || tool === "hand" || (e.pointerType === "touch" && tool === "select" && !onThing)) {
      e.preventDefault();
      g.current = { t: "pan", sx: l.x, sy: l.y, vp0: vp };
      if (e.button !== 0) setDragPan(true);
      return;
    }
    if (e.button !== 0) return;

    if (tool === "pen") {
      g.current = { t: "pen", pts: [w.x, w.y] };
      setUi({ pen: [w.x, w.y] });
      return;
    }
    if (tool === "line" || tool === "arrow") {
      const over = itemAt(items, w);
      g.current = { t: "line", from: over ? { item: over.id, side: nearestSide(over, w) } : { x: w.x, y: w.y }, fromPt: w, arrow: tool === "arrow" };
      return;
    }
    if (tool !== "select") {
      g.current = { t: "create", kind: tool, start: w };
      return;
    }

    const handle = target.closest<HTMLElement>("[data-handle]");
    if (handle && state.sel.length === 1) {
      const orig = byId.get(state.sel[0]);
      if (orig && !orig.locked) g.current = { t: "resize", id: orig.id, dir: handle.dataset.handle as Dir, orig, start: w, others: nearby(new Set([orig.id])), began: false };
      return;
    }
    const anchor = target.closest<HTMLElement>("[data-anchor]");
    if (anchor) {
      g.current = { t: "connect", from: anchor.dataset.for!, side: anchor.dataset.anchor as Side };
      return;
    }
    const bendEl = target.closest<HTMLElement>("[data-bend]");
    if (bendEl) {
      const ed = state.data.edges.find((x) => x.id === bendEl.dataset.bend);
      const geo = ed && geoms.get(ed.id);
      if (ed && geo?.axis) g.current = { t: "bend", edge: ed.id, start: w, orig: ed.bend ?? { x: 0, y: 0 }, axis: geo.axis, began: false };
      return;
    }
    const end = target.closest<HTMLElement>("[data-end]");
    if (end) {
      g.current = { t: "end", edge: end.dataset.edgeId!, which: end.dataset.end as "from" | "to", began: false };
      return;
    }
    const edgeEl = target.closest<HTMLElement>("[data-edge]");
    if (edgeEl && !itemEl) {
      const id = edgeEl.dataset.edge!;
      api.select(e.shiftKey ? (sel.has(id) ? state.sel.filter((x) => x !== id) : [...state.sel, id]) : sel.has(id) ? state.sel : [id]);
      // Dragging an edge moves its free ends.
      const ed = state.data.edges.find((x) => x.id === id);
      if (ed && (!isAttached(ed.from) || !isAttached(ed.to))) startMove(w, [], [id]);
      return;
    }
    if (itemEl) {
      const id = itemEl.dataset.item!;
      let next = state.sel;
      if (e.shiftKey) next = sel.has(id) ? state.sel.filter((x) => x !== id) : [...state.sel, id];
      else if (!sel.has(id)) next = [id];
      api.select(next);
      if (!e.shiftKey || !sel.has(id)) startMove(w, next.filter((x) => byId.has(x)), next.filter((x) => !byId.has(x)));
      return;
    }
    // Empty space: marquee.
    if (!e.shiftKey) api.select([]);
    g.current = { t: "marquee", start: w, base: e.shiftKey ? state.sel : [] };
  };

  const startMove = (w: Pt, itemIds: string[], edgeIds: string[]) => {
    const d = state.data;
    const movable = new Set(itemIds.filter((id) => !byId.get(id)?.locked));
    for (const id of frameContents(d, [...movable])) if (!byId.get(id)?.locked) movable.add(id);
    const orig = new Map([...movable].map((id) => [id, { x: byId.get(id)!.x, y: byId.get(id)!.y }]));
    const edgeOrig = new Map<string, { from?: Pt; to?: Pt }>();
    for (const ed of d.edges) {
      const freeFrom = !isAttached(ed.from) ? ed.from : undefined;
      const freeTo = !isAttached(ed.to) ? ed.to : undefined;
      if (!freeFrom && !freeTo) continue;
      // A selected edge moves both free ends; an edge between moving items keeps its free end in step.
      const linked = (isAttached(ed.from) && movable.has(ed.from.item)) || (isAttached(ed.to) && movable.has(ed.to.item));
      if (edgeIds.includes(ed.id) || (linked && sel.has(ed.id))) edgeOrig.set(ed.id, { from: freeFrom && { ...freeFrom }, to: freeTo && { ...freeTo } });
    }
    const boxes = [...movable].map((id) => byId.get(id)!);
    const others = nearby(movable);
    const freePts = [...edgeOrig.values()].flatMap((o) => [o.from, o.to].filter(Boolean) as Pt[]).map((pt) => ({ x: pt.x, y: pt.y, w: 0, h: 0 }));
    const bbox = boundsOf([...boxes, ...freePts]) ?? { x: w.x, y: w.y, w: 0, h: 0 };
    if (!movable.size && !edgeOrig.size) return;
    g.current = { t: "move", start: w, ids: [...movable], orig, edgeOrig, bbox, others, began: false };
  };

  /** Items in view, other than `skip`, that moving or resized boxes line up with. */
  const nearby = (skip: Set<string>): Box[] => {
    const view = { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, w: (stage.current?.clientWidth ?? 1000) / vp.zoom, h: (stage.current?.clientHeight ?? 800) / vp.zoom };
    return state.data.items.filter((i) => !skip.has(i.id) && i.kind !== "draw" && intersects(i, view)).slice(0, 400);
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest("[data-ui], .cv-edit")) return;
    const itemEl = target.closest<HTMLElement>("[data-item]");
    const edgeEl = target.closest<HTMLElement>("[data-edge]");
    if (itemEl) {
      const it = byId.get(itemEl.dataset.item!);
      if (it && !it.locked && KINDS[it.kind].textField) {
        api.select([it.id]);
        setEditing(it.id);
      } else if (it?.kind === "mermaid") {
        api.select([it.id]);
        setEditing(it.id);
      }
      return;
    }
    if (edgeEl) {
      api.select([edgeEl.dataset.edge!]);
      setEditing(edgeEl.dataset.edge!);
      return;
    }
    if (tool === "select") {
      // Double-click on empty space starts a text box there.
      const w = world(e);
      const id = newId();
      const item = { ...withDefaults("text", defaultItem("text", w), p.defaults), id, z: maxZ(state.data) + 1 } as Item;
      api.change((d) => addContent(d, [item]));
      api.select([id]);
      setEditing(id);
    }
  };

  /* ------------------------------------------------------------- render */
  const onText = useCallback((id: string, text: string) => {
    const P = live.current;
    const it = P.state.data.items.find((i) => i.id === id);
    if (!it) return;
    const field = KINDS[it.kind].textField ?? "text";
    P.api.change((d) => updateItems(d, [id], (i) => ({ ...i, [field]: text }) as Item), false);
  }, []);
  const onDone = useCallback(() => live.current.setEditing(null), []);
  const onMeasure = useCallback((id: string, h: number) => {
    live.current.api.change((d) => updateItems(d, [id], (i) => (Math.abs(i.h - h) > 1 ? { ...i, h } : i)), false);
  }, []);

  const single = state.sel.length === 1 ? byId.get(state.sel[0]) : undefined;
  // Connection dots show on the selected item only (and on the item a line is being dropped on).
  const anchorFor = tool === "select" && !g.current ? single : undefined;
  const showAnchors = anchorFor && anchorFor.kind !== "frame" && anchorFor.kind !== "draw" && !editing;
  const hintFor = ui.target ? byId.get(ui.target) : undefined;
  const step = gridStep(vp.zoom);
  const visibleView = { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, w: (stage.current?.clientWidth ?? 2000) / vp.zoom, h: (stage.current?.clientHeight ?? 2000) / vp.zoom };

  return (
    <div
      ref={stage}
      data-own-swipe=""
      data-own-pinch=""
      className={`cv-stage cv-tool-${tool}${spaceDown ? " is-panning" : ""}${dragPan ? " is-dragpan" : ""} cv-bg-${p.background}`}
      style={{ backgroundSize: `${step}px ${step}px`, backgroundPosition: `${vp.x}px ${vp.y}px` }}
      onPointerDown={onPointerDown}
      // Linux pastes the primary selection on middle click; the middle button only pans here.
      onAuxClick={(e) => e.preventDefault()}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => !(e.target as HTMLElement).closest(".cv-edit, [data-ui]") && e.preventDefault()}
      onDragOver={(e) => {
        e.preventDefault();
        // Content from another tab or app is copied in, never moved.
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        e.preventDefault();
        p.onDropData(e.dataTransfer, world(e));
      }}
    >
      <div ref={worldRef} className="cv-world" style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`, ["--z" as string]: vp.zoom }}>
        {sorted.map((it) => (
          <ItemShell key={it.id} item={it} selected={sel.has(it.id)} editing={editing === it.id && it.kind !== "mermaid"} target={ui.target === it.id} onText={onText} onDone={onDone} onMeasure={onMeasure} />
        ))}

        <svg className="cv-edges" width="1" height="1" overflow="visible">
          {state.data.edges.map((ed) => {
            const geo = geoms.get(ed.id);
            return geo ? <EdgeView key={ed.id} edge={ed} geo={geo} selected={sel.has(ed.id)} /> : null;
          })}
          {ui.draftEdge && <DraftEdge {...ui.draftEdge} items={byId} fixed={p.fixedSides} />}
          {ui.pen && <PenDraft pts={ui.pen} defaults={p.defaults} />}
        </svg>

        {state.data.edges.map((ed) => {
          const geo = geoms.get(ed.id);
          if (!geo || (!ed.label && editing !== ed.id)) return null;
          return (
            <div key={ed.id} className={`cv-elabel${sel.has(ed.id) ? " is-sel" : ""}`} data-edge={ed.id} style={{ left: geo.mid.x, top: geo.mid.y, ...labelCss(ed) }}>
              {editing === ed.id ? <EdgeLabelEdit edge={ed} api={api} onDone={onDone} /> : ed.label}
            </div>
          );
        })}

        {/* selection overlay */}
        {state.sel.map((id) => {
          const it = byId.get(id);
          return it ? <div key={id} className={`cv-selbox${it.locked ? " is-locked" : ""}`} style={{ left: it.x, top: it.y, width: it.w, height: it.h }} /> : null;
        })}
        {single && !single.locked && !editing && (
          <>
            {(KINDS[single.kind].autoHeight ? TEXT_HANDLES : HANDLES).map((dir) => (
              <div key={dir} className={`cv-handle cv-handle--${dir}`} data-handle={dir} style={handlePos(single, dir)} />
            ))}
          </>
        )}
        {showAnchors &&
          (["top", "right", "bottom", "left"] as const).map((s) => {
            const pt = sidePoint(anchorFor, s);
            const off = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }[s];
            return <div key={s} className="cv-anchor" data-anchor={s} data-for={anchorFor.id} style={{ left: pt.x, top: pt.y, ["--ox" as string]: off[0], ["--oy" as string]: off[1] }} title="Drag to connect" />;
          })}
        {p.fixedSides &&
          hintFor &&
          hintFor.kind !== "frame" &&
          (["top", "right", "bottom", "left"] as const).map((s) => {
            const pt = sidePoint(hintFor, s);
            return <div key={`h${s}`} className={`cv-anchor cv-anchor--hint${ui.targetSide === s ? " is-on" : ""}`} style={{ left: pt.x, top: pt.y, ["--ox" as string]: 0, ["--oy" as string]: 0 }} />;
          })}
        {state.data.edges
          .filter((ed) => sel.has(ed.id) && state.sel.length === 1)
          .map((ed) => {
            const geo = geoms.get(ed.id);
            if (!geo) return null;
            const ends = (["from", "to"] as const).map((which) => {
              const pt = which === "from" ? geo.a : geo.b;
              return <div key={which} className="cv-end" data-end={which} data-edge-id={ed.id} style={{ left: pt.x, top: pt.y }} />;
            });
            if (!geo.handle || ed.route === "straight") return ends;
            return [
              ...ends,
              <div
                key="bend"
                className={`cv-bend cv-bend--${geo.axis}`}
                data-bend={ed.id}
                title="Drag to bend. Double-click to reset."
                style={{ left: geo.handle.x, top: geo.handle.y }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (ed.bend) api.change((d) => updateEdges(d, [ed.id], ({ bend: _, ...rest }) => rest as Edge));
                }}
              />,
            ];
          })}
        {ui.marquee && <div className="cv-marquee" style={{ left: ui.marquee.x, top: ui.marquee.y, width: ui.marquee.w, height: ui.marquee.h }} />}
        {ui.draftBox && <div className="cv-marquee cv-marquee--draft" style={{ left: ui.draftBox.x, top: ui.draftBox.y, width: ui.draftBox.w, height: ui.draftBox.h }} />}
        {ui.guides?.x !== undefined && <div className="cv-guide cv-guide--v" style={{ left: ui.guides.x, top: visibleView.y, height: visibleView.h }} />}
        {ui.guides?.y !== undefined && <div className="cv-guide cv-guide--h" style={{ top: ui.guides.y, left: visibleView.x, width: visibleView.w }} />}
      </div>
    </div>
  );
}

/** Background dot/grid spacing on screen: a multiple of 24 world units, never denser than 12px. */
function gridStep(zoom: number) {
  let s = 24 * zoom;
  while (s < 12) s *= 4;
  return s;
}

function handlePos(b: Box, dir: Dir): React.CSSProperties {
  const x = dir.includes("w") ? b.x : dir.includes("e") ? b.x + b.w : b.x + b.w / 2;
  const y = dir.includes("n") ? b.y : dir.includes("s") ? b.y + b.h : b.y + b.h / 2;
  return { left: x, top: y };
}

/* ------------------------------------------------------------------ items */

const ItemShell = memo(function ItemShell({ item, selected, editing, target, onText, onDone, onMeasure }: { item: Item; selected: boolean; editing: boolean; target: boolean; onText: (id: string, t: string) => void; onDone: () => void; onMeasure: (id: string, h: number) => void }) {
  const def = KINDS[item.kind];
  const View = def.View;
  return (
    <div
      data-item={item.id}
      className={`cv-item cv-k-${item.kind}${selected ? " is-sel" : ""}${editing ? " is-editing" : ""}${target ? " is-target" : ""}${item.locked ? " is-locked" : ""}`}
      style={{ left: item.x, top: item.y, width: item.w, height: def.autoHeight ? undefined : item.h }}
    >
      <View item={item} selected={selected} editing={editing} onText={onText} onDoneEditing={onDone} onMeasure={onMeasure} />
    </div>
  );
});

/* ------------------------------------------------------------------ edges */

const EdgeView = memo(function EdgeView({ edge, geo, selected }: { edge: Edge; geo: EdgeGeom; selected: boolean }) {
  const color = css(edge.color);
  return (
    <g className={`cv-edge${selected ? " is-sel" : ""}`} data-edge={edge.id}>
      <path className="cv-edge__hit" d={geo.d} />
      {selected && <path className="cv-edge__halo" d={geo.d} strokeWidth={edge.width + 6} />}
      <path className="cv-edge__line" d={geo.d} fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ stroke: color }} strokeWidth={edge.width} strokeDasharray={edge.dash ? `${edge.width * 4} ${edge.width * 3}` : undefined} />
      {edge.endArrow && <path d={arrowHead(geo.b, geo.inB, edge.width)} style={{ fill: color }} />}
      {edge.startArrow && <path d={arrowHead(geo.a, geo.inA, edge.width)} style={{ fill: color }} />}
    </g>
  );
});

function DraftEdge({ from, to, arrow, items, fixed }: { from: End; to: End; arrow: boolean; items: Map<string, Item>; fixed: boolean }) {
  const geo = edgeGeom({ from, to, route: "straight" }, items, fixed);
  if (!geo) return null;
  return (
    <g className="cv-edge cv-edge--draft">
      <path className="cv-edge__line" d={geo.d} style={{ stroke: css("accent") }} strokeWidth={2} strokeDasharray="6 4" />
      {arrow && <path d={arrowHead(geo.b, geo.inB, 2)} style={{ fill: css("accent") }} />}
    </g>
  );
}

function EdgeLabelEdit({ edge, api, onDone }: { edge: Edge; api: EditorApi; onDone: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      className="cv-edit cv-elabel__input"
      defaultValue={edge.label}
      placeholder="Label"
      size={Math.max(4, edge.label.length + 1)}
      onChange={(e) => api.change((d) => updateEdges(d, [edge.id], (x) => ({ ...x, label: e.target.value.slice(0, 500) })), false)}
      onBlur={onDone}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" || e.key === "Escape") ref.current?.blur();
      }}
    />
  );
}

/** A line label's look: whole-label text style and an optional highlight. */
function labelCss(ed: Edge): React.CSSProperties {
  const c = textCss(ed, ed.size ?? 13);
  const hl = ed.highlight && ed.highlight !== "none" ? ed.highlight : undefined;
  return { ...c, color: c.color ?? (hl ? onColor(hl) : undefined), lineHeight: 1.4, background: hl ? css(hl) : undefined };
}

/** The stroke being drawn, in the style it will be saved with. */
function PenDraft({ pts, defaults }: { pts: number[]; defaults?: StyleDefaults }) {
  const st = withDefaults("draw", { color: "ink" as Color, width: 3 }, defaults);
  return <path className="cv-pen-draft" d={smoothPath(pts)} style={{ stroke: css(st.color) }} strokeWidth={st.width} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
}
