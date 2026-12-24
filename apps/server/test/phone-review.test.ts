import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { keyboardOpen } from "../../../packages/ui/src/keyboard.ts";
import { LAYER_SELECTOR } from "../../../packages/ui/src/components/sheet.ts";
import { markDetail, closeGoesBack } from "../../../modules/bookmarks/web/detailHistory.ts";

// Fixes from the phone foundation's whole-branch review.

const phoneCss = () => readFileSync(fileURLToPath(new URL("../../../packages/ui/src/phone.css", import.meta.url)), "utf8");

test("a shared sheet is lifted above the keyboard once, by its scrim", () => {
  const css = phoneCss();
  assert.match(css, /\.cx-sheet-scrim\s*\{[^}]*inset:\s*0 0 var\(--kb\) 0/);
  // The panel sits inside that scrim, so it must not add --kb again.
  const panel = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter(([, sel]) => /\.cx-pop\.cx-pop--sheet\b/.test(sel)).map(([, , body]) => body).join(";");
  const last = [...panel.matchAll(/(?:^|[;\s])bottom:\s*([^;]+)/g)].pop()?.[1].trim();
  assert.notEqual(last, "var(--kb)");
});

test("the keyboard stays open while iOS pans the page to the field", () => {
  // 336px keyboard, visual viewport scrolled 300px to reveal a low field.
  assert.equal(keyboardOpen(852, 516), true);
  assert.equal(keyboardOpen(852, 852), false);
  assert.equal(keyboardOpen(852, 790), false);
});

test("swipe back sees every module's own overlays", () => {
  for (const c of [".nx-pop", ".wl-pop", ".wl-modal-scrim", ".bm-pop", ".bm-scrim", ".dash-pop", ".wg-gallery-scrim", ".ls-pop", "[data-layer-open]"])
    assert.ok(LAYER_SELECTOR.split(",").map((s) => s.trim()).includes(c), c);
});

test("pressing a filled button keeps its own colours", () => {
  const css = phoneCss();
  const rule = css.match(/([^{}]*\.cx-btn[^{}]*:active[^{}]*)\{[^}]*--fill-active/);
  assert.ok(rule, "a touch press rule for buttons");
  for (const sel of rule[1].split(",").filter((s) => s.includes(".cx-btn")))
    assert.match(sel, /cx-btn--ghost|:not\(\.cx-btn--primary\)/, sel.trim());
});

test("closing a bookmark goes back only to the library entry it came from", () => {
  assert.equal(closeGoesBack(markDetail({ cortexIdx: 3 })), true);
  assert.equal(closeGoesBack({ cortexIdx: 3 }), false); // opened from search, a widget or a link
  assert.equal(closeGoesBack(null), false);
});
