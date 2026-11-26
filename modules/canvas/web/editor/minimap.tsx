import { memo, useRef } from "react";
import type { Item } from "../../shared/types";
import { boundsOf, css, type Viewport } from "./geometry";

/*
 * A small overview of the whole board with the current view outlined.
 * Click or drag on it to move the view there.
 */

const W = 200;
const H = 128;

export const Minimap = memo(function Minimap({ items, vp, size, setVp }: { items: Item[]; vp: Viewport; size: { w: number; h: number }; setVp: (fn: (v: Viewport) => Viewport) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const view = { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, w: size.w / vp.zoom, h: size.h / vp.zoom };
  const content = boundsOf(items);
  const all = boundsOf(content ? [content, view] : [view])!;
  const pad = Math.max(all.w, all.h) * 0.06;
  // Fit the bounds into the map, keeping its proportions.
  let vw = all.w + pad * 2, vh = all.h + pad * 2;
  if (vw / vh > W / H) vh = vw / (W / H);
  else vw = vh * (W / H);
  const vx = all.x + all.w / 2 - vw / 2, vy = all.y + all.h / 2 - vh / 2;
  const k = W / vw;

  const moveTo = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const wx = vx + ((e.clientX - r.left) / r.width) * vw;
    const wy = vy + ((e.clientY - r.top) / r.height) * vh;
    setVp((v) => ({ ...v, x: size.w / 2 - wx * v.zoom, y: size.h / 2 - wy * v.zoom }));
  };

  return (
    <div className="cv-minimap" data-ui onPointerDown={(e) => e.stopPropagation()}>
      <svg
        ref={ref}
        width={W}
        height={H}
        viewBox={`${vx} ${vy} ${vw} ${vh}`}
        role="img"
        aria-label="Board overview. Click to move the view."
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          moveTo(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && moveTo(e)}
      >
        {items.slice(0, 2000).map((i) =>
          i.kind === "frame" ? (
            <rect key={i.id} x={i.x} y={i.y} width={i.w} height={i.h} fill="none" style={{ stroke: css(i.color) }} strokeWidth={1 / k} strokeDasharray={`${3 / k} ${2 / k}`} opacity={0.7} />
          ) : (
            <rect key={i.id} x={i.x} y={i.y} width={Math.max(i.w, 2 / k)} height={Math.max(i.h, 2 / k)} style={{ fill: css(colorOf(i)) }} opacity={0.45} />
          ),
        )}
        <rect className="cv-minimap__view" x={view.x} y={view.y} width={view.w} height={view.h} strokeWidth={1.5 / k} />
      </svg>
    </div>
  );
});

const colorOf = (i: Item) => ("color" in i ? i.color : i.kind === "shape" ? (i.fill !== "none" ? i.fill : i.stroke !== "none" ? i.stroke : "muted") : "muted");
