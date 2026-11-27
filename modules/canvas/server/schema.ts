import { z } from "zod";
import { COLORS, FONTS, HEX_RE, LIMITS, SHAPES } from "../shared/types";

/* Validation for a whole board document. Unknown fields are dropped. */

const ID = z.string().min(1).max(64);
const N = z.number().finite().min(-1e7).max(1e7);
const SIZE = z.number().finite().min(1).max(1e6);
const COLOR = z.union([z.enum(COLORS as [string, ...string[]]), z.string().regex(HEX_RE)]);
const FILL = z.union([COLOR, z.literal("none")]);
const TEXT = z.string().max(LIMITS.text);
const FONT = z.number().int().min(8).max(400);
const SRC = z.string().max(2000).regex(/^(cortex-file:[\w-]+|https?:\/\/\S+)?$/i);

const ALIGN = z.enum(["left", "center", "right"]);
const style = {
  font: z.enum(FONTS as [string, ...string[]]).optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  ink: COLOR.optional(),
  highlight: FILL.optional(),
};

const base = { id: ID, x: N, y: N, w: SIZE, h: SIZE, z: z.number().finite(), locked: z.boolean().optional() };

export const item = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("note"), text: TEXT, color: COLOR, size: FONT, ...style, align: ALIGN.optional() }),
  z.object({ ...base, kind: z.literal("text"), text: TEXT, color: COLOR, size: FONT, align: ALIGN, ...style }),
  z.object({ ...base, kind: z.literal("shape"), shape: z.enum(SHAPES as [string, ...string[]]), text: TEXT, fill: FILL, stroke: FILL, dash: z.boolean(), size: FONT, ...style, align: ALIGN.optional() }),
  z.object({ ...base, kind: z.literal("icon"), name: z.string().regex(/^[a-z0-9-]{1,64}$/), color: COLOR, width: z.number().min(0.25).max(6) }),
  z.object({ ...base, kind: z.literal("image"), src: SRC, fit: z.enum(["cover", "contain"]), focus: z.object({ x: z.number().min(0).max(100), y: z.number().min(0).max(100) }).optional() }),
  z.object({ ...base, kind: z.literal("video"), url: SRC }),
  z.object({ ...base, kind: z.literal("link"), url: z.string().max(2000).regex(/^https?:\/\//i), title: z.string().max(500), description: z.string().max(2000), image: SRC }),
  z.object({ ...base, kind: z.literal("mermaid"), code: z.string().max(LIMITS.code) }),
  z.object({ ...base, kind: z.literal("frame"), title: z.string().max(200), color: COLOR }),
  z.object({ ...base, kind: z.literal("draw"), points: z.array(z.number().finite()).max(LIMITS.points), vw: SIZE, vh: SIZE, color: COLOR, width: z.number().min(0.5).max(64) }),
]);

const end = z.union([z.object({ item: ID, side: z.enum(["top", "right", "bottom", "left"]).optional() }), z.object({ x: N, y: N })]);

export const edge = z.object({
  id: ID,
  from: end,
  to: end,
  route: z.enum(["straight", "curve", "elbow"]),
  startArrow: z.boolean(),
  endArrow: z.boolean(),
  label: z.string().max(500),
  color: COLOR,
  dash: z.boolean(),
  width: z.number().min(0.5).max(32),
  size: FONT.optional(),
  bend: z.object({ x: N, y: N }).optional(),
  ...style,
});

export const boardData = z.object({
  background: z.enum(["dots", "grid", "plain"]),
  sides: z.enum(["auto", "fixed"]).optional(),
  viewport: z.object({ x: N, y: N, zoom: z.number().min(0.05).max(8) }),
  items: z.array(item).max(LIMITS.items),
  edges: z.array(edge).max(LIMITS.edges),
});
