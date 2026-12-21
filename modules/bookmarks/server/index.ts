import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, snippetOf, textMatch, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import { KIND_LABELS, type Bookmark, type Capabilities } from "../shared/types";
import { bulkPatch, categoryCreate, categoryPatch, copyRequest, ID, itemCreate, itemPatch, tagRename, URL_SCHEMA } from "../shared/schema";
import { createCopier, type Copier } from "./copies";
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
};

/* One copier per server; created with the routes (ctx is ready then). */
let copier: Copier | null = null;
function getCopier(ctx: ServerContext): Copier {
  if (!copier) {
    copier = createCopier(ctx);
    void copier.resume().catch((e) => console.error("[bookmarks] resume copies:", e));
  }
  return copier;
}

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
    if (err instanceof svc.Invalid || err instanceof BlockedError) return c.json({ error: err.message }, 400);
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
  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
}

export const bookmarksServer: CortexServerModule = {
  id: "bookmarks",
  migrations,
  routes,
  search,
  jobs: [
    {
      // a safety net: anything still queued (say a kick was lost) gets picked up
      id: "copies",
      everyMinutes: 5,
      run: async (ctx) => {
        const cp = getCopier(ctx);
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
        const create = itemCreate.parse({ url: url.data, tags, categoryIds: cat ? [cat] : [], status: input.later === true || input.later === "true" ? "later" : undefined });
        const { item, existing } = await svc.createItem(ctx, userId, create);
        if (!existing) emitSaved(ctx, userId, item, await namesOf(ctx.db, userId, item.categoryIds));
        return { id: item.id, title: item.title, kind: item.kind };
      },
    },
  ],
};
