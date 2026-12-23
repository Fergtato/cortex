# Projects app: design

Approved by Fergus on 2026-12-23 (short design; see the conversation for the wording he approved).

## Intent

One place to run a personal project: what it is, where it stands, what's left to
do and buy, what it draws on, and its notes and board. The list of projects can
be read four ways: cards, a list, grouped by category, and a kanban board by stage.

## Approaches

1. **Local only.** Projects keeps its own to-do list, shopping list, notes and board.
   This is self-contained, but it builds a second, weaker checklist, notes editor and
   board. To-dos wouldn't reach Calendar or Lists' Today.
2. **Shared, one home each (chosen).** A project's to-do and shopping lists are real
   Lists lists, its notes are real Notes pages and its board is a real Canvas board.
   The project page shows them in place. Lists, Notes and Canvas each get a "Projects"
   section in their sidebar, grouped by project. Everything uses the full editors, and
   search, Calendar and widgets already cover it.
3. **Folders only.** Create a folder per project in each app and nothing else. This is
   cheap, but Canvas has no folders, and the project page couldn't show anything in place.

## Goals

- Project page fields:
  - Name, category, hero image, stage, deadline (or none), tags, description and date created.
  - To-do list and shopping list (Lists).
  - References: website, image or video links, uploaded images, and attached bookmarks.
  - Notes pages (Notes) and a board (Canvas).
- Projects page:
  - Views: Cards, List, Categories, Board (kanban by stage, drag to change stage).
  - Sort: deadline, created, updated, name.
  - Filters: stage, category, tag, overdue, plus text search. All of this is kept in the URL.
- Stages: Idea, Planning, Development, Deployed. Categories are made by the person, each with a colour.
- The usual parts of a module:
  - Deadlines in Calendar (agenda source `projects`) and global search hits.
  - A Home widget, backup, and Trash with Undo.

## Non-goals and anti-goals

- No second editor for notes, lists or boards inside Projects.
- No module imports another. All cross-app work goes through embeds, actions and the
  new shared-data contract below. Turning one app off must not break another.
- No unfurling of reference links in Projects. Rich previews come from attaching a
  bookmark; a plain link shows its host.

## How it works

### Data (modules/projects/server)

- `projects_projects`:
  - Columns: `user_id`, `id`, `name`, `stage`, `category_id` (null), `deadline`
    (`YYYY-MM-DD`, null), `position` (real, order inside a stage column), `created_at`, `updated_at`.
  - One JSON `data` column, validated by zod:
    - `description`, `hero` (cortex-file ref or https), `heroFocus`, `tags[]`.
    - `todoListId`, `shoppingListId`, `boardId`, `pageIds[]`.
    - `refs[]`: `{ id, kind: link|image|video|bookmark, url?, title?, image?, bookmarkId? }`.
  - A PATCH merges, then validates.
- `projects_categories`: `user_id`, `id`, `name`, `colour`, `position`.
- Routes:
  - `GET /projects` (everything at once). Projects CRUD, plus PATCH for stage and position moves.
  - Categories CRUD. Deleting a category leaves its projects uncategorised, and the category goes to Trash.
- Also: agenda (deadlines in range), search (name, description, tags) and backup.
- Deleting a project calls `trash()` with the project row.

### Cross-app contract (core)

- New `CortexModule.shares: ShareDef[]` (`{ id, useValue }`) with `useShared(id)`, built
  like `useAction`: it returns undefined when the owner isn't installed.
- Projects shares `projects.groups`: `{ id, name, colour, listIds, pageIds, boardIds }[]`.
- Lists, Notes and Canvas read it to draw the "Projects" sidebar section and leave those
  items out of their main tree. If Projects is missing, they show everything as before.
- New actions: `lists.create`, `lists.remove`, `notes.createPage`, `notes.removePage`,
  `canvas.create`, `canvas.remove`, `bookmarks.pick`.
- New shares: `notes.pages` (id, title, icon), `canvas.boards` (summaries).
- New embeds: `canvas.thumb` (board thumbnail card) and `bookmarks.card` (live bookmark card).
- The existing `lists.list` embed shows the to-do and shopping lists.

### Web (modules/projects/web)

- Sidebar:
  - All projects, then the four stages with counts.
  - Categories with colours (add, rename, delete).
- `/projects` (filters in the query string):
  - A view switch, a sort select and filter chips.
  - The Board view drags cards between stage columns (pointer events, no new dependency).
- `/projects/p/<id>`:
  - Hero image (upload or link, `storeImageFile`). Inline-editable name, stage, category,
    tags and deadline (`DateField`).
  - Tabs: Overview (description, to-do, shopping), References, Notes and board.
  - "New page / Link a page" and "New board / Link a board" create or link through the actions and shares.
  - The to-do and shopping lists are created the first time they're asked for, named
    "<project> to do" and "<project> shopping".
- Deleting a project asks whether to also move its lists, pages and board to Trash.
- Widget `projects.active`: projects in progress, nearest deadline first.
- Styles `pj-*` in `web/projects.css`, following the Cortex design system.

## Left to the builder

- Exact sidebar markup inside Lists, Notes and Canvas, keeping their drag and drop working.
- Copy, empty states and the phone layout.
