#!/usr/bin/env node
// Phone audit: opens a TEST server at iPhone size with touch and reports, per
// page, anything wider than the screen, fields that would zoom (under 16px),
// text and tap targets under the phone floors, controls only reachable by
// hover, and page errors. Saves a screenshot per page and report.json.
//   node scripts/phone-audit.mjs [--base URL] [--out DIR] [--large-text] [--desktop] [routes…]
// --desktop only takes 1440×900 screenshots (to prove the desktop is unchanged).
// --large-text sets the root text to 23px (the iPhone's larger text sizes).
// Run scripts/phone-seed.mjs first: empty apps hide most problems.
// Exits 1 when a non-exempt finding exists.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");

const argv = process.argv.slice(2);
const flag = (k) => argv.includes(k);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const B = opt("--base", "http://localhost:8120").replace(/\/$/, "");
const DESKTOP = flag("--desktop");
const LARGE = flag("--large-text");
/**
 * iPhone's largest standard text size: Safari sets -apple-system-body to 23px,
 * and phone.css's @supports block switches the tokens to rem. Chromium has
 * neither, so apply that block's rules directly with a 23px root.
 */
const LARGE_CSS = (() => {
  const css = readFileSync(new URL("../node_modules/hexium/dist/phone.css", import.meta.url), "utf8");
  const at = css.indexOf("@supports (font: -apple-system-body)");
  if (at < 0) return "html{font-size:23px !important}";
  let i = css.indexOf("{", at) + 1, depth = 1;
  const from = i;
  for (; i < css.length && depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
  const inner = css.slice(from, i - 1).replace(/html\s*\{[^}]*\}/, "");
  return `@media (max-width: 639px) { html { font-size: 23px !important; } ${inner} }`;
})();
const OUT = opt("--out", `phone-audit/${DESKTOP ? "desktop" : LARGE ? "large" : "phone"}`);
const given = argv.filter((a, i) => !a.startsWith("--") && !["--base", "--out"].includes(argv[i - 1]));
if (/:(8080|8090)$/.test(new URL(B).host)) throw new Error("Refusing to audit port 8080 or 8090: those hold real data.");
mkdirSync(OUT, { recursive: true });

/** Exempt from the floors (spec "Phone scale"): rebuilt in project 4, or text rather than controls. */
const EXEMPT = [
  [".cal-time", "Calendar week/day grid"],
  [".db-table, .db-cell, .lists-root table", "advanced-list table"],
  [".cv-stage, .cv-toolbar, .cv-panel", "Canvas editor"],
  [".editor-content, .notes-toolbar, .nx-handle, .nx-bubble, .slash-menu, .nx-suggest", "Notes editor internals"],
  [".fl-canvas, .fl-advanced", "advanced Flows editor"],
  ["p a, li a, .prose a", "link in running text"],
  [".ls-item__grip + .ls-check", "a list's tick box: 36 wide and 46 tall, so it doesn't cover the grip or the title"],
  [".ph-bar__btn, .ph-cap__count, .ph-tile__badge", "the floating bar's own labels (Hexium)"],
  ["[class*=chips--scroll] *, .cn-cats *", "sideways chip row"],
];

const START = ["/", "/notes", "/lists", "/lists/today", "/calendar", "/finance", "/watchlist", "/books", "/recipes", "/canvas", "/health", "/bookmarks", "/flows", "/outfits", "/music", "/projects", "/capture", "/today",
  "/settings", "/settings/appearance", "/settings/connections", "/settings/api", "/settings/backup", "/settings/trash"];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? "/usr/bin/chromium", headless: true });
const context = await browser.newContext(DESKTOP
  ? { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: "dark" }
  : { viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, colorScheme: "dark", hasTouch: true, isMobile: true,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push({ url: page.url(), message: e.message }));
await page.goto(B, { waitUntil: "domcontentloaded" });
const signIn = await page.request.post(`${B}/api/auth/sign-in/email`, { headers: { origin: B, "content-type": "application/json" }, data: { email: process.env.SEED_EMAIL ?? "test@example.test", password: process.env.SEED_PASSWORD ?? "test-pass-123456" } });
if (!signIn.ok()) throw new Error(`Sign-in failed (${signIn.status()})`);

/** One item page per app, found through the app's own routes (same session). */
async function deepRoutes() {
  const get = async (p) => { const r = await page.request.get(`${B}/api${p}`); return r.ok() ? r.json() : null; };
  const first = (v, ...keys) => { for (const k of keys) { const a = v?.[k]; if (Array.isArray(a) && a.length) return a; } return Array.isArray(v) ? v : []; };
  const out = [];
  out.push("/lists/l/phone-seed-groceries", "/lists/l/home-and-admin", "/lists/l/reading-tracker"); // name-based addresses (scripts/phone-seed.mjs)
  const proj = first(await get("/projects/all"), "projects")[0]; if (proj) out.push(`/projects/p/${proj.id}`);
  const rec = first(await get("/recipes/recipes"), "recipes")[0]; if (rec) out.push(`/recipes/r/${rec.id}`);
  const item = first(await get("/outfits/wardrobe"), "items")[0]; if (item) out.push(`/outfits/i/${item.id}`);
  const board = first(await get("/canvas/boards"), "boards")[0]; if (board) out.push(`/canvas/b/${board.id}`);
  return out;
}

const routes = given.length ? given : [...START, ...(await deepRoutes().catch(() => []))];
const pages = [];
for (const route of routes) {
  await page.goto(B + route, { waitUntil: "networkidle" }).catch(() => {});
  // An empty or missing page has nothing small on it, so it would pass.
  if (!(await page.waitForSelector(".cx-shell", { timeout: 5000 }).catch(() => null))) throw new Error(`${route} didn't show Cortex. Is the server serving the web app (WEB_DIST)?`);
  if (LARGE) await page.addStyleTag({ content: LARGE_CSS });
  await page.waitForTimeout(1200);
  const name = route.replace(/\//g, "_").replace(/^_/, "") || "home";
  if (DESKTOP) { await page.screenshot({ path: `${OUT}/${name}.png` }); pages.push({ route }); continue; }
  const res = await page.evaluate((EXEMPT) => {
    const W = innerWidth;
    const sel = (e) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : "") + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "");
    const vis = (e) => { const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return s.visibility !== "hidden" && s.display !== "none" && +s.opacity !== 0 && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight * 3; };
    const exemptReason = (e) => { for (const [q, why] of EXEMPT) { try { if (e.closest(q) || e.matches(q)) return why; } catch {} } return null; };
    const inScroller = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden" || o === "clip") return true; } return false; };
    const exempt = [];
    const keep = (e, list, item) => { const why = exemptReason(e); if (why) exempt.push({ el: sel(e), reason: why }); else list.push(item); };
    const all = [...document.querySelectorAll("body *")].filter(vis);

    const pastEdge = [];
    for (const e of all) { const r = e.getBoundingClientRect(); if (r.right > W + 1 && !inScroller(e)) keep(e, pastEdge, { el: sel(e), right: Math.round(r.right) }); }
    const smallFields = [];
    for (const e of all.filter((e) => e.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file]), textarea, select, [contenteditable=true]"))) {
      const px = parseFloat(getComputedStyle(e).fontSize); if (px < 16) smallFields.push({ el: sel(e), px }); // fields: no exemption
    }
    const smallTargets = [];
    for (const e of all.filter((e) => e.matches("button, a[href], [role=button], [role=tab], [role=menuitem], [role=switch], input[type=checkbox], select, summary"))) {
      const r = e.getBoundingClientRect();
      // A hit area may be an absolutely placed ::before/::after with px insets (negative = larger than the box).
      let w = r.width, h = r.height;
      for (const pseudo of ["::before", "::after"]) {
        const ps = getComputedStyle(e, pseudo);
        if (ps.content === "none" || ps.position !== "absolute" || getComputedStyle(e).position === "static") continue;
        const px = (v) => (v.endsWith("px") ? parseFloat(v) : NaN);
        const [t, rt, b, l] = [ps.top, ps.right, ps.bottom, ps.left].map(px);
        if ([t, rt, b, l].some(Number.isNaN)) continue;
        w = Math.max(w, r.width - l - rt); h = Math.max(h, r.height - t - b);
      }
      if (w < 43.5 || h < 43.5) keep(e, smallTargets, { el: sel(e), w: Math.round(w), h: Math.round(h) });
    }
    const smallText = [];
    for (const e of all) {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ");
      if (!own) continue;
      const s = getComputedStyle(e); const px = parseFloat(s.fontSize);
      const running = own.length > 40 || /^(P|LI|TD|BLOCKQUOTE)$/.test(e.tagName);
      if (px < 13 || (running && px < 15)) keep(e, smallText, { el: sel(e), px, text: own.slice(0, 30) });
    }
    // controls hidden at rest that a :hover rule reveals (outside @media (hover: hover))
    const hoverOnly = [];
    const walk = (rules, inHover) => { for (const r of rules) {
      if (r.media) { walk(r.cssRules, inHover || /hover:\s*hover/.test(r.media.mediaText)); continue; }
      if (r.cssRules && !r.selectorText) { walk(r.cssRules, inHover); continue; }
      if (inHover || !r.selectorText?.includes(":hover")) continue;
      const st = r.style; if (!(st.opacity || st.visibility || st.display || st.pointerEvents)) continue;
      for (const part of r.selectorText.split(",")) { if (!part.includes(":hover")) continue;
        const target = part.replace(/:hover/g, "").trim();
        try { for (const e of document.querySelectorAll(target)) { const cs = getComputedStyle(e); if (cs.display === "none" || +cs.opacity === 0 || cs.visibility === "hidden") { keep(e, hoverOnly, { el: sel(e), rule: part.trim().slice(0, 80) }); break; } } } catch {}
      } } };
    for (const sh of document.styleSheets) { try { walk(sh.cssRules, false); } catch {} }
    return { overflowPx: document.documentElement.scrollWidth - W, pastEdge, smallFields, smallTargets, smallText, hoverOnly, exempt };
  }, EXEMPT);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  pages.push({ route, ...res, errors: errors.filter((e) => new URL(e.url).pathname === route).map((e) => e.message) });
}
await browser.close();
writeFileSync(`${OUT}/report.json`, JSON.stringify({ base: B, largeText: LARGE, desktop: DESKTOP, pages }, null, 1));
if (DESKTOP) { console.log(`${pages.length} desktop screenshots in ${OUT}`); process.exit(0); }

let total = 0;
for (const p of pages) {
  const n = { overflow: p.overflowPx > 0 ? 1 : 0, edge: p.pastEdge.length, fields: p.smallFields.length, targets: p.smallTargets.length, text: p.smallText.length, hover: p.hoverOnly.length, errors: p.errors.length };
  const sum = Object.values(n).reduce((a, b) => a + b, 0); total += sum;
  console.log(`${sum ? "✗" : "✓"} ${p.route}  ${Object.entries(n).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ")}${p.exempt.length ? `  (exempt ${p.exempt.length})` : ""}`);
}
console.log(`\n${total} findings across ${pages.length} pages. Report: ${OUT}/report.json`);
process.exit(total ? 1 : 0);
