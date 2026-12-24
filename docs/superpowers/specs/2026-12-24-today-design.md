# Today: design

Status: approved by Fergus (the page as described in conversation, with
every app's dated things and a switch per app). Third of four phone
projects (foundation, Capture, Today, phone versions of each app). Builds
on `feat/phone-foundation`, which now includes Capture.

## Why

On the phone Fergus checks "the day's todos (Lists, Calendar)" (foundation
spec). The phone bar's Today button has opened Lists' own Today page as a
stand-in (`PHONE_TODAY = "/lists/today"`, `apps/web/src/phone/apps.ts`).
That page knows only list items. Today is one page for the whole day: what
is overdue, what is on, and what to tick off, without opening five apps.

The foundation spec decided Today's content: items due today and overdue
across lists, plus today's events. Cortex already knows more about a day
than that. Calendar's range view gathers every app's dated things through
the agenda hook (`CortexServerModule.agenda`, `ctx.agenda`): Lists items,
Recipes meals, Health doses, workouts and appointments, Outfits plans,
Projects deadlines, Finance expected payments and Watchlist releases.
Fergus chose to show all of them, each app switchable.

## Goals

- One page, `/today`, that the phone bar's Today button opens, and that
  desktop reaches from the rail and the app drawer.
- Shows, for the viewer's local today:
  1. **Overdue**: open Lists items due before today.
  2. **The day in order**: timed things by time (timed events, Health
     doses and appointments, to-dos with a time), then untimed things
     (all-day events, to-dos due today, workouts, meals, deadlines,
     today's outfit, payments, releases). Meals and planned workouts
     have no time in their apps, so they are untimed.
- Ticking off in place where the app allows it (to-dos, doses: any agenda
  item with a `complete` path). Everything else opens in its app (`href`).
- Overdue to-dos have a **Tomorrow** button that moves them to tomorrow.
- A **quick add** field that adds a to-do due today, with Lists' quick-add
  words (a date typed in the words wins over today).
- A **Capture line** when the inbox has anything: "3 captures to sort",
  opening `/capture`. Hidden when the inbox is empty or Capture is off.
- **A switch per app** for what shows. Default on: events, Lists, Health,
  Meals, Outfits, Deadlines. Default off: Releases (Watchlist), Payments
  (Finance).
- Empty day: "Nothing due today".
- Works the same on desktop; phone floors and the audit apply.

## Non-goals

- Not a dashboard. Home dashboards stay as they are; Today has no widgets
  and no layout to edit.
- No week or tomorrow view, no drag to reschedule. Calendar does that.
- No new data of its own: Today stores only its switches and the last list
  used for quick add.
- Lists' own Today page (`/lists/today`) stays as it is.

## Anti-goals

- Today must never show another person's things, or things for the wrong
  day because of time zones (a zoned 23:30 event landing on tomorrow).
- Ticking something must not lose it: a mis-tap can be undone on the page.
- Today must not import another module (AGENTS.md). It reads other apps
  only through the agenda hook, actions and shares.

## Constraints

- AGENTS.md rules apply: per-user rows through `forUser`, never trust a
  client `user_id`, sentence-case copy without exclamation marks or emoji,
  no native dialogs, `newId()`, phone floors (fields 16px, targets 44pt,
  running text 15px, labels 12px), `dateLocale()` for dates and
  `formatClock()` for times, `@cortex/icons/lazy` outside lazy chunks.
- A new module needs its Dockerfile COPY line, registration in both
  `modules.ts` files and its dependency in both app `package.json` files.
- A new route isn't reachable by tokens until a `defineOp` operation
  exists for it.
- The server doesn't know the viewer's time zone. The client sends its
  local `today` (as Lists and Calendar do) and its IANA zone.
- Agendas must stay quick: Calendar asks on every view.

## Approaches

Three ways to gather the day were considered.

1. **Today's own server route over `ctx.agenda` (chosen).** A small
   `modules/today` server module with one route that asks `ctx.agenda`
   for today and returns one sorted list. Calendar adds an agenda source
   for its own events, and Lists adds overdue items when asked. One
   request per page view; the same route serves an API operation, so
   agents can ask "what's on today". Costs two small additions to the
   agenda contract (below).
2. **The page calls Calendar's `/calendar/range`.** No new server code,
   but Today would depend on Calendar's route shape and Calendar would
   have to be on for Today to work at all. Overdue items still need a
   second request to Lists. Rejected: it couples Today to Calendar's
   internals and fails when Calendar is off.
3. **Each app contributes a share or embed that Today renders.** Most
   flexible display, but seven new shares, seven requests per view and no
   single ordering by time. Rejected as far more code for the same page.

## The design

### Where it lives

A new module `modules/today` (id `today`, name "Today", icon a sun or
calendar-check, builder's pick from the catalogue). Web: Page, Settings
section, and no Provider. Server: one route, one API operation, no tables.

The phone bar's Today slot points at `/today` when the Today module is on.
When it's off, the bar falls back to `/lists/today` when Lists is on (as
now), else no Today button (`barSlots` in `apps/web/src/phone/apps.ts`).

### The agenda contract, extended

In `packages/core/src/shared.ts`:

- `AgendaRange` gains `tz?: string`, the viewer's IANA zone. Sources with
  zoned times convert to the viewer's local day and `HH:MM`.
- `AgendaRange` gains `sources?: string[]`. When given, `ctx.agenda`
  asks only those modules (Calendar's `/range` passes its own list, so the
  new `calendar` source never runs there; Today passes the person's shown
  sources).
- `AgendaRange` gains `overdue?: boolean`. When true, sources that have
  open things from earlier days also return them, with their own `date`
  (before `from`). Only Lists does today: open items with `due_date <
  from`, not done, capped (the builder picks a sensible cap, such as 200,
  oldest last).
- Calendar gains an agenda source `calendar` (label "Events"): today's
  occurrences as `AgendaItem`s, from the calendars visible in Calendar
  (what `occurrences()` already returns). All-day events have no time; zoned events
  are converted with `tz`; an event that spans several days shows on each
  day it covers, timed only on its first. `href` opens the event in
  Calendar. Calendar's own `/range` keeps filtering to `SOURCE_IDS`, so it
  never lists its own events twice.
- Existing sources ignore `tz` and `overdue`. Calendar's behaviour doesn't
  change.

### The route

`GET /api/today?today=YYYY-MM-DD&tz=<zone>` returns
`{ items: AgendaItem[], overdue: AgendaItem[] }` for the signed-in person:

- `ctx.agenda(uid, { from: today, to: today, today, tz, overdue: true })`.
- Items with `date < today` go to `overdue` (open only); the rest to
  `items`.
- Filtered to the person's switches (read from their settings on the
  server, so the API operation honours them too) and to apps they have
  turned on (`disabledModules`).
- `items` sorted: timed by time, then untimed in a fixed source order
  (events, Lists, Health, Meals, Outfits, Deadlines, Payments, Releases),
  then by title. Done items sort after open ones in the same group.
- `today` and `tz` are validated (`YYYY-MM-DD`; a zone `Intl` accepts).
  A failing source is dropped, as `ctx.agenda` already does.

API operation `today.get` (read): the same, with `today` and `tz`
optional (defaults: the token owner's zone and today, which `ApiCall`
already carries from Settings → API). Token scope: its own app id
`today`, read only. **It returns only sources the token can also read**
(`ApiCall.allowedApps`, the rule global search follows): Health doses or
Finance payments never reach a token that wasn't given Health or Finance.
The `calendar` source needs `calendar` read. Settings → API's line for
Today says so: "Shows only the apps this token can read."

### The page

```
Today                                       ⚙
Thursday 24 December

[ Add a to-do for today…            ] [Home and admin ▾]

3 captures to sort                          ›

OVERDUE                                     2
☐ Renew bike insurance       Yesterday  [Tomorrow]
☐ Reply to Sam               2 days ago [Tomorrow]

☐ 08:00  Vitamin D 1000 IU          Health
  09:30  Dentist                    Events
  13:00  Lunch: Weeknight dal       Meals
☐        Take the bins out          Home and admin
         Garden shed deadline       Deadlines
         Navy overshirt, black jeans Outfits
```

- Title "Today", subtitle the date (`dateLocale()`, weekday, day, month).
- Quick add: a field and a list picker that remembers the last list used
  (prefs). The picker's lists come from a new Lists share, `lists.simple`
  (id, name, icon of each simple list). It adds through `lists.addItems` with that list as `listId`,
  `quickAdd: true` and a new `dueDefault: today` input, so a to-do with no
  date words is due today and one with "friday" is due Friday. Hidden
  when Lists is off. No list yet: the picker offers "New list: To do".
- Capture line: from a new share `capture.count` (Capture's inbox plus
  unsent count). Hidden at zero or when Capture is off.
- Overdue: a section with a count, each row a tick box, title, how long
  overdue ("Yesterday", "3 days ago") and a Tomorrow button (`move`
  path, `{ dueDate: tomorrow }`).
- The day: each row shows time (or nothing), title, `meta`, and the app's
  label. A row with `complete` has a tick box; tapping the title opens
  `href`.
- Ticking: optimistic. A ticked row stays where it is, struck through,
  while the page stays open (refreshes on focus keep it; leaving the page
  or reloading ends it), so a mis-tap can be unticked with `complete`
  and `done: false`. A repeating to-do is different: Lists moves it to its
  next date and leaves it open (the response says `repeated`). Today keeps
  the date it had, and unticking moves it back there (`move`). Its
  subtasks stay reset; that is Lists' own behaviour when ticking a
  repeating item.
- Switches: the settings button opens Today's settings section
  (`/settings/today/...`), a switch per app that is installed and has an
  agenda. Stored in `UserSettings.modules.today.hidden` (source ids).
- Refreshes on focus and when the tab becomes visible, and recomputes
  `today` then, so the page rolls over at midnight.
- Empty: "Nothing due today", with the quick add still shown.
- Loading: skeleton rows. A failed load: "Today didn't load." and Retry.

### Phone

Phone floors as everywhere; rows are 44pt targets; Tomorrow is a small
secondary button with the 44pt hit area. `/today` joins the phone audit's
START list and the seed adds what's needed to show every section.

## Decided

- Everything dated today shows, with a switch per app; Releases and
  Payments off by default (Fergus approved).
- Overdue first with Tomorrow; ticking in place; quick add for a to-do due
  today; the Capture line; "Nothing due today"; the same page on desktop
  (Fergus approved).
- Approach 1: Today's own route over `ctx.agenda`, with Calendar's events
  and Lists' overdue items added to the agenda contract (my call).

## My calls (Fergus can overrule)

- Today is its own module with a rail entry, not a shell page, so it can
  be turned off in Settings → Apps like any app.
- Switches live in Today's settings, not on the page.
- Ticked rows stay struck through until the next load.
- The quick add remembers the last list used.
- `today.get` is an API operation (read), showing only apps the token can
  read, as global search does.
- Meals and workouts are untimed (their apps store no time).
- Unticking a repeating to-do moves it back to its old date; its subtasks
  stay reset.

## Left to the builder

- The icon.
- The overdue cap and how "N days ago" reads past a week.
- Visual detail of rows and the Capture line within the design system.
- Whether the source labels move to core or Today keeps its own copy.
- Test layout, following `test/<app>.test.ts` and `test/<app>-api.test.ts`.
