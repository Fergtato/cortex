import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dropAt, edgeScroll } from "../../../modules/lists/web/simple/rowDrag";

const box = { top: 100, height: 40, left: 10 };

test("a row's top half drops before it, the bottom half after it", () => {
  const no = { nestIn: false, nestOut: false };
  assert.deepEqual(dropAt(box, 200, 105, no), { zone: "before", nest: null });
  assert.deepEqual(dropAt(box, 200, 135, no), { zone: "after", nest: null });
});

test("dropping to the right nests, at the left edge lifts out, only when allowed", () => {
  assert.equal(dropAt(box, 100, 135, { nestIn: true, nestOut: false }).nest, "in");
  assert.equal(dropAt(box, 60, 135, { nestIn: true, nestOut: false }).nest, null);
  assert.equal(dropAt(box, 100, 105, { nestIn: true, nestOut: false }).nest, null);
  assert.equal(dropAt(box, 20, 135, { nestIn: false, nestOut: true }).nest, "out");
});

test("the page scrolls only near an edge", () => {
  assert.equal(edgeScroll(400, 0, 800), 0);
  assert.ok(edgeScroll(10, 0, 800) < 0);
  assert.ok(edgeScroll(790, 0, 800) > 0);
});

test("list rows are never HTML-draggable, so their titles can be clicked and selected", () => {
  const rows = readFileSync(fileURLToPath(new URL("../../../modules/lists/web/simple/rows.tsx", import.meta.url)), "utf8");
  assert.doesNotMatch(rows, /\bdraggable\b/);
});
