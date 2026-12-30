import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { menuBox } from "../../../modules/notes/web/components/editor/menuBox";

const at = (top: number) => ({ top, bottom: top + 20, left: 100 });
// An iPhone with the keyboard up: the page is still 852 tall, 340 of it covered.
const kb = { top: 0, left: 0, width: 393, height: 512 };

test("the / menu stays above the keyboard", () => {
  for (const top of [60, 200, 300, 400, 480]) {
    const b = menuBox(at(top), { width: 280, height: 380 }, kb);
    const h = Math.min(380, b.maxHeight);
    assert.ok(b.top >= 0 && b.top + h <= 512, `caret at ${top}: ${b.top} to ${b.top + h}`);
  }
});

test("it never covers the line being typed", () => {
  for (const top of [60, 200, 300, 400, 480]) {
    const b = menuBox(at(top), { width: 280, height: 380 }, kb);
    const h = Math.min(380, b.maxHeight);
    assert.ok(b.top >= top + 20 || b.top + h <= top, `caret at ${top}`);
  }
});

test("it stays in sight even while the line is behind the keyboard", () => {
  const b = menuBox(at(736), { width: 280, height: 380 }, kb);
  assert.ok(b.top >= 0 && b.top + Math.min(380, b.maxHeight) <= 512);
});

test("it follows a visible area that iOS has scrolled down", () => {
  const b = menuBox(at(500), { width: 280, height: 380 }, { ...kb, top: 200 });
  assert.ok(b.top >= 200 && b.top + Math.min(380, b.maxHeight) <= 712);
});

test("on a computer it opens under the caret, inside the window", () => {
  const b = menuBox({ top: 200, bottom: 220, left: 1200 }, { width: 300, height: 380 }, { top: 0, left: 0, width: 1280, height: 900 });
  assert.deepEqual([b.top, b.side, b.left], [226, "bottom", 972]);
});

test("a finger can scroll Calendar's week and day grids", () => {
  const css = readFileSync(fileURLToPath(new URL("../../../modules/calendar/web/calendar.css", import.meta.url)), "utf8");
  assert.match(css, /\.cal-time__cols \{[^}]*touch-action: pan-y/);
});
