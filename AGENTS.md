# cortex — context for AI assistants / new contributors

Cortex v2 is a suite of self-hostable personal apps (modules: Notes, Lists, Calendar, Finance,
Watchlist, Books, Recipes, Canvas, Health, Bookmarks, Flows, Outfits, Music, Projects, Capture, Today…) built as **one modular monolith**: one
repo, one Docker image, one database. Home dashboards pull widgets from every
module. Full brief: **[docs/v2-architecture.md](docs/v2-architecture.md)**.
Self-hosting: [docs/self-hosting.md](docs/self-hosting.md).

Cortex v0 (the Supabase SPA) was ported and removed; the tag `v0.1.0` marks
its last commit if you need to look something up.

## ⚠️ Gotchas that will bite you

- **One container, two databases.** SQLite (default, `DATA_DIR/cortex.db`) or
  Postgres (`DATABASE_URL`, hosted). Every migration and query must run on
  **both**: portable types only (`text`, `bigint`, `integer`, `real`), no
  jsonb/arrays/enums, upserts via Kysely `onConflict`. Migrations are Kysely,
  keyed `<module>_NNNN_name`. Never edit a shipped one.
- **Kysely 0.29: migrations come from `kysely/migration`**, not `kysely`.
- **Per-user data, no RLS.** Every user-data table has `user_id`. Module code
  reaches it through `forUser(db, userId)` (`packages/core/src/server`). Never
  trust a `user_id` from the client; take it from `c.get("userId")`.
- **Auth is Better Auth** (`apps/server/src/auth.ts`). The first sign-up
  becomes admin, then sign-up is closed unless `ALLOW_SIGNUP=true`. Admins add
  people in Settings → Users (admin plugin). **DO NOT** add an open sign-up
  path. Session cookies are `Secure` only when `CORTEX_URL` is https:
  browsers drop Secure cookies on plain-http LAN addresses, so a phone could
  never stay signed in. Test sign-in at `http://<LAN IP>:8080`, not just
  localhost. `/api/*` other than `/api/auth/*`, `/api/instance` and `/api/health`
  requires a session.
- **Module contract.** Web: `CortexModule` (`packages/core/src/module.ts`),
  registered in `apps/web/src/modules.tsx`. Server: `CortexServerModule`,
  registered in `apps/server/src/modules.ts`. A new module also needs its
  `package.json` COPY line in the `Dockerfile`. A module's `Provider` wraps the
  whole signed-in app (state survives switching apps; other modules can read
  it). Its `settings` sections appear in Settings at `/settings/<module>/<id>`.
  Heavy views should be `React.lazy` (Notes does this) so Home stays light.
- **Workspaces ship TS source.** Packages export `./src/*.ts` directly. Vite
  and esbuild compile them, so there are no per-package builds. The server is
  bundled to one file (`apps/server/build.mjs`). Only `better-sqlite3` stays
  external (prebuilt N-API binaries, musl included).
- **The look comes from Hexium** (github.com/Fergtato/hexium), the design
  system Cortex shares with the user's other apps, installed from
  `vendor/hexium-*.tgz` (commit it, never edit it). **Read
  `node_modules/hexium/GUIDE.md` before building or changing any page.**
  Import components from `"hexium"`. Don't copy its code here or restyle its
  `cx-` classes: a change to the shared look, or a piece another app could
  use, goes in Hexium, gets released, and then Cortex updates. To update
  ("update Hexium"): `npm run hexium update`, work through every "In each
  app" list it prints, compare with the guide, check 1280px and 393px.
  `packages/ui` (`@cortex/ui`) holds only what is Cortex's own: the logo and
  the v0 styles (`compat.css`, `tree.css`).
- **Theme adaptability.** UI uses only `hexium` components and CSS
  variables. Themes are JSON (`themeSchema`); values are regex-whitelisted
  before they become CSS variables. Spacing is customisable only via
  `data-density`. The built-in themes live in Hexium. Only Dark, Light, Graphite and Paper are
  in the main bundle; the rest is a lazy chunk (`loadThemeCatalog()`, used
  by `useAvailableThemes`). Themes sharing a `family` are one card with
  variants; `follow` picks the family's light or dark variant with the
  system, and the pre-paint cache then holds both. A theme's `look`
  (bevel/thick edges, CRT glow, scanlines, capitals, textures) becomes
  `data-*` attributes that only set custom properties (Hexium's `looks.css`);
  every scope sets every attribute so previews never inherit the page's
  look. Third-party palettes keep their names and a `credit`; never copy a
  brand-licensed theme (SolidCraft's are). The Appearance page is lazy.
- **Design system, not TUI.** v2 follows Hexium's guide, which began as the
  Cortex design system: machined 2/4px radii for
  controls, `--radius-md`/`--radius-lg` (6/10px) for larger surfaces (themes can
  choose `square` or `soft`), mono uppercase labels, one accent colour. Depth
  only on floating layers (menus, popovers, modals, toasts, the palette) via
  `--shadow-pop` / `--shadow-modal`, `--pop-bg` and `--blur-pop`; pages, panels
  and cards stay flat, no glows. Derived tokens: `--fill-hover/-active/-strong`,
  `--pop-bg/-line`, `--input-line`, `--scrim`, `--focus-ring`. v0's "monospace
  everywhere, radius 0" rule no longer applies.
- **Floating UI** uses the shared primitives in `hexium`: `Popover`/`usePopover` (portalled to `<body>`,
  flips and clamps to the viewport, follows scroll), `Menu`/`MenuItem`/
  `MenuSeparator`/`MenuTitle` (keyboard), `Modal` (sm/md/lg/xl, a bottom sheet
  on phones, focus trap), `useFocusTrap`, `EmptyState`, `Skeleton`, `Spinner`.
  They share a layer stack, so Escape closes only the top one; `useDialog`
  renders the same way. Never put a `position: fixed` menu inside page content
  without portalling it. Lists (`components/Popover.tsx`) and Notes
  (`editor/Popover.tsx`) have module-specific versions built the same way.
- **Phones** (≤639px, `PHONE_QUERY`): `installPhoneMode()` sets
  `data-phone` on `<html>`; components read `usePhone()` (`hexium`).
  `phone.css` holds the phone tokens (body 17px, page title 34px, controls
  44px; Dynamic Type through `-apple-system-body`) and the floors: running
  text 15px (aim for 16), labels 13px, fields 16px (iOS zooms below that), tap targets
  44pt. A control drawn smaller gets an invisible `::before` hit area that
  reaches 44pt. Exempt: Calendar week/day grids, advanced-list cells, the
  Canvas editor, Notes editor internals, the advanced Flows editor, links in
  running text, sideways chip rows. Phone rules go in each module's own
  stylesheet inside `@media (max-width: 639px)`.
  - **Touch has no hover.** A control revealed by `:hover` sits inside
    `@media (hover: hover)`, with a `(hover: none)` block showing it at rest;
    `test/hover.test.ts` fails otherwise.
  - **Layers are sheets.** Popovers, menus and modals open as bottom sheets
    on phones (`Popover sheet={false}` opts out), above the keyboard:
    `installKeyboardInset()` sets `--kb` and `data-kb`. Every layer joins the
    stack (`useLayer` / `pushLayer`), which sets `data-sheet-open`; the
    floating bar hides while a layer or the keyboard is open. Use `100dvh`
    after any `100vh`, and `--safe-top` / `--safe-bottom` near the edges.
  - **Status bar.** `apple-mobile-web-app-status-bar-style` is `default`,
    never `black-translucent`: on iOS 26 that blurs the top of the home
    screen app and leaves the page a status bar short of the bottom. The
    page starts below the status bar (`--safe-top` is 0 there), and iOS
    colours the status bar from the opaque, sticky `.cx-top`. iOS reads the
    tag when the icon is added, so a change needs the app re-added.
  - **Navigation.** The rail is hidden; the shell shows a floating bar
    (the app's sidebar button on the left, Today (the Today app at `/today`,
    else Lists' `/lists/today`), Search, Apps, plus Capture
    on the right when that module exists, which opens the capture box and
    shows the inbox count; `barSlots` in `apps/web/src/phone/apps.ts`) and
    the app drawer. The top bar has no
    sidebar button on phones. Page content clears the bar with
    `--page-bottom`. Pages below an app's start show a back button top left
    (`backTarget`: history when the previous page was in the same app,
    else the parent crumb) and page actions fold into `OverflowMenu`. Swiping from the left edge goes
    back (Hexium's `attachSwipeBack`); anything that uses horizontal swipes or
    pinches itself sets `data-own-swipe` / `data-own-pinch` (the Canvas
    stage does). The router keeps a history index for `canGoBack`.
  - **Tabs and filters.** A `Segmented` with four or more options, or with
    counts, takes `fold="always"`: a dropdown on phones.
  - **Checking.** Needs a server with `WEB_DIST` set (restart it after each web
    build). `npm run phone:seed` fills a test account, `npm run
    phone:audit` (`--large-text`, `--desktop`) screenshots every app at
    393×852 and lists overflow, small text, fields and targets, and
    hover-only controls. Never point either at real data.
- **Settings save guard.** `useSettings().update` is a no-op until the
  settings query has loaded. Keep that guard on any new persisted state: saving
  defaults over unloaded data destroys it.
- **Native dialogs forbidden.** Use `useDialog()` (`confirm`, `prompt`,
  `choose`) from `@cortex/core`.
- **No secure-context-only APIs.** Cortex is often served over plain http on a
  LAN. Use `newId()` from `@cortex/core`, not `crypto.randomUUID`. Feature-detect
  `navigator.clipboard`.
- **Uploads are same-origin.** `/api/files/:id` sends a sandbox CSP and
  `nosniff`, and serves only images, video and PDF inline. Keep it that way.
- **Choosing a picture is the same everywhere.** Call `pickImage()` /
  `pickImages()` from `@cortex/core`: upload, link (a page link takes the
  page's picture) or search, always ending as a `cortex-file:` ref. Never add
  a bare file input for a picture. The dialog is a lazy chunk
  (`packages/core/src/images`, shown by `apps/web/src/ImagePicking.tsx`).
  `/api/images` (`apps/server/src/images.ts`) searches Openverse and
  Wikimedia Commons through `ctx.outbound`; a result is kept by id, never by
  an address from the client. `OPENVERSE_API_BASE` / `WIKIMEDIA_API_BASE` for
  fakes; keep the licence credits. Don't put `max-height` on the results grid
  itself: Firefox squeezes its rows and tiles overlap.
- **Public hosting is the threat model.** Cortex runs on the open internet
  behind a Cloudflare Tunnel (docs/self-hosting.md), with a shared demo
  login. `apps/server/src/security.ts` holds the request-wide rules:
  - **Network policy is per request** (AsyncLocalStorage `policyScope`, set
    by the session middleware). Only admins follow
    `PROXY_PRIVATE_NETWORKS`; everyone else is always denied private
    addresses. Jobs that fetch a URL someone gave must wrap the work in
    `ctx.asUser(uid, fn)` (Calendar's refresh does). `isPrivateAddress`
    unwraps IPv4-mapped/NAT64/6to4 forms; keep its tests passing.
  - **Demo accounts** (`DEMO_EMAILS`, `apps/server/src/demo.ts`): no
    connections/proxy (`noDemo`), no AI (`pick()` returns null), 5 MB/50 MB
    upload quota (`files.ts`), account changes refused in the Better Auth
    `before` hook (`DEMO_LOCKED`), outbound capped. The nightly reset copies
    every row with that `user_id` from every table (introspected), so a new
    table with `user_id` is covered automatically. Never key demo state on
    anything else. `c.get("isDemo")` / `useIsDemo()` hide entry points.
  - **CSP on HTML** (`contentSecurityPolicy`): scripts only from self plus
    the sha256 of each inline script in `index.html`, computed at boot.
    Adding an iframe host (embeds) means adding it to `FRAME_HOSTS`; never
    add `'unsafe-inline'` or `'unsafe-eval'` to `script-src`.
  - **Auth**: the first sign-up is refused when it carries the trusted IP
    header (it came through the tunnel). Rate limits key on
    `TRUSTED_IP_HEADER`. Two-factor sign-in is Better Auth's `twoFactor`
    plugin (Settings → Account, the code step in `AuthGate`).
  - **Origin check** on API writes, **body limits** (64 KB auth, upload
    size for files, 50 MB otherwise) and `app.onError` without stacks.
- **The API proxy is an SSRF surface.** `/api/proxy` reaches any URL a
  connection names. Private addresses are blocked (per the network policy
  above) inside the socket's `lookup`.
  Never switch it to `fetch()` or a pre-check DNS lookup: both reopen DNS
  rebinding. Tokens are write-only (AES-GCM with `CORTEX_SECRET`). Changing
  that secret makes stored tokens unreadable. Module servers that fetch a
  URL a person typed (the Plex import) or a public API (exchange rates) use
  `ctx.outbound`, which goes through the same guard. Never `fetch()` those.
- **AI is bring-your-own** (Settings → AI, `apps/server/src/ai/`). Three
  wire formats cover every preset: `anthropic`, `openai` (also OpenRouter,
  Ollama, LM Studio, custom) and `gemini`. Each person's connections live
  in `ai_connections`. Keys are AES-GCM encrypted and write-only. An
  admin's `shared` connection is the fallback for people without their own.
  Modules use only `ctx.ai.complete / stream / json` and keep prompts in
  their own `server/ai.ts`. Never call a provider directly or from the
  browser. `json()` extracts and validates, and retries once. Streamed
  module routes return chunked `text/plain` that ends with
  `"\u0000ERROR:<msg>"` on a mid-stream failure; read it with
  `streamText()` from `@cortex/core`. Hide AI entry points when
  `useAiStatus().data.available` is false. In Notes, the selection
  `BubbleMenu` must stay mounted, inside its own wrapper element. Tippy
  moves its node to `<body>`, so unmounting it, or React inserting a
  sibling before it, crashes React. AI output goes through `lib/markdown.ts` →
  `insertContentAt`.
- **Widgets.** Modules contribute `WidgetDef`s (`CortexModule.widgets`).
  Widgets get `{ widget, dash, editing }` and change the dashboard only through
  `dash.patchWidget` / `dash.setWidgets`, never another module's store. Lazy
  widget components are fine (Suspense in `WidgetFrame`). Keep v0 type ids
  unchanged; namespace new ones (`finance.x`). Widgets fit their box: no
  scrollbars except genuinely long interactive lists (`WidgetScroll`). The
  toolkit is in `@cortex/core` `widgets.tsx` (styles in Home's `home.css`):
  `WidgetHeader`, `WidgetEmpty`, `WidgetSkeleton`, `WidgetScroll`, `WidgetStat`,
  `WidgetSparkline`, sizing hooks `useWidgetSize` / `useFitRows` /
  `useFitCount`, settings controls `Setting*` / `SettingsSection`, and config
  readers `numConf` / `boolConf` / `oneOf`. Colours come from `--wg-accent` and
  theme tokens; `useWidgetChrome().preview` means "gallery preview: no
  navigation or writes". `WidgetInstance.frame` (title, showTitle, accent,
  style) belongs to Home; widgets keep their own options in `config`.
  Gallery fields on `WidgetDef`: `description`, `keywords`, `minSize`,
  `maxSize`, `preview` (`"live"` renders the real widget scaled and inert, so
  only for widgets that look right with no config), `app`. Home internals:
  `layout.ts` (pure grid maths), `templates.ts` (unknown widget types are
  dropped), `server/outside.ts` (weather, places and RSS feeds through
  `ctx.outbound`, cached; `OPEN_METEO_BASE` for a fake).
- **Keep the main bundle small.** Import colours from `@cortex/icons/colors`
  and render icons via `@cortex/icons/lazy` outside lazy chunks. A plain
  `@cortex/icons` import pulls the ~1 MB catalogue into the main bundle.
  Notes views and widgets are separate lazy chunks.
- **Finance money is integer minor units** (`bigint`). Never store floats. Use
  `parseMoney` / `formatMoney` (`modules/finance/shared/money.ts`), which take
  currency digits into account (JPY 0, BHD 3). Wrap anything read from SQL in
  `num()`, because Postgres returns bigint and SUM as strings.
- **Finance transfers** share a `transfer_id` on both halves and are left out
  of income, spending and budgets. Imports never link silently:
  `server/transfers.ts` suggests pairs (same currency: opposite amounts within
  3 days; exchanges: same day and "exchang" wording) for review, and rejected
  pairs live in `finance_transfer_ignores`. Multi-currency totals convert at
  today's ECB rates (`/finance/rates`, `convertMinor`); budgets stay in the
  base currency (switching it offers to convert them). IOUs
  (`finance_ious`) count in net worth while open. Their linked transactions
  carry `iou_id` and are excluded from income and spending, like transfers.
- **Finance recurring payments** (`shared/recurring.ts`, pure): money out to
  the same normalised payee at a steady weekly–yearly rhythm. Detection runs
  on request, cached per person by a transactions/choices signature; only
  confirm/dismiss is stored (`finance_recurring`). Feeds `/finance/recurring`,
  the Calendar agenda and the Upcoming payments widget.
- **Finance CSV import** logic lives in `web/csv.ts` (parsing, presets,
  column roles, `applyMapping`), separate from the UI. Rows dedupe on
  `(account, external_id)`, and the hash scheme must stay stable or
  re-imports duplicate rows. The Balance column sets the opening balance so
  Cortex matches the bank. Test with real exports, not only the fake fixture.
- **Charts follow the dataviz rules**: single series in `--data-1`, the
  highlighted period in `--data-2`, bars at most 24px with a 4px rounded end,
  a tooltip per mark, and a table as the accessible view. Never a dual axis.
- **Module prefs** live in `UserSettings.modules[id]`; use `useModulePrefs`.
- **Watchlist ↔ TMDB**: only the server talks to TMDB (`modules/watchlist/server/tmdb.ts`,
  cached and mapped). Never put the key in the browser or call TMDB from web
  code. Images come from `config.imageBase`. Test against the fake TMDB via
  `TMDB_API_BASE` / `TMDB_IMAGE_BASE`. TMDB's terms require the attribution
  shown on the setup screen; keep it. Poster cards file a title in one click
  (status buttons); clicking a poster opens its page and the eye button
  (top left) opens `PeekModal`. Where to watch (`/tmdb/providers`, from the
  same cached details call) is JustWatch data: keep the "Data from
  JustWatch" credit. Per-person prefs (region, languages, hide foreign,
  hide watched) live in `UserSettings.modules.watchlist` (`usePrefs`).
  `useFeedQuery` adds `region`/`langs` to feed requests, and the server
  applies them only to feeds (never search or anime). With `langs`, a feed
  page reads two TMDB pages so it isn't half empty. Hide watched filters on
  the client in `MediaRow`/`MediaGrid`; pass `keepWatched` for the library,
  lists and search. Discover's skips persist in `watchlist_dismissed`.
  People have their own page (`/watchlist/person/<id>`). "Up next" is `queue_pos` on entries (`/queue` routes, `web/queue.tsx`);
  completing or stopping a title, or catching up on a show, clears it.
  Discover's "Watched…" on a show marks seasons with `mark-all { upTo }`.
  Statuses: watchlist, watching,
  completed, dropped (shown as "Stopped", never revived by `recomputeTv`).
  `isContinuing` / `isCaughtUp` decide Continue watching. Search fallbacks
  live in `server/fuzzy.ts`; test them against real TMDB.
- **Watchlist extras** (`server/extras.ts`): collections, keywords
  (Discover takes `?keyword=`), release dates per region, streaming
  availability (`/tmdb/availability`, ≤60 titles, concurrency 8) and the
  Home trailers row (`/tmdb/trailers`, cached hourly). Pages:
  `/watchlist/lists`, `/lists/:id`, `/collection/:id`, `/keyword/:id`.
  Prefs add `gridSize` (s/m/l → `--wl-card`), `defaultSort`, `streamBadges`
  (Settings → Watchlist → Library display). Streaming wording comes only
  from `availabilityOf` / `availabilityLabel`, neutral. Trailers play only
  in `TrailerModal` (`web/player.tsx`, youtube-nocookie). Discover and the
  Home hero preload the next three backdrops; keep it. Skeletons `.wl-skel`,
  empty states `.wl-blank`.
- **Watchlist media servers** (`server/integrations.ts`, Settings →
  Connections, category Media): `watchlist_connections` (kind seerr /
  jellyfin / plex; keys AES-GCM, write-only), every call through
  `server/net.ts` `call()` (ctx.outbound with idle and total timeouts,
  `IntegrationError`). Imports and syncs write watches only through
  `server/history.ts` `planWatches` / `applyPlan`, which skip events
  already logged. Seerr: `seerrOnWatchlisted` requests a title when it is
  added (skips requested/available) plus a request button, and one per season
  (`seerrSeasons`; the body's `seasons` is refused when malformed, never read
  as "all"). Jellyfin: job
  `watchlist.jellyfin-sync` inside `ctx.asUser`, per-person cursor. Plex:
  sign-in by PIN, no stored token, so manual import only; a scan is an
  in-memory task the page polls (never one long request: the tunnel cuts
  at 100 s). Use the shared server's own `accessToken`, local addresses
  only when `publicAddressMatches`, and read watched state from library
  items (`unwatched=0`), never the admin-only history endpoint (friends
  without Plex Pass can't read it). All refused for demo accounts. Tests
  use fakes via `PLEX_TV_BASE` / `TMDB_API_BASE`. Web `api()` errors can
  have an empty message: show them with `errorMessage()` (`web/media.ts`).
- **Books** (`modules/books`): only the server talks to Open Library
  (public, keyless, via `ctx.outbound`, cached in memory); covers load in the
  browser from covers.openlibrary.org. Keep the "Book data and covers from
  Open Library" credit. One `books_library` row per work (`OL…W` key) with
  status want/reading/read/dropped, 1–5 stars, pages read and dates; filing
  a book snapshots its title, authors, cover and pages. My library draws read
  books as spines (size from pages, colour hashed from the title, from the
  palette in `UserSettings.modules.books.spinePalette`, `web/palettes.ts`,
  validated; "cover" samples covers in the browser and caches them in
  `cortex.books.coverColours`).
  Collections (`books_collections`, `books_collection_books`,
  `web/collections.tsx`) hold their own snapshot of each book, so a book
  needn't be in the library to be in one.
- **Recipes** (`modules/recipes`): queryable fields (title, favourite,
  cook_count, last_cooked) are columns, and the card is one JSON `data`
  column validated by zod in `server/index.ts`. The whole cookbook loads at
  once and search and filters run in the browser. `shared/types.ts` holds
  `parseIngredient` / `formatQty` (scaling) and `schedule()`, the timeline:
  a step starts when the cook is free and its `after` step is done, and a
  `handsOff` step frees the cook as soon as it starts. The hero is a
  `cortex-file:` photo (`pickImage` at 3200px for sharp banners) or empty (one generic placeholder; old `art:` values
  mean the same). Photos are cropped only by CSS, centred on `heroFocus`.
  Link import (`server/import.ts`) reads schema.org JSON-LD only, through
  `ctx.outbound`, and saves the photo with `ctx.files.save`. It returns a
  draft that the editor opens unsaved. Cook mode lives at `/r/<id>/cook`.
  Wake Lock needs HTTPS, so it's feature-detected. Ingredient ticks live in
  localStorage, per browser. Starter recipes: `scripts/recipes-data.mjs`
  and `scripts/seed-recipes.mjs`.
- **Canvas** (`modules/canvas`): infinite whiteboards. Each board is one
  row with one JSON `data` column (items + edges), validated by zod in
  `server/schema.ts`. Saves send `baseUpdatedAt`; a stale save gets 409 and
  the page offers to reload or keep its version. Never drop that check.
  The viewport is remembered per device in localStorage, not saved. The
  editor is our own: `web/editor/Stage.tsx` (transformed HTML layer for
  items, SVG layer for edges, all gestures), `state.ts` (immutable
  document + undo history; a gesture checkpoints once), `geometry.ts`
  (viewport maths, anchors, edge routes), `items.tsx` (the `KINDS`
  registry: one view per kind, and the place other apps' cards will plug
  in). A colour is a theme token (follows the theme) or a validated
  `#rrggbb` (the standard palette and custom picks, fixed in every theme);
  always render through `css()` / `tint()`. Notes, highlights and shape
  fills show the colour exactly as picked (no tinting) with `onColor()`
  text (black or white by contrast); frames stay a faint tint. "Set as default" stores a
  per-kind style in Canvas prefs (`editor/defaults.ts`); every field is
  checked there, because a bad value copied into a board makes the server
  reject its saves. Curved and elbow lines keep an optional `bend`
  offset from the automatic route. Video and link embeds stay inert until
  played, so iframes never swallow drags. Mermaid is a lazy chunk
  (`editor/mermaid.tsx`), `securityLevel: "strict"`, themed from the CSS
  variables in force and redrawn when the theme changes. Link cards unfurl
  through `ctx.outbound` and save the picture with `ctx.files.save`;
  a link that is itself a picture comes back `isImage` and becomes an
  image item. Drops prefer an `<img>` in the dragged HTML over the
  uri-list, which holds the surrounding link when the image is inside one.
  The wheel always zooms; right or middle drag pans. The stage cancels
  `pointerdown`, which suppresses `mousedown`, so anything that must see
  the middle button (the guard against Linux's middle-click paste) listens
  to pointer events. Attached line ends always store the side they were
  drawn to; the board's `sides: "fixed"` decides whether `edgeGeom` uses
  it or picks the facing side. Text styling is whole-item (`TextStyle`,
  rendered by `textCss()`); the handwritten font (Caveat) is a fontsource
  import in `canvas.css`. Icon items use the shared catalogue through
  `@cortex/icons/lazy`, and the chooser is its own chunk
  (`editor/icons.tsx`). Filled images may carry `focus` {x, y} for
  `object-position`; the style panel's FocusPicker saves it once on
  release. `.cv-world` gets `will-change: transform` only while the view
  moves (Stage clears it ~180 ms after), because a permanent hint makes
  the browser scale a bitmap and blur text when zoomed in. Sticky notes
  are the one place shadows are allowed (a paper peel under the bottom
  corners); `.cv-item` isolates its stacking so they sit under the note.
  Export (PNG/SVG of the board or the selection) is `editor/export.ts`, a
  lazy chunk using html-to-image's `toSvg` on the live DOM at 100% zoom;
  selection UI is filtered out. PNG is rasterised by our own code
  (`rasterise`), never `toPng`: html-to-image 1.11 hangs forever when
  `img.decode()` rejects (big boards). It keeps 2x where the canvas limits
  allow (16000px side, 64 MP), steps down otherwise, and times out with a
  message instead of doing nothing. Its SVG is HTML in a foreignObject. html-to-image
  skips filters and styles on SVG children, so export hides SVG chrome and
  inlines paint on every shape: new SVG chrome must join the `UI` selector.
  The page may only fetch its own origin, so pictures from other sites
  (video posters, image links) come through `GET /canvas/image`
  (`ctx.outbound`, raster only) as data URLs for the export.
  "Turn into shapes" handles flowcharts only:
  nodes, links and subgraphs come from Mermaid's parse, positions from a
  hidden render (`flowchartToShapes`).
- **Lists** (`modules/lists`): two list types in one collection
  (`lists_lists`: folders, list headers, and an advanced list's whole
  table in its `data` JSON). *Advanced* lists are the table-style lists
  moved from Notes; their code keeps `database` / `db` names, and their
  widget type ids (`db-view`, `list`, `metric`, `habit`, `chart`, `form`,
  `button`) are unchanged so dashboards still resolve. *Simple* lists are
  rows: `lists_sections`, `lists_items` (one level of subtasks via
  `parent_id`), shared `lists_labels` + `lists_item_labels`. Every read and
  write goes through `server/service.ts`, and validation lives in
  `shared/schema.ts`: a future REST API (token auth) must call the same
  service, never the tables. Dates are floating local `YYYY-MM-DD` (+
  optional `HH:MM`); the client sends its own `today` because the server
  doesn't know the time zone. Ticking a repeating item moves it to
  `nextDue()` and leaves it open. Quick add lives in core
  (`@cortex/core/quickadd`, re-exported by `shared/quickadd.ts`) so
  Calendar shares it; it is pure and tested; short weekday names only
  count after "on" so "sun cream" stays text, and `{ events: true }` adds
  ranges ("1-2pm") and durations ("for 90 min") for Calendar only. The web store diff-saves the collection to `/lists/sync`
  (same identity rules as Notes); creating rows in a list that was just
  made needs `store.flush()` first, because the server checks the list
  exists. Migration `lists_0002_from_notes` copies Notes lists with the
  same ids; module migrations sort by name, so it checks the old table
  exists. Conversion simple → advanced is server-side and one way.
  Styles: `advanced.css` (moved v0 classes, inside `.lists-root`) and
  `lists.css` (`ls-*`). Both list types share the Notes-style title row and
  top-bar icon actions (`components/ListChrome.tsx`); advanced lists hide
  `DatabaseBlock`'s own head (`noHead`). Column widths are
  `PropertyDef.width`. A column's settings (name, type, wrap, formula,
  sort, hide, insert, duplicate, delete) are one popover
  (`components/database/ColumnMenu.tsx`), portalled to `<body>` so the
  table can't clip it; hidden columns are per view (`hiddenPropIds`).
  Quick-add words also apply when editing a title (`useQuickEdit`);
  dragging an item right of the tick box nests it. Rows drag by their grip
  with pointer events (`simple/rowDrag.ts`), so touch works; never make a row
  `draggable`, because its title input then can't place a caret or select
  text. "/" in the add field offers the list's sections (`sectionHint`,
  `quickAdd`'s `sections` option). Multi-select (`simple/selection.tsx`): Ctrl/⌘ and Shift clicks, a long
  press, or the top bar's Select button; the bar sends one `POST
  /lists/items/bulk` (`service.bulkItems`, one transaction). Lists offers the
  `lists.addItems` action (`web/actions.ts`): it asks which simple list,
  makes a new one if wanted, and skips titles already open there
  (`dueDefault` dates items whose words name no date; the result names the
  `listId`). It shares `lists.simple` (id, name, icon of each simple list).
  Floating menus go through `components/Popover.tsx`; inputs that handle
  their own Escape set `data-own-escape`. Table keyboard: Tab/Enter move
  between cells and past the end add a row (an untouched keyboard row is
  removed on leave); empty cells sort last. "New row" goes through
  `useAddRow` (`components/database/AddRow.tsx`): on phones it opens a sheet
  with every field, since the new row would sit behind the keyboard. Image cells and gallery covers
  show core's image chooser in a popover (`ImagePicker`).
- **Calendar** (`modules/calendar`): `calendar_calendars` (local, or
  `subscription` with a URL) and `calendar_events`. Times are wall
  strings (`YYYY-MM-DD` all-day, else `YYYY-MM-DDTHH:MM`) plus `tz`:
  null = floating (events made in Cortex), else an IANA zone
  (subscriptions). Repeats are one series row (`rrule`, `exdates`) plus
  override rows (`parent_id` + `recurrence_id`); `shared/rrule.ts`
  expands in wall time, then `toIso` converts zoned occurrences, so DST
  never moves 09:00. Edits and deletes take `scope` this / following /
  all and the occurrence's series start; "following" ends the old series
  (UNTIL, or COUNT split) and starts a new one. `/range` pads a day each
  side for zones, so callers filter to their days. `.ics` in/out is
  `shared/ics.ts` (no packages; Windows zone names mapped; 5 MB cap).
  Subscriptions fetch through `ctx.outbound`, refresh from the
  `calendar.refresh` job (each at its own `refresh_minutes`, 15 min to
  daily) and from `POST /calendars/refresh-due`, which an open Calendar
  page calls on open, every 5 min and on tab focus
  (`useLiveSubscriptions`); they record `last_error` instead of
  throwing. Quick add (`web/QuickAdd.tsx`) maps #Name to a calendar by
  name (no match stays in the title). Events are solid in the calendar's
  colour with contrast-picked text. Finance's expected payments are an
  agenda source ("Payments").
  In the week and day grids a finger scrolls, a tap adds or opens, and
  holding still (`HOLD_MS`) picks up an event or starts one to drag out; the
  grid stays `touch-action: pan-y`.
  Phones open on `PhoneMonth` (`web/grids.tsx`): a compact grid with a
  dot per thing, the address's date listed underneath (tapping a day sets
  it), sideways swipes for months (`data-own-swipe`); agenda rows stack
  title over time and place (`DayItems`, `AgendaChip stacked`).
  Subscription events are read-only. All writes go through
  `server/service.ts`. The column is `end_at` (`end` is reserved).
- **Automation contract** (`packages/core/src/server/automation.ts`):
  modules declare `triggers` and `automationActions`; `ctx.events.emit`
  after a successful write, `emitOnce(userId, type, key, data)` for
  time-based events from jobs (`automation_fired`, core migration
  `0005_automation`). Event data is flat camelCase with `title` and `url`,
  dates `YYYY-MM-DD`, times `HH:MM`; a picker value under the same key as a
  trigger param narrows matches. Field `choices(ctx, userId)` run as the
  person. Actions reuse the module's service and validation and are
  `noDemo` when they reach the network. Jobs check
  `ctx.automation.watchers(type)` before polling anything.
  `CortexServerModule.hooks` are public routes at `/api/<id>/hook`, outside
  session and Origin checks (64 KB, 60/min per IP): they must authenticate
  by secret. `start(ctx)` runs at boot and may return a cleanup.
  `ctx.isDemo(userId)`.
- **Flows** (`modules/flows`): simple and advanced flows are the same graph
  (`shared/types.ts`); simple → advanced is one way. Engine
  `server/engine.ts`, with guards: depth 4, self-triggering blocked via
  AsyncLocalStorage `flowScope`, 20 runs/min per flow, 300/h per person,
  turned off after 5 failures in a row (`disabled_reason`). Schedules use
  the flow's IANA zone with `Intl` only (`shared/schedule.ts`), at least 5
  min apart; runs more than 1 h late are skipped. Waits sit in
  `flows_pending`, resumed by a one-minute tick (≤30 days). Webhook secrets
  are stored as sha256 plus encrypted; the path is shown only to its owner.
  The HTTP action goes only through `ctx.outbound`, never for demo
  accounts, and drops host/cookie headers. Runs and notifications are kept
  30 days, ≤1000 runs per person. The advanced editor is its own lazy chunk
  (`web/advanced/Canvas.tsx`); notification toasts poll every 30 s while the
  tab is visible; templates in `web/templates.ts`. Other apps run flows
  through the `flows.list` / `flows.run` actions (`web/actions.ts`); the
  dashboard Action button's "Run a flow" uses them. Portalled pickers
  bubble React events to the canvas, so its pointer handlers ignore
  targets outside the stage.
- **Bookmarks** (`modules/bookmarks`): `bookmarks_items` (unique per person
  on `url_key = urlKey()`; saving again merges tags and collections),
  `bookmarks_categories` (one level via `parent_id`),
  `bookmarks_item_categories`, `bookmarks_item_tags` (`normTag`),
  `bookmarks_content` (sanitised saved page). All through
  `server/service.ts`; zod in `shared/schema.ts`. Unfurling is server-only
  (`server/unfurl.ts` via `ctx.outbound`: OG, Twitter, JSON-LD, then keyless
  oEmbed; one retry with a browser user agent on 403/429/503). TikTok's
  oEmbed and OG images are landscape share cards, so `tiktokCover()` reads
  the portrait cover from the page's `__UNIVERSAL_DATA_FOR_REHYDRATION__`
  (https, `tiktokcdn` hosts only); older TikToks update on "Read the link
  again". `server/html.ts` parses, extracts the article and serialises an allowlist.
  Saved pages render only through `web/sanitize.ts` (DOMParser allowlist).
  The inbox is `status` "inbox": out of All bookmarks until sorted, still in
  search and in any collection it has. `/inbox/import` saves up to 1000 links
  unread (`read_state` "waiting"); `server/reader.ts` reads them three at a
  time inside `ctx.publicOnly`, resumed at boot and by the `copies` job.
  Links already saved are left alone. `shared/links.ts` finds links in text
  and exports (browser HTML, CSV, JSON) in the browser; TikTok's JSON gives
  only the favourites. `web/inbox.tsx` is the one-by-one page (keys: 1-9, /,
  T, R, Enter, S, L, Del, left arrow).
  Local copies: the DB is the queue (`copy_status`, `server/copies.ts`), one
  per person inside `ctx.asUser`, two videos server-wide, resumed at boot.
  yt-dlp (`server/ytdlp.ts`): `execFile`, no shell, fixed args,
  `--ignore-config`, no cookies/plugins/cache, `--use-extractors` limited
  to the site's (the `VIDEO_HOSTS` allowlist; never the generic extractor),
  all its traffic through `ctx.publicProxy()` (`apps/server/src/egress.ts`:
  a loopback proxy with a random password, public addresses on 80/443 only,
  for everyone; sites can name any media host) and `--downloader native`,
  ≤720 on the short side (`-S vcodec:h264,res:720…`: portrait videos
  are 1280 tall, and TikTok's 720p is H.265, which browsers can't all
  play), size cap and timeout from `VIDEO_DOWNLOAD_MAX_MB` (300) /
  `VIDEO_DOWNLOAD_TIMEOUT_S` (900), refused for demo accounts. The image
  installs `yt-dlp-core` and `ffmpeg` (~207 MB; `--build-arg
  VIDEO_TOOLS=false` leaves them out; `YTDLP_PATH`, `FFMPEG_PATH`).
  `/bookmarks/add?url=` (`popup=1`) is the bookmarklet's target.
  Pinterest import (`server/pinterest.ts`, Settings → Connections →
  Pinterest): each person's own Pinterest app (ID plus AES-GCM secret) and
  OAuth tokens in `bookmarks_pinterest`, write-only, refused for demo
  accounts; the callback goes to `<Origin>/api/bookmarks/pinterest/callback`.
  An import is a resumable job whose state is that row (`sync_queue` of
  boards, page cursor); calls through `ctx.outbound` inside `ctx.asUser`,
  about one a second, page size 250. A 429 parks it as `waiting` until the
  reset; the `pinterest` job and boot carry on. A daily check (`auto_sync`, `autoDue` in the same
  job) quick-imports the ticked boards, plus boards first seen since the last
  check when `auto_new`; a quick import (`sync_quick`) stops each board at the
  first page with nothing new, since new pins go on top. Each board gets a collection
  (`bookmarks_pinterest_boards.category_id`); `bookmarks_pinterest_pins`
  maps pin → bookmark, so a re-import adds only new pins and a deleted pin
  stays deleted. Pins are inserted directly (no unfurl): remote https
  preview, `source_image` for the download, `origin_url` the pin's own link
  (http/https only). 403 `PINNER_DATA_ACCESS_DENIED` gets the
  business-account message. Fake via `PINTEREST_API_BASE` /
  `PINTEREST_OAUTH_URL`. Scheduled downloads (`server/downloads.ts`):
  collections with `download` (sub-collections included) get copies a batch
  at a time (`DOWNLOAD_PACES`, ≤5 videos a batch, next batch only when the
  last is done), from the `downloads` job; a finished copy replaces a remote
  preview with a local one (`localisePreview`). `GET /storage` sums the
  `files` rows Bookmarks points at. Instagram posts read the public embed
  page (`/p/<code>/embed/captioned/`, `server/instagram.ts`, pure and
  tested): link previews get a square crop, the embed has every photo at
  full size. The first is the preview; the rest go in `gallery` (JSON
  `[{ image, ratio }]`, `readGallery` keeps only `cortex-file:` or https),
  shown as a swipeable strip on the bookmark's page and counted on its
  card. An account can turn embedding off: the embed then has no photos, so
  the picture is `/p/<code>/media/?size=l` (the full first photo, with the
  square crop as `imageFallback`) and there's no gallery. `urlKey` drops an
  Instagram link's whole query (share extras only). Cards: `cardStyle` overlay (details on
  hover, default; on touch the picture alone) or footer; the library draws 150 at a time
  (`useProgressive`), because Masonry isn't virtual.
- **Health** (`modules/health`): every read and write through
  `server/service.ts`, zod in `shared/schema.ts`, tables `health_*` with
  `user_id` (lists as JSON text columns). Weights are stored in kg; lb is
  display only (`toDisplayWeight` / `fromDisplayWeight`). Dates are local
  `YYYY-MM-DD`; the client sends `today`. Core's unauthenticated
  `/api/health` check matches that exact path only: never add `GET /` to
  the module. Exercises: `shared/exercises.json` is free-exercise-db
  (Unlicense) at `EXERCISE_DB_SHA`, served at `GET /health/exercises` with
  an ETag (never bundled), photos from raw.githubusercontent at that
  commit; keep the credit and never copy copyrighted exercise sites.
  Custom exercises have `c-` ids. `shared/plan.ts` `compile()` flattens
  blocks into steps for workout mode (`/health/w/<id>/play`, timestamp
  timers, progress in localStorage `cortex.health.play.<id>` for 12 h);
  the server computes totals and records (Epley 1RM). Food search: Open
  Food Facts via `ctx.outbound` (`server/food.ts`, cached 24 h,
  `OPEN_FOOD_FACTS_BASE`; keep the ODbL credit). Calendar source `health`
  (planned workouts, tickable doses, movable appointments; past doses only
  when logged). `web/index.tsx` must not import `./data` or the views.
  Styles `hl-*` in `web/health.css`.
- **Outfits** (`modules/outfits`): pieces (`outfits_items`) and outfits
  (`outfits_outfits`) are name + favourite columns plus one JSON `data`
  column, validated whole by zod in `server/index.ts` (a PATCH merges, then
  validates). Wears (`outfits_wears`), plans (`outfits_plans`) and trips
  (`outfits_trips`) are rows. An outfit wear snapshots the outfit's
  `itemIds`, so editing or deleting the outfit never rewrites history;
  deleting an outfit trashes its plans with it. The whole wardrobe loads at
  once (`GET /wardrobe`); stats (`wearStats`, cost per wear, "not worn in 6
  months") are worked out in the browser. Prices are integer minor units
  with a currency per piece; Stats counts only the prefs currency
  (`UserSettings.modules.outfits`: `currency`, defaulting to Finance's base,
  and `wearToWash`). Photos are `cortex-file:` refs (`storeImageFile`,
  2000px); an outfit without its own photo shows a flat lay of its pieces
  (`OutfitPicture`). Status owned / wishlist / archived (reason + date);
  laundry clean / laundry / dry-cleaning. Plans are a Calendar source
  (`outfits`); trips build a packing list from their outfits plus extras
  (`packingList`) and send it through `lists.addItems`. Widget
  `outfits.today`. Styles `of-*` in `web/outfits.css`. Later: AI image
  clean-up and outfit previews, weather/season suggestions.
- **Music** (`modules/music`): the catalogue (search, artists, albums,
  charts, genres, 30-second previews) is Deezer's keyless API, server only
  (`server/deezer.ts`: ctx.outbound, ~40 calls per 5 s, cached, mapped so
  pages never see Deezer fields; `DEEZER_API_BASE` for a fake). Preview links
  expire, so `/music/preview/:id` is asked at the moment of playing; one
  audio element for the app (`web/player.tsx`), started only by a click.
  Keep the "from Deezer" credits. MusicBrainz (`server/musicbrainz.ts`,
  one request at a time 1.1 s apart, the Cortex user agent, `MusicBrainzError`
  on 503) turns a Deezer artist into an `mbid` (URL relation first, then an
  exact name match) and lists release groups for choosing albums before an
  artist is in Lidarr; `MUSICBRAINZ_API_BASE` for a fake. Lidarr
  (`server/lidarr.ts`, v1 API, `X-Api-Key`, Settings → Connections →
  Lidarr) is per person in `music_lidarr` (key AES-GCM, write-only, refused
  for demo accounts). `music_artists` is the library: rows added in Cortex
  (`origin` cortex) and rows mirrored from Lidarr (`origin` lidarr), with
  Lidarr's counts (`track_files` of `track_wanted`, size). `library.ts`
  `sync()` (job `lidarr-sync` every 15 min, on connect, and when the library
  page opens stale) upserts by mbid, deletes mirrored rows that left Lidarr
  and unlinks Cortex rows; then `matchMissing` gives unmatched rows a Deezer
  id by exact name (40 a run, once per server run each). Adding sends the
  artist to Lidarr with `addOptions` (monitor preset, or `none` plus
  `albumsToMonitor` for chosen albums); chosen albums are re-applied from
  `pending` at 15 s, 1 min and 3 min while Lidarr fills the artist in. A
  failed send keeps the library row and says so. Removing trashes the row
  and deletes the artist in Lidarr with `deleteFiles=false`: Cortex never
  deletes music files. Album "Request" monitors and searches a Lidarr album
  matched by title, or adds the artist with just that release group. Lidarr can't fetch one track,
  so a song's button (`web/song.tsx`, `requestSong`) asks for its single
  (`findSingle`, never an album of the same name); with none, or when the
  metadata profile leaves singles out, it offers the album and asks first.
  Titles match through `findTitle` (`shared/types.ts`), never by a shared
  beginning: a wrong match downloads the wrong record. `normName` is saved as
  `name_key`, so changing it needs a migration like `0002_name_keys`.
  Navidrome is in Coming soon. Styles `mu-*` in Hexium's `media.css`. Test
  against a fake Lidarr (any server answering the endpoints in `lidarr.ts`).
- **Projects** (`modules/projects`): `projects_projects` (name, stage
  idea/planning/development/deployed, `category_id`, `deadline`, board
  `position` as columns; description, hero, tags, references and the ids of
  its lists, pages and board in one JSON `data` column, zod-validated whole;
  a PATCH merges, then validates) and `projects_categories` (a `--sel-*`
  colour). Deleting a category keeps its projects, uncategorised, and trashes
  both so Undo restores the links. A project's lists
  (`listIds`, any number, simple or advanced) are Lists', its pages Notes pages and its board a Canvas board:
  Projects stores only their ids and makes, deletes and shows them through
  `lists.create`/`lists.remove`, `notes.createPage`/`notes.removePage`,
  `canvas.create`/`canvas.remove`, the `lists.list`, `canvas.thumb` and
  `bookmarks.card` embeds and the `notes.pages`, `canvas.boards` and
  `bookmarks.items` shares. It never imports those apps. A list is in one project at
  most: `POST /place-list` moves it (the `projects.placeList` action, used by
  Lists' sidebar drags and "Move to…"). `readData` folds the older
  `todoListId` / `shoppingListId` fields into `listIds`. It shares
  `projects.groups`; Notes and Canvas read it with core's
  `useProjectGroups` (`linked.tsx`), and Lists with its own folding
  `ProjectTree`, to draw a Projects section in their
  sidebars and leave those items out of the main tree, so without Projects
  everything is where it was. References: links, pictures (uploads or https)
  and videos (YouTube thumbnails from i.ytimg.com), plus attached bookmarks;
  nothing is unfurled. Filters live in the query string (`view`, `sort`,
  `stage`, `cat`, `tag`, `q`, `overdue`). The board view drags with window
  pointer listeners (the dragged card leaves its column, so capture on it
  would be lost); each card's menu moves it without dragging. Deadlines are a
  movable Calendar source (`projects`, "Deadlines"). Widget `projects.active`.
  Styles `pj-*` in `web/projects.css`; the stage track is the app's one mark.
- **Capture** (`modules/capture`): one table, `capture_items` (text,
  source app/api), through `server/service.ts`. Saves go through the device
  outbox (`web/outbox.ts`, localStorage `cortex.capture.outbox.<userId>`):
  the client picks the id, so a retry after a lost response finds the
  existing row instead of making a second one. Drafts send on mount, focus,
  `online` and every 30 s while any wait; signing out asks first
  (`registerSignOutCheck`, core `user.tsx`). The box opens from anywhere
  through core's `openCapture()` (a window event) and Ctrl/⌘+Shift+Space,
  both handled in Capture's Provider. Send to reaches other apps only
  through actions: `lists.addItems` (with `quickAdd`, so dates and
  priorities apply), `notes.appendToPage` (appends and `store.flush()`es;
  the Notes editor takes in content changed outside it while open),
  `bookmarks.save` and `projects.startList`, plus the `notes.pages` and
  `projects.groups` shares. It shares `capture.count` (Today's line). Filing (`POST /items/:id/filed`, bulk `filed`)
  deletes without Trash and without Undo, deliberately: the text now lives
  in the other app. Deleting goes to Trash. `fileCapture` (`web/file.ts`)
  keeps the capture when the destination fails or is cancelled. Counts on
  the rail, drawer and bar come from `CortexModule.useBadge`. API:
  `capture.list` / `add` / `delete` (the iPhone Shortcut uses `POST
  /api/v1/capture`).
- **Agenda hook**: `CortexServerModule.agenda(ctx, userId, range)` returns
  `AgendaItem`s (core `shared.ts`); `ctx.agenda` gathers every module's
  and drops a failing one. Calendar shows them by source (Lists items with
  `complete` / `move` paths, Recipes meals, Watchlist releases cached 6 h
  per person). Keep agendas quick: Calendar asks on every view.
  `AgendaRange` also takes `tz` (the viewer's zone, for sources with zoned
  times), `overdue` (Lists adds open items due before `from`, ≤200) and
  `sources` (`ctx.agenda` asks only those module ids; Calendar's `/range`
  passes its own list). Calendar's own events are the `calendar` source,
  asked for only by Today: zoned events in `tz`, a multi-day event on each
  day with its time on the first (a timed one's later days say "Continues").
- **Today** (`modules/today`, no tables): `GET /today/day?today=&tz=` asks
  `ctx.agenda` for the shown sources (`shared/types.ts` `TODAY_SOURCES`,
  minus `UserSettings.modules.today.hidden` (Payments and Releases hidden by
  default) and turned-off apps, read on the server) and `buildDay` splits
  and orders it: Lists' overdue first, then timed by time, then by app.
  Rows show when (a time, or how overdue) on the right, not in a column.
  The page sends the browser's day and zone and works them out again on
  focus, so it rolls over at midnight. Ticks are optimistic and kept in
  page state until the page is left; unticking a repeating to-do (Lists
  answers `repeated`) moves it back to its old date. Quick add is
  `lists.addItems` with `dueDefault` and the remembered `listId` (Lists
  shares `lists.simple`); the Capture line reads `capture.count`. API
  `today.get` narrows sources to `call.allowedApps`, like search; its
  `apiNote` says so in Settings → API (`CortexServerModule.apiNote`).
  Styles `td-*` in `web/today.css`.
- **Global search** (Ctrl/⌘+K, or the rail's search button):
  `CortexServerModule.search(ctx, userId, q, limit)` returns `SearchHit`s;
  `GET /api/search` asks every module at once (8 each, 2.5 s timeout, a
  failing one is dropped). Match with `textMatch(column, q)` from
  `@cortex/core/server` (lower() + escaped LIKE, so it's case-insensitive
  and literal on both databases); `snippetOf` cuts the text around a
  match. Hits link to app paths; Notes accepts `/notes/id/<id>` and
  redirects to the name-based path. The palette (`apps/web/src/search/`)
  is a lazy chunk preloaded 4 s after start; keys typed before it focuses
  are buffered into it, and Enter waits for the current words' results.
  A second question, `GET /api/search/catalogue`, asks modules'
  `searchCatalogue` (TMDB, Deezer, Open Library) for things not saved yet;
  its rows go under "More in …", after the person's own, so nothing on screen
  moves. Settings → Apps turns it off (`UserSettings.searchCatalogues`),
  because it sends the typed words to those sites. With an empty box it shows Recent: pages opened on this device
  (`recent.ts`; PageFrame records any page whose last crumb is a title).
- **Shares**: `CortexModule.shares` (`ShareDef { id, useValue }`) +
  `useShared(id)`: read-only data one app lets others see, undefined while
  loading or when the owner isn't installed (behave as if nothing were
  shared). Built like actions. `Sidebar` takes `after` (content after its
  sections) and items take `dot` (a colour square in place of the icon).
- **Embeds**: `CortexModule.embeds` + `useEmbed(type)` let one app show
  another's content without importing it (`EmbedProps`: attrs, update,
  remove). **Actions** work the same way for doing things:
  `CortexModule.actions` (`ActionDef` with a `useRun` hook) +
  `useAction(id)`, undefined when the owner is off (hide the button).
  Input/output types live in core `shared.ts` (`AddItemsInput`). Recipes'
  shopping list (`web/shopping.ts`, `shoppingLines()` sums the same
  ingredient in the same unit) uses `lists.addItems`. `ModuleBackup.fromLegacy` reads a module's data from older v2
  backups where another module held it.
- **Connections** (Settings → Connections, `apps/web/src/settings/
  ConnectionsSettings.tsx`): one library of everything Cortex talks to.
  Modules add live entries with `CortexModule.connections` (`ConnectionDef`:
  id, name, category, `useStatus` hook, a `Component` for its detail page
  at `/settings/connections/<id>` or a `to` path, `adminOnly`). The shell
  adds Web APIs and AI. `connections/catalogue.ts` holds the categories and
  the "Coming soon" entries (no code behind them); building one means a
  real `ConnectionDef` and removing it from `COMING_SOON`. `useStatus` hooks
  run in a fixed order on every render, so they must be cheap (read a
  query the module already has). Watchlist's TMDB, Jellyfin, Plex and Seerr
  live here (`modules/watchlist/web/connections.tsx`), and Music's Lidarr
  (`modules/music/web/connection.tsx`);
  `/watchlist/media-servers` redirects.
- **API** (`apps/server/src/api/`, Settings → API): personal access tokens
  for agents and other apps. Each module lists its operations in
  `server/api.ts` with `defineOp` (`packages/core/src/server/api.ts`: id,
  app, access read/write/delete, method, path, zod input, `run`, `summary`
  for the log, optional `versions`), registered as `CortexServerModule.api`.
  One list is published three ways: REST `/api/v1/…`, MCP (streamable HTTP)
  `/api/mcp`, and OpenAPI `/api/v1/openapi.json`. **A new route is not
  reachable by tokens until an operation is written for it.** Operations
  call the module's own routes in-process as the owner (`call.module`,
  paths relative to the module) or its service; ids come from the token's
  row, never the input. `gate.ts` is the door: bearer only (cookies never
  work there, tokens never work on `/api/*`), re-reads the token and owner
  on every call (off, revoked, expired or banned stops the next call),
  per-token rate limit, https when `CORTEX_URL` is https, demo accounts
  refused. Token calls run with private networks denied, even for admins.
  Two narrow escapes: `ctx.savedConnection(fn)` keeps the owner's own
  policy for addresses the owner saved or the operator set (Seerr, Lidarr,
  Open Library, Open Food Facts, Deezer), never for an address in the
  input; `ctx.publicOnly(fn)` forces deny inside jobs that would otherwise
  take the owner's policy (Bookmarks' local copies). Work resumed later keeps
  it: a Flows wait stores `ctx.privateDenied()` and resumes under `publicOnly`.
  Off limits whatever the
  permissions: admin, users, account, Settings, connections and their
  credentials, AI keys, other tokens (`/api/tokens` is session only),
  backup, emptying or restoring Trash, raw `/sync` endpoints, Flows writes,
  step settings and webhook addresses, widget config. Deletes need the
  token's Allow deleting tick and go to Trash; content-replacing edits
  declare `versions` so the earlier version goes to Trash as "Earlier
  version of …". Search returns only apps the token can read. Activity
  (`api_activity`) keeps a summary, never bodies, for 30 days. Tests: one
  `test/<app>-api.test.ts` per app with `insertToken` (`test/db.ts`); fakes
  on 127.0.0.1 prove the private-network rules.
- **Trash.** Deleting copies the removed rows into one `trash` row per
  request: module code calls `trash({ module, kind, title, rows })` with
  rows read by `rowsWhere` *before* deleting (include children: subtasks,
  label links, overrides, linked transactions). It's request-scoped
  (AsyncLocalStorage) and written only if the request succeeds; the
  response's `x-cortex-trash` header makes `api()` fire `cortex:trashed`
  and the shell shows Undo. Restore re-inserts rows (a row with an `id`
  replaces the current one) into tables prefixed with the module id, then
  fires `cortex:restored`; stores holding data in memory merge restored
  entities with `useOnRestored` + `missingFrom`. `entityRoutes` takes an
  `EntityTrash` to name deleted entities. Settings → Trash keeps 30 days.
  New delete paths must call `trash()`.
- **Time format**: `UserSettings.timeFormat` (auto/12/24, Appearance).
  Format clock times with `formatClock()` / `formatHour()` from core; the
  shell sets the format on render.
- **Date order**: `UserSettings.dateOrder` (day first by default, or month
  first; Appearance), held in `hexium/dates` and set by the shell.
  Format dates with `toLocaleDateString(dateLocale(), …)`, never
  `undefined` (the browser's language: an en-US system gave "Dec 22"); add
  `hour12: uses12Hour()` when a string has a time. Date fields are
  `DateInput` / `DateField` from `hexium`, never `<input type="date">`
  (it follows the browser's language too). Shared code imports
  `hexium/dates`.
- **Sidebar**: the topbar toggle (Ctrl+\) hides it on wide screens,
  remembered per device (`cortex.sidebarHidden`); narrow screens open it
  as an overlay. Pages must keep `.cx-top` as the toggle's next sibling.
- **Placeholder apps**: `apps/web/src/placeholders.tsx` makes `comingSoon`
  rail entries (web only, a "Coming soon" page); the list is empty now that
  Music is built. Building one = a real module under `modules/` replacing its
  entry there, keeping the same id.
- **App order**: `UserSettings.appOrder` (Settings → Apps), applied with
  `orderModules()`. Apps not in it go last, in registry order.
- **Router**: `useRouter()` gives `path` and `search`. Keep shareable filters
  in the query string and `navigate(url, { replace: true })` as they change.
  `PageFrame` remembers each address's scroll position and the shell
  remembers each app's last address, so state in the URL survives switching
  apps and going back. State kept only in `useState` doesn't.
- **Breadcrumbs** take `{ label, to }` for links. A plain first crumb links to
  the app's start automatically.
- **Motion** is short and eased (`--ease-out`, `--ease-spring`,
  `--dur-1/2/3`; `styles.css` "Motion"): topbar sweep, rise-in, grid cascade,
  `CountUp` in `Stat`, `TypeText` (a blur-in reveal) for page titles. Hover
  lifts are at most 1px. Enter animations use fill-mode `backwards`, never
  `both`: an animation that stays applied makes the element a containing
  block, so `position: fixed` children land in the wrong place. Never remount
  page content to replay an animation (Notes needs one stable editor).
  Everything turns off under `prefers-reduced-motion`.
- **Icon picker** (`packages/icons/src/IconPicker.tsx`, lazy): an xl modal
  with categories (`categories.ts`), ranked search with synonyms, recents in
  localStorage `cortex.recentIcons`, and its own colour swatches (`.ip-swatch`).
  The grid is virtual (only rows in view render, `--ip-cell` sets the
  minimum cell) and cells are memoised: keep hover from re-rendering it.
- **Backup.** Every module with data declares `CortexModule.backup`
  (`useBackup`, `fromV0`, `describe`). The shell's Settings → Backup builds
  one v2 file across modules and imports v0/v2 files.
- **Saved backups** (`apps/server/src/backups.ts`, Settings → Backup): copies
  of one person's rows from every table with a `user_id`, on a schedule or by
  hand, in `DATA_DIR/backups`. A new table is included by itself; one that
  holds a secret, a queue or a log goes in `EXCLUDED` (a test checks for
  secret-looking columns). Files are signed for this server and person,
  because restored rows skip the modules' checks.
- **Hide from AI** (`apps/server/src/private.ts`): `runOperation` refuses
  hidden ids and cuts them out of every answer, so API operations get it for
  free. A module with things inside things declares `hiddenWith`. An operation
  that deletes a group must check `call.hidden` first. On the web:
  `useHideFromAi(app, id)`.
- **App pages**: `CortexModule.places` lists an app's own pages as plain
  data. `useApps()` and `findPlaces()` give them to search ("Go to") and to
  links in notes, so a new page goes there too.
- **Log an issue** (`apps/web/src/LogIssue.tsx`, admins only: the rail's flag,
  or the app drawer on phones) files on one of the admin's own simple lists
  through `lists.logIssue`: a section per app, a Fix or Idea label, and the
  page's name and address. The list is `UserSettings.modules.lists.issueList`.
- **Exports**: `downloadFile` and `fileName` from core; `lists.markdown` and
  `notes.markdown` give one thing as Markdown to another app.
- **npm.** Install with `npm install --cache /tmp/cortex-npm-cache`. Pin exact
  versions that are at least two weeks old (`--before=<date>`).

### Notes (`modules/notes`)

- **Folders and smart views.** Folder rows look and behave like Lists'
  (shared `InlineRename` from `hexium`). `notes_folders` (entity table) holds
  one-level folders for top-level pages (`Page.folderId`, ignored when
  `parentId` is set); pages still nest. The sidebar wraps every tree in one
  `PageDndProvider` so pages drag between folders. Recents / Favourites /
  Templates live at `/notes/recents|favourites|templates`; `favourite`,
  `template` and `fullWidth` toggles don't bump `updatedAt`. Page options
  are icon buttons in the top bar (`PageFrame actions`).
- **Page links.** `[[` or `@` opens a picker (`editor/PageMention.tsx`,
  two `@tiptap/suggestion` plugins): pages, New page, and other apps' hits
  from `/api/search`. A page link stores only `pageId` (live title and
  icon; deleted pages show struck through); app links store href and
  name. `LinkedFrom.tsx` finds backlinks by `data-page-id` in pages
  already in memory (no index).
- **Lists moved out.** Notes holds pages only. A page's list block is the
  Tiptap `databaseEmbed` node (name and `dbId`/`viewId` attributes kept so
  old pages work), which renders the Lists app's `lists.list` embed via
  `useEmbed()`. Notes never imports Lists. `/notes/database/…` redirects to
  `/lists/l/…`. The `notes_databases` table is left in place, unread
  (Lists copied it); drop it in a later release.

- **Ported from v0, styled by a variable bridge.** `notes.css` is the v0
  stylesheet trimmed to Notes. `@cortex/ui/compat.css` maps v0 variables
  (`--bg`, `--fg`, `--line`…) onto design-system tokens (shared with Home), and
  `@cortex/ui/tree.css` holds the sidebar-tree styles. Inside Notes v0's
  decorative `--accent` maps to ink. The design-system skin for database
  chrome sits at the end as overrides. Class names are global (only Notes uses
  them). New modules use `cx-*` and must not add to this file.
- **The button reset is `:where(...)`** (zero specificity) so single-class v0
  rules win. Don't raise its specificity.
- **The slash menu is plain DOM on `<body>`**, outside `.notes-root`, so it
  styles itself fully.
- **The URL is the selection.** Paths are name-based (`/notes/page/<ancestors>/<slug>`),
  so a rename makes the current path stale. `LastSelection` (`selection.ts`)
  keeps the item and the page rewrites the URL with `replace`.
- **Images live in `data-src`** in page HTML (`ResizableImage`). Tiptap
  serialises with the live document, so a real `src` makes the browser fetch
  the raw `cortex-file:` ref on every save. Old `src` content still parses.
- **Saves are blocked until the load succeeds**, and a failed load leaves the
  store unloaded (`loadError`), never empty-and-saveable.
- **Backups** go through Settings → Backup (`web/backup.ts` is Notes' hook).
- **Tiptap pinned at `2.27.2`** (`@tiptap/core` resolves to 2.27.3, a v2
  patch). Never v3; React stays on 18 for it. `npm audit` reports
  GHSA-cp6q-959q-f8rh (`mergeAttributes` / `__proto__`) for all of Tiptap 2.
  The fix exists only in v3. Notes only loads the signed-in person's own
  content, so the risk is accepted.
- **One stable editor instance.** Switch pages by swapping content; never
  recreate the editor.
- **NodeView embeds stop propagation** (`onMouseDown`, `onKeyDown`) on
  `<NodeViewWrapper>`. `<NodeViewContent>` adds an extra wrapper div, so CSS
  targets one level deeper.
- **Advanced lists (now `modules/lists/web`):** select options are
  `{id, name, color}` and cells store ids. Old string options are migrated
  on load and import (`storage/migrateDatabases.ts`).
- **View config lives on the view** (filters, sort, groupBy…). Embeds store
  only the view id.
- **Computed properties** (`formula`, `created_time`, `last_edited_time`,
  `auto_id`) are read via `computedCellValue()`, never written to `row.cells`.
- **Incremental diff-save** (`diffMap` in `store.ts`) relies on strict
  immutability: unchanged entities keep object identity. It posts only changed
  and removed entities to `/api/notes/sync` (one transaction per call).
- **Editor menus.** `editor/suggestMenu.ts` builds the `/` and `[[` rows
  once per update; hover only toggles a class and one `mousedown` handler
  picks by `data-index`. Never re-render rows on `mouseenter` (it made rows
  unclickable). `menuBox.ts` places the menu inside the visual viewport,
  so it never opens behind the on-screen keyboard; don't measure against
  `window.innerHeight`, which iOS leaves unchanged. `[[` → New page creates a child of the current page.
- **Blocks.** `editor/blocks.ts` (`BLOCKS`, `turnInto`, `insertBlock`) is
  shared by the `/` menu, the block handle, the toolbar's Insert and the
  bubble; a block hides when its node isn't in the schema, and `insertBlock`
  leaves a paragraph after. `editor/Structure.ts` keeps a trailing empty
  paragraph (outside history) and moves, duplicates and deletes selected
  blocks; embeds are selectable, and `stopEvent` is true only inside
  `[data-nx-own]`.
- **Editor UI.** Floating pieces use `editor/Popover.tsx` (`Popover`, `Menu`
  on `<body>`; `takeFocus` → `[data-autofocus]`). `FormatBubble`
  (`editor/Format.tsx`) is the single mounted BubbleMenu inside
  `.notes-ai-bubble-host`. Colours are `var(--sel-*)`, highlights
  `var(--nx-hl-*)`. Links are `inclusive: false`, `openOnClick: false`;
  `Behaviors.ts` keeps Ctrl/⌘+K from reaching global search. KaTeX is lazy
  (`editor/katex.ts`, trust off); video sources must pass `parseVideo`
  (`FRAME_HOSTS`, `cortex-file:`, https video), checked again on parse. New
  styles are `nx-*` in `editor.css` (scoped `.notes-root .editor-content`),
  never in `notes.css`. Vite's watcher can lose a CSS file after `sed -i`;
  edit in place or restart.

## Developer commands

```bash
npm install --cache /tmp/cortex-npm-cache
npm run dev          # server :8080 (tsx watch, data in apps/server/data) + Vite :5173 (proxies /api)
npm run typecheck    # all workspaces
npm run build        # typecheck + web bundle + server bundle
npm start            # run the built server (set WEB_DIST=apps/web/dist to serve the SPA)
docker compose up -d --build   # the one-container image on :8080
```

## Conventions

- **Branches, never main.** `main` is what's deployed: every push to it
  builds `ghcr.io/fergtato/cortex:latest`, which the TrueNAS app updates
  to. Work on a branch (`feat/…`, `fix/…`, `security/…`), push it, open a
  PR; `ci.yml` (build + audit) must pass, then merge. Branch protection
  enforces it.
- **Atomic Commits**: Commit after each working, verified logical change.
- **Commit Footer**: Every commit message must end with this co-author block:
  ```text
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  ```
- **Copy**: sentence case, terse, instrument-like ("Synced 2 min ago"). No
  exclamation marks, no emoji in UI chrome.

## Key entrypoints

- `apps/web/src/main.tsx`: providers (Query, Router, Dialog, AuthGate)
- `apps/web/src/Shell.tsx`: rail, active module, sidebar, page
- `apps/web/src/settings/`: Appearance (themes), Apps, Account, Connections, Backup, Users, plus module sections
- `apps/server/src/index.ts`: boot order (auth migrate → core/module migrate → routes → SPA)
- `node_modules/hexium/GUIDE.md`: the design rules (theme schema and engine are Hexium's `src/theme/`)
- `packages/core/src/module.ts`, `packages/core/src/server/index.ts`: module contracts
- `modules/home/web`: `index.tsx` (Provider, sidebar, page), `store.ts`, `components/Dashboard*`, `widgets/` (generic widgets); `modules/home/server`
- `modules/watchlist`: `server/` (tmdb.ts client/cache/mappers, index.ts library/stats/upcoming), `shared/types.ts` (types, prefs, regions, movie↔TV genre map), `web/` (views, browse, detail, person, library, components, settings, widgets)
- `modules/canvas`: `server/` (index.ts boards/preview/AI/backup, schema.ts), `shared/types.ts` (board document), `web/` (`views.tsx` home + sidebar, `board.tsx` editor page, `editor/` stage, state, geometry, items, panels, mermaid)
- `modules/recipes`: `server/index.ts` (tables, API, backup), `shared/types.ts` (parsing, scaling, `schedule`), `server/import.ts` (link import), `web/` (`views.tsx`, `recipe.tsx` page + timeline, `cook.tsx`, `editor.tsx`, `plan.tsx`, `importer.tsx`, `hero.tsx`)
- `modules/finance`: `server/index.ts` (schema, API, summaries, import, backup), `shared/` (types, money), `web/` (`views.tsx`, `pages.tsx`, `import.tsx`, `widgets.tsx`)
- `apps/server/src/connections.ts`: connections + the guarded proxy
- `apps/web/src/settings/BackupSettings.tsx`, `ConnectionsSettings.tsx`
- `modules/notes/web/index.tsx` (Provider + lazy views), `views.tsx`, `store.ts`; `modules/notes/server` (tables + `/api/notes`)
- `modules/calendar`: `server/` (index.ts routes, migration, refresh job; service.ts all logic), `shared/` (time.ts zones, rrule.ts, ics.ts, schema, types), `web/` (`views.tsx` page + sidebar, `grids.tsx` month/week/day/agenda, `EventPanel.tsx`)
- `modules/books`: `server/index.ts` (Open Library client through
  `ctx.outbound`, cached; `books_library`; `OPEN_LIBRARY_BASE` for a fake),
  `shared/types.ts`, `web/` (`views.tsx` pages, `shelves.tsx` My library)
- `modules/flows`: `server/` (index.ts routes + tick, engine.ts, builtins.ts, db.ts, schema.ts), `shared/` (types, schedule), `web/` (`views.tsx`, `editor.tsx` simple editor, `advanced/` node editor, `templates.ts`)
- `modules/bookmarks`: `server/` (service.ts, unfurl.ts, html.ts, copies.ts, ytdlp.ts), `shared/schema.ts`, `web/` (library, reader, sanitize.ts)
- `modules/health`: `server/` (service.ts, food.ts), `shared/` (schema, types, plan.ts, habit.ts, exercises.json), `web/` (pages, play mode, widgets)
- `modules/outfits`: `server/index.ts` (tables, API, agenda, search, backup), `shared/types.ts` (catalogues, `wearStats`, `packingList`), `web/` (`views.tsx` sidebar + router + wardrobe, `item.tsx`, `outfit.tsx` builder + page, `plan.tsx` plan + trips, `admin.tsx` care pages + stats + settings, `widgets.tsx`)
- `modules/music`: `server/` (index.ts routes + migration, deezer.ts, musicbrainz.ts, lidarr.ts, library.ts sync/add/request), `shared/types.ts`, `web/` (`views.tsx` sidebar + router + home/search/genres, `cards.tsx`, `artist.tsx`, `album.tsx`, `add.tsx` add and choose-albums modals, `library.tsx`, `queue.tsx`, `player.tsx`, `connection.tsx`)
- `modules/projects`: `server/index.ts` (tables, API, agenda, search, backup), `shared/types.ts` (stages, colours, `ProjectData`), `web/` (`views.tsx` sidebar + router, `browse.tsx` the four views and board drag, `project.tsx` project page, `refs.tsx` references and bookmark picker, `parts.tsx` stage track, category and new-project modals, `widgets.tsx`)
- `modules/capture`: `server/` (service.ts, index.ts routes + migration, api.ts), `shared/` (types, schema), `web/` (`provider.tsx` outbox + shortcut + box, `CaptureBox.tsx`, `destinations.tsx`, `picker.tsx`, `views.tsx` inbox, `outbox.ts`, `file.ts`, `text.ts`)
- `modules/today`: `shared/` (types, `day.ts` sources and order), `server/` (day.ts `readDay`, index.ts route, api.ts), `web/` (`views.tsx` page, `data.ts`, `rows.ts`, `settings.tsx`)
- `modules/lists`: `server/` (index.ts routes + migrations, service.ts all logic), `shared/` (types + dates/repeat, schema, quickadd, templates), `web/` (`store.ts` collection, `views.tsx` sidebar + router, `simple/` simple lists, `components/database/` advanced lists, `embed.tsx`, `widgets/`)
