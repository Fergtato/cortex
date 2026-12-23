/* Where to draw a label centred on `cx` so it stays between `left` and `right`:
 * centred when it fits, else pinned to the edge it would cross (the left edge wins
 * when it is wider than the space). */
export function fitLabel(cx: number, textW: number, left: number, right: number): { x: number; anchor: "start" | "middle" | "end" } {
  const half = textW / 2;
  if (cx - half < left || textW > right - left) return { x: left, anchor: "start" };
  if (cx + half > right) return { x: right, anchor: "end" };
  return { x: cx, anchor: "middle" };
}
