import { useState } from "react";
import { Icon, type IconName } from "@cortex/ui";
import { COLORS, SHAPES, type Color, type Edge, type Fill, type Item, type ShapeKind } from "../../shared/types";
import { css, shapePath, type Viewport } from "./geometry";
import type { Tool } from "./Stage";

/* The floating tool bar, the style panel for the selection, and the zoom controls. */

const TOOLS: { tool: Tool; icon: IconName; label: string; key: string }[] = [
  { tool: "select", icon: "cursor", label: "Select", key: "V" },
  { tool: "hand", icon: "hand", label: "Pan", key: "H" },
  { tool: "note", icon: "sticky", label: "Sticky note", key: "N" },
  { tool: "text", icon: "type", label: "Text", key: "T" },
  { tool: "shape", icon: "square", label: "Shape", key: "R" },
  { tool: "line", icon: "line", label: "Line", key: "L" },
  { tool: "arrow", icon: "arrow", label: "Arrow", key: "A" },
  { tool: "pen", icon: "pen", label: "Pen", key: "P" },
  { tool: "frame", icon: "frame", label: "Frame", key: "F" },
  { tool: "mermaid", icon: "code", label: "Mermaid diagram", key: "M" },
];

const SHAPE_LABEL: Record<ShapeKind, string> = { rect: "Rectangle", rounded: "Rounded", ellipse: "Ellipse", diamond: "Diamond", triangle: "Triangle", hexagon: "Hexagon", cylinder: "Cylinder", parallelogram: "Parallelogram" };

function ShapeIcon({ shape, size = 18 }: { shape: ShapeKind; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="-2 -2 28 24" aria-hidden>
      <path d={shapePath(shape, 24, 20)} fill="none" stroke="currentColor" strokeWidth={1.6} />
    </svg>
  );
}

export function Toolbar({ tool, setTool, shapeKind, setShapeKind, onImage, onEmbed }: { tool: Tool; setTool: (t: Tool) => void; shapeKind: ShapeKind; setShapeKind: (s: ShapeKind) => void; onImage: () => void; onEmbed: () => void }) {
  return (
    <div className="cv-toolbar" data-ui role="toolbar" aria-label="Tools" onPointerDown={(e) => e.stopPropagation()}>
      {TOOLS.map((t) => (
        <button key={t.tool} type="button" className={`cv-tool${tool === t.tool ? " is-on" : ""}`} aria-pressed={tool === t.tool} title={`${t.label} (${t.key})`} aria-label={t.label} onClick={() => setTool(t.tool)}>
          {t.tool === "shape" ? <ShapeIcon shape={shapeKind} /> : <Icon name={t.icon} size={18} />}
        </button>
      ))}
      <span className="cv-toolbar__sep" />
      <button type="button" className="cv-tool" title="Image (upload)" aria-label="Add an image" onClick={onImage}>
        <Icon name="image" size={18} />
      </button>
      <button type="button" className="cv-tool" title="Link or video" aria-label="Add a link or video" onClick={onEmbed}>
        <Icon name="link" size={18} />
      </button>
      {tool === "shape" && (
        <div className="cv-flyout" role="group" aria-label="Shape">
          {SHAPES.map((s) => (
            <button key={s} type="button" className={`cv-tool${shapeKind === s ? " is-on" : ""}`} title={SHAPE_LABEL[s]} aria-label={SHAPE_LABEL[s]} aria-pressed={shapeKind === s} onClick={() => setShapeKind(s)}>
              <ShapeIcon shape={s} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ style panel */

function Swatches({ value, onChange, none, label }: { value: Fill; onChange: (c: Fill) => void; none?: boolean; label: string }) {
  return (
    <div className="cv-swatches" role="radiogroup" aria-label={label}>
      {none && (
        <button type="button" role="radio" aria-checked={value === "none"} className={`cv-swatch cv-swatch--none${value === "none" ? " is-on" : ""}`} title="None" aria-label="None" onClick={() => onChange("none")} />
      )}
      {COLORS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} className={`cv-swatch${value === c ? " is-on" : ""}`} style={{ background: css(c) }} title={c} aria-label={c} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

function Seg<T extends string | number>({ value, options, onChange, label }: { value: T | undefined; options: { v: T; label: React.ReactNode; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="cv-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={value === o.v} className={`cv-seg__btn${value === o.v ? " is-on" : ""}`} title={o.title} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const SIZES = [
  { v: 14, label: "S" },
  { v: 18, label: "M" },
  { v: 24, label: "L" },
  { v: 36, label: "XL" },
];

export interface StyleActions {
  items: (patch: Partial<Item> | ((i: Item) => Partial<Item>)) => void;
  edges: (patch: Partial<Edge>) => void;
  front: () => void;
  back: () => void;
  lock: (on: boolean) => void;
  duplicate: () => void;
  remove: () => void;
  editDiagram: () => void;
}

const first = <T,>(arr: T[]) => arr[0];

export function StylePanel({ items, edges, act }: { items: Item[]; edges: Edge[]; act: StyleActions }) {
  const [open, setOpen] = useState(true);
  if (!items.length && !edges.length) return null;
  const kinds = new Set(items.map((i) => i.kind));
  const colored = items.filter((i): i is Extract<Item, { color: Color }> => "color" in i);
  const shapes = items.filter((i): i is Extract<Item, { kind: "shape" }> => i.kind === "shape");
  const sized = items.filter((i): i is Extract<Item, { size: number }> => "size" in i);
  const texts = items.filter((i): i is Extract<Item, { kind: "text" }> => i.kind === "text");
  const images = items.filter((i): i is Extract<Item, { kind: "image" }> => i.kind === "image");
  const draws = items.filter((i): i is Extract<Item, { kind: "draw" }> => i.kind === "draw");
  const locked = items.length > 0 && items.every((i) => i.locked);
  const e0 = first(edges);
  const count = items.length + edges.length;

  return (
    <div className={`cv-style${open ? "" : " is-closed"}`} data-ui onPointerDown={(e) => e.stopPropagation()}>
      <header className="cv-style__head">
        <span className="cx-label">{count === 1 ? (items[0] ? labelOf(items[0]) : "Line") : `${count} selected`}</span>
        <button type="button" className="cv-iconbtn" aria-label={open ? "Hide style" : "Show style"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon name={open ? "chevron-down" : "chevron-left"} size={14} />
        </button>
      </header>
      {open && (
        <div className="cv-style__body">
          {shapes.length > 0 && (
            <>
              <div className="cv-row">
                <span className="cv-row__label">Shape</span>
                <div className="cv-seg cv-seg--wrap" role="radiogroup" aria-label="Shape">
                  {SHAPES.map((s) => (
                    <button key={s} type="button" role="radio" aria-checked={shapes[0].shape === s} className={`cv-seg__btn${shapes[0].shape === s ? " is-on" : ""}`} title={SHAPE_LABEL[s]} onClick={() => act.items((i) => (i.kind === "shape" ? { shape: s } : {}))}>
                      <ShapeIcon shape={s} size={16} />
                    </button>
                  ))}
                </div>
              </div>
              <div className="cv-row">
                <span className="cv-row__label">Fill</span>
                <Swatches label="Fill" none value={shapes[0].fill} onChange={(c) => act.items((i) => (i.kind === "shape" ? { fill: c } : {}))} />
              </div>
              <div className="cv-row">
                <span className="cv-row__label">Border</span>
                <Swatches label="Border" none value={shapes[0].stroke} onChange={(c) => act.items((i) => (i.kind === "shape" ? { stroke: c } : {}))} />
              </div>
              <div className="cv-row">
                <span className="cv-row__label">Line</span>
                <Seg label="Border style" value={shapes[0].dash ? "dash" : "solid"} options={[{ v: "solid", label: "Solid" }, { v: "dash", label: "Dashed" }]} onChange={(v) => act.items((i) => (i.kind === "shape" ? { dash: v === "dash" } : {}))} />
              </div>
            </>
          )}
          {colored.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">{kinds.has("text") && kinds.size === 1 ? "Text" : "Colour"}</span>
              <Swatches label="Colour" value={colored[0].color} onChange={(c) => c !== "none" && act.items((i) => ("color" in i ? { color: c } : {}))} />
            </div>
          )}
          {sized.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">Size</span>
              <Seg label="Text size" value={sized[0].size} options={SIZES} onChange={(v) => act.items((i) => ("size" in i ? { size: v } : {}))} />
            </div>
          )}
          {texts.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">Align</span>
              <Seg label="Align" value={texts[0].align} options={[{ v: "left", label: "Left" }, { v: "center", label: "Centre" }, { v: "right", label: "Right" }]} onChange={(v) => act.items((i) => (i.kind === "text" ? { align: v } : {}))} />
            </div>
          )}
          {draws.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">Stroke</span>
              <Seg label="Pen width" value={draws[0].width} options={[{ v: 2, label: "Thin" }, { v: 3, label: "Medium" }, { v: 6, label: "Thick" }]} onChange={(v) => act.items((i) => (i.kind === "draw" ? { width: v } : {}))} />
            </div>
          )}
          {images.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">Fit</span>
              <Seg label="Image fit" value={images[0].fit} options={[{ v: "cover", label: "Fill" }, { v: "contain", label: "Whole image" }]} onChange={(v) => act.items((i) => (i.kind === "image" ? { fit: v } : {}))} />
            </div>
          )}
          {e0 && (
            <>
              <div className="cv-row">
                <span className="cv-row__label">Colour</span>
                <Swatches label="Line colour" value={e0.color} onChange={(c) => c !== "none" && act.edges({ color: c })} />
              </div>
              <div className="cv-row">
                <span className="cv-row__label">Route</span>
                <Seg label="Route" value={e0.route} options={[{ v: "straight", label: "Straight" }, { v: "curve", label: "Curved" }, { v: "elbow", label: "Elbow" }]} onChange={(v) => act.edges({ route: v })} />
              </div>
              <div className="cv-row">
                <span className="cv-row__label">Ends</span>
                <Seg
                  label="Arrowheads"
                  value={e0.startArrow ? (e0.endArrow ? "both" : "start") : e0.endArrow ? "end" : "none"}
                  options={[{ v: "none", label: "—" }, { v: "end", label: "→" }, { v: "start", label: "←" }, { v: "both", label: "↔" }]}
                  onChange={(v) => act.edges({ startArrow: v === "start" || v === "both", endArrow: v === "end" || v === "both" })}
                />
              </div>
              <div className="cv-row">
                <span className="cv-row__label">Line</span>
                <Seg label="Line style" value={e0.dash ? "dash" : "solid"} options={[{ v: "solid", label: "Solid" }, { v: "dash", label: "Dashed" }]} onChange={(v) => act.edges({ dash: v === "dash" })} />
                <Seg label="Line width" value={e0.width} options={[{ v: 1.5, label: "1" }, { v: 2, label: "2" }, { v: 4, label: "4" }]} onChange={(v) => act.edges({ width: v })} />
              </div>
            </>
          )}
          {kinds.has("mermaid") && items.length === 1 && (
            <button type="button" className="cv-action" onClick={act.editDiagram}>
              <Icon name="code" size={14} /> Edit diagram
            </button>
          )}
          <div className="cv-actions">
            {items.length > 0 && (
              <>
                <button type="button" className="cv-iconbtn" title="Bring to front" aria-label="Bring to front" onClick={act.front}>
                  <Icon name="arrow-up" size={14} />
                </button>
                <button type="button" className="cv-iconbtn" title="Send to back" aria-label="Send to back" onClick={act.back}>
                  <Icon name="arrow-down" size={14} />
                </button>
                <button type="button" className={`cv-iconbtn${locked ? " is-on" : ""}`} title={locked ? "Unlock" : "Lock"} aria-label={locked ? "Unlock" : "Lock"} aria-pressed={locked} onClick={() => act.lock(!locked)}>
                  <Icon name="lock" size={14} />
                </button>
                <button type="button" className="cv-iconbtn" title="Duplicate (Ctrl+D)" aria-label="Duplicate" onClick={act.duplicate}>
                  <Icon name="copy" size={14} />
                </button>
              </>
            )}
            <button type="button" className="cv-iconbtn cv-iconbtn--danger" title="Delete" aria-label="Delete" onClick={act.remove}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const labelOf = (i: Item) => (i.kind === "shape" ? SHAPE_LABEL[i.shape] : i.kind === "mermaid" ? "Diagram" : i.kind === "draw" ? "Drawing" : i.kind[0].toUpperCase() + i.kind.slice(1));

/* ------------------------------------------------------------ zoom + undo */

export function ZoomBar({ vp, zoomBy, setZoom, fit, undo, redo, canUndo, canRedo }: { vp: Viewport; zoomBy: (f: number) => void; setZoom: (z: number) => void; fit: () => void; undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean }) {
  return (
    <div className="cv-zoombar" data-ui onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" className="cv-iconbtn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!canUndo} onClick={undo}>
        <Icon name="undo" size={14} />
      </button>
      <button type="button" className="cv-iconbtn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!canRedo} onClick={redo}>
        <Icon name="redo" size={14} />
      </button>
      <span className="cv-toolbar__sep cv-toolbar__sep--v" />
      <button type="button" className="cv-iconbtn" title="Zoom out" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}>
        <Icon name="minus" size={14} />
      </button>
      <button type="button" className="cv-zoombar__pct" title="Reset to 100% (0)" onClick={() => setZoom(1)}>
        {Math.round(vp.zoom * 100)}%
      </button>
      <button type="button" className="cv-iconbtn" title="Zoom in" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>
        <Icon name="plus" size={14} />
      </button>
      <button type="button" className="cv-iconbtn" title="Fit to content (1)" aria-label="Fit to content" onClick={fit}>
        <Icon name="fit" size={14} />
      </button>
    </div>
  );
}
