import { bookmarksApi } from "./api";
import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, snippetOf, textMatch, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import { DOWNLOAD_PACES, KIND_LABELS, urlKey, type Bookmark, type Capabilities } from "../shared/types";
import { bulkPatch, categoryCreate, categoryPatch, copyRequest, ID, inboxImport, itemCreate, itemPatch, tagRename, URL_SCHEMA } from "../shared/schema";
import { createCopier, type Copier } from "./copies";
import * as dl from "./downloads";
import * as pin from "./pinterest";
import { createReader, type Reader } from "./reader";
import * as svc from "./service";
import { T } from "./service";
import { BlockedError } from "./unfurl";
import { findTools, VIDEO_MAX_MB } from "./ytdlp";

/*
 * Bookmarks server: save links from anywhere (read through ctx.outbound,
 * preview picture kept with ctx.files.save), organise them in collections
 * (many per item, one level of nesting) and tags, and keep local copies:
 * pictures, readable page text, or videos via yt-dlp (see ytdlp.ts for the
 * safety rules). Every read and write goes through service.ts.
 */

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.items)
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("url", "text", (c) => c.notNull())
        .addColumn("url_key", "text", (c) => c.notNull())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("description", "text", (c) => c.notNull())
        .addColumn("kind", "text", (c) => c.notNull())
        .addColumn("site", "text", (c) => c.notNull())
        .addColumn("host", "text", (c) => c.notNull())
        .addColumn("image", "text")
        .addColumn("image_ratio", "real")
        .addColumn("source_image", "text")
        .addColumn("favicon", "text")
        .addColumn("author", "text", (c) => c.notNull())
        .addColumn("published_at", "text")
        .addColumn("note", "text", (c) => c.notNull())
        .addColumn("favourite", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("status", "text", (c) => c.notNull())
        .addColumn("copy_mode", "text")
        .addColumn("copy_status", "text")
        .addColumn("copy_file", "text")
        .addColumn("copy_error", "text")
        .addColumn("copy_progress", "real")
        .addColumn("copy_size", "bigint")
        .addColumn("copy_at", "text")
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("bookmarks_items_user_idx").on(T.items).columns(["user_id", "created_at"]).execute();
      await db.schema.createIndex("bookmarks_items_url_idx").on(T.items).columns(["user_id", "url_key"]).execute();
      await db.schema.createIndex("bookmarks_items_copy_idx").on(T.items).columns(["copy_status"]).execute();

      await db.schema
        .createTable(T.categories)
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("parent_id", "text")
        .addColumn("icon", "text", (c) => c.notNull())
        .addColumn("color", "text", (c) => c.notNull())
        .addColumn("position", "real", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("bookmarks_categories_user_idx").on(T.categories).column("user_id").execute();

      await db.schema
        .createTable(T.itemCategories)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("item_id", "text", (c) => c.notNull())
        .addColumn("category_id", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("bookmarks_item_categories_pk", ["user_id", "item_id", "category_id"])
        .execute();
      await db.schema.createIndex("bookmarks_item_categories_cat_idx").on(T.itemCategories).columns(["user_id", "category_id"]).execute();

      await db.schema
        .createTable(T.itemTags)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("item_id", "text", (c) => c.notNull())
        .addColumn("tag", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("bookmarks_item_tags_pk", ["user_id", "item_id", "tag"])
        .execute();
      await db.schema.createIndex("bookmarks_item_tags_tag_idx").on(T.itemTags).columns(["user_id", "tag"]).execute();

      await db.schema
        .createTable(T.content)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("item_id", "text", (c) => c.notNull())
        .addColumn("html", "text", (c) => c.notNull())
        .addColumn("text", "text", (c) => c.notNull())
        .addColumn("words", "integer", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("bookmarks_content_pk", ["user_id", "item_id"])
        .execute();
    },
  },
  "0002_pinterest_downloads": {
    async up(db: Kysely<any>) {
      // where a pin points (the pin's own link is the bookmark's url)
      await db.schema.alterTable(T.items).addColumn("origin_url", "text").execute();
      // collections the download schedule works through
      await db.schema.alterTable(T.categories).addColumn("download", "integer", (c) => c.notNull().defaultTo(0)).execute();
      await db.schema
        .createTable(T.downloads)
        .addColumn("user_id", "text", (c) => c.primaryKey())
        .addColumn("enabled", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("batch", "integer", (c) => c.notNull())
        .addColumn("every_minutes", "integer", (c) => c.notNull())
        .addColumn("last_run_at", "text")
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
      await db.schema
        .createTable(T.pinterest)
        .addColumn("user_id", "text", (c) => c.primaryKey())
        .addColumn("client_id", "text", (c) => c.notNull())
        .addColumn("client_secret", "text", (c) => c.notNull())
        .addColumn("access_token", "text")
        .addColumn("refresh_token", "text")
        .addColumn("expires_at", "text")
        .addColumn("refresh_expires_at", "text")
        .addColumn("username", "text")
        .addColumn("account_type", "text")
        .addColumn("connected_at", "text")
        .addColumn("sync_status", "text", (c) => c.notNull())
        .addColumn("sync_error", "text")
        .addColumn("sync_queue", "text")
        .addColumn("sync_cursor", "text")
        .addColumn("sync_seen", "integer")
        .addColumn("sync_added", "integer")
        .addColumn("sync_total", "integer")
        .addColumn("resume_at", "text")
        .addColumn("last_sync_at", "text")
        .addColumn("last_sync_added", "integer")
        .addColumn("boards_at", "text")
        .addColumn("calls_day", "text")
        .addColumn("calls", "integer")
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
      await db.schema
        .createTable(T.pinBoards)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("board_id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("description", "text", (c) => c.notNull())
        .addColumn("privacy", "text", (c) => c.notNull())
        .addColumn("pin_count", "integer", (c) => c.notNull())
        .addColumn("cover", "text")
        .addColumn("selected", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("category_id", "text")
        .addColumn("imported", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("last_synced_at", "text")
        .addColumn("first_seen_at", "text", (c) => c.notNull())
        .addColumn("gone", "integer", (c) => c.notNull().defaultTo(0))
        .addPrimaryKeyConstraint("bookmarks_pinterest_boards_pk", ["user_id", "board_id"])
        .execute();
      await db.schema
        .createTable(T.pins)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("pin_id", "text", (c) => c.notNull())
        .addColumn("board_id", "text", (c) => c.notNull())
        .addColumn("item_id", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint("bookmarks_pinterest_pins_pk", ["user_id", "pin_id"])
        .execute();
      await db.schema.createIndex("bookmarks_pinterest_pins_board").on(T.pins).columns(["user_id", "board_id"]).execute();
    },
  },
  "0003_pinterest_daily": {
    async up(db: Kysely<any>) {
      // a daily check for new pins: on/off, whether new boards join in, the last check, and a quick read
      await db.schema.alterTable(T.pinterest).addColumn("auto_sync", "integer", (c) => c.notNull().defaultTo(0)).execute();
      await db.schema.alterTable(T.pinterest).addColumn("auto_new", "integer", (c) => c.notNull().defaultTo(0)).execute();
      await db.schema.alterTable(T.pinterest).addColumn("auto_at", "text").execute();
      await db.schema.alterTable(T.pinterest).addColumn("sync_quick", "integer", (c) => c.notNull().defaultTo(0)).execute();
    },
  },
  "0004_gallery": {
    async up(db: Kysely<any>) {
      // a post's other pictures after the preview (an Instagram gallery): JSON [{ image, ratio }]
      await db.schema.alterTable(T.items).addColumn("gallery", "text").execute();
    },
  },
  "0005_instagram_keys": {
    async up(db: Kysely<any>) {
      // urlKey now drops an Instagram link's whole query (share extras), so saving the post again finds it
      const rows = await db.selectFrom(T.items).select(["id", "url", "url_key"]).where("url_key", "like", "%instagram.com/%?%").execute();
      for (const r of rows as { id: string; url: string; url_key: string }[]) {
        const key = urlKey(r.url);
        if (key !== r.url_key) await db.updateTable(T.items).set({ url_key: key }).where("id", "=", r.id).execute();
      }
    },
  },
  "0006_inbox": {
    async up(db: Kysely<any>) {
      // "waiting": imported into the inbox, its page still to be read
      await db.schema.alterTable(T.items).addColumn("read_state", "text").execute();
      await db.schema.createIndex("bookmarks_items_read_idx").on(T.items).columns(["read_state"]).execute();
    },
  },
};

/* One reader of imported links per server, like the copier below. */
let reader: Reader | null = null;
function getReader(ctx: ServerContext): Reader {
  if (!reader) {
    reader = createReader(ctx);
    void reader.resume().catch((e) => console.error("[bookmarks] resume reading:", e));
  }
  return reader;
}

/* One copier per server; created with the routes (ctx is ready then). */
let copier: Copier | null = null;
function getCopier(ctx: ServerContext): Copier {
  if (!copier) {
    copier = createCopier(ctx);
    void copier.resume().catch((e) => console.error("[bookmarks] resume copies:", e));
    // Pinterest imports that were running when the server stopped carry on
    void pin.resumeDue(ctx).catch((e) => console.error("[bookmarks] resume pinterest:", e));
  }
  return copier;
}

const CALLBACK = "/api/bookmarks/pinterest/callback";
const PIN_PAGE = "/settings/connections/bookmarks.pinterest";

async function capabilities(isDemo: boolean): Promise<Capabilities> {
  const t = await findTools();
  return { video: !!t.ytdlp && !isDemo, merge: !!t.ffmpeg, videoMaxMb: VIDEO_MAX_MB, demo: isDemo };
}

function emitSaved(ctx: ServerContext, uid: string, item: Bookmark, categoryNames: string[]) {
  ctx.events.emit(uid, "bookmarks.saved", { id: item.id, url: item.url, title: item.title, kind: item.kind, site: item.site, tags: item.tags.join(", "), categories: categoryNames.join(", ") });
}

async function namesOf(db: Kysely<any>, uid: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const cats = await svc.listCategories(db, uid);
  return ids.map((id) => cats.find((c) => c.id === id)?.name).filter((n): n is string => !!n);
}

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const cp = getCopier(ctx);
  const rd = getReader(ctx);
  const uid = (c: Context<AppEnv>) => c.get("userId");
  const bad = (c: Context, msg: string) => c.json({ error: msg }, 400);
  /** The parsed body, or a 400 (thrown as Invalid) with the first problem. */
  const body = async <S extends z.ZodTypeAny>(c: Context, schema: S): Promise<z.output<S>> => {
    const r = schema.safeParse(await c.req.json().catch(() => null));
    if (!r.success) throw new svc.Invalid(r.error.issues[0]?.message ?? "Invalid request");
    return r.data;
  };
  const idParam = (c: Context) => {
    const r = ID.safeParse(c.req.param("id"));
    if (!r.success) throw new svc.NotFound("Not found");
    return r.data;
  };

  app.onError((err, c) => {
    if (err instanceof svc.NotFound) return c.json({ error: err.message }, 404);
    if (err instanceof svc.Invalid || err instanceof BlockedError || err instanceof pin.PinterestError) return c.json({ error: err.message }, 400);
    console.error("[bookmarks]", err);
    return c.json({ error: "Something went wrong" }, 500);
  });

  app.get("/capabilities", async (c) => c.json(await capabilities(c.get("isDemo"))));

  app.get("/library", async (c) => {
    const [items, categories] = await Promise.all([svc.listItems(ctx.db, uid(c)), svc.listCategories(ctx.db, uid(c))]);
    return c.json({ items, categories });
  });

  /** Reads a link for the add dialog (nothing is stored). */
  app.post("/unfurl", async (c) => {
    const b = await body(c, z.object({ url: URL_SCHEMA }));
    return c.json(await svc.preview(ctx, uid(c), b.url));
  });

  app.post("/items", async (c) => {
    const b = await body(c, itemCreate);
    const { item, existing } = await svc.createItem(ctx, uid(c), b);
    let out = item;
    if (!existing) {
      emitSaved(ctx, uid(c), item, await namesOf(ctx.db, uid(c), item.categoryIds));
      if (b.copy) {
        const caps = await capabilities(c.get("isDemo"));
        const mode = svc.autoCopyMode(item, caps.video);
        if (mode) {
          out = await svc.requestCopy(ctx.db, uid(c), item.id, mode, caps.video);
          cp.kick(uid(c));
        }
      }
    }
    return c.json({ item: out, existing }, existing ? 200 : 201);
  });

  /** A dump of links from anywhere: in the inbox at once, read in the background. */
  app.post("/inbox/import", async (c) => {
    const b = await body(c, inboxImport);
    if (c.get("isDemo") && b.links.length > 50) return bad(c, "The demo account can import 50 links at a time.");
    const r = await svc.importLinks(ctx.db, uid(c), b.links);
    rd.kick(uid(c));
    return c.json(r, 201);
  });

  app.get("/items/:id", async (c) => c.json(await svc.getItem(ctx.db, uid(c), idParam(c))));

  app.patch("/items/:id", async (c) => {
    const b = await body(c, itemPatch);
    return c.json(await svc.patchItem(ctx.db, uid(c), idParam(c), b));
  });

  app.delete("/items/:id", async (c) => {
    if (!(await svc.deleteItems(ctx.db, uid(c), [idParam(c)]))) return c.json({ error: "That bookmark isn't in your library." }, 404);
    return c.body(null, 204);
  });

  app.post("/items/bulk", async (c) => {
    const b = await body(c, bulkPatch);
    return c.json({ updated: await svc.bulkItems(ctx.db, uid(c), b) });
  });

  app.post("/items/bulk-delete", async (c) => {
    const b = await body(c, z.object({ ids: z.array(ID).min(1).max(500) }));
    return c.json({ deleted: await svc.deleteItems(ctx.db, uid(c), b.ids) });
  });

  app.post("/items/:id/refresh", async (c) => c.json(await svc.refreshItem(ctx, uid(c), idParam(c))));

  // ---- local copies
  app.post("/items/:id/copy", async (c) => {
    const b = await body(c, copyRequest);
    const caps = await capabilities(c.get("isDemo"));
    if (b.mode === "video" && c.get("isDemo")) return c.json({ error: "Video downloads aren't available on the demo account." }, 403);
    if (b.mode === "video" && !caps.video) return bad(c, "Video downloads aren't set up on this server.");
    const item = await svc.requestCopy(ctx.db, uid(c), idParam(c), b.mode, caps.video);
    cp.kick(uid(c));
    return c.json(item, 202);
  });

  app.delete("/items/:id/copy", async (c) => c.json(await svc.clearCopy(ctx, uid(c), idParam(c))));

  app.get("/items/:id/content", async (c) => {
    const id = idParam(c);
    const content = await svc.getContent(ctx.db, uid(c), id);
    if (!content) return c.json({ error: "No saved copy of this page." }, 404);
    return c.json(content);
  });

  // ---- collections
  app.post("/categories", async (c) => {
    const b = await body(c, categoryCreate);
    return c.json(await svc.createCategory(ctx.db, uid(c), b), 201);
  });
  app.patch("/categories/:id", async (c) => {
    const b = await body(c, categoryPatch);
    return c.json(await svc.patchCategory(ctx.db, uid(c), idParam(c), b));
  });
  app.delete("/categories/:id", async (c) => {
    await svc.deleteCategory(ctx.db, uid(c), idParam(c));
    return c.body(null, 204);
  });
  app.post("/categories/reorder", async (c) => {
    const b = await body(c, z.object({ ids: z.array(ID).max(1000) }));
    await svc.reorderCategories(ctx.db, uid(c), b.ids);
    return c.body(null, 204);
  });

  // ---- tags
  app.post("/tags/rename", async (c) => {
    const b = await body(c, tagRename);
    await svc.renameTag(ctx.db, uid(c), b.from, b.to);
    return c.body(null, 204);
  });
  app.post("/tags/delete", async (c) => {
    const b = await body(c, z.object({ tag: z.string().min(1).max(80) }));
    await svc.deleteTag(ctx.db, uid(c), b.tag);
    return c.body(null, 204);
  });

  // ---- Pinterest import (Settings → Connections → Pinterest)
  const noDemo = async (c: Context<AppEnv>, next: () => Promise<void>) => {
    if (c.get("isDemo")) return c.json({ error: "Pinterest isn't available on the demo account." }, 403);
    await next();
  };
  app.use("/pinterest/*", noDemo);
  app.use("/pinterest", noDemo);
  app.get("/pinterest", async (c) => c.json(await pin.state(ctx, uid(c))));
  app.put("/pinterest/app", async (c) => {
    const b = await body(c, z.object({ clientId: z.string().trim().regex(/^\w{1,64}$/, "The app ID is a number from your Pinterest app's page."), clientSecret: z.string().trim().max(200).default("") }));
    await pin.saveApp(ctx, uid(c), b.clientId, b.clientSecret);
    return c.json(await pin.state(ctx, uid(c)));
  });
  app.delete("/pinterest/app", async (c) => {
    await pin.removeApp(ctx, uid(c));
    return c.json(await pin.state(ctx, uid(c)));
  });
  app.post("/pinterest/connect", async (c) => {
    // the address Pinterest sends the browser back to: this site, as the browser sees it
    const origin = c.req.header("origin");
    if (!origin || !/^https?:\/\/[^/\s]+$/.test(origin)) return bad(c, "Couldn't tell this site's address.");
    return c.json({ url: await pin.authorizeUrl(ctx, uid(c), `${origin}${CALLBACK}`) });
  });
  app.get("/pinterest/callback", async (c) => {
    const code = c.req.query("code") ?? "";
    const st = c.req.query("state") ?? "";
    if (!code || !st) return c.redirect(`${PIN_PAGE}?pinterest=${encodeURIComponent(c.req.query("error") ? "declined" : "failed")}`);
    try {
      await pin.finishSignIn(ctx, uid(c), code.slice(0, 500), st.slice(0, 200));
      return c.redirect(`${PIN_PAGE}?pinterest=connected`);
    } catch (e) {
      const msg = e instanceof pin.PinterestError ? e.message : "Couldn't finish signing in to Pinterest.";
      if (!(e instanceof pin.PinterestError)) console.error("[bookmarks] pinterest sign-in:", e);
      return c.redirect(`${PIN_PAGE}?pinterest=failed&reason=${encodeURIComponent(msg)}`);
    }
  });
  app.post("/pinterest/disconnect", async (c) => {
    await pin.disconnect(ctx, uid(c));
    return c.json(await pin.state(ctx, uid(c)));
  });
  app.get("/pinterest/boards", async (c) => c.json(await pin.listBoards(ctx.db, uid(c))));
  app.post("/pinterest/boards/refresh", async (c) => {
    await pin.refreshBoards(ctx, uid(c));
    return c.json(await pin.listBoards(ctx.db, uid(c)));
  });
  app.post("/pinterest/sync", async (c) => {
    const b = await body(c, z.object({ boardIds: z.array(z.string().regex(/^[\w-]{1,64}$/)).max(2000).optional() }));
    await pin.startSync(ctx, uid(c), b.boardIds);
    return c.json(await pin.state(ctx, uid(c)), 202);
  });
  app.put("/pinterest/daily", async (c) => {
    const b = await body(c, z.object({ on: z.boolean(), newBoards: z.boolean() }));
    await pin.setDaily(ctx, uid(c), b.on, b.newBoards);
    return c.json(await pin.state(ctx, uid(c)));
  });
  app.post("/pinterest/sync/cancel", async (c) => {
    await pin.cancelSync(ctx, uid(c));
    return c.json(await pin.state(ctx, uid(c)));
  });

  // ---- scheduled downloads and storage
  const videoOk = async (c: Context<AppEnv>) => (await capabilities(c.get("isDemo"))).video;
  app.get("/downloads", async (c) => c.json(await dl.getPlan(ctx.db, uid(c), await videoOk(c))));
  app.put("/downloads", async (c) => {
    const b = await body(c, z.object({ enabled: z.boolean(), pace: z.enum(DOWNLOAD_PACES.map((p) => p.id) as [string, ...string[]]) }));
    await dl.setPlan(ctx.db, uid(c), b.enabled, b.pace as (typeof DOWNLOAD_PACES)[number]["id"]);
    return c.json(await dl.getPlan(ctx.db, uid(c), await videoOk(c)));
  });
  app.post("/downloads/run", async (c) => {
    const queued = await dl.runBatch(ctx, uid(c), await videoOk(c), (u) => cp.kick(u));
    return c.json({ queued, plan: await dl.getPlan(ctx.db, uid(c), await videoOk(c)) });
  });
  app.post("/downloads/retry", async (c) => {
    const reset = await dl.retryFailed(ctx.db, uid(c));
    return c.json({ reset, plan: await dl.getPlan(ctx.db, uid(c), await videoOk(c)) });
  });
  app.get("/storage", async (c) => c.json(await dl.storage(ctx, uid(c))));

  // ---- backup (Settings → Backup)
  app.get("/backup", async (c) => c.json(await svc.exportAll(ctx.db, uid(c))));
  app.post("/backup", async (c) => {
    const b = await c.req.json().catch(() => null);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || !b.data || typeof b.data !== "object") return bad(c, "Expected { mode, data }");
    return c.json({ ok: true, counts: await svc.importAll(ctx.db, uid(c), b.data, b.mode) });
  });

  return app;
}

/** Global search: titles first, then notes, descriptions, links, tags and saved page text. */
async function search(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const u = forUser(ctx.db, userId);
  const rows = (await u
    .selectFrom(T.items)
    .select(["id", "title", "description", "note", "url", "site", "kind"])
    .where((eb) => eb.or([textMatch("title", q), textMatch("description", q), textMatch("note", q), textMatch("url", q), textMatch("site", q)]))
    .orderBy("created_at", "desc")
    .limit(40)
    .execute()) as any[];
  const ql = q.toLowerCase();
  const cats = (await u.selectFrom(T.categories).select(["id", "name"]).where(textMatch("name", q)).limit(3).execute()) as any[];
  const hits: SearchHit[] = rows.map((r) => {
    const inTitle = String(r.title).toLowerCase().includes(ql);
    const text = inTitle ? r.description || r.site : [r.note, r.description, r.url].find((t: string) => t && t.toLowerCase().includes(ql)) ?? r.site;
    return { source: "bookmarks", id: r.id, title: r.title || r.url || "Bookmark", snippet: snippetOf(String(text ?? ""), q, 90) || KIND_LABELS[r.kind as keyof typeof KIND_LABELS]?.one, href: `/bookmarks?open=${r.id}`, icon: "bookmark", score: inTitle ? 2 : 1 };
  });
  const seen = new Set(hits.map((h) => h.id));
  if (hits.length < limit) {
    const tagged = (await u.selectFrom(T.itemTags).select(["item_id", "tag"]).where(textMatch("tag", q)).limit(20).execute()) as any[];
    const pages = (await u.selectFrom(T.content).select(["item_id", "text"]).where(textMatch("text", q)).limit(10).execute()) as any[];
    const extra = [...tagged.map((t) => ({ id: t.item_id, snippet: `#${t.tag}` })), ...pages.map((p) => ({ id: p.item_id, snippet: snippetOf(p.text, q, 90) }))].filter((x) => !seen.has(x.id) && seen.add(x.id));
    if (extra.length) {
      const titles = new Map(((await u.selectFrom(T.items).select(["id", "title", "url"]).where("id", "in", extra.map((x) => x.id)).execute()) as any[]).map((r) => [r.id, r.title || r.url]));
      for (const x of extra) if (titles.has(x.id)) hits.push({ source: "bookmarks", id: x.id, title: titles.get(x.id), snippet: x.snippet, href: `/bookmarks?open=${x.id}`, icon: "bookmark", score: 1 });
    }
  }
  hits.push(...cats.map((r): SearchHit => ({ source: "bookmarks", id: `collection:${r.id}`, title: r.name, snippet: "Collection", href: `/bookmarks/c/${r.id}`, icon: "folder", score: 3 })));
  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
}

export const bookmarksServer: CortexServerModule = {
  id: "bookmarks",
  api: bookmarksApi,
  migrations,
  routes,
  search,
  jobs: [
    {
      // Pinterest imports waiting out a rate limit, the daily check, and keeping sign-ins fresh
      id: "pinterest",
      everyMinutes: 5,
      run: async (ctx) => {
        getCopier(ctx);
        await pin.resumeDue(ctx);
        await pin.autoDue(ctx);
      },
    },
    {
      // the download schedule: a batch for whoever is due
      id: "downloads",
      everyMinutes: 5,
      run: async (ctx) => {
        const cp = getCopier(ctx);
        const caps = await capabilities(false);
        await dl.runDue(ctx, async (u) => caps.video && !(await ctx.isDemo(u)), (u) => cp.kick(u));
      },
    },
    {
      // a safety net: copies still queued and links still unread (say a kick was lost) get picked up
      id: "copies",
      everyMinutes: 5,
      run: async (ctx) => {
        const cp = getCopier(ctx);
        await getReader(ctx).resume();
        const users = (await ctx.db.selectFrom(T.items).select("user_id").distinct().where("copy_status", "=", "queued").execute()) as any[];
        for (const u of users) cp.kick(u.user_id);
      },
    },
  ],
  triggers: [
    {
      type: "bookmarks.saved",
      label: "Bookmark saved",
      description: "A link or picture was saved to Bookmarks.",
      outputs: [
        { key: "title", label: "Title", type: "text" },
        { key: "url", label: "Link", type: "text" },
        { key: "kind", label: "Kind", type: "select", options: Object.entries(KIND_LABELS).map(([value, l]) => ({ value, label: l.one })) },
        { key: "site", label: "Site", type: "text" },
        { key: "tags", label: "Tags", type: "text" },
        { key: "categories", label: "Collections", type: "text" },
      ],
    },
  ],
  automationActions: [
    {
      id: "bookmarks.save_url",
      label: "Save a link to Bookmarks",
      description: "Reads the link and saves it, with optional tags and a collection.",
      params: [
        { key: "url", label: "Link", type: "text", required: true, placeholder: "https://…" },
        { key: "tags", label: "Tags", type: "text", placeholder: "comma separated" },
        { key: "collection", label: "Collection", type: "text", placeholder: "Made if it doesn't exist" },
        { key: "later", label: "Read later", type: "boolean" },
        { key: "inbox", label: "Put it in the inbox to sort later", type: "boolean" },
      ],
      outputs: [
        { key: "id", label: "Bookmark id", type: "text" },
        { key: "title", label: "Title", type: "text" },
        { key: "kind", label: "Kind", type: "text" },
      ],
      run: async (ctx, userId, input) => {
        const url = URL_SCHEMA.safeParse(String(input.url ?? ""));
        if (!url.success) throw new Error("The link must start with https://");
        const tags = String(input.tags ?? "").split(",");
        const cat = await svc.categoryByName(ctx.db, userId, String(input.collection ?? ""));
        const create = itemCreate.parse({ url: url.data, tags, categoryIds: cat ? [cat] : [], status: input.later === true || input.later === "true" ? "later" : input.inbox === true || input.inbox === "true" ? "inbox" : undefined });
        const { item, existing } = await svc.createItem(ctx, userId, create);
        if (!existing) emitSaved(ctx, userId, item, await namesOf(ctx.db, userId, item.categoryIds));
        return { id: item.id, title: item.title, kind: item.kind };
      },
    },
  ],
};
