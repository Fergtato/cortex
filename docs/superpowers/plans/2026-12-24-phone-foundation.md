# Phone foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Cortex behave like an iOS app when installed on an iPhone home screen: installable with its own scope and icon, iOS-sized, touch-correct, with the floating bar, app drawer, sheets above the keyboard and swipe back, and every app usable at phone size.

**Architecture:** One adapting app (approach A). Phone mode is `(max-width: 639px)`, exposed as `data-phone` on `<html>` and a `usePhone()` hook in `@cortex/ui`. Phone tokens override the design tokens inside that media query; touch-only fixes key on `(hover: none)`. New phone shell pieces live in `apps/web/src/phone/`; shared primitives (sheets, overflow menu, keyboard inset) in `@cortex/ui`.

**Tech Stack:** React 18, Vite, plain CSS with custom properties, node:test via tsx (`apps/server/test`), Playwright (dev only) driving the system Chromium for the phone audit.

**Spec:** `docs/superpowers/specs/2026-12-24-phone-foundation-design.md`

## Global Constraints

- Desktop unchanged: every new rule is inside `(max-width: 639px)` / `[data-phone]` or `(hover: none)` / `(pointer: coarse)`.
- AGENTS.md in full: `@cortex/ui` components and tokens only; no native dialogs; `newId()`; no secure-context-only APIs; CSP `default-src 'self'`, no new inline script without its hash, never `unsafe-inline`; sentence case, no exclamation marks, no emoji.
- Phone floors: running text ≥ 15px, labels/meta ≥ 12px, fields ≥ 16px, tap targets ≥ 44×44pt (hit area). Exempt (listed, not failures): Calendar week/day grids, advanced-list table cells, the Canvas editor, Notes editor internals (toolbar, block handle, `/` menu, `[[`/`@` picker, `FormatBubble`, link popover), the advanced Flows editor, links in running text, controls inside intended sideways chip rows. Exempt items still must not overflow and their fields must be 16px.
- Phone tokens (exact): `--text-body` 400 17px/22px; `--text-body-sm` 400 15px/20px; `--text-heading` 500 19px/24px; `--text-page-title` 600 34px/40px; `--text-label` 500 12px/16px mono; `--text-data` 400 14px/18px mono; `--control-h` 44px; `--control-h-sm` 36px.
- Floating bar: option B, 56pt tall, 16px radius; Today, Search, Apps in one bar; Capture a separate 56pt accent square to its right; `--pop-bg`, `--blur-pop`, `--shadow-pop`, 1px `--line-200` border; bottom gap `max(env(safe-area-inset-bottom), 12px) + 8px`.
- App drawer: "Find an app" field, four-column grid of 60pt tiles in the user's app order, then Settings. No Recent row.
- Notes: the selection BubbleMenu stays mounted in `.notes-ai-bubble-host`; Notes editor floating pieces are not touched.
- No new runtime dependencies. `playwright-core` may be added as a root devDependency, exact version at least two weeks old, installed with `--cache /tmp/cortex-npm-cache`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work on `feat/phone-foundation`.

Commands used throughout:
- Tests: `cd apps/server && npm test` (all), or `node --import tsx --test test/<file>.test.ts`.
- Build: `npm run build` (typecheck + both bundles) from the repo root.
- Test server: `bash /tmp/claude-1000/s/390922467940/scratchpad/restart-t2.sh` (port 8120, data in the scratchpad). Never 8080 or 8090.
- Audit (after Task 1): `node scripts/phone-audit.mjs` against 8120.

## Review Focus

1. Desktop regressions from phone CSS leaking: a 1440px screenshot of every app before and after should match (Task 1 `--desktop` capture, compared in Task 13).
2. Keyboard closing or the phone rotating while a sheet or the drawer is open: `--kb` returns to 0, the bar comes back, nothing stays shifted (Task 4 test cases for equal heights and orientation change).
3. iPads and touch laptops (no hover, wide screen): hover-revealed controls must be visible without hover even outside phone mode (Task 6 lint requires a `(hover: none)` fallback, not just a `(hover: hover)` wrap).
4. Largest iPhone text size: phone layouts must not overflow when the root size grows (Task 1 `--large-text` audit run; Task 13 requires zero overflow in it).
5. Swipe back while a sheet, menu or the sidebar drawer is open: it must close that layer or do nothing, never navigate underneath (Task 9 test case `sheetOpen`).

---

### Task 1: Phone audit and seed data

**Files:**
- Create: `scripts/phone-seed.mjs`, `scripts/phone-audit.mjs`
- Modify: `package.json` (devDependency `playwright-core`, scripts `phone:seed`, `phone:audit`), `.gitignore` (`phone-audit/`)

**Interfaces:**
- Produces: `node scripts/phone-audit.mjs [--base URL] [--desktop] [--large-text] [--out DIR] [routes…]` writing `DIR/report.json` (`{ pages: [{ route, overflowPx, pastEdge: [{el, right}], smallFields: [{el, px}], smallTargets: [{el, w, h}], smallText: [{el, px}], hoverOnly: [{el}], exempt: [{el, reason}], errors: [] }] }`) and one PNG per route. Exit code 1 when any non-exempt finding exists.
- Produces: `node scripts/phone-seed.mjs [--base URL]` filling every app for `test@example.test` with realistic content (long titles, 30+ rows per list, a month of events, projects in each stage, 40 bookmarks, watchlist/books/music library rows, recipes, transactions, a health log, outfits, a board, a flow). Idempotent: marks its rows so a rerun adds nothing.

- [ ] **Step 1:** Add `playwright-core` (exact version ≥ 2 weeks old) as a root devDependency. Browser from `CHROMIUM_PATH` (default `/usr/bin/chromium`).
- [ ] **Step 2:** Write `phone-seed.mjs`: sign in with `test@example.test` / `test-pass-123456` against `--base` (default `http://localhost:8120`), create content through each module's own routes (same calls the web app makes). Refuse to run when the base port is 8080 or 8090.
- [ ] **Step 3:** Write `phone-audit.mjs`: 393×852, `isMobile`, `hasTouch`, iPhone user agent, dark scheme; routes default to every app's start page plus a deep page each (a list, a note, a project, an event panel, a watchlist title, an album, a book, a recipe, Settings → Connections and API). Checks per spec "Phone audit". Exempt selectors come from one `EXEMPT` table in the script naming the Global Constraints list. `--large-text` sets the root font size to 23px before measuring. `--desktop` captures 1440×900 screenshots only.
- [ ] **Step 4:** Run: `bash …/restart-t2.sh && node scripts/phone-seed.mjs && node scripts/phone-audit.mjs --out phone-audit/before && node scripts/phone-audit.mjs --desktop --out phone-audit/desktop-before`
  Expected: seed prints counts per app; audit exits 1 with findings in most apps (this is the baseline); desktop screenshots saved.
- [ ] **Step 5:** Commit `Phone: audit and seed scripts`.

### Task 2: Installable app

**Files:**
- Create: `apps/web/public/manifest.webmanifest`, `apps/web/public/icons/icon-180.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apps/server/test/phone-install.test.ts`
- Modify: `apps/web/index.html`, `apps/web/src/ThemeApplier.tsx`, `apps/server/src/index.ts` (only if `.webmanifest` isn't served as `application/manifest+json`)

**Interfaces:**
- Produces: a `<meta name="theme-color">` the theme applier keeps equal to the current `--bg-200`.

- [ ] **Step 1: Write the failing test** `phone-install.test.ts`:

```ts
test("manifest covers the whole app", () => {
  const m = JSON.parse(readFileSync(WEB + "/public/manifest.webmanifest", "utf8"));
  assert.equal(m.start_url, "/"); assert.equal(m.scope, "/"); assert.equal(m.id, "/");
  assert.equal(m.display, "standalone"); assert.equal(m.name, "Cortex");
  for (const s of ["180x180", "192x192", "512x512"]) assert.ok(m.icons.some((i) => i.sizes === s));
  assert.ok(m.icons.some((i) => i.purpose === "maskable"));
});
test("index.html asks for the full screen and links the icon", () => {
  const h = readFileSync(WEB + "/index.html", "utf8");
  assert.match(h, /name="viewport"[^>]*viewport-fit=cover/);
  assert.match(h, /rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(h, /rel="apple-touch-icon" href="\/icons\/icon-180.png"/);
  assert.match(h, /apple-mobile-web-app-status-bar-style" content="black-translucent"/);
  assert.match(h, /apple-mobile-web-app-title" content="Cortex"/);
});
test("icons are the stated sizes and the touch icon is opaque", () => {
  for (const [f, px] of [["icon-180.png", 180], ["icon-192.png", 192], ["icon-512.png", 512], ["icon-maskable-512.png", 512]]) {
    const b = readFileSync(WEB + "/public/icons/" + f);
    assert.equal(b.readUInt32BE(16), px); assert.equal(b.readUInt32BE(20), px);
  }
  assert.equal(readFileSync(WEB + "/public/icons/icon-180.png")[25], 2); // PNG colour type 2: RGB, no alpha
});
```

- [ ] **Step 2:** Run `node --import tsx --test test/phone-install.test.ts`. Expected: FAIL (files missing).
- [ ] **Step 3:** Make the PNGs from `apps/web/public/favicon.svg` (mark centred on the Dark theme background `#0a0a0b`; maskable keeps the mark inside the central 80%). Generate once with the system Chromium or `rsvg-convert`, commit the PNGs, and put the generation command in the commit message. Write the manifest (background_color and theme_color `#0a0a0b`) and the `index.html` tags. Viewport content exactly `width=device-width, initial-scale=1, viewport-fit=cover`. In `ThemeApplier`, set or create `meta[name=theme-color]` whenever the theme applies.
- [ ] **Step 4:** Run the test. Expected: PASS. Then `npm run build`, restart 8120 and `curl -sI http://localhost:8120/manifest.webmanifest`. Expected: 200 and `content-type: application/manifest+json` (fix the static MIME map if not).
- [ ] **Step 5:** Commit `Phone: installable app (manifest, icons, full-screen viewport)`.

### Task 3: Phone mode, phone scale and touch basics

**Files:**
- Create: `packages/ui/src/phone.ts`, `packages/ui/src/phone.css`, `apps/server/test/phone-css.test.ts`
- Modify: `packages/ui/src/index.ts` (export), `packages/ui/src/styles.css` (import `phone.css` last), `apps/web/src/main.tsx` (call `installPhoneMode()` once)

**Interfaces:**
- Produces: `export const PHONE_QUERY = "(max-width: 639px)"`; `export function usePhone(): boolean`; `export function installPhoneMode(): () => void` (keeps `data-phone` on `<html>` in step with the query; while in phone mode cancels Safari `gesturestart`/`gesturechange` except when the event target is inside `[data-own-pinch]`).

- [ ] **Step 1: Write the failing test** `phone-css.test.ts` (reads CSS as text):

```ts
test("phone tokens", () => {
  const css = readFileSync(UI + "/phone.css", "utf8");
  const block = css.slice(css.indexOf("@media (max-width: 639px)"));
  for (const [k, v] of [["--text-body", "400 17px/22px"], ["--text-body-sm", "400 15px/20px"], ["--text-heading", "500 19px/24px"],
    ["--text-page-title", "600 34px/40px"], ["--text-label", "500 12px/16px"], ["--text-data", "400 14px/18px"], ["--control-h", "44px"], ["--control-h-sm", "36px"]])
    assert.match(block, new RegExp(`${k}:\\s*${v.replace("/", "\\/")}`));
});
test("touch basics", () => {
  const css = readFileSync(UI + "/phone.css", "utf8");
  assert.match(css, /touch-action:\s*manipulation/);
  assert.match(css, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(css, /@media \(hover: none\)[\s\S]*font-size:\s*max\(16px/); // fields
  assert.match(css, /-apple-system-body/);
});
```

- [ ] **Step 2:** Run it. Expected: FAIL (no `phone.css`).
- [ ] **Step 3:** Write `phone.ts` and `phone.css`. Text size: in phone mode `html { font: -apple-system-body; }` and phone tokens expressed in `rem` against a 17px base (`--text-body: 400 1rem/1.294rem …` is fine as long as the test's px values are what the default resolves to; keep the px values literally in the file as the fallback declaration the test reads, followed by the rem declaration). Fields under `(hover: none)`: `input, textarea, select, [contenteditable] { font-size: max(16px, 1em) }`. Chrome (`button, .cx-top, .cx-rail, nav`) gets `user-select: none; -webkit-touch-callout: none`; `:active` gets `background: var(--fill-active)` on buttons and rows under `(hover: none)`.
- [ ] **Step 4:** Run the test, `npm run build`, restart 8120, `node scripts/phone-audit.mjs --out phone-audit/t3`. Expected: test PASS; `smallFields` empty on every page; desktop screenshots unchanged (`node scripts/phone-audit.mjs --desktop --out phone-audit/desktop-t3`, compare by eye or pixel diff with `desktop-before`).
- [ ] **Step 5:** Commit `Phone: phone mode, iOS scale and touch basics`.

### Task 4: Safe areas, screen height and keyboard inset

**Files:**
- Create: `packages/ui/src/keyboard.ts`, `apps/server/test/keyboard.test.ts`
- Modify: `packages/ui/src/phone.css`, the 11 files using `100vh` (find with `grep -rn 100vh --include=*.css --include=*.tsx apps packages modules`), `apps/web/src/main.tsx`

**Interfaces:**
- Produces: `export function keyboardInset(layoutHeight: number, viewportHeight: number, viewportOffsetTop: number): number`; `export function installKeyboardInset(): () => void` (listens to `visualViewport` resize and scroll, sets `--kb: <n>px` on `<html>` and `data-kb` when n > 0).
- Produces CSS custom properties `--safe-top`, `--safe-bottom`, `--bar-gap` (`calc(max(env(safe-area-inset-bottom), 12px) + 8px)`), `--bar-h` (56px), `--page-bottom` (`calc(var(--bar-h) + var(--bar-gap) + 16px)`).

- [ ] **Step 1: Write the failing test** `keyboard.test.ts`:

```ts
test("no keyboard", () => assert.equal(keyboardInset(852, 852, 0), 0));
test("keyboard open", () => assert.equal(keyboardInset(852, 516, 0), 336));
test("page scrolled under the keyboard", () => assert.equal(keyboardInset(852, 516, 20), 316));
test("small changes are toolbars, not the keyboard", () => assert.equal(keyboardInset(852, 790, 0), 0));
test("closing returns to zero", () => assert.equal(keyboardInset(852, 852, 0), 0));
test("rotated: compares against the new layout height", () => assert.equal(keyboardInset(393, 393, 0), 0));
```

- [ ] **Step 2:** Run it. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement: inset = `layoutHeight - viewportHeight - viewportOffsetTop`, 0 when under 80, never negative. Replace each `100vh` with `100vh` then `100dvh` on the next line (and `vh` in `max-height: 92vh` the same way). In phone mode, `.cx-top` gets `padding-top: env(safe-area-inset-top)`; page canvases get `padding-bottom: var(--page-bottom)` and left/right `env(safe-area-inset-left/right)`.
- [ ] **Step 4:** Run the test and `npm run build`. Expected: PASS; `grep -rn "100vh" … | grep -v dvh` shows each `100vh` immediately followed by a `100dvh` line.
- [ ] **Step 5:** Commit `Phone: safe areas, dynamic screen height and keyboard inset`.

### Task 5: Sheets on phones

**Files:**
- Create: `packages/ui/src/components/sheet.ts`, `apps/server/test/sheet.test.ts`
- Modify: `packages/ui/src/components/overlay.tsx` (Modal, Popover, Menu), `packages/ui/src/styles.css` phone section, `packages/core/src/Dialog.tsx`, `modules/lists/web/components/Popover.tsx`, `apps/web/src/search/search.css`

**Interfaces:**
- Consumes: `usePhone()` (Task 3), `--kb` (Task 4).
- Produces: `export function shouldDismiss(dy: number, velocityPxPerMs: number, sheetHeight: number): boolean`; `export function isLayerOpen(): boolean` (true when the overlay layer stack is non-empty; also mirrored as `data-sheet-open` on `<html>`).

- [ ] **Step 1: Write the failing test** `sheet.test.ts`:

```ts
test("a long drag dismisses", () => assert.equal(shouldDismiss(130, 0.1, 600), true));
test("a short slow drag springs back", () => assert.equal(shouldDismiss(30, 0.1, 600), false));
test("a short fast flick dismisses", () => assert.equal(shouldDismiss(45, 0.8, 600), true));
test("a quarter of a short sheet dismisses", () => assert.equal(shouldDismiss(60, 0.1, 200), true));
test("dragging up never dismisses", () => assert.equal(shouldDismiss(-200, 2, 600), false));
```

- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement `shouldDismiss`: true when dy > min(120, height × 0.25), or dy > 40 and velocity > 0.5. In phone mode: Modal (dismissable) gets a grab handle and drag-to-dismiss using it, sits at `bottom: var(--kb)` with `max-height: calc(100dvh - var(--kb) - var(--safe-top) - 24px)`, and scrolls the focused field into view on focus. Popover and Menu render as an action sheet (portalled, full width at the bottom above `--kb`, optional title from `MenuTitle`, items 50pt rows, a Cancel row) instead of anchored placement; date and colour pickers render inside that sheet. `useDialog` confirm/prompt/choose use the same sheet. The search palette fills the screen on phones. Lists' popover copy follows the same phone rule. Sheets and the search palette get `overscroll-behavior: contain` so the page behind doesn't scroll. Desktop paths unchanged.
- [ ] **Step 4:** Run the test, `npm run build`, restart 8120, audit. On the phone-size page, open a dialog with a field and a menu in Lists and Projects (`page.locator(...).click()` in a quick Playwright check or by hand in the browser pane at 393px); screenshot. Expected: sheets at the bottom, above `--kb` when set (simulate with `document.documentElement.style.setProperty('--kb','336px')`).
- [ ] **Step 5:** Commit `Phone: dialogs, menus and pickers as sheets above the keyboard`.

### Task 6: Nothing reachable only by hover

**Files:**
- Create: `apps/server/test/hover.test.ts`
- Modify: every stylesheet the test flags (about 41 rules: Finance, Home, Notes page-level, Lists, `packages/ui/src/tree.css` and others), `packages/ui/src/tree.css` `.tree-actions`

**Interfaces:**
- Produces: `export function hoverReveals(css: string): string[]` inside the test file (selectors of `:hover` rules that set `opacity`, `visibility`, `display` or `pointer-events` and aren't inside `@media (hover: hover)`), and a check that each file wrapping reveals in `(hover: hover)` also has a `(hover: none)` block.

- [ ] **Step 1: Write the failing test** `hover.test.ts`: walk `apps`, `packages`, `modules` for `*.css` (skip `dist`, `node_modules`, the Notes editor internals listed as exempt: `modules/notes/web/editor.css` rules for `.nx-img__*`, `.nx-code__copy`, `.nx-tbl-add` are NOT exempt, they're page-level; only the BubbleMenu/slash menu/block handle rules are). Assert `hoverReveals(text)` is empty for every file, and every file containing `@media (hover: hover)` also contains `@media (hover: none)`.
- [ ] **Step 2:** Run it. Expected: FAIL listing about 41 selectors.
- [ ] **Step 3:** For each flagged rule: move it into `@media (hover: hover)` and add the touch state in `@media (hover: none)` (control visible at rest). Sidebar rows: under `(hover: none)` `.tree-actions` is always `display: flex`, buttons with 44pt hit areas. Where showing a control at rest would crowd a row on phones, put it behind the row's existing "…" menu instead.
- [ ] **Step 4:** Run the test, `npm run build`, audit. Expected: PASS; audit `hoverOnly` empty everywhere; desktop screenshots unchanged.
- [ ] **Step 5:** Commit `Touch: show hover-only controls without hover`.

### Task 7: Floating bar and app drawer

**Files:**
- Create: `apps/web/src/phone/FloatingBar.tsx`, `apps/web/src/phone/AppDrawer.tsx`, `apps/web/src/phone/apps.ts`, `apps/web/src/phone/phone.css`, `apps/server/test/phone-apps.test.ts`
- Modify: `apps/web/src/Shell.tsx`, `packages/ui/src/components/layout.tsx` (AppRail hidden in phone mode; More sheet removed), `packages/ui/src/styles.css` (drop the old phone tab bar rules)

**Interfaces:**
- Consumes: `usePhone()`, `--bar-h`, `--bar-gap`, `data-kb`, `data-sheet-open`.
- Produces: `export function filterApps<T extends { label: string }>(apps: T[], q: string): T[]`; `export const PHONE_TODAY = "/lists/today"`; `export function barSlots(enabledIds: string[]): { today: string | null; capture: boolean }` (today is `PHONE_TODAY` when `lists` is enabled, else null; capture is true only when a module with id `capture` is enabled).

- [ ] **Step 1: Write the failing test** `phone-apps.test.ts`:

```ts
const apps = [{ id: "lists", label: "Lists" }, { id: "notes", label: "Notes" }, { id: "music", label: "Music" }];
test("empty search keeps every app in order", () => assert.deepEqual(filterApps(apps, "").map((a) => a.id), ["lists", "notes", "music"]));
test("search is case-insensitive", () => assert.deepEqual(filterApps(apps, "MU").map((a) => a.id), ["music"]));
test("search keeps the user's order", () => assert.deepEqual(filterApps(apps, "t").map((a) => a.id), ["lists", "notes"]));
test("no match", () => assert.deepEqual(filterApps(apps, "zz"), []));
test("Today needs Lists", () => { assert.equal(barSlots(["lists"]).today, "/lists/today"); assert.equal(barSlots(["notes"]).today, null); });
test("Capture appears only with the Capture app", () => { assert.equal(barSlots(["lists"]).capture, false); assert.equal(barSlots(["lists", "capture"]).capture, true); });
```

- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement per Global Constraints and the spec's "Floating bar" and "App drawer". Search button calls the shell's existing `openSearch`. Apps opens the drawer (a sheet from Task 5); tapping a tile calls the shell's `openApp`. Bar hidden when `html[data-kb]` or `html[data-sheet-open]`. Labels: "Today", "Search", "Apps"; Capture button `aria-label="Capture"`; drawer field placeholder "Find an app"; Settings row "Settings". The mockups in `/home/fergus/Projects/cortex/mobile-mockups/` (1-today, 5-app-drawer) are the visual reference.
- [ ] **Step 4:** Run the test, build, restart 8120, audit plus screenshots of the bar and the open drawer. Expected: PASS; bar 56pt, clear of the home indicator area; no old tab bar.
- [ ] **Step 5:** Commit `Phone: floating bar and app drawer`.

### Task 8: Top bar, overflow menu and sidebar drawer

**Files:**
- Create: `packages/ui/src/components/OverflowMenu.tsx`, `apps/server/test/topbar.test.ts`
- Modify: `packages/ui/src/components/layout.tsx` (TopBar), `packages/core/src/PageFrame.tsx`, `apps/web/src/Shell.tsx` (scrim, swipe-left close), `packages/ui/src/styles.css`, `packages/ui/src/tree.css`, crowded pages the audit flags (at least `modules/calendar/web/views.tsx`, `modules/projects/web/browse.tsx`, `modules/bookmarks/web/views.tsx`, `modules/health/web/views.tsx`)

**Interfaces:**
- Consumes: Menu as an action sheet (Task 5), `usePhone()`.
- Produces: `export function OverflowMenu(props: { label?: string; items: { label: string; icon?: IconName; onSelect: () => void; danger?: boolean }[] }): JSX.Element`; `export function backTarget(crumbs: { label: string; to?: string }[], canGoBack: boolean): "history" | string | null` (null on an app's start page; "history" when there's in-app history; else the previous crumb's `to`).

- [ ] **Step 1: Write the failing test** `topbar.test.ts`:

```ts
test("start page has no back", () => assert.equal(backTarget([{ label: "Projects" }], true), null));
test("deeper page goes back in history when it can", () => assert.equal(backTarget([{ label: "Projects", to: "/projects" }, { label: "Shed" }], true), "history"));
test("opened directly: back goes to the parent crumb", () => assert.equal(backTarget([{ label: "Projects", to: "/projects" }, { label: "Shed" }], false), "/projects"));
```

- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Phone top bar: 44pt + `env(safe-area-inset-top)`; left shows the sidebar button on start pages, a back chevron elsewhere (`backTarget`; `canGoBack` from Task 9's router addition, stub `false` until then); middle the last crumb; right the page's actions. Sidebar drawer: full height (no tab bar any more), `min(86vw, 320px)`, scrim element `.cx-side-scrim` closes on tap, a leftward swipe of more than 60px closes, `overscroll-behavior: contain`, rows 44pt at 17px. For each page whose title the audit truncates below ten characters or whose actions overflow: segmented view switches move to a row under the title on phones, primary text buttons become their icon, the rest go into `OverflowMenu`.
- [ ] **Step 4:** Run the test, build, audit with screenshots. Expected: PASS; Calendar's title reads in full; no top bar overflows; tapping the scrim closes the drawer (Playwright check).
- [ ] **Step 5:** Commit `Phone: top bar, overflow menu and sidebar drawer`.

### Task 9: Swipe back

**Files:**
- Create: `apps/web/src/phone/swipeBack.ts`, `apps/server/test/swipe-back.test.ts`
- Modify: `packages/core/src/router.tsx` (history index), `apps/web/src/Shell.tsx`, `apps/web/src/phone/phone.css`, `packages/core/src/PageFrame.tsx` (pass `canGoBack` to Task 8's `backTarget`)

**Interfaces:**
- Produces: router `canGoBack: boolean` on `useRouter()` (an index kept in `history.state`, incremented by push, kept by replace, read on popstate); `export function swipeBackDecision(s: { startX: number; dx: number; dy: number; ms: number; width: number; canGoBack: boolean; sheetOpen: boolean; ownSwipe: boolean }): "back" | "cancel" | "ignore"`.

- [ ] **Step 1: Write the failing test** `swipe-back.test.ts`:

```ts
const base = { startX: 8, dx: 200, dy: 10, ms: 300, width: 393, canGoBack: true, sheetOpen: false, ownSwipe: false };
test("edge swipe past a third goes back", () => assert.equal(swipeBackDecision(base), "back"));
test("not from the edge", () => assert.equal(swipeBackDecision({ ...base, startX: 40 }), "ignore"));
test("short slow swipe cancels", () => assert.equal(swipeBackDecision({ ...base, dx: 60, ms: 400 }), "cancel"));
test("short fast flick goes back", () => assert.equal(swipeBackDecision({ ...base, dx: 70, ms: 90 }), "back"));
test("mostly vertical is a scroll", () => assert.equal(swipeBackDecision({ ...base, dy: 150 }), "ignore"));
test("nothing to go back to", () => assert.equal(swipeBackDecision({ ...base, canGoBack: false }), "ignore"));
test("a sheet is open", () => assert.equal(swipeBackDecision({ ...base, sheetOpen: true }), "ignore"));
test("inside a canvas or other swipe owner", () => assert.equal(swipeBackDecision({ ...base, ownSwipe: true }), "ignore"));
```

- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement: edge = startX ≤ 20; back when dx > width × 0.35, or dx > 50 and dx/ms > 0.6; ignore when |dy| > dx / 2. Shell attaches pointer listeners in phone mode; `ownSwipe` is true inside `[data-own-swipe]`, `.cv-stage`, or the Notes editor while it has a non-empty selection. While dragging, the page translates with the finger over a plain `--bg-000` backdrop; "back" calls `history.back()`, "cancel" springs back (`--ease-out`, `--dur-2`). Add `data-own-swipe` and `data-own-pinch` to Canvas's stage root (Task 3 lets pinch through there).
- [ ] **Step 4:** Run the tests (`swipe-back`, `topbar`), build. Expected: PASS.
- [ ] **Step 5:** Commit `Phone: swipe from the edge to go back`.

### Task 10: Phone sizing, apps you use on the phone

**Files:**
- Modify: phone overrides (inside `@media (max-width: 639px)` in each module's own stylesheet) for Home, Lists, Calendar, Projects, Notes (page level), Watchlist, Music, Books

**Interfaces:**
- Consumes: phone tokens (Task 3), floors and exemptions (Global Constraints), audit (Task 1).

- [ ] **Step 1:** Run `node scripts/phone-audit.mjs --out phone-audit/t10-before` and list each finding for these eight apps.
- [ ] **Step 2:** Fix each at its cause: hard-coded sizes below the floors → token or phone override; overflow → `min-width: 0` / wrapping / its own scroller; tap targets → padding or a `::before` hit area to 44pt. No layout redesigns (project 4).
- [ ] **Step 3:** Run the audit again, plus `--large-text`. Expected: zero non-exempt findings for these apps in both runs; desktop screenshots unchanged.
- [ ] **Step 4:** Commit `Phone: sizing for Home, Lists, Calendar, Projects, Notes, Watchlist, Music and Books`.

### Task 11: Phone sizing, the other apps and Settings

**Files:**
- Modify: phone overrides for Bookmarks, Recipes, Finance, Health, Outfits, Canvas (list page), Flows (list page), and Settings pages (`apps/web/src/settings/*.tsx` styles, `apps/web/src/app.css`)

- [ ] **Step 1–4:** As Task 10, for these apps. Expected: zero non-exempt findings in normal and `--large-text` runs; desktop unchanged.
- [ ] **Step 5:** Commit `Phone: sizing for the other apps and Settings`.

### Task 12: Docs

**Files:**
- Modify: `AGENTS.md` (replace the "Phones" gotcha: phone mode and `usePhone`, phone tokens and floors, `(hover: none)` rule for reveals, sheets and `--kb`, floating bar slots and `barSlots`, `data-own-swipe`/`data-own-pinch`, the audit scripts), `docs/self-hosting.md` (installing on an iPhone: add to Home Screen from Safari at the https address; re-add after updates that change the icon)

- [ ] **Step 1:** Write both. Copy rules: sentence case, terse.
- [ ] **Step 2:** Commit `Docs: phone mode`.

### Task 13: Final verification

- [ ] **Step 1:** `cd apps/server && npm test` and `npm run build`. Expected: all tests pass (113 existing plus the new ones), build exit 0.
- [ ] **Step 2:** `node scripts/phone-audit.mjs --out phone-audit/after && node scripts/phone-audit.mjs --large-text --out phone-audit/after-large`. Expected: exit 0 both.
- [ ] **Step 3:** `node scripts/phone-audit.mjs --desktop --out phone-audit/desktop-after`; pixel-compare each PNG with `desktop-before` (load both into a canvas in the headless browser and count differing pixels; no new dependency). Expected: no page differs by more than incidental content (clock, relative times); any layout difference is a bug to fix.
- [ ] **Step 4:** Screenshots for Fergus at 393×852: Today (Lists' Today page), the bar, the app drawer, the sidebar drawer, a sheet with the keyboard inset simulated, Calendar's top bar, before/after of three apps.
- [ ] **Step 5:** Hand Fergus the spec's "Open checks on a real iPhone" list (re-add to Home Screen first).
