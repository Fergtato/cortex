import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Installing Cortex on a phone's home screen: one app scope over the whole
// site (so Safari's bars don't come back on app switches), a real icon, and a
// viewport that lets the page use the status bar and home indicator areas.

const WEB = fileURLToPath(new URL("../../web", import.meta.url));

test("manifest covers the whole app", () => {
  const m = JSON.parse(readFileSync(WEB + "/public/manifest.webmanifest", "utf8"));
  assert.equal(m.start_url, "/");
  assert.equal(m.scope, "/");
  assert.equal(m.id, "/");
  assert.equal(m.display, "standalone");
  assert.equal(m.name, "Cortex");
  for (const s of ["180x180", "192x192", "512x512"]) assert.ok(m.icons.some((i: { sizes: string }) => i.sizes === s), `icon ${s}`);
  assert.ok(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable"));
});

test("index.html asks for the full screen and links the icon", () => {
  const h = readFileSync(WEB + "/index.html", "utf8");
  assert.match(h, /name="viewport"[^>]*viewport-fit=cover/);
  assert.match(h, /rel="manifest" href="\/manifest.webmanifest\?v=\d+"/);
  assert.match(h, /rel="apple-touch-icon" href="\/icons\/icon-180.png\?v=\d+"/);
  // black-translucent makes iOS 26 blur the top of the home screen app and
  // leaves the page a status bar short of the bottom; default starts below it.
  assert.match(h, /apple-mobile-web-app-status-bar-style" content="default"/);
  assert.doesNotMatch(h, /black-translucent/);
  assert.match(h, /apple-mobile-web-app-title" content="Cortex"/);
});

// Browsers keep old icons for a long time: when the art changes, raise v everywhere.
test("every icon address carries the same version", () => {
  const all = readFileSync(WEB + "/index.html", "utf8") + readFileSync(WEB + "/public/manifest.webmanifest", "utf8");
  const v = [...all.matchAll(/"\/(?:favicon\.svg|icons\/[\w-]+\.png|manifest\.webmanifest)(?:\?v=(\d+))?"/g)].map((m) => m[1]);
  assert.equal(v.length, 7);
  assert.ok(v[0]);
  assert.equal(new Set(v).size, 1);
});

test("icons are the stated sizes and the touch icon is opaque", () => {
  for (const [f, px] of [["icon-180.png", 180], ["icon-192.png", 192], ["icon-512.png", 512], ["icon-maskable-512.png", 512]] as const) {
    const b = readFileSync(WEB + "/public/icons/" + f);
    assert.equal(b.readUInt32BE(16), px, `${f} width`);
    assert.equal(b.readUInt32BE(20), px, `${f} height`);
  }
  // PNG colour type 2 is RGB without alpha: iOS fills transparency with black.
  assert.equal(readFileSync(WEB + "/public/icons/icon-180.png")[25], 2);
});
