import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Touch screens have no hover: a control that only appears on hover can't be
// reached on a phone or an iPad. Reveals belong inside @media (hover: hover),
// with the touch state (visible at rest) in @media (hover: none).

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
/**
 * Declarations that show or hide something: display, visibility,
 * pointer-events, or opacity 0 or 1 (a dim to 0.5 is an effect, not a reveal).
 */
const SHOWS = /(^|[;{\s])(display|visibility|pointer-events)\s*:|(^|[;{\s])opacity\s*:\s*(0|1|0?\.9\d*|1\.0+)\s*(!important)?\s*(;|$)/;

/**
 * A :hover that changes something else: a descendant or sibling of the
 * hovered element. An element's own hover state can't hide it from touch.
 */
const revealsOther = (sel: string) => /:hover[^\s>+~]*\s*[\s>+~]\s*[^\s]/.test(sel.trim());

/** Selectors of :hover rules that show or hide something, outside @media (hover: hover). */
export function hoverReveals(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  const stack: string[] = [];
  let buf = "";
  for (const ch of text) {
    if (ch === "{") {
      stack.push(buf.trim());
      buf = "";
    } else if (ch === "}") {
      const head = stack.pop() ?? "";
      const body = buf;
      buf = "";
      if (head.startsWith("@")) continue;
      const inHoverMedia = stack.some((h) => h.startsWith("@media") && /hover:\s*hover/.test(h));
      if (inHoverMedia || !SHOWS.test(body)) continue;
      for (const sel of head.split(",")) if (sel.includes(":hover") && revealsOther(sel)) out.push(sel.trim());
    } else {
      buf += ch;
      // A statement at block level (an @import) ends at ";".
      if (ch === ";" && (stack.length === 0 || stack[stack.length - 1].startsWith("@"))) buf = "";
    }
  }
  return out;
}

/** Notes editor internals are left to project 4 (the selection bubble, slash menu, block handle). */
const EXEMPT = [/\.nx-bubble/, /\.slash-/, /\.nx-handle/, /\.block-handle/, /\.nx-fmt/];

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) cssFiles(p, out);
    else if (name.endsWith(".css")) out.push(p);
  }
  return out;
}

const files = ["apps", "packages", "modules"].flatMap((d) => cssFiles(join(ROOT, d)));

test("the finder sees reveals and skips hover-capable media", () => {
  assert.deepEqual(hoverReveals(".row:hover .x { opacity: 1 } .a:hover { color: red } .b:hover { opacity: 1 }"), [".row:hover .x"]);
  assert.deepEqual(hoverReveals(".chart:hover .bar:not(.on) { opacity: .45 } .card:hover > .tools { opacity: 0.9; }"), [".card:hover > .tools"]);
  assert.deepEqual(hoverReveals("@media (hover: hover) { .row:hover .x { display: flex } }"), []);
  assert.deepEqual(hoverReveals("@media (max-width: 600px) { .a, .row:hover .x { visibility: visible } }"), [".row:hover .x"]);
});

test("no control is reachable only by hover", () => {
  const found = files.flatMap((f) =>
    hoverReveals(readFileSync(f, "utf8"))
      .filter((sel) => !EXEMPT.some((re) => re.test(sel)))
      .map((sel) => `${relative(ROOT, f)}: ${sel}`),
  );
  assert.deepEqual(found, []);
});

test("every hover-only reveal has a touch state", () => {
  const missing = files.filter((f) => {
    const t = readFileSync(f, "utf8");
    return /@media \(hover: hover\)/.test(t) && !/@media \(hover: none\)/.test(t);
  });
  assert.deepEqual(missing.map((f) => relative(ROOT, f)), []);
});
