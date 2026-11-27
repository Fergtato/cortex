import { useEffect, useRef, useState } from "react";
import { storedSrc } from "@cortex/core";
import { Icon, type IconName } from "@cortex/ui";
import { COLORS, FONTS, HEX_RE, SHAPES, STANDARD_COLORS, type Align, type Color, type Edge, type Fill, type Font, type Item, type ShapeKind, type TextStyle, type ThemeColor } from "../../shared/types";
import { css, FONT_LABEL, shapePath, type Viewport } from "./geometry";
import type { Tool } from "./Stage";
import { DEFAULT_LABEL, type DefaultKind } from "./defaults";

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

export function Toolbar({ tool, setTool, shapeKind, setShapeKind, onImage, onEmbed, onIcon, iconOpen }: { tool: Tool; setTool: (t: Tool) => void; shapeKind: ShapeKind; setShapeKind: (s: ShapeKind) => void; onImage: () => void; onEmbed: () => void; onIcon: () => void; iconOpen: boolean }) {
  return (
    <div className="cv-toolbar" data-ui role="toolbar" aria-label="Tools" onPointerDown={(e) => e.stopPropagation()}>
      {TOOLS.map((t) => (
        <button key={t.tool} type="button" className={`cv-tool${tool === t.tool ? " is-on" : ""}`} aria-pressed={tool === t.tool} title={`${t.label} (${t.key})`} aria-label={t.label} onClick={() => setTool(t.tool)}>
          {t.tool === "shape" ? <ShapeIcon shape={shapeKind} /> : <Icon name={t.icon} size={18} />}
        </button>
      ))}
      <span className="cv-toolbar__sep" />
      <button type="button" className={`cv-tool${iconOpen ? " is-on" : ""}`} title="Icon (I)" aria-label="Add an icon" aria-expanded={iconOpen} onClick={onIcon}>
        <Icon name="star" size={18} />
      </button>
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

function Swatches({ value, onChange, none, label, noneLabel = "None" }: { value: Fill; onChange: (c: Fill) => void; none?: boolean; label: string; noneLabel?: string }) {
  const [more, setMore] = useState(false);
  const fixed = value !== "none" && value.startsWith("#");
  const swatch = (c: Color, name: string) => (
    <button key={c} type="button" role="radio" aria-checked={value === c} className={`cv-swatch${value === c ? " is-on" : ""}`} style={{ background: css(c) }} title={name} aria-label={name} onClick={() => onChange(c)} />
  );
  return (
    <div className="cv-swatches" role="radiogroup" aria-label={label}>
      {none && (
        <button type="button" role="radio" aria-checked={value === "none"} className={`cv-swatch cv-swatch--none${value === "none" ? " is-on" : ""}`} title={noneLabel} aria-label={noneLabel} onClick={() => onChange("none")} />
      )}
      {COLORS.map((c) => swatch(c, THEME_NAME[c]))}
      <button
        type="button"
        className={`cv-swatch cv-swatch--more${fixed ? " is-on" : ""}`}
        style={fixed ? { background: css(value) } : undefined}
        title={fixed ? `${colorName(value)} · more colours` : "More colours"}
        aria-label="More colours"
        aria-expanded={more}
        onClick={() => setMore((m) => !m)}
      >
        {!fixed && <Icon name="plus" size={12} />}
      </button>
      {more && <ColorPopover value={value} onChange={onChange} onClose={() => setMore(false)} swatch={swatch} label={label} />}
    </div>
  );
}

const THEME_NAME: Record<ThemeColor, string> = { ink: "Ink", muted: "Muted", accent: "Accent", positive: "Positive", negative: "Negative", info: "Info", blue: "Blue", sand: "Sand" };
const colorName = (c: Color) => (c.startsWith("#") ? (STANDARD_COLORS.find((s) => s.hex.toLowerCase() === c.toLowerCase())?.name ?? c.toUpperCase()) : THEME_NAME[c as ThemeColor]);

/** The three palettes: theme colours (follow the theme), a fixed standard set, and any custom colour. */
function ColorPopover({ value, onChange, onClose, swatch, label }: { value: Fill; onChange: (c: Fill) => void; onClose: () => void; swatch: (c: Color, name: string) => React.ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const current = value !== "none" && value.startsWith("#") ? value : "#3e63dd";
  const [hex, setHex] = useState<string>(current);
  useEffect(() => setHex(current), [current]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), onClose());
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [onClose]);
  // The native picker reports every drag step; apply only the final pick so undo gets one step.
  useEffect(() => {
    const el = picker.current;
    if (!el) return;
    const done = () => onChange(el.value.toLowerCase() as Color);
    el.addEventListener("change", done);
    return () => el.removeEventListener("change", done);
  }, [onChange]);
  const applyHex = () => {
    const v = (hex.startsWith("#") ? hex : `#${hex}`).toLowerCase();
    if (HEX_RE.test(v)) onChange(v as Color);
    else setHex(current);
  };
  return (
    <div ref={ref} className="cv-colors" role="dialog" aria-label={`${label}: more colours`}>
      <span className="cx-label">Theme</span>
      <div className="cv-colors__grid">{COLORS.map((c) => swatch(c, THEME_NAME[c]))}</div>
      <span className="cx-label">Standard</span>
      <div className="cv-colors__grid">{STANDARD_COLORS.map((c) => swatch(c.hex, c.name))}</div>
      <span className="cx-label">Custom</span>
      <div className="cv-colors__custom">
        <input ref={picker} type="color" className="cv-colors__picker" aria-label="Pick a custom colour" defaultValue={current} key={current} onInput={(e) => setHex(e.currentTarget.value)} />
        <input
          className="cv-colors__hex"
          aria-label="Hex colour"
          spellCheck={false}
          maxLength={7}
          value={hex}
          onChange={(e) => setHex(e.target.value.trim())}
          onBlur={applyHex}
          onKeyDown={(e) => e.key === "Enter" && applyHex()}
        />
      </div>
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

/** Whole-item text styling: font, size, bold/italic/underline/strike, alignment, colour and highlight. */
type Texty = Extract<Item, { kind: "note" | "text" | "shape" }>;
const isTexty = (i: Item): i is Texty => i.kind === "note" || i.kind === "text" || i.kind === "shape";

function TextSection({ items, edges, act }: { items: Texty[]; edges: Edge[]; act: StyleActions }) {
  const t0: (TextStyle & { size?: number; kind?: string; color?: Color }) | undefined = items[0] ?? edges[0];
  if (!t0) return null;
  const set = (patch: Partial<TextStyle> & { size?: number }, forText?: Partial<Item>) => {
    if (items.length) act.items((i) => (isTexty(i) ? (i.kind === "text" && forText ? forText : patch) : {}));
    if (edges.length) act.edges(patch as Partial<Edge>);
  };
  const size = t0.size ?? 13;
  const ink: Fill = t0.kind === "text" ? (t0.color ?? "ink") : (t0.ink ?? "none");
  const canAlign = items.length > 0;
  const canHighlight = items.some((i) => i.kind === "text") || edges.length > 0;
  const toggles: { k: "bold" | "italic" | "underline" | "strike"; label: string; title: string }[] = [
    { k: "bold", label: "B", title: "Bold" },
    { k: "italic", label: "I", title: "Italic" },
    { k: "underline", label: "U", title: "Underline" },
    { k: "strike", label: "S", title: "Strikethrough" },
  ];
  return (
    <>
      <div className="cv-row">
        <span className="cv-row__label">Font</span>
        <select className="cv-select cv-select--grow" aria-label="Font" value={t0.font ?? "sans"} onChange={(e) => set({ font: e.target.value === "sans" ? undefined : (e.target.value as Font) })}>
          {FONTS.map((f) => (
            <option key={f} value={f}>
              {FONT_LABEL[f]}
            </option>
          ))}
        </select>
      </div>
      <div className="cv-row">
        <span className="cv-row__label">Size</span>
        <Seg label="Text size" value={size} options={SIZES} onChange={(v) => set({ size: v })} />
        <input
          className="cv-num"
          type="number"
          min={8}
          max={400}
          aria-label="Text size in pixels"
          value={size}
          onChange={(e) => {
            const v = Math.round(Number(e.target.value));
            if (v >= 8 && v <= 400) set({ size: v });
          }}
        />
      </div>
      <div className="cv-row">
        <span className="cv-row__label">Style</span>
        <div className="cv-seg" role="group" aria-label="Text style">
          {toggles.map((x) => (
            <button key={x.k} type="button" aria-pressed={!!t0[x.k]} title={x.title} aria-label={x.title} className={`cv-seg__btn cv-fmt cv-fmt--${x.k}${t0[x.k] ? " is-on" : ""}`} onClick={() => set({ [x.k]: t0[x.k] ? undefined : true })}>
              {x.label}
            </button>
          ))}
        </div>
      </div>
      {canAlign && (
        <div className="cv-row">
          <span className="cv-row__label">Align</span>
          <Seg<Align>
            label="Align"
            value={t0.align ?? (t0.kind === "shape" ? "center" : "left")}
            options={[{ v: "left", label: "Left" }, { v: "center", label: "Centre" }, { v: "right", label: "Right" }]}
            onChange={(v) => set({ align: v }, { align: v } as Partial<Item>)}
          />
        </div>
      )}
      <div className="cv-row">
        <span className="cv-row__label">Text</span>
        <Swatches
          label="Text colour"
          none={t0.kind !== "text"}
          noneLabel="Default"
          value={ink}
          onChange={(c) => set({ ink: c === "none" ? undefined : c }, c === "none" ? {} : ({ color: c } as Partial<Item>))}
        />
      </div>
      {canHighlight && (
        <div className="cv-row">
          <span className="cv-row__label">Highlight</span>
          <Swatches label="Highlight" none value={t0.highlight ?? "none"} onChange={(c) => set({ highlight: c === "none" ? undefined : c })} />
        </div>
      )}
    </>
  );
}

export interface StyleActions {
  /** Saving the selection's style as the default for its kind; null when the selection mixes kinds. */
  defaults: { kind: DefaultKind; isSet: boolean; set: () => void; reset: () => void } | null;
  items: (patch: Partial<Item> | ((i: Item) => Partial<Item>)) => void;
  edges: (patch: Partial<Edge>) => void;
  front: () => void;
  back: () => void;
  lock: (on: boolean) => void;
  duplicate: () => void;
  remove: () => void;
  editDiagram: () => void;
  convertDiagram: () => void;
  changeIcon: () => void;
}

const first = <T,>(arr: T[]) => arr[0];

export function StylePanel({ items, edges, act }: { items: Item[]; edges: Edge[]; act: StyleActions }) {
  const [open, setOpen] = useState(true);
  if (!items.length && !edges.length) return null;
  const kinds = new Set(items.map((i) => i.kind));
  const colored = items.filter((i): i is Extract<Item, { color: Color }> => "color" in i && i.kind !== "text");
  const shapes = items.filter((i): i is Extract<Item, { kind: "shape" }> => i.kind === "shape");
  const texty = items.filter(isTexty);
  const icons = items.filter((i): i is Extract<Item, { kind: "icon" }> => i.kind === "icon");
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
              <span className="cv-row__label">Colour</span>
              <Swatches label="Colour" value={colored[0].color} onChange={(c) => c !== "none" && act.items((i) => ("color" in i && i.kind !== "text" ? { color: c } : {}))} />
            </div>
          )}
          {icons.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">Thickness</span>
              <Seg label="Icon line thickness" value={icons[0].width} options={[{ v: 1, label: "Thin" }, { v: 1.75, label: "Medium" }, { v: 2.5, label: "Thick" }]} onChange={(v) => act.items((i) => (i.kind === "icon" ? { width: v } : {}))} />
            </div>
          )}
          {icons.length === 1 && items.length === 1 && (
            <button type="button" className="cv-action" onClick={act.changeIcon}>
              <Icon name="star" size={14} /> Change icon
            </button>
          )}
          {draws.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">Thickness</span>
              <Seg label="Pen width" value={draws[0].width} options={[{ v: 2, label: "Thin" }, { v: 3, label: "Medium" }, { v: 6, label: "Thick" }]} onChange={(v) => act.items((i) => (i.kind === "draw" ? { width: v } : {}))} />
            </div>
          )}
          {images.length > 0 && (
            <div className="cv-row">
              <span className="cv-row__label">Fit</span>
              <Seg label="Image fit" value={images[0].fit} options={[{ v: "cover", label: "Fill" }, { v: "contain", label: "Whole image" }]} onChange={(v) => act.items((i) => (i.kind === "image" ? { fit: v } : {}))} />
            </div>
          )}
          {images.length === 1 && images[0].fit === "cover" && (
            <div className="cv-row cv-row--stack">
              <span className="cv-row__label">Focus</span>
              <FocusPicker
                src={images[0].src}
                value={images[0].focus ?? { x: 50, y: 50 }}
                onChange={(focus) => act.items((i) => (i.kind === "image" ? { focus } : {}))}
              />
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
                <Seg label="Route" value={e0.route} options={[{ v: "straight", label: "Straight" }, { v: "curve", label: "Curved" }, { v: "elbow", label: "Elbow" }]} onChange={(v) => act.edges({ route: v, bend: undefined })} />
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
              </div>
              <div className="cv-row">
                <span className="cv-row__label">Thickness</span>
                <Seg label="Line thickness" value={e0.width} options={[{ v: 1.5, label: "Thin" }, { v: 2, label: "Medium" }, { v: 4, label: "Thick" }]} onChange={(v) => act.edges({ width: v })} />
              </div>
            </>
          )}
          {(texty.length > 0 || edges.length > 0) && (
            <>
              <span className="cv-style__sub cx-label">{edges.length && !texty.length ? "Label" : "Text"}</span>
              <TextSection items={texty} edges={edges} act={act} />
            </>
          )}
          {kinds.has("mermaid") && items.length === 1 && items[0].kind === "mermaid" && (
            <div className="cv-row">
              <button type="button" className="cv-action" onClick={act.editDiagram}>
                <Icon name="code" size={14} /> Edit diagram
              </button>
              {/^\s*(flowchart|graph)\b/.test(items[0].code) && (
                <button type="button" className="cv-action" onClick={act.convertDiagram}>
                  <Icon name="square" size={14} /> Turn into shapes
                </button>
              )}
            </div>
          )}
          {act.defaults && <DefaultsRow d={act.defaults} />}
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

/** Save the selection's look for new items of its kind, with a brief confirmation. */
function DefaultsRow({ d }: { d: NonNullable<StyleActions["defaults"]> }) {
  const [done, setDone] = useState<"" | "set" | "reset">("");
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(""), 1800);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <div className="cv-defaults">
      <button type="button" className="cv-action" title={`New ${DEFAULT_LABEL[d.kind]} on every board start with this style`} onClick={() => (d.set(), setDone("set"))}>
        <Icon name="check" size={14} /> {done === "set" ? "Saved as default" : "Set as default"}
      </button>
      {d.isSet && (
        <button type="button" className="cv-action cv-action--quiet" title={`Go back to the built-in style for new ${DEFAULT_LABEL[d.kind]}`} onClick={() => (d.reset(), setDone("reset"))}>
          Reset
        </button>
      )}
      {done === "reset" && <span className="cv-defaults__note">Built-in style restored</span>}
    </div>
  );
}

const labelOf = (i: Item) => (i.kind === "shape" ? SHAPE_LABEL[i.shape] : i.kind === "mermaid" ? "Diagram" : i.kind === "draw" ? "Drawing" : i.kind[0].toUpperCase() + i.kind.slice(1));

/* ------------------------------------------------------------ zoom + undo */

export function ZoomBar({ vp, zoomBy, setZoom, fit, undo, redo, canUndo, canRedo, map, toggleMap }: { vp: Viewport; zoomBy: (f: number) => void; setZoom: (z: number) => void; fit: () => void; undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; map: boolean; toggleMap: () => void }) {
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
      <button type="button" className={`cv-iconbtn${map ? " is-on" : ""}`} title="Minimap" aria-label="Minimap" aria-pressed={map} onClick={toggleMap}>
        <Icon name="map" size={14} />
      </button>
    </div>
  );
}

/**
 * Where a filled image is centred: drag the dot on the whole picture. Saves
 * once on release, so a drag is one undo step.
 */
function FocusPicker({ src, value, onChange }: { src: string; value: { x: number; y: number }; onChange: (v: { x: number; y: number }) => void }) {
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    const clamp = (n: number) => Math.round(Math.max(0, Math.min(100, n)));
    return { x: clamp(((e.clientX - r.left) / r.width) * 100), y: clamp(((e.clientY - r.top) / r.height) * 100) };
  };
  const v = live ?? value;
  const url = storedSrc(src);
  return (
    <div
      ref={ref}
      className="cv-focus"
      role="slider"
      aria-label="Image focus point"
      aria-valuetext={`${v.x}% across, ${v.y}% down`}
      tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setLive(at(e));
      }}
      onPointerMove={(e) => live && setLive(at(e))}
      onPointerUp={(e) => {
        const next = at(e);
        setLive(null);
        onChange(next);
      }}
      onKeyDown={(e) => {
        const d = e.shiftKey ? 10 : 2;
        const k: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
        if (!k[e.key]) return;
        e.preventDefault();
        e.stopPropagation();
        onChange({ x: Math.max(0, Math.min(100, value.x + k[e.key][0])), y: Math.max(0, Math.min(100, value.y + k[e.key][1])) });
      }}
    >
      {url && <img src={url} alt="" draggable={false} />}
      <span className="cv-focus__dot" style={{ left: `${v.x}%`, top: `${v.y}%` }} />
    </div>
  );
}
