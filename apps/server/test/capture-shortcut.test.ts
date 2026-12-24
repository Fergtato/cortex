import { test } from "node:test";
import assert from "node:assert/strict";
import { isCaptureShortcut, shortcutLabel } from "../../../modules/capture/web/shortcut";

const k = (o: Partial<{ key: string; code: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }>) => ({ key: " ", code: "Space", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });

test("Ctrl or ⌘ + Shift + Space opens Capture", () => {
  assert.equal(isCaptureShortcut(k({ ctrlKey: true, shiftKey: true })), true);
  assert.equal(isCaptureShortcut(k({ metaKey: true, shiftKey: true })), true);
  assert.equal(isCaptureShortcut(k({ ctrlKey: true })), false);
  assert.equal(isCaptureShortcut(k({ ctrlKey: true, shiftKey: true, altKey: true })), false);
  assert.equal(isCaptureShortcut(k({ shiftKey: true })), false);
  assert.equal(isCaptureShortcut(k({ ctrlKey: true, shiftKey: true, key: "a", code: "KeyA" })), false);
});

test("the label names the platform's key", () => {
  assert.equal(shortcutLabel(false), "Ctrl+Shift+Space");
  assert.equal(shortcutLabel(true), "⌘+Shift+Space");
});
