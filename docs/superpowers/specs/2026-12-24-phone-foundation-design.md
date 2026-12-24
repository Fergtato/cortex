# Phone foundation: design

Status: draft for Fergus's approval. First of four phone projects (foundation,
Capture, Today, phone versions of each app).

## Why

Fergus uses Cortex as a home screen web app on an iPhone, and it behaves like
a desktop website shrunk onto a phone: Safari's bars come back when he switches
apps, everything is tiny, sidebar items need two taps, the page zooms and
slides sideways, the tab bar sits on the home indicator, fields zoom in when
tapped, the home screen icon is a letter, and popups open behind the keyboard.

He wants it to feel like an iOS app. A separate native app was considered and
set aside for now: one codebase keeps every Cortex app on the phone and ships
fixes the moment they merge. What a web app can't do on iOS (home screen
widgets, Siri and Shortcuts, appearing in the share sheet, vibration) is
accepted for now.

What the phone is for, in his words: quickly capturing thoughts (Lists, Notes,
Projects), checking the day's todos (Lists, Calendar), and adding films, books
and albums to his lists (Watchlist, Books, Music). Not designing boards or
building advanced lists. He also wants full Notes editing (like Notion's app)
and Calendar's full month view, but those belong to project 4.

This project is the base every later phone project stands on: the shell,
the scale, the touch rules and the fixes for everything he found, plus
whatever else an audit turns up.

## Goals

1. Installs and runs like an app: one app scope covering all of Cortex, a
   proper icon and name, the status bar and home indicator respected, no
   Safari chrome when moving between apps.
2. iOS proportions in phone mode: 17px body text, 44pt minimum tap targets,
   iOS large titles, fields at 16px or more so focusing never zooms.
3. Navigation per the agreed design: a floating bar (option B in the mockups:
   Today, Search, Apps in one bar, Capture as its own button to the right),
   an app drawer sheet with every app and Settings, and each app's sidebar as
   a proper drawer.
4. Touch behaviour: one tap does one thing; nothing reachable only by hover;
   no pinch zoom, double-tap zoom or sideways page movement; a visible pressed
   state; swipe from the left edge to go back.
5. Floating layers that work with the keyboard: dialogs, menus and pickers
   become bottom sheets on phones and sit above the keyboard.
6. Every app usable at phone size at this scale: nothing wider than the
   screen, nothing cut off, text no smaller than the phone floor. Not yet
   redesigned per app (project 4).
7. A repeatable phone audit, so regressions and pages not yet fixed show up.

## Non-goals

- Phone-specific redesigns of individual apps (project 4): Today, Capture,
  the Calendar month grid, the Notes touch editor, the advanced-list row
  form, Canvas and Flows viewers.
- iPad layouts. iPads keep the desktop layout but get the touch fixes
  (hover reveals, fields, zoom).
- A native app, widgets, share sheet, Siri.
- Offline use or a service worker beyond what installing needs.
- Pull to refresh (worth doing later; not here).

## Anti-goals

- Changing the desktop. Every phone rule is scoped to phone mode or to touch
  input; a desktop screenshot before and after should match.
- A second app to maintain. No separate phone site or phone-only data paths.
- Blocking zoom without a replacement for people who need larger text (see
  Text size).
- Breaking the design system: radii, mono uppercase labels, one accent
  colour, depth only on floating layers. The floating bar and sheets are
  floating layers, so they may use `--shadow-pop`, `--pop-bg`, `--blur-pop`.

## Constraints

- AGENTS.md applies in full. In particular: CSP (`default-src 'self'`, no
  new inline scripts without their hash, never `unsafe-inline`), no native
  dialogs, `newId()`, no secure-context-only APIs (it also runs on plain http
  on the LAN), sentence-case copy, `@cortex/ui` components and tokens only.
- Phone width breakpoint today is 639px in ~50 places. Keep 639px as the
  width test.
- Notes: the selection BubbleMenu must stay mounted in its wrapper; Tippy
  moves it to `<body>`.
- The tunnel (Cloudflare) serves https at `cortex.fergusoh.com`; LAN use is
  plain http, where a manifest still works but iOS standalone is best over
  https.
- No new runtime dependencies. A dev-only dependency for the audit is
  acceptable if pinned per the npm rule.

## Approaches considered

- **A. One app that adapts (chosen).** The same React app with a phone shell
  and phone-scale tokens; components swap to a phone version only where the
  layout must differ; data, stores and server untouched. One codebase, both
  sides share fixes. Cost: phone and desktop CSS live side by side and need
  care to keep the desktop unchanged.
- **B. A separate phone site** (`/m`) on the same server. Phone and desktop
  can't break each other, but everything is built twice, apps outside the
  six Fergus named would have no phone version, and the two drift.
- **C. CSS only.** Cheapest, but can't do keyboard-aware sheets, the floating
  bar, the row form or a touch editor, which is most of the native feel.

Fergus chose A.

## Design

### Phone mode

Phone mode is the window being at most 639px wide, the same test the ~50
existing `max-width: 639px` rules use, so there is one definition and no
mixed state. A narrowed desktop window or an iPad in Split View under 639px
gets phone mode too (floating bar, drawer, sheets); the old tab bar and More
sheet go away entirely, so there is one phone navigation to maintain. The
shell sets `data-phone` on `<html>` from a `usePhone()` hook (matchMedia on
the same query) for components; CSS may use either the media query or
`[data-phone]`. *My call.*

A phone held sideways is wider than 639px and keeps the desktop layout with
the touch fixes. Landscape phone layouts are out of scope. *My call.*

Touch fixes that iPads need too (hover, field size, tap highlight) use
`(hover: none)` / `(pointer: coarse)`, not phone mode.

### Installing

- `manifest.webmanifest`: name "Cortex", short name "Cortex", `start_url`
  "/", `scope` "/", `id` "/", `display` "standalone", background and theme
  colours from the default theme's background. Icons: 180, 192 and 512px PNG
  plus a 512 maskable, generated from the existing mark.
- `index.html`: `<link rel="manifest">`, `<link rel="apple-touch-icon">`
  (180px PNG, no transparency: iOS fills transparency with black),
  `apple-mobile-web-app-title`, `apple-mobile-web-app-status-bar-style`
  `black-translucent`, `theme-color` updated by the theme applier.
- Viewport: `width=device-width, initial-scale=1, viewport-fit=cover`.
  Without `viewport-fit=cover` every `env(safe-area-inset-*)` is 0, which is
  why the existing tab bar padding does nothing today.
- The scope covering all of Cortex is what stops Safari's bars appearing on
  app switches (to confirm on the phone; see Open checks).

### Safe areas

Top bar padding takes `env(safe-area-inset-top)` (the status bar sits over
the page with black-translucent). The floating bar sits
`max(env(safe-area-inset-bottom), 12px) + 8px` above the bottom edge. Page
content gets bottom padding equal to the bar's height plus that gap, so the
last row can scroll clear of the bar. Left and right insets apply in
landscape.

### Phone scale

In phone mode the tokens change, so everything built on them follows:

| Token | Desktop | Phone |
|---|---|---|
| `--text-body` | 14/20 | 17/22 |
| `--text-body-sm` | 13/18 | 15/20 |
| `--text-heading` | 16/22 | 19/24 |
| `--text-page-title` | 28/34 | 34/40 (iOS large title) |
| `--text-label` (mono caps) | 11/16 | 12/16 |
| `--text-data` | 12/16 | 14/18 |
| `--control-h` | 32 | 44 |
| `--control-h-sm` | 28 | 36 |

Radii, colours and spacing tokens stay. Module stylesheets have many
hard-coded sizes (down to 9px). Phone floors: running text at least 15px,
labels and meta text at least 12px, fields at least 16px, tap targets at
least 44 by 44pt (the visible control may be smaller if its hit area is
44). Hard-coded sizes below the floor get phone overrides in their own
stylesheet; where a token fits, switch to the token instead.

Exempt from the size floors in this project (they are rebuilt in project 4,
or are text, not controls): Calendar's week and day grids, advanced-list
table cells, the Canvas editor, the Notes editor's internals (toolbar, block
handle, its own menus), the advanced Flows editor, links inside running
text, and controls inside intended sideways chip rows. They must still not
overflow the page, and their fields must still be 16px. The audit lists
them separately rather than as failures. *My call.*

### Text size

Pinch zoom goes, so phone mode follows the iPhone's own text size setting:
the root size comes from WebKit's `-apple-system-body` font, which scales
with iOS Dynamic Type, with the phone scale defined relative to it (17px at
the default setting). Layouts must survive the largest standard size.

### Zoom and sideways movement

- Fields at 16px or more in touch mode (no focus zoom).
- `touch-action: manipulation` on the document (no double-tap zoom, no tap
  delay). Pinch zoom blocked in phone mode by cancelling Safari's
  `gesturestart` / `gesturechange`; Canvas keeps its own pinch on its stage.
- `overflow-x: clip` on the page roots, and every overflow the audit finds
  fixed at its cause (usually a missing `min-width: 0` or a fixed width), so
  content isn't silently cut off. Intended sideways scrollers (chip rows,
  wide tables) stay, inside their own container.
- `100vh` (11 places) becomes `100dvh` with a `100vh` fallback: on iPhone
  `100vh` is taller than the visible screen.

### Floating bar (replaces the phone tab bar)

As in mockup option B, at the reduced size Fergus approved (56pt tall,
16px radius):

- One bar: Today, Search, Apps (icon over a mono uppercase label, the
  current one in the accent colour).
- Capture: a separate 56pt accent square to its right.
- Floating layer styling: `--pop-bg`, `--blur-pop`, `--shadow-pop`, a
  `--line-200` border.
- Hidden while the keyboard is open and while a sheet covers it.

Until projects 2 and 3 land: Today opens Lists' existing Today page
(`/lists/today`, which already shows items due today and overdue), and the
Capture button is not shown. Builder's call how the slots are wired so
projects 2 and 3 only change the targets.

Search opens the existing global search palette as a full-screen phone
sheet. Apps opens the app drawer.

### App drawer

A bottom sheet: a "Find an app" search field (filters as you type), then
every enabled app in a four-column grid of 60pt icon tiles with names, in the
user's app order, then Settings. No Recent row (Fergus's call). Tapping an
app opens it where you left it (the shell already remembers each app's last
address). Replaces the More sheet.

### Top bar

- Height 44pt plus the safe area. Left: the sidebar button when the app has a
  sidebar; on a page deeper than the app's start, a back chevron instead
  (back in history, or to the parent crumb when there's no in-app history).
- Middle: the current page's short title, truncated.
- Right: the page's actions, which must fit at 393pt without cutting the
  title to less than about ten characters. `PageFrame` takes actions as one
  block of nodes (about 93 pages), so there is no automatic splitting: a
  shared "…" overflow component (an action sheet on phones) is added, and
  only the bars that fail the audit at phone width are changed, page by
  page. Segmented view switches (Calendar's M/W/D/A, Projects' Cards/List/
  Board) move out of the bar to a row under the title on phones; a primary
  text button becomes its icon. No cross-app actions refactor. *My call.*
  Calendar's bar today cuts its title to "Calen…" with view buttons about
  20px wide.
- Pages with a large title show it in the page; the top bar title fades in
  once it scrolls under the bar (iOS behaviour). Builder's call whether this
  is in the foundation or only where it's cheap.

### Sidebar drawer

- Opens from the top bar button, from the left, full height, `min(86vw,
  320px)`, over a scrim. Tapping the scrim or swiping left closes it, as does
  choosing an item (already the case on route change).
- Rows 44pt, 17px text.
- Row actions (`.tree-actions`, revealed by `:hover` with `display`) are the
  cause of the double tap: iOS uses the first tap to apply hover when hover
  changes what's shown. On touch the actions sit behind a "…" button on each
  row (or a long press), never hover.

### Touch rules (all apps)

- Anything revealed by hover (41 places found, e.g. Finance row actions,
  Home widget tools and gallery buttons, Notes image bar, code copy, table
  add, sidebar row actions) is either always visible on touch or moved behind
  a "…" / long press. Hover rules that change visibility, display or opacity
  go inside `@media (hover: hover)`.
- Pressed state: `:active` feedback on buttons and rows; the grey tap flash
  off (`-webkit-tap-highlight-color: transparent`).
- Chrome text (bars, buttons, tabs) isn't selectable and has no long-press
  callout; content text stays selectable.
- `overscroll-behavior` contains scrolling inside sheets and the drawer, so
  the page behind doesn't move.

### Swipe back

A swipe from the left screen edge (within 20pt) goes back, with the page
following the finger and a parallax reveal of a plain backdrop (not the
previous page, which isn't kept rendered). Only when there's an in-app page
to go back to. Off inside Canvas boards, Notes' editor while selecting, and
any element that claims horizontal gestures (`data-own-swipe`). Builder may
simplify the animation; the gesture itself is a goal.

### Sheets and the keyboard

- `Modal` already becomes a bottom sheet on phones; it gains a grab handle,
  swipe down to dismiss, and keyboard awareness.
- Keyboard awareness: a shell hook watches `visualViewport` (resize and
  scroll) and sets `--kb` (the keyboard's height) on `<html>`; sheets sit at
  `bottom: var(--kb)` and limit their height to the space above it; the
  focused field is scrolled into view inside the sheet.
- `Popover` / `Menu` on phones render as action sheets from the bottom
  (title, options as 50pt rows, Cancel), not anchored to the trigger. Lists'
  own popover copy follows the same rule. Pickers that need their anchor
  (date pickers, colour pickers) become sheets with the picker inside.
- Not in this project: the Notes editor's floating pieces (the `/` menu,
  the `[[`/`@` picker, `FormatBubble`, the link popover). They are anchored
  to the caret and the BubbleMenu must stay mounted; reworking them is part
  of the Notes touch editor in project 4. Notes' page-level menus (page
  options, the tree's menus) do follow the rule. *My call.*
- `useDialog()` confirm, prompt and choose render as iOS-style alerts or
  sheets on phones.

### Phone audit

A script that signs in to a test server and visits every app's main pages at
393 by 852 with touch emulation, with seeded content in every app (empty apps
hide most problems), and reports per page: sideways overflow and its cause
elements, fields under 16px, tap targets under 44pt, text under the floor,
hover-only controls, console errors; and saves screenshots. Run before and
after; its "after" report is part of done. Where it lives (repo dev script
with a pinned dev dependency, or a documented scratch tool) is the
builder's call.

The first run (Cortex as of `387599f`, sparse test data) found, besides
Fergus's list:

- Safe-area insets are 0 everywhere (no `viewport-fit=cover`).
- 41 hover-only controls; the sidebar's is the double-tap cause.
- `100vh` in 11 places.
- Top bars crammed (Calendar's title truncated, 20px view buttons).
- Text as small as 9px (Health, Music); most text 11 to 13px.
- Most buttons under 40pt (Bookmarks: 461 of 616).
- Fields at 13 to 14px in most apps (Lists, Finance, Outfits, Settings and
  others), each a zoom-on-focus.
- No pressed feedback and the grey tap flash.
- No sideways overflow at page level with this data; the overflow Fergus
  sees needs real content to reproduce, which is why the audit seeds every
  app.

## Decided

- Approach A (one adapting app).
- Floating bar option B, at 56pt, with Today, Search, Apps and a separate
  Capture button; app drawer without Recent.
- Today is a page of items due and overdue across lists plus today's events
  (project 3); Capture is an inbox app on desktop and phone (project 2).
- Calendar's phone default is the full month view, and Notes gets full touch
  editing (project 4).

## Left to the builder

- How phone mode is wired between the hook and CSS, beyond `data-phone`.
- Icon generation (script or committed PNGs) from the existing mark.
- Whether the large-title-to-bar fade is foundation work.
- The swipe-back animation's detail.
- Where the audit lives.
- Order of the per-app sizing fixes, as long as the audit's after-report
  shows every app above the floors.

## Open checks on a real iPhone

Things only Fergus's phone can confirm, checked at the end of the build:

1. Safari's bars no longer appear when switching apps (re-add the app to the
   home screen after the manifest lands: iOS reads it only when adding).
2. The icon and name on the home screen.
3. Pinch and double-tap zoom gone; fields don't zoom.
4. Sheets above the keyboard; the floating bar clear of the home indicator.
5. One tap opens sidebar items; tapping outside closes the drawer.
6. Text follows the iPhone's text size setting.
