import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, newId, rowsWhere, trash, type AppEnv, type JobDef, type ServerContext } from "@cortex/core/server";
import type { MediaType } from "../shared/types";
import { JELLYFIN_INTERVALS, type IntegrationsState, type JellyfinInfo, type PlexTask, type SeerrSeasons, SeerrState, type TaskProgress } from "../shared/integrations";
import { applyPlan, planWatches, type HistoryDeps, type WatchPlan } from "./history";
import { jellyfinBase, jellyfinPlayed, jellyfinTest, type JellyfinCreds } from "./jellyfin";
import { IntegrationError } from "./net";
import { candidateUrls, plexBase, plexPin, plexPinToken, plexReach, plexSections, plexServers, plexWatched, type PlexConnection } from "./plex";
import { seerrBase, seerrRequest, seerrStatus, seerrTest, type SeerrCreds } from "./seerr";

/*
 * Watchlist's media-server connections, one row per person and kind in
 * watchlist_connections:
 *
 * - seerr: URL + API key (encrypted, write-only). Requests titles when
 *   they're added to the watchlist (opt-in), plus a button and live status.
 * - jellyfin: URL + API key (encrypted) + which Jellyfin user. A job polls
 *   that user's played items since the last sync (`cursor`) and logs them
 *   through history.ts, the same path as the Plex import.
 * - plex: no token is ever stored (AGENTS.md), so Plex stays a manual
 *   import. The row only remembers the last import, for the settings page.
 *
 * The Plex import runs as an in-memory task per person: scan (read Plex,
 * match to TMDB, work out what's new) → the person checks the numbers →
 * import. The token lives only in the scan's closure, never in the task.
 */

export const CONNECTIONS = "watchlist_connections";

export const connectionsMigration = {
  async up(db: Kysely<any>) {
    await db.schema
      .createTable(CONNECTIONS)
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("base_url", "text", (c) => c.notNull())
      .addColumn("secret", "text")
      .addColumn("settings", "text", (c) => c.notNull())
      .addColumn("cursor", "text")
      .addColumn("last_sync_at", "text")
      .addColumn("last_error", "text")
      .addColumn("last_result", "text")
      .addColumn("updated_at", "text", (c) => c.notNull())
      .addPrimaryKeyConstraint(`${CONNECTIONS}_pk`, ["user_id", "kind"])
      .execute();
  },
};

type Kind = "seerr" | "jellyfin" | "plex";

interface Row {
  kind: Kind;
  base_url: string;
  secret: string | null;
  settings: string;
  cursor: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  last_result: string | null;
}

const now = () => new Date().toISOString();
const parse = <T,>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? { ...fallback, ...JSON.parse(s) } : fallback;
  } catch {
    return fallback;
  }
};

async function readRow(ctx: ServerContext, uid: string, kind: Kind): Promise<Row | null> {
  return ((await forUser(ctx.db, uid).selectFrom(CONNECTIONS).selectAll().where("kind", "=", kind).executeTakeFirst()) as Row | undefined) ?? null;
}

async function writeRow(ctx: ServerContext, uid: string, kind: Kind, values: Partial<Omit<Row, "kind">>) {
  const u = forUser(ctx.db, uid);
  const existing = await readRow(ctx, uid, kind);
  if (existing) await u.updateTable(CONNECTIONS).set({ ...values, updated_at: now() }).where("kind", "=", kind).execute();
  else await u.insertInto(CONNECTIONS, { kind, base_url: "", secret: null, settings: "{}", cursor: null, last_sync_at: null, last_error: null, last_result: null, ...values, updated_at: now() }).execute();
}

/**
 * Demo accounts (DEMO_EMAILS) never reach media servers. Routes check
 * `isDemo`; the watchlist hook and the job run outside that check, so they ask here.
 */
const DEMO = new Set((process.env.DEMO_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
async function isDemoUser(ctx: ServerContext, uid: string): Promise<boolean> {
  if (!DEMO.size) return false;
  const u = (await ctx.db.selectFrom("user").select("email").where("id", "=", uid).executeTakeFirst()) as { email?: string } | undefined;
  return !!u?.email && DEMO.has(u.email.trim().toLowerCase());
}

const decrypt = (ctx: ServerContext, row: Row | null): string | null => {
  if (!row?.secret) return null;
  try {
    return ctx.secrets.decrypt(row.secret);
  } catch {
    return null;
  }
};

/* ------------------------------------------------------------------ Seerr */

interface SeerrSettings {
  autoRequest: boolean;
  tvSeasons: "all" | "first";
}
const SEERR_DEFAULTS: SeerrSettings = { autoRequest: true, tvSeasons: "all" };

async function seerrCreds(ctx: ServerContext, uid: string): Promise<(SeerrCreds & SeerrSettings) | null> {
  const row = await readRow(ctx, uid, "seerr");
  const apiKey = decrypt(ctx, row);
  if (!row || !apiKey) return null;
  return { url: row.base_url, apiKey, ...parse(row.settings, SEERR_DEFAULTS) };
}

type SeerrTitle = { state: SeerrState; seasons: SeerrSeasons };

// Status reads are cached briefly so posters and peeks don't hammer Seerr.
const seerrCache = new Map<string, { at: number; value: SeerrTitle }>();
const SEERR_TTL = 60_000;
const seerrKey = (uid: string, type: MediaType, id: number) => `${uid}:${type}:${id}`;

async function cachedSeerrStatus(ctx: ServerContext, uid: string, c: SeerrCreds, type: MediaType, id: number, fresh = false): Promise<SeerrTitle> {
  const k = seerrKey(uid, type, id);
  const hit = seerrCache.get(k);
  if (!fresh && hit && Date.now() - hit.at < SEERR_TTL) return hit.value;
  const value = await seerrStatus(ctx, c, type, id);
  seerrCache.set(k, { at: Date.now(), value });
  if (seerrCache.size > 5000) seerrCache.delete(seerrCache.keys().next().value!);
  return value;
}

/**
 * Called when someone files a title on their watchlist: requests it on
 * Seerr if they turned that on and it isn't requested or available yet.
 * Never throws; a failure is kept as the connection's last error.
 */
export async function seerrOnWatchlisted(ctx: ServerContext, uid: string, type: MediaType, id: number): Promise<void> {
  try {
    const c = await seerrCreds(ctx, uid);
    if (!c?.autoRequest || (await isDemoUser(ctx, uid))) return;
    // The owner's own network rules: an API token's stricter ones would block a LAN Seerr.
    await ctx.savedConnection(async () => {
      const { state } = await cachedSeerrStatus(ctx, uid, c, type, id, true);
      if (state !== "none") return;
      await seerrRequest(ctx, c, type, id, c.tvSeasons);
    });
    seerrCache.delete(seerrKey(uid, type, id));
    await writeRow(ctx, uid, "seerr", { last_error: null });
  } catch (e) {
    await writeRow(ctx, uid, "seerr", { last_error: `Auto-request failed: ${(e as Error).message}` }).catch(() => {});
  }
}

/* --------------------------------------------------------------- Jellyfin */

interface JellyfinSettings {
  userId: string;
  userName: string;
  serverName: string;
  intervalMinutes: number;
  enabled: boolean;
}
const JELLYFIN_DEFAULTS: JellyfinSettings = { userId: "", userName: "", serverName: "", intervalMinutes: 60, enabled: true };

/** Syncs in progress, per person, with their progress (one at a time each). */
const jellyfinRuns = new Map<string, TaskProgress>();

/**
 * Reads the person's played items since the last sync and logs the new
 * ones. A first sync (no cursor) brings in everything already watched,
 * skipping what's logged; later syncs also log real rewatches and fire
 * Flows events.
 */
export async function syncJellyfin(ctx: ServerContext, deps: HistoryDeps, uid: string): Promise<void> {
  if (jellyfinRuns.has(uid)) return;
  const progress = (step: string, done: number, total: number) => jellyfinRuns.set(uid, { step, done, total });
  progress("Starting", 0, 0);
  try {
    const row = await readRow(ctx, uid, "jellyfin");
    const apiKey = decrypt(ctx, row);
    if (!row || !apiKey) return;
    const s = parse(row.settings, JELLYFIN_DEFAULTS);
    try {
      const creds: JellyfinCreds = { url: row.base_url, apiKey };
      const played = await jellyfinPlayed(ctx, creds, s.userId, row.cursor, progress);
      const first = !row.cursor;
      const plan = await planWatches(ctx, deps, uid, played, { rewatchHours: first ? null : 12, progress });
      const result = await applyPlan(ctx, deps, uid, plan, { progress, emit: first ? null : "jellyfin" });
      const cursor = played.latest && (!row.cursor || played.latest > row.cursor) ? played.latest : (row.cursor ?? now());
      await writeRow(ctx, uid, "jellyfin", {
        cursor,
        last_sync_at: now(),
        last_error: null,
        last_result: JSON.stringify({ movies: result.movies.added, episodes: result.episodes.added, shows: result.shows.added, unmatched: result.unmatched.length }),
      });
    } catch (e) {
      await writeRow(ctx, uid, "jellyfin", { last_sync_at: now(), last_error: (e as Error).message || "Sync failed." });
    }
  } finally {
    jellyfinRuns.delete(uid);
  }
}

/** Every 5 minutes: sync each person whose interval has passed, as that person (their network policy). */
export function jellyfinJob(deps: HistoryDeps): JobDef {
  return {
    id: "jellyfin-sync",
    everyMinutes: 5,
    async run(ctx) {
      const rows = (await ctx.db.selectFrom(CONNECTIONS).select(["user_id", "settings", "last_sync_at"]).where("kind", "=", "jellyfin").execute()) as { user_id: string; settings: string; last_sync_at: string | null }[];
      for (const r of rows) {
        const s = parse(r.settings, JELLYFIN_DEFAULTS);
        if (!s.enabled || !s.userId || (await isDemoUser(ctx, r.user_id))) continue;
        if (r.last_sync_at && Date.now() - Date.parse(r.last_sync_at) < s.intervalMinutes * 60_000 - 30_000) continue;
        await ctx.asUser(r.user_id, () => syncJellyfin(ctx, deps, r.user_id)).catch((e) => console.error("[watchlist] jellyfin sync:", e));
      }
    },
  };
}

/* ------------------------------------------------------------ Plex tasks */

interface Task extends PlexTask {
  uid: string;
  plan: WatchPlan | null;
  meta: { serverId: string; serverName: string };
  touched: number;
}

const tasks = new Map<string, Task>();
const TASK_TTL = 30 * 60_000;
const SCAN_LIMIT = 20 * 60_000;

const sweep = () => {
  for (const [id, t] of tasks) if (Date.now() - t.touched > TASK_TTL) tasks.delete(id);
};
const view = (t: Task): PlexTask => ({ id: t.id, phase: t.phase, progress: t.progress, result: t.result, error: t.error });

/** Rejects after `ms` with a readable message, so a task can never sit "scanning" forever. */
const within = <T,>(p: Promise<T>, ms: number, msg: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new IntegrationError(msg, 504, "timeout")), ms).unref?.())]);

/* ----------------------------------------------------------------- routes */

export function integrationRoutes(ctx: ServerContext, deps: HistoryDeps) {
  const app = new Hono<AppEnv>();
  const bad = (c: Context, msg: string) => c.json({ error: msg }, 400);

  /** Readable errors for everything in here. */
  const handle = async (c: Context<AppEnv>, fn: () => Promise<Response>) => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof IntegrationError) return c.json({ error: e.message }, (e.status >= 400 && e.status < 600 ? e.status : 502) as 400);
      throw e;
    }
  };
  const noDemo = (c: Context<AppEnv>) => (c.get("isDemo") ? c.json({ error: "The demo account can't connect media servers." }, 403) : null);

  // ---- overview for settings, the detail page and the import page
  app.get("/integrations", async (c) => {
    const uid = c.get("userId");
    const allowed = !c.get("isDemo");
    const state: IntegrationsState = { allowed, seerr: null, jellyfin: null, plex: null };
    if (!allowed) return c.json(state);
    const rows = (await forUser(ctx.db, uid).selectFrom(CONNECTIONS).selectAll().execute()) as Row[];
    for (const r of rows) {
      if (r.kind === "seerr" && r.secret) {
        const s = parse(r.settings, SEERR_DEFAULTS);
        state.seerr = { url: r.base_url, autoRequest: s.autoRequest, tvSeasons: s.tvSeasons, lastError: r.last_error };
      } else if (r.kind === "jellyfin" && r.secret) {
        const s = parse(r.settings, JELLYFIN_DEFAULTS);
        const info: JellyfinInfo = {
          url: r.base_url,
          userId: s.userId,
          userName: s.userName,
          serverName: s.serverName,
          intervalMinutes: s.intervalMinutes,
          enabled: s.enabled,
          lastSyncAt: r.last_sync_at,
          lastError: r.last_error,
          lastResult: r.last_result ? parse(r.last_result, { movies: 0, episodes: 0, shows: 0, unmatched: 0 }) : null,
          syncing: jellyfinRuns.has(uid),
          progress: jellyfinRuns.get(uid) ?? null,
        };
        state.jellyfin = info;
      } else if (r.kind === "plex" && r.last_sync_at) {
        const s = parse(r.settings, { serverId: "", serverName: "", movies: 0, episodes: 0 });
        state.plex = { serverId: s.serverId, serverName: s.serverName, lastImportAt: r.last_sync_at, movies: s.movies, episodes: s.episodes };
      }
    }
    return c.json(state);
  });

  /** Forgets a connection (its key goes with it). Undo restores it from the trash. */
  app.delete("/integrations/:kind", async (c) => {
    const kind = c.req.param("kind");
    if (kind !== "seerr" && kind !== "jellyfin" && kind !== "plex") return c.json({ error: "Unknown connection" }, 404);
    const uid = c.get("userId");
    const rows = (await rowsWhere(ctx.db, uid, CONNECTIONS, "kind", [kind])) as Record<string, unknown>[];
    if (rows.length) trash({ module: "watchlist", kind: "connection", title: kind === "seerr" ? "Seerr connection" : kind === "jellyfin" ? "Jellyfin connection" : "Plex import record", rows: { [CONNECTIONS]: rows } });
    await forUser(ctx.db, uid).deleteFrom(CONNECTIONS).where("kind", "=", kind).execute();
    return c.body(null, 204);
  });

  // ---- Seerr
  const credsBody = z.object({ url: z.string().trim().min(1).max(500).optional(), apiKey: z.string().trim().max(500).optional() });
  /**
   * The URL and key to use: what was typed, else what's stored (the key is
   * write-only). A stored key goes only to its stored address: a new address
   * needs the key typed again, so it can't be sent somewhere else.
   */
  const resolveCreds = async (uid: string, kind: "seerr" | "jellyfin", body: { url?: string; apiKey?: string }, base: (s: string) => string) => {
    const row = await readRow(ctx, uid, kind);
    const url = body.url ? base(body.url) : row?.base_url;
    const apiKey = body.apiKey || (row && url === row.base_url ? decrypt(ctx, row) : "");
    if (!url) throw new IntegrationError("Enter the server address.", 400);
    if (!apiKey) throw new IntegrationError("Enter the API key.", 400);
    return { url, apiKey, row };
  };

  app.post("/integrations/seerr/test", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const b = credsBody.safeParse(await c.req.json().catch(() => ({})));
      if (!b.success) return bad(c, "Expected { url, apiKey }");
      const { url, apiKey } = await resolveCreds(c.get("userId"), "seerr", b.data, seerrBase);
      return c.json({ ok: true, ...(await seerrTest(ctx, { url, apiKey })) });
    }),
  );

  app.put("/integrations/seerr", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const b = credsBody.extend({ autoRequest: z.boolean().optional(), tvSeasons: z.enum(["all", "first"]).optional() }).safeParse(await c.req.json().catch(() => null));
      if (!b.success) return bad(c, "Expected { url, apiKey, autoRequest, tvSeasons }");
      const uid = c.get("userId");
      const { url, apiKey, row } = await resolveCreds(uid, "seerr", b.data, seerrBase);
      // A new address or key is checked before it's saved.
      if (!row || url !== row.base_url || b.data.apiKey) await seerrTest(ctx, { url, apiKey });
      const settings = { ...parse(row?.settings, SEERR_DEFAULTS), ...(b.data.autoRequest !== undefined ? { autoRequest: b.data.autoRequest } : {}), ...(b.data.tvSeasons ? { tvSeasons: b.data.tvSeasons } : {}) };
      await writeRow(ctx, uid, "seerr", { base_url: url, secret: ctx.secrets.encrypt(apiKey), settings: JSON.stringify(settings), last_error: null });
      for (const k of seerrCache.keys()) if (k.startsWith(`${uid}:`)) seerrCache.delete(k);
      return c.json({ ok: true });
    }),
  );

  const titleParams = (c: Context) => {
    const type = c.req.param("type");
    const id = Number(c.req.param("id"));
    if ((type !== "movie" && type !== "tv") || !Number.isInteger(id) || id <= 0) throw new IntegrationError("Unknown title.", 400);
    return { type: type as MediaType, id };
  };

  app.get("/integrations/seerr/status/:type/:id", (c) =>
    handle(c, async () => {
      if (c.get("isDemo")) return c.json({ configured: false });
      const { type, id } = titleParams(c);
      const creds = await seerrCreds(ctx, c.get("userId"));
      if (!creds) return c.json({ configured: false });
      const title = await cachedSeerrStatus(ctx, c.get("userId"), creds, type, id, c.req.query("fresh") === "1");
      return c.json({ configured: true, ...title, link: `${creds.url}/${type}/${id}` });
    }),
  );

  app.post("/integrations/seerr/request/:type/:id", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const { type, id } = titleParams(c);
      const b = z.object({ seasons: z.union([z.enum(["all", "first"]), z.number().int().min(1).max(200)]).optional() }).safeParse(await c.req.json().catch(() => ({})));
      // Asking for one season must never turn into asking for all of them.
      if (!b.success) return bad(c, "Expected { seasons: all, first or a season number }");
      const uid = c.get("userId");
      const creds = await seerrCreds(ctx, uid);
      if (!creds) return bad(c, "Connect Seerr in Settings → Watchlist first.");
      await seerrRequest(ctx, creds, type, id, b.data.seasons ?? creds.tvSeasons);
      const title = await cachedSeerrStatus(ctx, uid, creds, type, id, true).catch((): SeerrTitle => ({ state: "pending", seasons: typeof b.data.seasons === "number" ? { [b.data.seasons]: "pending" } : {} }));
      return c.json({ configured: true, ...title, link: `${creds.url}/${type}/${id}` });
    }),
  );

  // ---- Jellyfin
  app.post("/integrations/jellyfin/test", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const b = credsBody.safeParse(await c.req.json().catch(() => ({})));
      if (!b.success) return bad(c, "Expected { url, apiKey }");
      const { url, apiKey } = await resolveCreds(c.get("userId"), "jellyfin", b.data, jellyfinBase);
      return c.json({ ok: true, ...(await jellyfinTest(ctx, { url, apiKey })) });
    }),
  );

  app.put("/integrations/jellyfin", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const b = credsBody
        .extend({
          userId: z.string().trim().min(1).max(100).optional(),
          intervalMinutes: z.number().int().refine((n) => (JELLYFIN_INTERVALS as readonly number[]).includes(n)).optional(),
          enabled: z.boolean().optional(),
          /** On first connect: also bring in what was watched before. */
          backfill: z.boolean().optional(),
        })
        .safeParse(await c.req.json().catch(() => null));
      if (!b.success) return bad(c, "Expected { url, apiKey, userId, intervalMinutes, enabled }");
      const uid = c.get("userId");
      const { url, apiKey, row } = await resolveCreds(uid, "jellyfin", b.data, jellyfinBase);
      const prev = parse(row?.settings, JELLYFIN_DEFAULTS);
      const userId = b.data.userId ?? prev.userId;
      if (!userId) return bad(c, "Choose whose watches to sync.");
      let { userName, serverName } = prev;
      const changed = !row || url !== row.base_url || !!b.data.apiKey || userId !== prev.userId;
      if (changed) {
        const t = await jellyfinTest(ctx, { url, apiKey });
        const user = t.users.find((x) => x.id === userId);
        if (!user) return bad(c, "That Jellyfin user isn't on this server.");
        userName = user.name;
        serverName = t.serverName;
      }
      const settings: JellyfinSettings = { userId, userName, serverName, intervalMinutes: b.data.intervalMinutes ?? prev.intervalMinutes, enabled: b.data.enabled ?? prev.enabled };
      // A different server or user starts over; without a backfill, only watches from now on count.
      const reset = !row || url !== row.base_url || userId !== prev.userId;
      await writeRow(ctx, uid, "jellyfin", {
        base_url: url,
        secret: ctx.secrets.encrypt(apiKey),
        settings: JSON.stringify(settings),
        last_error: null,
        ...(reset ? { cursor: b.data.backfill === false ? now() : null, last_sync_at: null, last_result: null } : {}),
      });
      // Sync straight away after connecting, in the background.
      if (reset && settings.enabled) void syncJellyfin(ctx, deps, uid);
      return c.json({ ok: true });
    }),
  );

  app.post("/integrations/jellyfin/sync", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const uid = c.get("userId");
      const row = await readRow(ctx, uid, "jellyfin");
      if (!row?.secret) return bad(c, "Connect Jellyfin first.");
      // Runs in the background (a first sync can take minutes); the page polls /integrations.
      if (!jellyfinRuns.has(uid)) void syncJellyfin(ctx, deps, uid);
      return c.json({ ok: true });
    }),
  );

  // ---- Plex import (the token is used for this scan only and never stored)
  /** A stable client id for this Cortex, so Plex lists it as one device. */
  const plexClientId = async () => {
    const row: any = await ctx.db.selectFrom("watchlist_config").select("value").where("key", "=", "plex_client_id").executeTakeFirst();
    if (row?.value) return row.value as string;
    const id = `cortex-${newId()}`;
    await ctx.db.insertInto("watchlist_config").values({ key: "plex_client_id", value: id }).execute().catch(() => {});
    return id;
  };

  // Every person shares one Plex client id, so a PIN is checked only by whoever asked for it.
  const pinOwners = new Map<number, { uid: string; at: number }>();
  app.post("/import/plex/pin", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const pin = await plexPin(ctx, await plexClientId());
      const now = Date.now();
      for (const [k, v] of pinOwners) if (now - v.at > 30 * 60_000) pinOwners.delete(k);
      pinOwners.set(Number(pin.id), { uid: c.get("userId"), at: now });
      return c.json(pin);
    }),
  );
  app.get("/import/plex/pin/:id", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const id = Number(c.req.param("id"));
      if (pinOwners.get(id)?.uid !== c.get("userId")) return c.json({ error: "Sign in with Plex again." }, 404);
      return c.json({ token: await plexPinToken(ctx, await plexClientId(), id) });
    }),
  );
  app.post("/import/plex/servers", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const b = z.object({ token: z.string().min(1).max(500) }).safeParse(await c.req.json().catch(() => null));
      if (!b.success) return bad(c, "Sign in with Plex first.");
      return c.json(await plexServers(ctx, await plexClientId(), b.data.token));
    }),
  );

  const connSchema = z.object({ uri: z.string().min(1).max(500), local: z.boolean(), relay: z.boolean() });
  app.post("/import/plex/sections", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const b = z
        .object({ url: z.string().min(1).max(500).optional(), token: z.string().min(1).max(500), serverId: z.string().max(200).optional(), connections: z.array(connSchema).max(30).optional(), sameNetwork: z.boolean().optional() })
        .safeParse(await c.req.json().catch(() => null));
      if (!b.success || (!b.data.url && !b.data.connections?.length)) return bad(c, "Enter the server address and token.");
      const conns: PlexConnection[] | undefined = b.data.connections;
      const urls = conns ? candidateUrls(conns, !!b.data.sameNetwork) : [b.data.url!];
      const { base, sections, via } = await plexReach(ctx, { urls, token: b.data.token.trim(), machineId: b.data.serverId, conns });
      return c.json({ url: base, sections, via });
    }),
  );

  /** Starts reading Plex in the background; the page polls the task. */
  app.post("/import/plex/scan", (c) =>
    handle(c, async () => {
      const blocked = noDemo(c);
      if (blocked) return blocked;
      const b = z
        .object({ url: z.string().min(1).max(500), token: z.string().min(1).max(500), sections: z.array(z.string().max(50)).min(1).max(50), serverId: z.string().max(200).optional(), serverName: z.string().max(200).optional() })
        .safeParse(await c.req.json().catch(() => null));
      if (!b.success) return bad(c, "Choose at least one library.");
      sweep();
      const uid = c.get("userId");
      // One import per person at a time.
      for (const t of tasks.values()) if (t.uid === uid && (t.phase === "scanning" || t.phase === "importing")) return c.json(view(t));
      const base = plexBase(b.data.url);
      const token = b.data.token.trim();
      const task: Task = { id: newId(), uid, phase: "scanning", progress: { step: "Connecting", done: 0, total: 0 }, result: null, error: null, plan: null, meta: { serverId: b.data.serverId ?? "", serverName: b.data.serverName ?? "" }, touched: Date.now() };
      tasks.set(task.id, task);
      const progress = (step: string, done: number, total: number) => {
        task.progress = { step, done, total };
      };
      const sectionIds = b.data.sections;
      void ctx.asUser(uid, async () => {
        try {
          const work = async () => {
            const chosen = (await plexSections(ctx, base, token)).filter((s) => sectionIds.includes(s.id));
            if (!chosen.length) throw new IntegrationError("Those libraries aren't on this server any more. Pick them again.", 400);
            const src = await plexWatched(ctx, base, token, chosen, progress);
            return planWatches(ctx, deps, uid, src, { progress });
          };
          const plan = await within(work(), SCAN_LIMIT, "Reading Plex took too long. Try fewer libraries at once.");
          task.plan = plan;
          task.result = plan.result;
          task.phase = "ready";
        } catch (e) {
          task.phase = "error";
          task.error = e instanceof IntegrationError ? e.message : `Something went wrong reading Plex: ${(e as Error).message}`;
        } finally {
          task.progress = null;
          task.touched = Date.now();
        }
      });
      return c.json(view(task));
    }),
  );

  const ownTask = (c: Context<AppEnv>) => {
    const t = tasks.get(c.req.param("id") ?? "");
    if (!t || t.uid !== c.get("userId")) return null;
    t.touched = Date.now();
    return t;
  };

  app.get("/import/plex/task/:id", (c) => {
    const t = ownTask(c);
    return t ? c.json(view(t)) : c.json({ error: "That import has expired. Start again." }, 404);
  });

  /** Writes what the scan found. */
  app.post("/import/plex/task/:id/import", (c) => {
    const t = ownTask(c);
    if (!t) return c.json({ error: "That import has expired. Start again." }, 404);
    if (t.phase !== "ready" || !t.plan) return c.json(view(t));
    const plan = t.plan;
    t.phase = "importing";
    t.plan = null;
    t.progress = { step: "Adding to your library", done: 0, total: 0 };
    const uid = t.uid;
    void ctx.asUser(uid, async () => {
      try {
        t.result = await applyPlan(ctx, deps, uid, plan, { progress: (step, done, total) => (t.progress = { step, done, total }) });
        t.phase = "done";
        await writeRow(ctx, uid, "plex", { last_sync_at: now(), settings: JSON.stringify({ ...t.meta, movies: t.result.movies.added, episodes: t.result.episodes.added }) }).catch(() => {});
      } catch (e) {
        t.phase = "error";
        t.error = `The import stopped part way: ${(e as Error).message}. Run it again to add the rest; nothing is added twice.`;
      } finally {
        t.progress = null;
        t.touched = Date.now();
      }
    });
    return c.json(view(t));
  });

  return app;
}
