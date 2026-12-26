import { test } from "node:test";
import assert from "node:assert/strict";
import { LAYER_SELECTOR } from "hexium";
import { markDetail, closeGoesBack } from "../../../modules/bookmarks/web/detailHistory.ts";

// Fixes from the phone foundation's whole-branch review.

test("swipe back sees every module's own overlays", () => {
  for (const c of [".nx-pop", ".wl-pop", ".wl-modal-scrim", ".bm-pop", ".bm-scrim", ".dash-pop", ".wg-gallery-scrim", ".ls-pop", "[data-layer-open]"])
    assert.ok(LAYER_SELECTOR.split(",").map((s) => s.trim()).includes(c), c);
});

test("closing a bookmark goes back only to the library entry it came from", () => {
  assert.equal(closeGoesBack(markDetail({ cortexIdx: 3 })), true);
  assert.equal(closeGoesBack({ cortexIdx: 3 }), false); // opened from search, a widget or a link
  assert.equal(closeGoesBack(null), false);
});
