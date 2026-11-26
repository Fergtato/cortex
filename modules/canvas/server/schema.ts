import { z } from "zod";
import { COLORS, LIMITS, SHAPES } from "../shared/types";

/* Validation for a whole board document. Unknown fields are dropped. */

const ID = z.string().min(1).max(64);
const N = z.number().finite().min(-1e7).max(1e7);
const SIZE = z.number().finite().min(1).max(1e6);
const COLOR = z.enum(COLORS as [string, ...string[]]);
const FILL = z.union([COLOR, z.literal("none")]);
const TEXT = z.string().max(LIMITS.text);
const FONT = z.number().int().min(8).max(400);
const SRC = z.string().max(2000).regex(/^(cortex-file:[\w-]+|https?:\/\/\S+)?$/i);

const base = { id: ID, x: N, y: N, w: SIZE, h: SIZE, z: z.number().finite(), locked: z.boolean().optional() };

export const item = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("note"), text: TEXT, color: COLOR, size: FONT }),
  z.object({ ...base, kind: z.literal("text"), text: TEXT, color: COLOR, size: FONT, align: z.enum(["left", "center", "right"]) }),
  z.object({ ...base, kind: z.literal("shape"), shape: z.enum(SHAPES as [string, ...string[]]), text: TEXT, fill: FILL, stroke: FILL, dash: z.boolean(), size: FONT }),
  z.object({ ...base, kind: z.literal("image"), src: SRC, fit: z.enum(["cover", "contain"]) }),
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
});

export const boardData = z.object({
  background: z.enum(["dots", "grid", "plain"]),
  viewport: z.object({ x: N, y: N, zoom: z.number().min(0.05).max(8) }),
  items: z.array(item).max(LIMITS.items),
  edges: z.array(edge).max(LIMITS.edges),
});
