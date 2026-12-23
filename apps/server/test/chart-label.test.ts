import { test } from "node:test";
import assert from "node:assert/strict";
import { fitLabel } from "../../../packages/ui/src/components/fitLabel.ts";

// The value label over a highlighted bar stays inside the chart.

test("a label in the middle of the chart stays centred on its bar", () => {
  assert.deepEqual(fitLabel(300, 70, 36, 1000), { x: 300, anchor: "middle" });
});

test("a label on the last bar ends at the chart's right edge", () => {
  // The bar is 10px from the edge; a 70px label centred on it would spill 25px over.
  assert.deepEqual(fitLabel(990, 70, 36, 1000), { x: 1000, anchor: "end" });
});

test("a label on the first bar starts at the plot's left edge", () => {
  assert.deepEqual(fitLabel(40, 70, 36, 1000), { x: 36, anchor: "start" });
});

test("a label wider than the chart starts at the left edge", () => {
  assert.deepEqual(fitLabel(100, 300, 36, 200), { x: 36, anchor: "start" });
});
