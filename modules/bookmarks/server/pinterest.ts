import type { Kysely } from "kysely";
import { forUser, newId, type ServerContext } from "@cortex/core/server";
import { urlKey } from "../shared/types";
import type { PinterestBoard, PinterestState } from "../shared/types";
import { createCategory, listCategories, storeIcon, T } from "./service";

/*
 * Pinterest → Bookmarks. Each person registers their own Pinterest app
 * (bring-your-own, like AI) and signs in with OAuth; the app secret and the
 * tokens are AES-GCM encrypted and never leave the server. Every call goes
 * through ctx.outbound inside ctx.asUser.
 *
 * An import is a resumable background job whose state is the database: the
 * boards still to read (`sync_queue`) and the page cursor of the current one.
 * A pin is imported once (`bookmarks_pinterest_pins`), so running it again
 * only adds what's new, and a pin you deleted here stays deleted. Calls are
 * paced to about one a second; a 429 parks the job until Pinterest's reset
 * and the five-minute job picks it up again. Pictures aren't downloaded:
 * the preview loads from Pinterest's image servers until the download
 * schedule keeps a local copy (copies.ts).
 */

const API = (process.env.PINTEREST_API_BASE || "https://api.pinterest.com/v5").replace(/\/+$/, "");
const AUTHORIZE = process.env.PINTEREST_OAUTH_URL || "https://www.pinterest.com/oauth/";
export const SCOPES = "boards:read,boards:read_secret,pins:read,pins:read_secret,user_accounts:read";
const PAGE = 250;
const GAP_MS = 1100;
const DAY_MS = 86_400_000;

const now = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);

export class PinterestError extends Error {
  constructor(
    message: string,
    public kind: "auth" | "rate" | "denied" | "setup" | "other",
    public retryMs = 0,
  ) {
    super(message);
  }
}

const DENIED =
  "Pinterest refused to share your pins with this app (PINNER_DATA_ACCESS_DENIED). Apps registered since September 2026 can only read business accounts until Pinterest approves them: switch to a free business account in Pinterest's settings, or ask Pinterest for access, then try again.";

/* ------------------------------------------------------------ account */

async function account(db: Kysely<any>, uid: string): Promise<any | null> {
  return (await forUser(db, uid).selectFrom(T.pinterest).selectAll().executeTakeFirst()) ?? null;
}

async function update(db: Kysely<any>, uid: string, set: Record<string, unknown>) {
  await forUser(db, uid)
    .updateTable(T.pinterest)
    .set({ ...set, updated_at: now() })
    .execute();
}

/** Saves the person's Pinterest app. A different app signs them out of the old one. */
export async function saveApp(ctx: ServerContext, uid: string, clientId: string, clientSecret: string) {
  const cur = await account(ctx.db, uid);
  const secret = clientSecret ? ctx.secrets.encrypt(clientSecret) : cur?.client_secret;
  if (!secret) throw new PinterestError("Paste the app secret too.", "setup");
  if (!cur) {
    await forUser(ctx.db, uid)
      .insertInto(T.pinterest, { client_id: clientId, client_secret: secret, sync_status: "idle", created_at: now(), updated_at: now() })
      .execute();
    return;
  }
  const changed = cur.client_id !== clientId;
  await update(ctx.db, uid, { client_id: clientId, client_secret: secret, ...(changed ? { access_token: null, refresh_token: null, expires_at: null, refresh_expires_at: null, username: null, account_type: null, connected_at: null } : {}) });
}

/** Signs out of Pinterest: the tokens go, the app keys and the import history stay. */
export async function disconnect(ctx: ServerContext, uid: string) {
  await update(ctx.db, uid, { access_token: null, refresh_token: null, expires_at: null, refresh_expires_at: null, connected_at: null, sync_status: "idle", sync_queue: null, sync_cursor: null, resume_at: null });
}

/** Forgets the app keys as well (Settings → Connections → Remove app). */
export async function removeApp(ctx: ServerContext, uid: string) {
  await disconnect(ctx, uid);
  await update(ctx.db, uid, { client_id: "", client_secret: "", username: null, account_type: null });
}

/* -------------------------------------------------------------- oauth */

const pending = new Map<string, { uid: string; redirect: string; at: number }>();

export async function authorizeUrl(ctx: ServerContext, uid: string, redirect: string): Promise<string> {
  const acc = await account(ctx.db, uid);
  if (!acc?.client_id) throw new PinterestError("Add your Pinterest app first.", "setup");
  for (const [k, v] of pending) if (Date.now() - v.at > 15 * 60_000) pending.delete(k);
  const state = `${newId()}${newId()}`.replace(/-/g, "");
  pending.set(state, { uid, redirect, at: Date.now() });
  const q = new URLSearchParams({ client_id: acc.client_id, redirect_uri: redirect, response_type: "code", scope: SCOPES, state });
  return `${AUTHORIZE}${AUTHORIZE.includes("?") ? "&" : "?"}${q.toString()}`;
}

async function tokenRequest(ctx: ServerContext, acc: any, body: Record<string, string>) {
  const basic = Buffer.from(`${acc.client_id}:${ctx.secrets.decrypt(acc.client_secret)}`).toString("base64");
  const res = await ctx.outbound(`${API}/oauth/token`, { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, { method: "POST", body: new URLSearchParams(body).toString(), timeoutMs: 20_000 });
  let j: any = null;
  try {
    j = res.json();
  } catch {
    /* not json */
  }
  if (res.status >= 400 || !j?.access_token) {
    const why = String(j?.message ?? j?.error_description ?? j?.error ?? "").slice(0, 200);
    throw new PinterestError(res.status === 401 || /client/i.test(why) ? "Pinterest didn't accept the app ID or secret." : `Pinterest refused the sign-in${why ? `: ${why}` : "."}`, "auth");
  }
  return j;
}

async function storeTokens(ctx: ServerContext, uid: string, j: any, keepRefresh?: string | null) {
  const t = Date.now();
  await update(ctx.db, uid, {
    access_token: ctx.secrets.encrypt(String(j.access_token)),
    refresh_token: j.refresh_token ? ctx.secrets.encrypt(String(j.refresh_token)) : (keepRefresh ?? null),
    expires_at: new Date(t + Number(j.expires_in || 30 * 86_400) * 1000).toISOString(),
    refresh_expires_at: j.refresh_token_expires_in ? new Date(t + Number(j.refresh_token_expires_in) * 1000).toISOString() : null,
  });
}

/** The OAuth callback: checks the state, swaps the code for tokens and reads who signed in. */
export async function finishSignIn(ctx: ServerContext, uid: string, code: string, state: string) {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || p.uid !== uid || Date.now() - p.at > 15 * 60_000) throw new PinterestError("The sign-in expired. Try connecting again.", "auth");
  const acc = await account(ctx.db, uid);
  if (!acc?.client_id) throw new PinterestError("Add your Pinterest app first.", "setup");
  const j = await tokenRequest(ctx, acc, { grant_type: "authorization_code", code, redirect_uri: p.redirect, continuous_refresh: "true" });
  await storeTokens(ctx, uid, j);
  await update(ctx.db, uid, { connected_at: now(), sync_error: null });
  try {
    const me: any = await call(ctx, uid, "/user_account");
    await update(ctx.db, uid, { username: String(me?.username ?? "").slice(0, 100) || null, account_type: String(me?.account_type ?? "").slice(0, 40) || null });
  } catch {
    /* the name is nice to have */
  }
}

async function refresh(ctx: ServerContext, uid: string, acc: any) {
  if (!acc.refresh_token) throw new PinterestError("Pinterest signed you out. Connect again.", "auth");
  let j;
  try {
    j = await tokenRequest(ctx, acc, { grant_type: "refresh_token", refresh_token: ctx.secrets.decrypt(acc.refresh_token) });
  } catch {
    await update(ctx.db, uid, { access_token: null, connected_at: null });
    throw new PinterestError("Pinterest signed you out. Connect again.", "auth");
  }
  await storeTokens(ctx, uid, j, acc.refresh_token);
}

/** Keeps a quiet connection alive: renews the access token in its last three days. */
export async function keepAlive(ctx: ServerContext, uid: string) {
  const acc = await account(ctx.db, uid);
  if (!acc?.access_token || !acc.refresh_token || !acc.expires_at) return;
  if (Date.parse(acc.expires_at) - Date.now() > 3 * DAY_MS) return;
  await refresh(ctx, uid, acc).catch(() => {});
}

/* --------------------------------------------------------------- calls */

const lastCall = new Map<string, number>();

async function call(ctx: ServerContext, uid: string, path: string, query: Record<string, string | number | undefined> = {}, retried = false): Promise<any> {
  let acc = await account(ctx.db, uid);
  if (!acc?.access_token) throw new PinterestError("Connect Pinterest first.", "auth");
  if (acc.expires_at && Date.parse(acc.expires_at) - Date.now() < DAY_MS) {
    await refresh(ctx, uid, acc);
    acc = await account(ctx.db, uid);
  }
  const wait = (lastCall.get(uid) ?? 0) + GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall.set(uid, Date.now());
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  const day = today();
  await update(ctx.db, uid, acc.calls_day === day ? { calls: Number(acc.calls ?? 0) + 1 } : { calls_day: day, calls: 1 });
  const res = await ctx.outbound(`${API}${path}${qs ? `?${qs}` : ""}`, { authorization: `Bearer ${ctx.secrets.decrypt(acc.access_token)}`, accept: "application/json" }, { timeoutMs: 30_000 });
  let j: any = null;
  try {
    j = res.json();
  } catch {
    /* not json */
  }
  if (res.status === 401 && !retried) {
    await refresh(ctx, uid, acc);
    return call(ctx, uid, path, query, true);
  }
  if (res.status === 401) throw new PinterestError("Pinterest signed you out. Connect again.", "auth");
  if (res.status === 429) {
    const h = (k: string) => {
      const v = res.headers[k];
      return Array.isArray(v) ? v[0] : v;
    };
    const after = Number(h("retry-after")) || Number(String(h("x-ratelimit-reset") ?? "").split(",")[0]) || 0;
    const ms = after > 0 ? Math.min(after * 1000, DAY_MS) : 15 * 60_000;
    throw new PinterestError("Pinterest's rate limit was reached.", "rate", Math.max(ms, 60_000));
  }
  const msg = String(j?.message ?? "");
  if (res.status === 403 && /PINNER_DATA_ACCESS_DENIED/i.test(`${msg} ${JSON.stringify(j ?? {})}`)) throw new PinterestError(DENIED, "denied");
  if (res.status === 403) throw new PinterestError(`Pinterest refused: ${msg || "no access to that"}.`.replace("..", "."), "denied");
  if (res.status >= 400 || !j) throw new PinterestError(`Pinterest answered ${res.status}${msg ? `: ${msg.slice(0, 200)}` : "."}`, "other");
  return j;
}

/* -------------------------------------------------------------- boards */

function cover(b: any): string | null {
  const u = b?.media?.image_cover_url ?? b?.media?.pin_thumbnail_urls?.[0];
  return typeof u === "string" && /^https:\/\//.test(u) ? u.slice(0, 2000) : null;
}

/** Reads every board from Pinterest and stores what it found (boards that disappeared are marked gone). */
export async function refreshBoards(ctx: ServerContext, uid: string): Promise<void> {
  const seen: any[] = [];
  let bookmark: string | undefined;
  for (let guard = 0; guard < 40; guard++) {
    const page = await call(ctx, uid, "/boards", { page_size: PAGE, bookmark });
    for (const b of Array.isArray(page?.items) ? page.items : []) if (b?.id) seen.push(b);
    bookmark = typeof page?.bookmark === "string" && page.bookmark ? page.bookmark : undefined;
    if (!bookmark) break;
  }
  const u = forUser(ctx.db, uid);
  const have = new Map(((await u.selectFrom(T.pinBoards).selectAll().execute()) as any[]).map((r) => [r.board_id, r]));
  const t = now();
  await ctx.db.transaction().execute(async (trx) => {
    const tu = forUser(trx, uid);
    for (const b of seen) {
      const id = String(b.id).slice(0, 64);
      const fields = { name: String(b.name ?? "Board").slice(0, 200), description: String(b.description ?? "").slice(0, 1000), privacy: String(b.privacy ?? "PUBLIC").slice(0, 20), pin_count: Math.max(0, Math.round(Number(b.pin_count) || 0)), cover: cover(b), gone: 0 };
      if (have.has(id)) await tu.updateTable(T.pinBoards).set(fields).where("board_id", "=", id).execute();
      else await tu.insertInto(T.pinBoards, { board_id: id, ...fields, selected: 0, category_id: null, imported: 0, last_synced_at: null, first_seen_at: t }).execute();
    }
    const ids = new Set(seen.map((b) => String(b.id)));
    const gone = [...have.keys()].filter((id) => !ids.has(id));
    if (gone.length) await tu.updateTable(T.pinBoards).set({ gone: 1, selected: 0 }).where("board_id", "in", gone).execute();
  });
  await update(ctx.db, uid, { boards_at: t });
}

export async function listBoards(db: Kysely<any>, uid: string): Promise<PinterestBoard[]> {
  const u = forUser(db, uid);
  const [rows, cats] = await Promise.all([u.selectFrom(T.pinBoards).selectAll().where("gone", "=", 0).orderBy("name").execute() as Promise<any[]>, listCategories(db, uid)]);
  const counts = new Map(((await u.selectFrom(T.pins).select(["board_id", (eb) => eb.fn.countAll<number>().as("n")]).groupBy("board_id").execute()) as any[]).map((r) => [r.board_id, Number(r.n)]));
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  return rows.map((r) => ({
    id: r.board_id,
    name: r.name,
    description: r.description,
    privacy: r.privacy,
    pinCount: Number(r.pin_count),
    cover: r.cover ?? null,
    selected: !!Number(r.selected),
    imported: counts.get(r.board_id) ?? 0,
    collectionId: r.category_id && catName.has(r.category_id) ? r.category_id : null,
    collectionName: (r.category_id && catName.get(r.category_id)) || null,
    lastSyncedAt: r.last_synced_at ?? null,
    firstSeenAt: r.first_seen_at,
  }));
}

/* -------------------------------------------------------------- state */

export async function state(ctx: ServerContext, uid: string): Promise<PinterestState> {
  const acc = await account(ctx.db, uid);
  const queue: string[] = acc?.sync_queue ? JSON.parse(acc.sync_queue) : [];
  let board: string | null = null;
  if (queue[0]) {
    const b: any = await forUser(ctx.db, uid).selectFrom(T.pinBoards).select("name").where("board_id", "=", queue[0]).executeTakeFirst();
    board = b?.name ?? null;
  }
  return {
    configured: !!acc?.client_id,
    clientId: acc?.client_id || "",
    connected: !!acc?.access_token,
    username: acc?.username ?? null,
    accountType: acc?.account_type ?? null,
    connectedAt: acc?.connected_at ?? null,
    boardsAt: acc?.boards_at ?? null,
    callsToday: acc?.calls_day === today() ? Number(acc.calls ?? 0) : 0,
    sync: {
      status: (acc?.sync_status as PinterestState["sync"]["status"]) ?? "idle",
      error: acc?.sync_error ?? null,
      board,
      boardsLeft: queue.length,
      seen: Number(acc?.sync_seen ?? 0),
      added: Number(acc?.sync_added ?? 0),
      total: Number(acc?.sync_total ?? 0),
      resumeAt: acc?.resume_at ?? null,
    },
    daily: {
      on: !!acc?.auto_sync,
      newBoards: !!acc?.auto_new,
      lastAt: acc?.auto_at ?? null,
      nextAt: acc?.auto_sync && acc?.auto_at ? new Date(Date.parse(acc.auto_at) + DAY).toISOString() : null,
    },
    lastSyncAt: acc?.last_sync_at ?? null,
    lastSyncAdded: acc?.last_sync_added === null || acc?.last_sync_added === undefined ? null : Number(acc.last_sync_added),
  };
}

/* --------------------------------------------------------------- pins */

type Img = { url?: string; width?: number; height?: number };
const https = (u: unknown): string | null => (typeof u === "string" && /^https:\/\/\S+$/.test(u) && u.length < 2000 ? u : null);
const anyUrl = (u: unknown): string | null => (typeof u === "string" && /^https?:\/\/\S+$/.test(u) && u.length < 2000 ? u : null);

function imagesOf(media: any): Record<string, Img> | null {
  const imgs = media?.images ?? media?.items?.[0]?.images;
  return imgs && typeof imgs === "object" ? imgs : null;
}

function largest(imgs: Record<string, Img>): Img | null {
  return Object.values(imgs).reduce<Img | null>((best, i) => (i?.url && (!best || Number(i.width ?? 0) > Number(best.width ?? 0)) ? i : best), null);
}

/** The bookmark row for a pin (without ids and timestamps). */
export function pinRow(pin: any) {
  const media = pin?.media ?? {};
  const imgs = imagesOf(media);
  const preview = imgs ? (imgs["600x"] ?? imgs["736x"] ?? imgs["1200x"] ?? imgs["400x300"] ?? largest(imgs)) : null;
  const best = imgs ? (imgs.originals ?? imgs["1200x"] ?? largest(imgs) ?? preview) : null;
  const video = media.media_type === "video";
  const shown = https(video ? (media.cover_image_url ?? preview?.url) : preview?.url) ?? https(best?.url);
  const w = Number((video ? media.width : preview?.width) ?? preview?.width ?? 0);
  const h = Number((video ? media.height : preview?.height) ?? preview?.height ?? 0);
  const desc = String(pin?.description ?? "").trim();
  const title = String(pin?.title ?? "").trim() || desc.split("\n")[0].slice(0, 140) || String(pin?.alt_text ?? "").trim().slice(0, 140) || "Pin";
  const url = `https://www.pinterest.com/pin/${encodeURIComponent(String(pin.id))}/`;
  return {
    url,
    url_key: urlKey(url),
    origin_url: anyUrl(pin?.link),
    title: title.slice(0, 500),
    description: desc.slice(0, 5000),
    kind: video ? "video" : "pin",
    site: "Pinterest",
    host: "pinterest.com",
    image: shown,
    image_ratio: w > 0 && h > 0 ? Math.round((w / h) * 1000) / 1000 : null,
    source_image: anyUrl(best?.url) ?? shown,
    author: "",
    published_at: typeof pin?.created_at === "string" ? pin.created_at.slice(0, 40) : null,
  };
}

const PIN_ID = /^[\w-]{1,64}$/;

/** Files one page of a board's pins. Returns how many bookmarks it added. */
async function importPage(ctx: ServerContext, uid: string, boardId: string, categoryId: string, pins: any[], favicon: string | null): Promise<number> {
  const list = pins.filter((p) => p && PIN_ID.test(String(p.id)));
  if (!list.length) return 0;
  const u = forUser(ctx.db, uid);
  const ids = list.map((p) => String(p.id));
  const known = new Set(((await u.selectFrom(T.pins).select("pin_id").where("pin_id", "in", ids).execute()) as any[]).map((r) => r.pin_id));
  const fresh = list.filter((p) => !known.has(String(p.id)));
  if (!fresh.length) return 0;
  const rows = fresh.map((p) => ({ pin: p, row: pinRow(p) }));
  // saved by hand before: link the existing bookmark instead of adding another
  const byKey = new Map(((await u.selectFrom(T.items).select(["id", "url_key"]).where("url_key", "in", rows.map((r) => r.row.url_key)).execute()) as any[]).map((r) => [r.url_key, r.id]));
  const t = now();
  let added = 0;
  await ctx.db.transaction().execute(async (trx) => {
    const tu = forUser(trx, uid);
    const items: Record<string, unknown>[] = [];
    const links: { item_id: string; category_id: string }[] = [];
    const map: Record<string, unknown>[] = [];
    for (const { pin, row } of rows) {
      let itemId = byKey.get(row.url_key);
      if (!itemId) {
        itemId = newId();
        byKey.set(row.url_key, itemId);
        const at = row.published_at && !Number.isNaN(Date.parse(row.published_at)) ? new Date(row.published_at).toISOString() : t;
        items.push({ id: itemId, ...row, favicon, note: "", favourite: 0, status: "saved", copy_mode: null, copy_status: null, copy_file: null, copy_error: null, copy_progress: null, copy_size: null, copy_at: null, created_at: at, updated_at: at });
        added++;
      }
      links.push({ item_id: itemId, category_id: categoryId });
      map.push({ pin_id: String(pin.id), board_id: boardId, item_id: itemId, created_at: t });
    }
    for (let i = 0; i < items.length; i += 50) await tu.insertInto(T.items, items.slice(i, i + 50)).execute();
    const linked = new Set(((await tu.selectFrom(T.itemCategories).select("item_id").where("category_id", "=", categoryId).where("item_id", "in", links.map((l) => l.item_id)).execute()) as any[]).map((r) => r.item_id));
    const newLinks = links.filter((l, i, a) => !linked.has(l.item_id) && a.findIndex((x) => x.item_id === l.item_id) === i);
    for (let i = 0; i < newLinks.length; i += 200) await tu.insertInto(T.itemCategories, newLinks.slice(i, i + 200)).execute();
    for (let i = 0; i < map.length; i += 200) await tu.insertInto(T.pins, map.slice(i, i + 200)).execute();
  });
  return added;
}

/** The board's collection: the one it made before, one with the same name, or a new one. */
async function boardCategory(ctx: ServerContext, uid: string, board: any): Promise<string> {
  const cats = await listCategories(ctx.db, uid);
  if (board.category_id && cats.some((c) => c.id === board.category_id)) return board.category_id;
  const name = String(board.name || "Pinterest").trim().slice(0, 80) || "Pinterest";
  const same = cats.find((c) => !c.parentId && c.name.toLowerCase() === name.toLowerCase());
  const id = same ? same.id : (await createCategory(ctx.db, uid, { name })).id;
  await forUser(ctx.db, uid).updateTable(T.pinBoards).set({ category_id: id }).where("board_id", "=", board.board_id).execute();
  return id;
}

/* -------------------------------------------------------------- runner */

const running = new Set<string>();

/** Starts an import of the chosen boards (or carries on with the current selection). */
export async function startSync(ctx: ServerContext, uid: string, boardIds?: string[], quick = false) {
  const acc = await account(ctx.db, uid);
  if (!acc?.access_token) throw new PinterestError("Connect Pinterest first.", "auth");
  if (acc.sync_status === "running" || acc.sync_status === "waiting") throw new PinterestError("An import is already running.", "other");
  const u = forUser(ctx.db, uid);
  if (boardIds && !boardIds.length) throw new PinterestError("Choose at least one board.", "other");
  if (boardIds) {
    await u.updateTable(T.pinBoards).set({ selected: 0 }).execute();
    if (boardIds.length) await u.updateTable(T.pinBoards).set({ selected: 1 }).where("board_id", "in", boardIds).where("gone", "=", 0).execute();
  }
  const boards = (await u.selectFrom(T.pinBoards).select(["board_id", "pin_count"]).where("selected", "=", 1).where("gone", "=", 0).orderBy("name").execute()) as any[];
  if (!boards.length) throw new PinterestError("Choose at least one board.", "other");
  await update(ctx.db, uid, {
    sync_status: "running",
    sync_error: null,
    sync_queue: JSON.stringify(boards.map((b) => b.board_id)),
    sync_cursor: null,
    sync_seen: 0,
    sync_added: 0,
    sync_total: boards.reduce((s, b) => s + Number(b.pin_count ?? 0), 0),
    sync_quick: quick ? 1 : 0,
    resume_at: null,
  });
  kick(ctx, uid);
}

export async function cancelSync(ctx: ServerContext, uid: string) {
  const acc = await account(ctx.db, uid);
  if (!acc) return;
  await update(ctx.db, uid, { sync_status: "idle", sync_queue: null, sync_cursor: null, resume_at: null, last_sync_at: acc.sync_added ? now() : acc.last_sync_at, last_sync_added: acc.sync_added ? Number(acc.sync_added) : acc.last_sync_added });
}

export function kick(ctx: ServerContext, uid: string) {
  if (running.has(uid)) return;
  running.add(uid);
  void ctx
    .asUser(uid, () => run(ctx, uid))
    .catch((e) => console.error("[bookmarks] pinterest import:", e))
    .finally(() => running.delete(uid));
}

async function run(ctx: ServerContext, uid: string) {
  let favicon: string | null | undefined;
  for (let guard = 0; guard < 5000; guard++) {
    const acc = await account(ctx.db, uid);
    if (!acc || acc.sync_status !== "running") return;
    const queue: string[] = acc.sync_queue ? JSON.parse(acc.sync_queue) : [];
    if (!queue.length) {
      await update(ctx.db, uid, { sync_status: "idle", sync_queue: null, sync_cursor: null, last_sync_at: now(), last_sync_added: Number(acc.sync_added ?? 0) });
      return;
    }
    const board: any = await forUser(ctx.db, uid).selectFrom(T.pinBoards).selectAll().where("board_id", "=", queue[0]).executeTakeFirst();
    if (!board || board.gone) {
      await update(ctx.db, uid, { sync_queue: JSON.stringify(queue.slice(1)), sync_cursor: null });
      continue;
    }
    try {
      if (favicon === undefined) favicon = await storeIcon(ctx, uid, "pinterest.com", "https://www.pinterest.com/favicon.ico", "https://www.pinterest.com/").catch(() => null);
      const cat = await boardCategory(ctx, uid, board);
      const page = await call(ctx, uid, `/boards/${encodeURIComponent(board.board_id)}/pins`, { page_size: PAGE, bookmark: acc.sync_cursor || undefined });
      const pins = Array.isArray(page?.items) ? page.items : [];
      const added = await importPage(ctx, uid, board.board_id, cat, pins, favicon ?? null);
      const next = typeof page?.bookmark === "string" && page.bookmark ? page.bookmark : null;
      const fresh = await account(ctx.db, uid);
      if (!fresh || fresh.sync_status !== "running") return; // cancelled while the page loaded
      const set: Record<string, unknown> = { sync_seen: Number(fresh.sync_seen ?? 0) + pins.length, sync_added: Number(fresh.sync_added ?? 0) + added };
      // a quick read (the daily check) stops at the first page with nothing new: new pins go on top
      if (next && pins.length && !(fresh.sync_quick && added === 0)) set.sync_cursor = next.slice(0, 2000);
      else {
        Object.assign(set, { sync_cursor: null, sync_queue: JSON.stringify(queue.slice(1)) });
        await forUser(ctx.db, uid).updateTable(T.pinBoards).set({ last_synced_at: now(), imported: 1 }).where("board_id", "=", board.board_id).execute();
      }
      await update(ctx.db, uid, set);
    } catch (e) {
      if (e instanceof PinterestError && e.kind === "rate") {
        await update(ctx.db, uid, { sync_status: "waiting", resume_at: new Date(Date.now() + e.retryMs).toISOString(), sync_error: null });
        return;
      }
      const msg = e instanceof PinterestError ? e.message : /allowed|private|blocked/i.test(String((e as Error)?.message)) ? "That address isn't allowed." : "Couldn't reach Pinterest. Try again later.";
      if (!(e instanceof PinterestError)) console.error("[bookmarks] pinterest page:", e);
      await update(ctx.db, uid, { sync_status: "failed", sync_error: msg.slice(0, 500) });
      return;
    }
  }
}

const DAY = 24 * 60 * 60 * 1000;

/** Turns the daily check on or off. Turning it on counts as a check, so the first runs a day later. */
export async function setDaily(ctx: ServerContext, uid: string, on: boolean, newBoards: boolean) {
  const acc = await account(ctx.db, uid);
  if (!acc) throw new PinterestError("Add your Pinterest app first.", "other");
  await update(ctx.db, uid, { auto_sync: on ? 1 : 0, auto_new: newBoards ? 1 : 0, ...(on && !acc.auto_sync ? { auto_at: now() } : {}) });
}

/** For the five-minute job: anyone whose daily check is due gets a quick import of their boards. */
export async function autoDue(ctx: ServerContext) {
  const rows = (await ctx.db.selectFrom(T.pinterest).selectAll().where("auto_sync", "=", 1).where("access_token", "is not", null).execute()) as any[];
  for (const r of rows) {
    if (r.sync_status === "running" || r.sync_status === "waiting") continue;
    if (r.auto_at && Date.now() - Date.parse(r.auto_at) < DAY) continue;
    if (await ctx.isDemo(r.user_id)) continue;
    const since = r.auto_at ?? r.last_sync_at ?? r.connected_at ?? null;
    await update(ctx.db, r.user_id, { auto_at: now() });
    await ctx
      .asUser(r.user_id, async () => {
        await refreshBoards(ctx, r.user_id);
        const u = forUser(ctx.db, r.user_id);
        if (r.auto_new && since) await u.updateTable(T.pinBoards).set({ selected: 1 }).where("imported", "=", 0).where("gone", "=", 0).where("first_seen_at", ">", since).execute();
        const any = await u.selectFrom(T.pinBoards).select("board_id").where("selected", "=", 1).where("gone", "=", 0).executeTakeFirst();
        if (any) await startSync(ctx, r.user_id, undefined, true);
      })
      .catch(async (e) => {
        // out of calls: try again in an hour rather than tomorrow
        if (e instanceof PinterestError && e.kind === "rate") await update(ctx.db, r.user_id, { auto_at: new Date(Date.now() - DAY + 60 * 60 * 1000).toISOString() });
        else console.error("[bookmarks] pinterest daily check:", e instanceof PinterestError ? e.message : e);
      });
  }
}

/** For the five-minute job and boot: carry on with imports that were running or waiting out a limit. */
export async function resumeDue(ctx: ServerContext) {
  const rows = (await ctx.db.selectFrom(T.pinterest).select(["user_id", "sync_status", "resume_at", "access_token"]).where("sync_status", "in", ["running", "waiting"]).execute()) as any[];
  for (const r of rows) {
    if (!r.access_token) continue;
    if (r.sync_status === "waiting") {
      if (r.resume_at && Date.parse(r.resume_at) > Date.now()) continue;
      await update(ctx.db, r.user_id, { sync_status: "running", resume_at: null });
    }
    kick(ctx, r.user_id);
  }
  const quiet = (await ctx.db.selectFrom(T.pinterest).select("user_id").where("access_token", "is not", null).execute()) as any[];
  for (const r of quiet) await ctx.asUser(r.user_id, () => keepAlive(ctx, r.user_id)).catch(() => {});
}
