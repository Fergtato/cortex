# How Cortex is built

Cortex is a **modular monolith**: one repo, one Docker image, one database.
Each app is a module with a web half and a server half, registered in one
place. The shell gives every module a sidebar, pages, settings sections,
dashboard widgets, search results, calendar entries, API operations and a
slice of the backup and the trash.

```mermaid
flowchart LR
  subgraph Browser
    Shell["Shell: app rail · phone bar · router · themes · search · undo"]
    Mods["Module UIs: Today · Home · Notes · Lists · Calendar · Finance · Watchlist · Books · Music · Bookmarks · Recipes · Canvas · Projects · Flows · Health · Outfits · Capture"]
    Shell --- Mods
  end
  Agents["Agents and scripts"]
  subgraph Container["One container"]
    API["Hono server · Better Auth"]
    Tok["Token gate: REST /api/v1 · MCP /api/mcp"]
    Srv["Module servers: routes · migrations · jobs · search · agenda · automations"]
    Trash["Trash: every delete, 30 days"]
    Guard["Guarded outbound: private-network policy"]
    API --- Srv --- Guard
    Tok --- Srv
    Srv --- Trash
    DB[("SQLite /data/cortex.db\nor Postgres")]
    Files[("/data/files")]
    Srv --- DB
    API --- Files
  end
  Mods -- "/api (session cookie)" --> API
  Agents -- "bearer token" --> Tok
  Guard --> Data["TMDB · Open Library · Deezer · MusicBrainz · Open Food Facts · ECB rates"]
  Guard --> Yours["Your servers: Plex · Jellyfin · Seerr · Lidarr · calendar feeds · JSON APIs"]
  Guard --> AI["Your AI: Claude · OpenAI · Gemini · OpenRouter · Ollama"]
  Guard --> Sites["Link cards, recipe sites, Pinterest"]
```

| Layer | Stack |
| --- | --- |
| Web | React 18, Vite 6, TanStack Query 5, Tiptap 2 (editor), Mermaid, Lucide icons, a hand-built design system (`@cortex/ui`) with themeable CSS variables |
| Server | Node 24, Hono 4, Better Auth, Zod 4, bundled to one file with esbuild |
| Data | Kysely 0.29 over SQLite (better-sqlite3) or Postgres (pg). One set of portable migrations for both |
| Packaging | npm workspaces (`apps/`, `packages/`, `modules/`), one multi-stage Alpine image, published to GHCR by GitHub Actions |

A few rules keep it portable and safe:

- **Every table has `user_id`.** Module code can only reach data through a
  per-user query helper.
- **Money is integer minor units**, never floats.
- **Only the server talks to third parties**, AI providers included. Keys and
  tokens never reach the browser, and outbound requests go through the
  private-network guard, which is enforced at the socket so DNS rebinding
  can't get round it.
- **Apps never import each other.** They share through contracts in core:
  widgets, embeds (a list inside a note), actions (a recipe's shopping list
  into Lists), shares, search, calendar agenda sources and automation
  triggers. Switch an app off and the others carry on.
- **Calendar and repeat maths, `.ics` parsing, quick add and recurring
  payment detection are written in-house** and unit-tested, with no extra
  packages.

More detail is in **[v2-architecture.md](v2-architecture.md)**, and the rules
for working on the code are in **[AGENTS.md](../AGENTS.md)**.

## Running it from source

```bash
git clone https://github.com/Fergtato/cortex && cd cortex
npm install
npm run dev          # API on :8080 (data in apps/server/data) + web on http://localhost:5173
npm run typecheck    # every workspace
npm run build        # typecheck, then bundle web + server
npm start            # run the built server (WEB_DIST=apps/web/dist serves the SPA)
```

## Demo data

The README's screenshots come from a fresh account filled with invented data.
Create an account, then:

```bash
node scripts/seed-demo.mjs http://localhost:8080 you@example.com your-password
# Health, Bookmarks, Outfits, Projects and Capture, with a token from Settings → API
CORTEX_TOKEN=cortex_… node scripts/seed-demo-apps.mjs http://localhost:8080
node scripts/seed-recipes.mjs http://localhost:8080 you@example.com your-password   # just the 24 starter recipes
```

The Watchlist part needs a TMDB key, Books fetches real books from Open
Library, and bookmarks read their pages from Wikipedia. Never point these at
an instance with real data.

`npm run phone:seed` and `npm run phone:audit` fill a test account and check
every app at iPhone size (see AGENTS.md).

## Layout

```text
apps/web            the shell: rail, phone bar, router, auth screens, settings, search, undo
apps/server         Hono server: auth, migrations, files, trash, connections, the API, module routes
packages/ui         design system: components, tokens, themes, charts, motion
packages/core       module contract, router, API client, dialogs, quick add, backup and trash helpers
packages/icons      Lucide catalogue + picker (lazy-loaded)
modules/today       the day across every app
modules/home        dashboards and generic widgets
modules/notes       pages, page links, editor
modules/lists       simple and advanced lists, views, formulas, Lists widgets
modules/calendar    calendars, repeats, .ics import, export and subscriptions, agenda
modules/capture     the capture box, inbox and outbox
modules/projects    projects, stages, references
modules/finance     accounts, transactions, transfers, IOUs, recurring payments, CSV import
modules/watchlist   TMDB client, library, Up next, stats, Discover, Plex, Jellyfin and Seerr
modules/books       Open Library client, library, shelves
modules/music       Deezer catalogue, MusicBrainz, Lidarr library and requests
modules/bookmarks   unfurling, saved pages, local copies, Pinterest import
modules/recipes     recipes, timeline, cook mode, week plan, link import
modules/canvas      whiteboard editor, Mermaid, export
modules/flows       automations: simple and advanced editors, engine, schedules
modules/health      workouts, exercises, food, medication, appointments, records
modules/outfits     wardrobe, outfits, plans, trips, stats
```

**Adding an app** means a folder in `modules/` with a `CortexModule` (web) and
a `CortexServerModule` (server), one registry line each, and a line in the
Dockerfile. [v2-architecture.md](v2-architecture.md) walks through it.
