import { test } from "node:test";
import assert from "node:assert/strict";
import { swipeBackDecision } from "../../web/src/phone/swipeBack.ts";

// Swiping from the left edge of a phone goes back, like an iOS app.

const base = { startX: 8, dx: 200, dy: 10, ms: 300, width: 393, canGoBack: true, sheetOpen: false, ownSwipe: false };
test("edge swipe past a third goes back", () => assert.equal(swipeBackDecision(base), "back"));
test("not from the edge", () => assert.equal(swipeBackDecision({ ...base, startX: 40 }), "ignore"));
test("short slow swipe cancels", () => assert.equal(swipeBackDecision({ ...base, dx: 60, ms: 400 }), "cancel"));
test("short fast flick goes back", () => assert.equal(swipeBackDecision({ ...base, dx: 70, ms: 90 }), "back"));
test("mostly vertical is a scroll", () => assert.equal(swipeBackDecision({ ...base, dy: 150 }), "ignore"));
test("nothing to go back to", () => assert.equal(swipeBackDecision({ ...base, canGoBack: false }), "ignore"));
test("a sheet is open", () => assert.equal(swipeBackDecision({ ...base, sheetOpen: true }), "ignore"));
test("inside a canvas or other swipe owner", () => assert.equal(swipeBackDecision({ ...base, ownSwipe: true }), "ignore"));
