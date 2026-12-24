# Capture: design

Status: design approved in conversation (Fergus, 24 Dec 2026); document for his review. Second of four phone
projects (foundation, Capture, Today, phone versions of each app). Builds on
the phone foundation branch (`feat/phone-foundation`, PR 8), which already
has the Capture button's slot in the floating bar.

## Why

Fergus wants to catch a thought, idea, note, list item or link in as few
taps as possible, wherever he is in Cortex. If he knows where it belongs he
sends it straight there; if not, it waits in an inbox he sorts later. The
point is never losing an idea because filing it properly takes too long.
It works on desktop and phone. His words: "quickly capture a thought or idea
with minimal amount of clicks and if I know where it belongs I can just
choose to add it directly there but if not then it just stays in the inbox
for me to sort through later."

The inbox is mostly for thoughts, notes and list items, plus links for
Bookmarks. Films, books and albums are added from their apps or search, not
Capture. Sharing from TikTok or Instagram has no native path on iOS for a
web app; an iPhone Shortcut posting to Cortex's API covers links for now.

## Goals

1. One tap on Capture (phone) or one shortcut (desktop) opens a box ready to
   type in, keyboard up. Typing and pressing Save puts it in the inbox and
   returns to whatever was open.
2. From that same box, one more tap sends the text straight to where it
   belongs: a list, a note, a project, or Bookmarks (when it holds a link).
3. An inbox page (the Capture app) on desktop and phone to sort captures
   later with the same destinations, or delete them.
4. Captures can arrive through the API, so an iPhone Shortcut in the share
   sheet can capture a link from any app.

## Non-goals

- Adding Capture to the Home Screen as its own app (the floating bar is
  enough for now).
- Films, books, albums (their own apps and search do that).
- Pictures, voice notes or files in a capture: text only.
- AI sorting or suggestions.
- Reminders or due dates on the capture itself (a date goes with the list
  item when filed to Lists).
- Home Screen widgets, a native share extension.

## Anti-goals

- Anything that makes capturing slower than typing into the box and pressing
  Save: no required fields, no type picker before typing, no confirmation
  steps on the way into the inbox.
- Losing a capture: a failed send keeps it in the inbox, a capture made
  without a connection waits on the device until it can be saved, and
  deleting goes to Trash.
- Capture importing another app's code. It reaches Lists, Notes, Bookmarks
  and Projects only through actions and shares (AGENTS.md), so each one
  disappears from "Send to" when that app is off.

## Approaches

Considered for where capturing happens:

- **A sheet over the current page (chosen).** The Capture button opens a
  sheet; saving closes it and you're where you were. Fewest taps, keeps
  context. The inbox is a separate page.
- **A dedicated capture page** (`/capture` with the box at the top of the
  inbox). Simpler, but you leave what you were doing and have to come back.
  Fergus first asked for this, then said the floating bar was enough.
- **Quick add parsing everything** (type "note: …", "list Groceries: …").
  Fast for experts, but has to be learned and is easy to get wrong. Dropped.

For Notes, Fergus chose: filing adds the text to the bottom of a page by
default (he picks the page each time; there is no saved default page), and
"New page" (at the top of the page picker) makes a new page from it instead.

## The design

### The capture box

- **Phone:** the floating bar's Capture button (right of the bar, accent
  square) opens a bottom sheet: a multi-line text box focused in the same
  tap (so iOS raises the keyboard), a Save button, and under the box a
  "Send to" row: List, Note, Project, and Bookmark when the text contains a
  link (then Bookmark comes first). The sheet sits above the keyboard like
  every sheet (foundation `--kb`).
- **Desktop:** the same box as a dialog, opened by a keyboard shortcut from
  anywhere and by a visible Capture button (builder's call where: the rail
  beside search is the natural place). The shortcut must not clash with
  Chrome, Firefox or Safari defaults or with Cortex's own (Ctrl/⌘+K search,
  Ctrl/⌘+\ sidebar); show it in the dialog.
- **Save** (button, or Ctrl/⌘+Enter) puts the text in the inbox, closes the
  box and shows a short toast ("Saved to inbox"). Empty text can't be saved.
- **Send to** files the text immediately (see Destinations). The box closes
  on success with a toast naming where it went ("Added to Groceries"). If
  the send fails or is cancelled, the text stays in the box; if the box is
  closed after a failure, the text is saved to the inbox rather than lost.
- Closing the box with text in it (scrim tap, Escape, drag down) saves it to
  the inbox. Builder's call whether that asks first; the anti-goal says it
  must not be lost.
- Multi-line text is allowed. A long note is fine.

### The inbox (the Capture app)

- A module `capture` (rail and app drawer entry "Capture", one icon from the
  shared catalogue), page at `/capture`. Its existence turns on the phone
  bar's Capture button (foundation `barSlots`).
- Captures newest first, each showing its text (long ones clamped, tap to
  expand) and when it was captured ("2 h ago"). A box at the top of the page
  to capture directly there too.
- Each capture can be sent to the same destinations or deleted. Delete goes
  to Trash (`trash()`), with the shell's Undo.
- Filing removes the capture from the inbox once the destination confirms
  (for Notes, once the page has saved on the server, not just in memory).
  A failed file leaves it in place with the error. Filing is not deleting:
  the row is removed without Trash and without Undo, the one deliberate
  exception to the Trash rule, because the text now lives in its
  destination; the toast offers "Open" to go there instead. If every line
  was already open on the chosen list (`lists.addItems` skips those), it
  still counts as filed.
- Select several (the Lists selection pattern: long press or a Select button
  on phones, Ctrl/⌘/Shift-click on desktop) to send them to one list
  together, or delete them together.
- Editing a capture's text in place.
- An empty inbox says so plainly ("Nothing to sort").
- The number of captures waiting shows on the Capture app (rail and drawer)
  and as a small count on the phone's Capture button when above zero.

### Destinations

- **List.** The person picks a simple list (or makes a new one; Lists'
  existing `lists.addItems` picker does this). Each non-empty line becomes
  one item; Lists' quick-add words in a line apply (a line "Call mum fri"
  is due Friday), the same as typing it into the list.
- **Note.** A page picker with "New page" first, then the last page used
  from Capture (builder's call, remembered per device), then pages (search
  by title). Picking a page adds the text to the bottom of that page, one
  paragraph per line. "New page" makes a top-level page whose title is the
  first line and whose body is the rest. Needs a Notes action that appends
  to a page (today there's only `notes.createPage`).
- **Project.** Pick a project, then one of its to-do or shopping lists or
  one of its pages (from the `projects.groups` share). Then it behaves as
  List or Note above for that target. A project with none of those offers
  to start its to-do list. Projects off: no Project choice.
- **Bookmark.** Shown when the text contains a link. Saves the first link to
  Bookmarks (unfurled as any saved link is); any other text in the capture
  becomes the bookmark's note. Needs a Bookmarks action (today other apps
  can't save a link).

Each destination is offered only when its app is on (the action or share is
defined).

### API and the iPhone Shortcut

- Operations for tokens (`server/api.ts`, `defineOp`): list captures (read),
  add a capture (write), delete a capture (delete, to Trash). Filing stays
  in the browser, since it goes through other apps' actions.
- Docs (self-hosting guide, "Capture from any app"): making a personal
  access token with Capture write access, and an iPhone Shortcut that shows
  in the share sheet, takes the shared link or text and posts it to the add
  operation. Exact Shortcut steps written and checked against the REST
  endpoint's real request.

### Without a connection

Fergus chose: captures made with no signal are kept on the device and sent
later.

- Saving writes the capture to an outbox on the device first (localStorage,
  per signed-in person), then posts it. A capture leaves the outbox only
  when the server has it.
- Each capture gets its id on the device (`newId()`); the add route and the
  API add operation accept a client id, and adding an id that already
  exists for that person returns the existing capture, so a retry never
  saves twice.
- The outbox is retried when the app starts, when the tab becomes visible,
  on the browser's `online` event, and every 30 s while anything is waiting.
- Waiting captures show at the top of the inbox marked "Not saved yet",
  and count toward the badge. They can be deleted (removed from the
  outbox) but not filed or edited until saved.
- Sending to a destination needs a connection (other apps save to the
  server); offline, Send to is disabled with "Needs a connection", and Save
  still works.
- Signing out clears the device's outbox for that person, after a
  confirmation naming how many unsaved captures would be lost.

### Data

- One table `capture_items`: id (client-made, unique per person), user_id, text, created_at, updated_at,
  source ("app" or "api", for the list's small label if wanted). Portable
  types; migration `capture_0001_init`.
- All reads and writes through a `server/service.ts`, zod validation in
  `shared/schema.ts`. Text up to 20,000 characters.
- Backup (`CortexModule.backup`), global search (`search` hook: captures
  match their text and link to `/capture`), demo accounts work as any app.

## Constraints

- Everything in AGENTS.md: per-user rows via `forUser`, Trash on delete,
  no native dialogs (`useDialog`), copy in sentence case with no
  exclamation marks, no secure-context-only APIs, actions and shares
  instead of imports, API operations for any route tokens should reach.
- Phone floors from the foundation (16px fields, 44pt targets, 15px running
  text). The phone audit (`npm run phone:audit`) adds `/capture` and stays
  at zero findings.
- Desktop look follows the Cortex design system.

## Calls made while writing this up

- Quick-add words aren't applied by `lists.addItems` today (it posts raw
  titles). Capture asks for them with an opt-in field on the input, so
  Recipes and Outfits keep their behaviour.
- The `projects.groups` share gains which list is the to-do and which the
  shopping list, and Projects gains an action to start a project's to-do
  list, for the Project destination.
- `CortexModule` gains an optional count hook for the rail and drawer badge.
- Notes gains an append action (`notes.appendToPage`), Bookmarks a save
  action (`bookmarks.save`), both following the existing action pattern.

## Left to the builder

- The desktop shortcut's keys and the Capture button's place on desktop.
- Whether closing a box with text asks or saves silently.
- The capture app's icon.
- How the List destination reuses `lists.addItems` (its picker as is, or
  an optional target list id for the Project path).
- Exact layout of the inbox rows and the Send to row, within the design
  system.
