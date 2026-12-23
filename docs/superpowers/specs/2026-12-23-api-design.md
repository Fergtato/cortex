# Cortex API: design

Approved by Fergus on 2026-12-23 (approach 2, "one list of operations per app, published three ways"; see the conversation for the wording he approved).

## Intent

Fergus wants outside agents and apps to work with everything in Cortex: create, read, update and delete in every app. The agents include Jarvis (Meta Muse, in the cloud), the OpenClaw agents on his TrueNAS (VISION, EDITH, FRIDAY…) and apps he writes himself. He wants this without weakening the security work just done. Cortex is on the public internet through a Cloudflare Tunnel, and the repo is public.

Each agent gets its own token. A token is that agent's identity: Fergus names it, picks what it may touch, limits it, turns it off, and sees what it did and how often. Cutting off one agent never affects another.

## Goals

- **Access tokens** in Settings → API:
  - Each token is named (for example "Jarvis (Muse)") and shown once.
  - Only a hash is stored. Tokens are sent as `Authorization: Bearer cortex_…`.
- **Permissions per token:**
  - Each app is None, Read, or Read and write.
  - A separate **Allow deleting** tick is off by default.
  - Search only returns hits from apps the token can read.
- **Limits per token:**
  - An expiry: 30 days, 90 days (the default), a year, or never.
  - A requests-per-minute limit: 10, 30, 60 (the default), 120 or 300.
  - Each token can be turned off and on, edited, or revoked (deleted).
- **Changes take effect at once:** every request is checked against the token's current state, so turning a token off stops that agent on its next call, open MCP connection included.
- **Activity per token:**
  - A log: time, operation, a short summary ("Added 'Buy felt' to Garden shed to do"), result, client address, duration.
  - Requests per day over the last 30 days, the total count and last used.
  - The client name an MCP agent reports when it connects ("seen as Muse").
  - The log keeps 30 days.
- **Three ways in, one rulebook.** Every app declares a list of operations. Each operation has:
  - an id;
  - a checked input (zod);
  - the permission it needs (read, write or delete);
  - a summary of what it did, for the log;
  - its handler.

  That one list is published as:
  - **REST** at `/api/v1/…`, stable and versioned, for Fergus's own apps;
  - **MCP** (streamable HTTP) at `/api/mcp`, for agents. Muse and OpenClaw both take an HTTPS address plus a bearer token. An agent's tool list contains only what its token allows.
  - **OpenAPI** at `/api/v1/openapi.json`, generated from the same schemas.
- **Coverage: every app.** Build in this order:
  - **First:** Lists, Calendar, Notes, Watchlist, Books, Recipes and meal plans, Projects, Bookmarks, plus search across everything. That covers Jarvis's list.
  - **Then:** Health, Outfits, Finance, Canvas, Music, Flows, Home.
- **Setup help.** Settings → API shows copy-paste setup for:
  - Muse: the MCP address, token in the secure prompt, never in chat;
  - OpenClaw: an `mcp.servers` entry with `transport: "streamable-http"` and an Authorization header;
  - curl.

## Non-goals

- OAuth sign-in for agents (dynamic client registration, consent screens). Bearer tokens are what both target agents take.
- Webhooks out of Cortex. Flows already has outgoing HTTP actions.
- A public multi-user developer platform. Tokens belong to one person and act as that person only.
- Binary uploads through the API. Pictures are attached by https link where the app already supports a link.
- Browser apps on other sites calling the API (CORS stays closed for now).

## Anti-goals (failure even if it works)

- A token reaches anything an agent should never have, whatever its permissions:
  - admin, users, sign-in or account changes;
  - Settings, connections, AI keys, Pinterest, Plex, Jellyfin, Seerr or Lidarr credentials;
  - other tokens;
  - backup import or export;
  - emptying or restoring Trash;
  - the raw sync endpoints.
- A token reaches Fergus's home network. Token requests are always run with private addresses denied, even though Fergus is an admin.
- A misled agent destroys data that can't be got back. Deletes are off unless ticked, and every delete goes to Trash.
- A leaked token stays useful:
  - Tokens expire by default, and revoking one works at once.
  - Tokens are recognisable (`cortex_` prefix), so a scanner can spot one pasted somewhere.
- The API makes the browser app less safe:
  - Session cookies never work on `/api/v1` or `/api/mcp` (no CSRF there).
  - A bearer token never works on the normal `/api/*` routes.

## Constraints

- **Everything in AGENTS.md applies:**
  - Data access goes through `forUser`, and the user id comes from the token's row, never the client.
  - Migrations run on SQLite and Postgres and are never edited once shipped.
  - New delete paths call `trash()`.
  - Copy is sentence case, with no exclamation marks or emoji.
  - The UI uses `@cortex/ui`; there are no native dialogs.
  - Dates use `dateLocale()`.
  - Keep the main bundle small: Settings → API is a lazy chunk.
- **Demo accounts:** they can't make or use tokens. A token whose owner is banned or becomes a demo account stops working.
- **https only:** when `CORTEX_URL` is https, tokens are accepted only on that host over https (`x-forwarded-proto: https`). On a LAN-only install (no `CORTEX_URL`), plain http is allowed, because that is the owner's choice.
- **Brute force:** bad or unknown tokens are rate-limited per client address (`TRUSTED_IP_HEADER`, 20 a minute).
- **Body sizes:** 1 MB for `/api/v1` and `/api/mcp`.
- **No new runtime dependencies if avoidable.**
  - MCP for tools is a small JSON-RPC protocol (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`), so Cortex implements it itself rather than bundling the SDK.
  - zod 4's `z.toJSONSchema` produces the MCP input schemas and OpenAPI.
- **Branch:** this work is on `feat/api`, stacked on `feat/overhaul` (PR #5), and gets its own PR.

## Approaches

1. **Tokens on the existing internal API.** Everything is reachable immediately.
   - But the shapes are awkward for agents and change whenever the web app does.
   - The dangerous routes (backup import, sync, settings, keys) would have to be fenced off one by one, and a route added later is open by default.
   - Rejected.
2. **One list of operations per app, published three ways (chosen).**
   - Each app declares its operations; REST, MCP and OpenAPI are generated from that list.
   - Permissions, limits, https, network policy and the log are enforced in one place.
   - Nothing is reachable unless an operation was written for it, so the safe default is "closed".
3. **MCP only.** Fine for agents, but clumsy for Fergus's own apps. REST costs almost nothing once the operations exist.

## The parts decided

### Tokens

- **Format:** `cortex_` followed by 43 base64url characters (32 random bytes).
- **Storage:** sha256 of the whole token (unique index; lookup by hash), plus the first 4 characters after the prefix for display ("cortex_Ab3x…").
  - A fast hash is right for random tokens; a password hash isn't needed.
- **Columns:**
  - `name`;
  - `scopes` (JSON: app id → `read` | `write`);
  - `allow_delete`;
  - `rate_per_min`;
  - `expires_at`;
  - `disabled`;
  - `created_at`, `last_used_at` (written at most once a minute) and `request_count`;
  - `client_name` (the last MCP `clientInfo.name`) and `last_ip`.
- **Limits:** at most 50 tokens per person. Names are 1–60 characters.
- **Managed only from a signed-in session** in Settings → API. The management routes live under `/api/tokens`, which is a normal session route; a token can never reach it.

### Activity

- **Log table:** one `api_activity` row per authenticated request, with:
  - the token id, time, interface (rest / mcp), operation id and summary;
  - status, error code, client address and duration in ms.
- **What's stored:** request bodies and results are never stored, only the summary.
- **Pruning:** rows older than 30 days are pruned daily, with a cap of 20,000 rows per token.
- **Requests per day** come from a GROUP BY over the log. The lifetime total is `request_count`.
- **When the log is written:** a request refused for permissions or the rate limit is logged too. That's how Fergus would notice an agent trying things it shouldn't.

### Operations (the contract)

- **Contract:** a new `CortexServerModule.api?: ApiOperation[]` in core, built with `defineOp`. Each operation has:

  ```ts
  interface ApiOperation<I, O> {
    id: string;                 // "lists.add_item"; MCP tool name "lists_add_item"
    app: string;                // the permission key, normally the module id
    access: "read" | "write" | "delete";
    method: "GET" | "POST" | "PATCH" | "DELETE";
    path: string;               // "/lists/{listId}/items"
    title: string;              // "Add a list item"
    description: string;        // what an agent needs to use it well
    input: ZodType<I>;          // path params, query and body merged
    run(input: I, call: ApiCall): Promise<O>;
    summary?(input: I, output: O): string;
  }
  ```

- **`ApiCall`** gives the handler:
  - `ctx`;
  - `userId` (from the token);
  - `module(method, path, body?)`, which calls the module's own internal routes in-process as that person. The internal router is wrapped with `userId` set, `userRole` always `"user"` (so admin-only internal routes refuse) and `isDemo` false.
- **When to use which:**
  - Modules with a service layer (Lists, Calendar, Bookmarks, Health) call the service directly.
  - The others use `module()`, so no app has to be rewritten. The operation file sits next to the module's routes (`modules/<id>/server/api.ts`), so whoever changes the routes sees the adapter. Tests cover each one.
- **Inputs and outputs:**
  - Outputs are plain JSON shaped for agents: ids, titles, ISO or local dates as each app uses them, and app links (`url: "/lists/l/<id>"`).
  - Finance amounts are integer minor units plus a currency, plus a display string.
- **Lists** take `limit` (default 50, max 200) and `offset` and return `{ items, total? , nextOffset }`.
- **Notes content:**
  - Pages are read as plain text or markdown, converted from the stored HTML.
  - Writing (create, append) takes markdown. A small server-side converter covers headings, paragraphs, bullet, numbered and check lists, bold, italic, code and links, and escapes everything else. It never passes raw HTML through.
- **Search:** `search` (app `search`, read) runs the existing module search hooks, but only for apps the token can read.

### REST

- **Mounting:** `/api/v1/*` is mounted before the session middleware. It has its own chain:
  - https check, body limit and bearer auth;
  - rate limit, permission check, network policy (always deny private), trash scope;
  - run, then log.
- **Errors:** `{ "error": { "code": "unauthorized" | "forbidden" | "not_found" | "invalid" | "rate_limited" | "error", "message": "…" } }`, with status 401 / 403 / 404 / 400 / 429 / 500.
  - A 429 carries `Retry-After`.
  - `invalid` includes zod's issue paths.
- **Discovery:**
  - `GET /api/v1/` lists the operations this token can use.
  - `GET /api/v1/openapi.json` describes all of them (OpenAPI 3.1).
- **Transport rules:** no cookies are read, and there is no CORS.

### MCP

- **Endpoint:** `POST /api/mcp`, JSON-RPC 2.0, stateless.
  - Each request is answered with `application/json` (no SSE stream). `GET` and `DELETE` return 405, as the spec allows.
  - Batches are refused, as in the 2025-06-18 spec.
- **Protocol version:** `initialize` answers with the client's version if it is one Cortex supports (2025-11-25, 2025-06-18, 2025-03-26), else the newest.
  - Capabilities: `tools` only.
  - It records `clientInfo.name` on the token.
- **Tools:** `tools/list` returns one tool per allowed operation, with:
  - `name` (`lists_add_item`), `title` and `description`;
  - `inputSchema` (JSON Schema from zod);
  - annotations: `readOnlyHint` for read, `destructiveHint` for delete.
- **Results:** `tools/call` validates, runs and returns the result as JSON text content plus `structuredContent`.
  - A refused or failing call returns `isError: true` with the message, so the agent sees why.
- **Origin:** a request carrying an `Origin` header that isn't Cortex's own is refused (DNS-rebinding guard from the MCP spec).
- **Instructions:** `instructions` in the `initialize` result give agents a short guide:
  - dates are local `YYYY-MM-DD`;
  - deletes go to Trash;
  - search before creating duplicates.

### Settings → API (web)

- **The page:** a lazy page at `/settings/api` with:
  - the token list (name, permissions summary, last used, requests today, status);
  - a **New token** button;
  - setup help.
- **New token modal:**
  - a name;
  - a grid of apps × None / Read / Read and write (with "All read" and "All read and write" shortcuts);
  - the Allow deleting tick, expiry and requests per minute.
  - When it's created, the token is shown once with Copy and a line saying it won't be shown again.
- **Token page** (`/settings/api/<id>`):
  - edit everything above;
  - turn off/on and revoke (with `useDialog().confirm`);
  - "Seen as …";
  - a requests-per-day bar chart (dataviz rules) with a table view;
  - the activity log (newest first, filter: all / errors / refused).
- **Visibility:** the page is hidden for demo accounts.

### Overwrites keep the earlier version (Fergus's choice)

When an operation replaces content, the version from before is copied to Trash ("Earlier version of <title>", kind `version`) in the same request, so it can be restored from Settings → Trash.
- **What counts as replacing content:**
  - a note's text (replace, not append);
  - a recipe card, a Canvas board, a project's description and references, an outfit;
  - a list or event's notes field;
  - a repeating event's "this and following" or "all" edits;
  - any whole-document update.
- **What doesn't:** small field changes don't fill Trash. That covers ticking or completing, renaming, a date, status, stage, rating, favourite, labels, moving, and adding or appending anything.
- **How it's declared:** each operation says which it is (`versions: (input, call) => rows` read with `rowsWhere` before the write). Restore uses Trash's existing "a row with an `id` replaces the current one".

### Calls made after the builder check

- **Flows:** tokens can list and read flows and run an existing one ("Run" needs Flows: Read and write). They can't create, edit or delete flows.
  - A flow runs as its owner, can reach any app, and its HTTP step can reach the home network. A token that could write flows would therefore get around its own permissions.
- **Network policy for work a token sets in motion:**
  - **Nested `ctx.asUser` calls** inside a token request keep the stricter policy: private addresses stay denied.
  - **Calendar:** the API offers local calendars and events only, not subscriptions. A subscription URL would be fetched later by a job running as the owner.
  - **Home:** read only. Widgets hold feed and API addresses that Fergus's own session fetches later.
  - **Bookmarks local copies:** image and page fetches go to public addresses only, for everyone. This matches yt-dlp, and the API doesn't offer "make a copy".
  - **Owner's own integrations:** calls to integrations the owner saved (Seerr when a title is added, Lidarr when an artist is added) keep the owner's normal policy. They run through a narrow `ctx.savedConnection(fn)` used only by those clients, which read their address from the owner's saved row. A token can't change those addresses, because connections are never reachable.
- **Today and time zone:**
  - Each person gets a time zone, set on Settings → API and defaulting to the browser's zone when the first token is made.
  - Date-sensitive operations work out "today" in that zone, with an optional `today` input to override it.
  - The requests-per-day chart groups days in the same zone.
- **One PR:** all apps in one PR (`feat/api`), committed app by app. The permission grid lists only apps that have operations. Search returns hits only from apps the token can read.

## Left to the builder

- Exact operation lists per app, following the coverage above. Every app needs list/get/create/update/delete for its main things, plus its key actions (complete an item, mark watched, cook a recipe, plan a meal, settle an IOU…).
  - Skip anything that only makes sense in the browser (drag positions, viewport) or that reaches credentials.
- File layout inside `apps/server/src/api/` and the web page, following existing patterns.
- Markdown converter details, within the rule above.
- Index choices for the two new tables.
- Whether `module()` adapters or direct service calls suit each app better.

## Known limits

- **Notes open in a browser:** the browser keeps the whole page in memory. An agent's change to a page that is open and being edited can be overwritten by the browser's next save. This is the same as two tabs today.
  - The API appends with a fresh read so its own writes don't clash; the browser side is unchanged.
  - Canvas already refuses stale saves (409).
- **Agent safety:** agents can be misled by content they read (a saved web page in Bookmarks, say). The defenses are:
  - least permission per token;
  - deletes off by default, and Trash;
  - the activity log;
  - the agent's own approval settings (Muse can require approval per action).
