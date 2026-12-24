import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Phone mode's scale and touch basics (packages/ui/src/phone.css).

const UI = fileURLToPath(new URL("../../../packages/ui/src", import.meta.url));
const css = () => readFileSync(UI + "/phone.css", "utf8");

test("phone tokens match the iOS scale", () => {
  const text = css();
  const block = text.slice(text.indexOf("@media (max-width: 639px)"));
  assert.ok(block.length > 0, "a phone media block");
  for (const [k, v] of [
    ["--text-body", "400 17px/22px"],
    ["--text-body-sm", "400 15px/20px"],
    ["--text-heading", "500 19px/24px"],
    ["--text-page-title", "600 34px/40px"],
    ["--text-label", "500 12px/16px"],
    ["--text-data", "400 14px/18px"],
    ["--control-h", "44px"],
    ["--control-h-sm", "36px"],
  ])
    assert.match(block, new RegExp(`${k}:\\s*${v.replace("/", "\\/")}`), k);
});

test("touch basics", () => {
  const text = css();
  assert.match(text, /touch-action:\s*manipulation/);
  assert.match(text, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(text, /@media \(hover: none\)[\s\S]*font-size:\s*max\(16px/, "fields at 16px or more on touch");
  assert.match(text, /-apple-system-body/, "follows the iPhone's text size");
});

test("phone.css loads after the base and shell styles", () => {
  // CSS @import must come first in a file, so phone.css is imported by the app entry, after styles.css and app.css.
  const main = readFileSync(fileURLToPath(new URL("../../web/src/main.tsx", import.meta.url)), "utf8");
  const at = (s: string) => main.indexOf(s);
  assert.ok(at('import "@cortex/ui/phone.css"') > at('import "./app.css"') && at('import "./app.css"') > at('import "@cortex/ui/styles.css"'));
});

// A 44pt hit area is an absolutely placed ::before, so its control needs a
// positioned box. Setting `position: relative` with any specificity would
// beat controls that are themselves absolutely placed (the sidebar button,
// card buttons over a cover), so those rules must be zero-specificity :where().
test("hit areas never override a control's own position", async () => {
  const { readdirSync, statSync } = await import("node:fs");
  const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      if (f === "node_modules" || f === "dist") continue;
      const p = `${dir}/${f}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".css")) files.push(p);
    }
  };
  for (const d of ["modules", "packages/ui/src", "apps/web/src"]) walk(ROOT + d);
  const bad: string[] = [];
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    // Every class that gets a hit area…
    const owners = new Set<string>();
    for (const m of text.matchAll(/([^{}]+)\{[^}]*top:\s*min\(0px,\s*calc\(\(100% - 44px\)/g))
      for (const sel of m[1].split(",")) owners.add(sel.trim().replace(/::before$/, ""));
    if (!owners.size) continue;
    // …must not get `position: relative` from a rule with specificity.
    for (const m of text.matchAll(/([^{}]+)\{\s*position:\s*relative;\s*\}/g))
      for (const sel of m[1].split(",").map((s) => s.trim()))
        if (owners.has(sel) && !sel.startsWith(":where(")) bad.push(`${f.slice(ROOT.length)}: ${sel}`);
  }
  assert.deepEqual(bad, []);
});
