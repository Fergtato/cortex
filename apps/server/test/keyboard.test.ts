import { test } from "node:test";
import assert from "node:assert/strict";
import { keyboardInset } from "../../../packages/ui/src/keyboard.ts";

// How much of the screen the on-screen keyboard covers, from the layout
// viewport height and the visual viewport (what's left above the keyboard).

test("no keyboard", () => assert.equal(keyboardInset(852, 852, 0), 0));
test("keyboard open", () => assert.equal(keyboardInset(852, 516, 0), 336));
test("page scrolled under the keyboard", () => assert.equal(keyboardInset(852, 516, 20), 316));
test("small changes are toolbars, not the keyboard", () => assert.equal(keyboardInset(852, 790, 0), 0));
test("closing returns to zero", () => assert.equal(keyboardInset(852, 852, 0), 0));
test("rotated: compares against the new layout height", () => assert.equal(keyboardInset(393, 393, 0), 0));
test("never negative", () => assert.equal(keyboardInset(800, 852, 0), 0));
