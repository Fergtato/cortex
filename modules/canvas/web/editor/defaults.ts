import { FONTS, isColor, type Edge, type Item } from "../../shared/types";

/*
 * Style defaults: "Set as default" copies the selected item's style (never
 * its content, position or size) for its kind, and new items of that kind
 * start with it on every board. They live in the person's Canvas prefs.
 *
 * Every value is checked here before use. Prefs are plain JSON, and a bad
 * value copied into a board would make the server reject every later save.
 */

export type DefaultKind = "note" | "text" | "shape" | "frame" | "icon" | "draw" | "line";
export type StyleDefaults = Partial<Record<DefaultKind, Record<string, unknown>>>;

export const DEFAULT_LABEL: Record<DefaultKind, string> = { note: "sticky notes", text: "text", shape: "shapes", frame: "frames", icon: "icons", draw: "drawings", line: "lines" };

const bool = (v: unknown) => typeof v === "boolean";
const num = (min: number, max: number) => (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const oneOf = (...xs: string[]) => (v: unknown) => typeof v === "string" && xs.includes(v);
const fill = (v: unknown) => v === "none" || isColor(v);

type Check = (v: unknown) => boolean;
const TEXT: Record<string, Check> = { font: oneOf(...FONTS), bold: bool, italic: bool, underline: bool, strike: bool, ink: isColor, highlight: fill, size: num(8, 400) };

/** Which fields each kind's default keeps, and what they may hold. Arrowheads stay with the tool. */
const KEYS: Record<DefaultKind, Record<string, Check>> = {
  note: { ...TEXT, color: isColor, align: oneOf("left", "center", "right") },
  text: { ...TEXT, color: isColor, align: oneOf("left", "center", "right") },
  shape: { ...TEXT, fill, stroke: fill, dash: bool, align: oneOf("left", "center", "right") },
  frame: { color: isColor },
  icon: { color: isColor, width: num(0.25, 6) },
  draw: { color: isColor, width: num(0.5, 64) },
  line: { ...TEXT, color: isColor, dash: bool, width: num(0.5, 32), route: oneOf("straight", "curve", "elbow") },
};

export const defaultKindOf = (i: Item): DefaultKind | null => (i.kind in KEYS ? (i.kind as DefaultKind) : null);

/** The style part of an item or line, ready to store as a default. */
export function styleOf(kind: DefaultKind, obj: Item | Edge): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(KEYS[kind])) {
    const v = (obj as unknown as Record<string, unknown>)[k];
    if (v !== undefined && KEYS[kind][k](v)) out[k] = v;
  }
  return out;
}

/** `base` with the saved default for its kind laid over it (valid fields only). */
export function withDefaults<T extends object>(kind: DefaultKind, base: T, defs: StyleDefaults | undefined): T {
  const d = defs?.[kind];
  if (!d || typeof d !== "object") return base;
  const out = { ...base } as Record<string, unknown>;
  for (const [k, check] of Object.entries(KEYS[kind])) {
    if (k in d && check(d[k])) out[k] = d[k];
  }
  return out as T;
}
