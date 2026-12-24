import { test } from "node:test";
import assert from "node:assert/strict";
import { quickItem } from "../../../modules/lists/web/quickItem";

// The browser-side pieces Today relies on.

test("quickItem: a default due date when the words give none", () => {
  assert.equal(quickItem("Take the bins out", "2026-12-24", [], "2026-12-24").dueDate, "2026-12-24");
  assert.equal(quickItem("Call mum friday", "2026-12-24", [], "2026-12-24").dueDate, "2026-12-25");
  assert.equal(quickItem("Buy milk", "2026-12-24", []).dueDate, null);
});

import { captureLine, overdueLabel, undoTick } from "../../../modules/today/web/rows";
import { barSlots } from "../../web/src/phone/apps.ts";

test("overdueLabel: yesterday, days ago, then the date", () => {
  assert.equal(overdueLabel("2026-12-23", "2026-12-24"), "Yesterday");
  assert.equal(overdueLabel("2026-12-21", "2026-12-24"), "3 days ago");
  assert.equal(overdueLabel("2026-12-18", "2026-12-24"), "6 days ago");
  assert.equal(overdueLabel("2026-12-10", "2026-12-24"), "10 Dec");
});

test("undoing a repeating tick moves it back", () => {
  const item = { source: "lists", id: "x", title: "Water plants", date: "2026-12-24", complete: "/lists/items/x/complete", move: "/lists/items/x" };
  assert.deepEqual(undoTick(item, { repeated: true }), { complete: false, moveTo: "2026-12-24" });
  assert.deepEqual(undoTick(item, { repeated: false }), { complete: true });
  assert.deepEqual(undoTick(item, undefined), { complete: true });
});

test("captureLine: hidden at zero, singular, plural", () => {
  assert.equal(captureLine(0), null);
  assert.equal(captureLine(1), "1 capture to sort");
  assert.equal(captureLine(3), "3 captures to sort");
});

test("the bar's Today opens Today when it's on", () => {
  assert.equal(barSlots(["lists", "today"]).today, "/today");
  assert.equal(barSlots(["today"]).today, "/today");
  assert.equal(barSlots(["lists"]).today, "/lists/today");
  assert.equal(barSlots(["notes"]).today, null);
});

import { pageState } from "../../../modules/today/web/rows";

test("a failed refresh keeps the day that loaded", () => {
  assert.equal(pageState({ isPending: true, isError: false, hasData: false }), "loading");
  assert.equal(pageState({ isPending: false, isError: true, hasData: false }), "error");
  assert.equal(pageState({ isPending: false, isError: true, hasData: true }), "stale");
  assert.equal(pageState({ isPending: false, isError: false, hasData: true }), "ready");
});
