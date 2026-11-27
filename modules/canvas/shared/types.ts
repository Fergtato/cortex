/*
 * Canvas types shared by server and web. A board is one JSON document:
 * items (positioned boxes of different kinds) and edges (lines and arrows,
 * attached to items or free). Colours are either theme tokens (they follow
 * the active theme) or fixed `#rrggbb` values: the standard palette and
 * custom picks, which look the same in every theme.
 */

export type ThemeColor = "ink" | "muted" | "accent" | "positive" | "negative" | "info" | "blue" | "sand";
export const COLORS: ThemeColor[] = ["ink", "muted", "accent", "positive", "negative", "info", "blue", "sand"];
export type Hex = `#${string}`;
export type Color = ThemeColor | Hex;
export type Fill = Color | "none";

/** A fixed palette that reads well on light and dark boards alike. */
export const STANDARD_COLORS: { hex: Hex; name: string }[] = [
  { hex: "#e5484d", name: "Red" },
  { hex: "#f76b15", name: "Orange" },
  { hex: "#ffc53d", name: "Yellow" },
  { hex: "#46a758", name: "Green" },
  { hex: "#12a594", name: "Teal" },
  { hex: "#0090ff", name: "Blue" },
  { hex: "#3e63dd", name: "Indigo" },
  { hex: "#8e4ec6", name: "Purple" },
  { hex: "#d6409f", name: "Pink" },
  { hex: "#a18072", name: "Brown" },
  { hex: "#8b8d98", name: "Grey" },
  { hex: "#1c2024", name: "Black" },
  { hex: "#ffffff", name: "White" },
];

export const HEX_RE = /^#[0-9a-f]{6}$/i;
export const isColor = (v: unknown): v is Color => typeof v === "string" && (HEX_RE.test(v) || (COLORS as string[]).includes(v));

export type ShapeKind = "rect" | "rounded" | "ellipse" | "diamond" | "triangle" | "hexagon" | "cylinder" | "parallelogram";
export const SHAPES: ShapeKind[] = ["rect", "rounded", "ellipse", "diamond", "triangle", "hexagon", "cylinder", "parallelogram"];

export type Align = "left" | "center" | "right";

export type Font = "sans" | "mono" | "display" | "serif" | "hand";
export const FONTS: Font[] = ["sans", "mono", "display", "serif", "hand"];

/** Whole-item text styling (notes, text, shapes and line labels). Unset means the default look. */
export interface TextStyle {
  font?: Font;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** Text colour (text items use `color` instead). */
  ink?: Color;
  /** A highlight behind the text (text items and line labels). */
  highlight?: Fill;
  align?: Align;
}

interface Base {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Stacking order; higher draws on top. Frames always sit under everything else. */
  z: number;
  locked?: boolean;
}

export interface NoteItem extends Base, TextStyle {
  kind: "note";
  text: string;
  color: Color;
  size: number;
}
export interface TextItem extends Base, Omit<TextStyle, "align"> {
  kind: "text";
  text: string;
  color: Color;
  size: number;
  align: Align;
}
export interface ShapeItem extends Base, TextStyle {
  kind: "shape";
  shape: ShapeKind;
  text: string;
  fill: Fill;
  stroke: Fill;
  dash: boolean;
  size: number;
}
export interface ImageItem extends Base {
  kind: "image";
  /** `cortex-file:<id>` or an https URL. */
  src: string;
  fit: "cover" | "contain";
  /** With "cover", the point of the picture kept in view (0–100 each axis; default centre). */
  focus?: { x: number; y: number };
}
export interface VideoItem extends Base {
  kind: "video";
  /** A YouTube or Vimeo page URL, or an uploaded `cortex-file:` video. */
  url: string;
}
export interface LinkItem extends Base {
  kind: "link";
  url: string;
  title: string;
  description: string;
  /** Preview picture saved on this server (`cortex-file:`), or "". */
  image: string;
}
export interface MermaidItem extends Base {
  kind: "mermaid";
  code: string;
}
export interface FrameItem extends Base {
  kind: "frame";
  title: string;
  color: Color;
}
export interface DrawItem extends Base {
  kind: "draw";
  /** Flat [x0, y0, x1, y1, …] in the box's own units (vw × vh), scaled to the box when drawn. */
  points: number[];
  vw: number;
  vh: number;
  color: Color;
  width: number;
}

export interface IconItem extends Base {
  kind: "icon";
  /** A key in the shared icon catalogue (lucide names). */
  name: string;
  color: Color;
  /** Line weight in the icon's 24-unit grid. */
  width: number;
}

export type Item = IconItem | NoteItem | TextItem | ShapeItem | ImageItem | VideoItem | LinkItem | MermaidItem | FrameItem | DrawItem;
export type ItemKind = Item["kind"];

export type Side = "top" | "right" | "bottom" | "left";
/** An edge end: attached to an item (follows it; side picked automatically unless set) or a free point. */
export type End = { item: string; side?: Side } | { x: number; y: number };
export type Route = "straight" | "curve" | "elbow";

export interface Edge extends Omit<TextStyle, "align"> {
  id: string;
  from: End;
  to: End;
  route: Route;
  startArrow: boolean;
  endArrow: boolean;
  label: string;
  color: Color;
  dash: boolean;
  width: number;
  /** Label text size. */
  size?: number;
  /** Where the bend handle was dragged, as an offset from the automatic route (curve and elbow). */
  bend?: { x: number; y: number };
}

export type Background = "dots" | "grid" | "plain";

export interface BoardData {
  background: Background;
  /** "fixed": attached line ends stay on the side they were drawn to. "auto" (default): the facing side. */
  sides?: "auto" | "fixed";
  /** Where the board opens the first time on a device (each device then remembers its own). */
  viewport: { x: number; y: number; zoom: number };
  items: Item[];
  edges: Edge[];
}

export interface Board {
  id: string;
  title: string;
  favourite: boolean;
  createdAt: string;
  updatedAt: string;
  data: BoardData;
}

/** A light outline of a board for thumbnails. */
export interface PreviewShape {
  kind: ItemKind;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

export interface BoardSummary {
  id: string;
  title: string;
  favourite: boolean;
  createdAt: string;
  updatedAt: string;
  items: number;
  preview: PreviewShape[];
  lines: { x1: number; y1: number; x2: number; y2: number }[];
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  image: string;
  /** The link itself is a picture; `image` is the stored copy. */
  isImage?: boolean;
}

export const LIMITS = { items: 5000, edges: 5000, text: 20_000, code: 50_000, points: 20_000, bytes: 5_000_000 } as const;

export const emptyBoard = (): BoardData => ({ background: "dots", viewport: { x: 0, y: 0, zoom: 1 }, items: [], edges: [] });

export const isAttached = (e: End): e is { item: string; side?: Side } => "item" in e;
