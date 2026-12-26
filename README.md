<div align="center">

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/banner-light.webp">
  <img alt="Cortex: your whole life, in one app you run yourself. Seventeen apps that know about each other, one Docker container, your own data, and the AI you choose, or none." src="docs/images/banner-dark.webp" width="100%">
</picture>

<br>

[![Build](https://img.shields.io/github/actions/workflow/status/Fergtato/cortex/docker.yml?branch=main&style=flat-square&label=build&labelColor=0a0a0b&color=2fd9b4)](https://github.com/Fergtato/cortex/actions/workflows/docker.yml) [![Image](https://img.shields.io/badge/ghcr.io-fergtato%2Fcortex-2fd9b4?style=flat-square&labelColor=0a0a0b&logo=docker&logoColor=white)](https://github.com/Fergtato/cortex/pkgs/container/cortex) [![License](https://img.shields.io/github/license/Fergtato/cortex?style=flat-square&labelColor=0a0a0b&color=2fd9b4)](LICENSE) [![TypeScript](https://img.shields.io/badge/TypeScript-strict-2fd9b4?style=flat-square&labelColor=0a0a0b&logo=typescript&logoColor=white)](tsconfig.base.json) [![SQLite or Postgres](https://img.shields.io/badge/SQLite%20%C2%B7%20Postgres-ready-2fd9b4?style=flat-square&labelColor=0a0a0b)](docs/self-hosting.md)

**[Quick start](#quick-start)** · **[The apps](#the-apps)** · **[Phone](#on-your-phone)** · **[AI](#bring-your-own-ai)** · **[Agents](#agents-and-the-api)** · **[Themes](#themes)** · **[Self-hosting](#self-hosting)**

</div>

---

Cortex is a **self-hosted suite of personal apps**: your day, notes, lists,
calendar, projects, money, films, books, music, bookmarks, recipes, boards,
workouts and wardrobe, in one place.

It runs as **one Docker container** with your data in **one volume**. There's
no cloud account, no subscription and no tracking.

The apps **know about each other**. Today shows to-dos, events, medication
and meals in one list. The calendar shows film releases, bills and project
deadlines. A note can link to a recipe or a show. A dashboard puts your
balance next to the book you're halfway through.

## Quick start

```bash
docker run -d --name cortex -p 8080:8080 -v cortex-data:/data ghcr.io/fergtato/cortex:latest
```

Open **http://localhost:8080** and create an account. **The first account
becomes the admin**, and sign-up then closes. Add other people in **Settings →
Users**.

<details>
<summary><b>Docker Compose</b></summary>

```yaml
services:
  cortex:
    image: ghcr.io/fergtato/cortex:latest
    ports:
      - "8080:8080"
    volumes:
      - cortex-data:/data
    environment:
      # All optional. See docs/self-hosting.md for the full list.
      - CORTEX_URL=https://cortex.example.com   # when behind a reverse proxy / HTTPS
      - TMDB_API_KEY=                           # or paste it in Settings → Watchlist
    restart: unless-stopped

volumes:
  cortex-data:
```

</details>

Everything works with no configuration, except **Watchlist**, which needs a
free [TMDB](https://www.themoviedb.org/settings/api) key (paste it in once),
and **AI features**, which appear once someone connects a provider.

<img src="docs/images/today-demo.webp" alt="Today: a to-do typed in plain words, call the plumber about the boiler 4pm, lands in the day at 4pm; then the overdue hiking boots, Vitamin D and Pay Amex are ticked off" width="100%">

<sub>Today: type a to-do in plain words and it lands at the right time. Medication from Health, events from Calendar and meals from Recipes sit in the same list.</sub>

## Why Cortex

- **One container, five minutes.** `docker run` with one volume, then create
  your account in the browser. SQLite by default, Postgres if you want it.
- **Seventeen apps, one of everything.** One sign-in, one search
  (Ctrl/⌘+K), one calendar, one trash, one backup file, and dashboards that
  mix widgets from any app.
- **Made for your phone too.** Add it to your home screen for a floating
  bar, bottom sheets, swipe back and a capture button.
- **Mistakes are cheap.** Every delete shows **Undo**, and Trash keeps
  things for 30 days.
- **Bring your own AI, or none.** Use your own key or a model on your own
  machine. Nothing is sent to an AI you didn't connect.
- **Open to your agents.** Tokens with per-app permissions, a REST API and an
  MCP server, so Claude or a script can read and update your data.
- **Calm and fast.** An instrument-like design system, short motion, and 37
  theme variants you can tune or write yourself.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/home-light.webp">
  <img alt="The Today dashboard: the time, a note, the current balance, projects under way, today's to-dos, a workout habit grid, the next seven days, upcoming payments and the books being read" src="docs/images/home.webp" width="100%">
</picture>

## The apps

### Plan

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/today.webp" alt="Today: an add box, four captures to sort, an overdue to-do, then the day's medication, events, to-dos and meals in time order">
      <h4>Today</h4>
      Everything due today from every app in one list: to-dos, events,
      medication, meals and deadlines. Add a to-do in plain words and tick
      things off where they are.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/home-life.webp" alt="The Life dashboard: minutes trained, kilometres, books on the list, a workout streak, a habit grid, minutes by workout type, a project board, recent bookmarks and this week's meals">
      <h4>Home</h4>
      Dashboards built from any app's widgets: a balance next to a habit
      grid, the week's meals next to a project board. Drag, resize, theme
      each one.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/calendar.webp" alt="December in the month view: stand-ups, run club, a birthday, medication, meals and a Japan trip, with app sources switched on in the sidebar">
      <h4>Calendar</h4>
      One calendar for every date in every app: to-dos, meals, releases,
      bills, workouts and deadlines. Repeats that respect daylight saving,
      <code>.ics</code> import and subscriptions.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/lists.webp" alt="The Reading list as a board grouped by status: to read, reading and finished">
      <h4>Lists</h4>
      Quick lists with dates, labels, subtasks and repeats, or advanced
      lists that work like a database, with table, board, calendar,
      gallery and timeline views and formulas.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/projects.webp" alt="Projects as a board by stage: idea, planning, development and deployed, with categories and deadlines">
      <h4>Projects</h4>
      Ideas through to done, as cards or a board by stage. Each project
      gathers its own to-do and shopping lists, pages, board, references
      and bookmarks.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/capture.webp" alt="Capture: a text box and four thoughts waiting, each with a Send to button">
      <h4>Capture</h4>
      A box that opens from anywhere (Ctrl/⌘+Shift+Space, the phone's
      plus button or an iPhone Shortcut). Sort it later into a list, a
      page, a bookmark or a project.
    </td>
  </tr>
</table>

### Make

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/notes.webp" alt="A Notes page: the Japan trip, with bookings and a checklist of ideas, in a tree of pages">
      <h4>Notes</h4>
      Linked pages with a block editor: checklists, callouts, columns,
      tables, code, maths and embedded lists. Type <code>[[</code> to link
      a page, or another app's recipe, show or board.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/canvas.webp" alt="A Canvas board: handwritten sticky notes in a research frame next to a flowchart of a portfolio site">
      <h4>Canvas</h4>
      Infinite whiteboards: sticky notes, shapes, connectors, frames,
      pictures and video. Paste a Mermaid diagram, turn it into shapes,
      export PNG or SVG.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/flows.webp" alt="A flow: every Sunday at 6pm, add a Plan meals item to a list">
      <h4>Flows</h4>
      Automations between your apps, from "every Sunday at 6pm, add Plan
      meals to my list" to node graphs with conditions, waits, webhooks and
      HTTP calls.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/recipes.webp" alt="A recipe: miso salmon traybake, with ingredients to tick, times, calories and numbered steps">
      <h4>Recipes</h4>
      A cookbook with scaling, a cooking timeline that knows which steps
      are hands-off, cook mode, a week plan, and import from recipe sites.
    </td>
  </tr>
</table>

### Watch, read, listen, save

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/watchlist.webp" alt="Watchlist home: the Up next queue, a trending hero, and shows in progress">
      <h4>Watchlist</h4>
      Films and TV from TMDB: Up next, episode progress, where to watch,
      trailers, Discover and stats. Imports from Plex and Jellyfin,
      requests through Seerr.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/books.webp" alt="My library: books read this year and last as spines on shelves, each sized by page count">
      <h4>Books</h4>
      Your reading, from Open Library: want to read, reading and read, with
      page progress. Finished books stand on shelves as spines sized by
      their page count.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/music.webp" alt="Music home: the number one artist in the charts, new releases and top artists">
      <h4>Music</h4>
      Search, charts and previews from Deezer. Follow artists and request
      albums through Lidarr, and see what's already in your library.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/bookmarks.webp" alt="Bookmarks: a masonry grid of saved pages with pictures, in collections with tags">
      <h4>Bookmarks</h4>
      Links, articles, videos, Pinterest pins, Instagram posts and TikToks,
      saved with their pictures. Collections, tags, a reader view and local
      copies of videos.
    </td>
  </tr>
</table>

### Money, health and wardrobe

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/finance.webp" alt="Finance overview: net worth, money in, spending against last month, holdings in pounds and yen, a six-month spending chart and budgets">
      <h4>Finance</h4>
      Accounts, budgets, rules and several currencies. Import bank CSVs,
      pair transfers, spot subscriptions and price rises, and keep track of
      who owes whom.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/health.webp" alt="Health overview: today's workout, calories left, medication to take, a workout habit grid, the next appointment and recent sessions">
      <h4>Health</h4>
      Workouts from almost 900 exercises, a workout player with timers, a
      food log, medication to tick off each day, appointments and records.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/outfits.webp" alt="Outfits stats: pieces, outfits, wardrobe value, cost per wear, wears per month, most worn and best value">
      <h4>Outfits</h4>
      Everything you own and the outfits you build from it. Plan what to
      wear, log what you wore, pack for trips and see the cost per wear.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/search.webp" alt="The search palette with results for japan from Notes, Calendar, Recipes, Canvas, Bookmarks and Projects">
      <h4>And across all of them</h4>
      Ctrl/⌘+K searches every app at once. Every delete has Undo, Trash
      keeps 30 days, and one backup file covers the lot.
    </td>
  </tr>
</table>

## On your phone

<img src="docs/images/phones.webp" alt="Cortex on iPhones: Today, the calendar month with the day's agenda, a bookmark gallery, the Today dashboard and the Health overview" width="100%">

Every app has a phone layout. Add Cortex to your home screen and it opens
like an app: a floating bar for Today, Search, Apps and Capture, menus as
bottom sheets above the keyboard, a swipe from the edge to go back, and text
that follows your iPhone's text size. See
[On an iPhone](docs/self-hosting.md#on-an-iphone) and
[Capture from any app](docs/self-hosting.md#capture-from-any-app).

## Bring your own AI

Cortex doesn't come with an AI or an AI bill. Connect the one you already use
in **Settings → AI**:

| Provider | What you need |
| --- | --- |
| **Claude** | An Anthropic API key |
| **ChatGPT** | An OpenAI API key |
| **Gemini** | A Google AI Studio key |
| **OpenRouter** | One key for hundreds of models |
| **Ollama** / **LM Studio** | Nothing: models running on your own machine |
| **Anything OpenAI-compatible** | Its address, and a key if it needs one |

- **Notes:** rewrite, shorten, translate or change the tone of a selection,
  or type `/ai` to write at the cursor. Nothing changes until you accept it.
- **Recipes:** describe a dish and get a recipe with timed steps, ready for
  the cooking timeline.
- **Finance:** suggest categories for payments by payee, and make rules so it
  never has to ask again.
- **Canvas:** describe a process and get a flowchart you can turn into shapes.

Keys are stored encrypted on your server and never sent to the browser. Each
person connects their own, and the admin can share one for everyone else.

## Agents and the API

<img src="docs/images/api.webp" alt="Settings → API: a token with its permissions and use today, and connection details for MCP, OpenClaw and REST" width="100%">

Make a token in **Settings → API**, choose what it can do in each app (read,
write, and whether it may delete), and connect:

- **MCP** at `/api/mcp`, for Claude and other agents
- **REST** at `/api/v1`, described at `/api/v1/openapi.json`

Deletes go to Trash, edits that replace content keep the earlier version, and
an activity log shows every call. Account, settings, credentials and backups
stay out of reach whatever the token says. More in
[Agents and the API](docs/self-hosting.md#agents-and-the-api).

## Themes

<img src="docs/images/themes.webp" alt="The Today dashboard cut into eight diagonal strips, each in a different theme: Dark, Paper, Catppuccin Mocha, Gruvbox Light, Tokyo Night, Rosé Pine Dawn, Phosphor Amber and Blueprint" width="100%">

37 theme variants, from Dark, Light, Graphite and Paper to Catppuccin, Nord,
Gruvbox, Rosé Pine, phosphor screens and blueprint paper. Each can follow
your system's light or dark mode. Change the accent, corners, font, icons and
density, or upload a theme as JSON. Cortex checks contrast against WCAG and
tells you when a combination fails.

## Self-hosting

Everything lives in the `/data` volume: the database, uploaded files and the
generated secret. **Back up that volume**, or download a backup in
**Settings → Backup**. To update, pull `ghcr.io/fergtato/cortex:latest` and
recreate the container; migrations run on start.

**[docs/self-hosting.md](docs/self-hosting.md)** covers every setting,
Postgres, TrueNAS, putting Cortex on the internet with a Cloudflare Tunnel, a
shared demo login, media servers, saved videos and connecting an AI.

## Development

```bash
git clone https://github.com/Fergtato/cortex && cd cortex
npm install
npm run dev          # API on :8080 + web on http://localhost:5173
```

**[docs/development.md](docs/development.md)** explains how it's built,
where things live and how to fill an account with demo data.
[AGENTS.md](AGENTS.md) holds the rules for contributors, human or AI.

## Roadmap

- [x] Notes, Lists, Calendar, Finance, Watchlist, Books, Recipes, Canvas, Home dashboards
- [x] Health, Bookmarks, Flows, Outfits, Music, Projects, Capture and Today
- [x] Bring your own AI, global search, undo and trash everywhere
- [x] A phone layout for every app, installable on the home screen
- [x] Tokens, a REST API and an MCP server for agents
- [ ] Navidrome playback in Music
- [ ] Connections: calendars both ways, open banking, wearables, Home Assistant and more (listed under Coming soon in Settings → Connections)
- [ ] More AI: questions about your money, dashboards and lists from a description
- [ ] Goodreads and StoryGraph import for Books, IMDb and TV Time for Watchlist
- [ ] A hosted version, from the same image

## Credits

- Film and TV data and images from **[TMDB](https://www.themoviedb.org)**.
  *This product uses the TMDB API but is not endorsed or certified by TMDB.*
  Where-to-watch data from **[JustWatch](https://www.justwatch.com)**.
- Book data and covers from **[Open Library](https://openlibrary.org)**.
- Music data and previews from **[Deezer](https://www.deezer.com)**, artist
  data from **[MusicBrainz](https://musicbrainz.org)**.
- Exercises from **[free-exercise-db](https://github.com/yuhonas/free-exercise-db)**
  (Unlicense). Food data from **[Open Food Facts](https://world.openfoodfacts.org)**
  (ODbL). Image search from **[Openverse](https://openverse.org)**.
- Exchange rates from the European Central Bank, via
  **[Frankfurter](https://frankfurter.dev)**.
- Icons by **[Lucide](https://lucide.dev)**. Typefaces: **Geist**, **Geist
  Mono**, **Saira** and **Caveat**.
- Screenshots show invented demo data. Posters, covers and album art are ©
  their owners; bookmark pictures come from Wikipedia (CC BY-SA).

## License

[MIT](LICENSE) © Fergus
