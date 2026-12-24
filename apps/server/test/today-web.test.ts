import { test } from "node:test";
import assert from "node:assert/strict";
import { quickItem } from "../../../modules/lists/web/quickItem";

// The browser-side pieces Today relies on.

test("quickItem: a default due date when the words give none", () => {
  assert.equal(quickItem("Take the bins out", "2026-12-24", [], "2026-12-24").dueDate, "2026-12-24");
  assert.equal(quickItem("Call mum friday", "2026-12-24", [], "2026-12-24").dueDate, "2026-12-25");
  assert.equal(quickItem("Buy milk", "2026-12-24", []).dueDate, null);
});
