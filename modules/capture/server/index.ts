import { Hono } from "hono";
import type { Kysely } from "kysely";
import { forUser, snippetOf, textMatch, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import { captureBulk, captureCreate, capturePatch, ID } from "../shared/schema";
import { MAX_TEXT } from "../shared/types";
import * as svc from "./service";
import { captureApi } from "./api";

/*
 * Capture: an inbox of quick thoughts, notes and links, sorted later into
 * other apps from the browser (through their actions). One table; every
 * read and write goes through `service.ts`. Portable SQL only.
 */

const { T } = svc;

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.items)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("text", "text", (c) => c.notNull())
        .addColumn("source", "text", (c) => c.notNull().defaultTo("app"))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.items}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.items}_created_idx`).on(T.items).columns(["user_id", "created_at"]).execute();
    },
  },
};

const MISSING = "That capture isn't in your inbox.";

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const uid = (c: { get: (k: "userId") => string }) => c.get("userId");
  const body = (c: any) => c.req.json().catch(() => null);
  const bad = (c: any, e: { issues: { message: string }[] }) => c.json({ error: e.issues[0]?.message ?? "That isn't a capture" }, 400);
  const idOf = (c: any) => {
    const r = ID.safeParse(c.req.param("id"));
    return r.success ? r.data : null;
  };

  app.get("/items", async (c) => c.json({ items: await svc.list(ctx.db, uid(c)) }));

  app.post("/items", async (c) => {
    const r = captureCreate.safeParse(await body(c));
    if (!r.success) return bad(c, r.error);
    const { item, existing } = await svc.add(ctx.db, uid(c), r.data, "app");
    return c.json({ item }, existing ? 200 : 201);
  });

  app.post("/items/bulk", async (c) => {
    const r = captureBulk.safeParse(await body(c));
    if (!r.success) return bad(c, r.error);
    const count = r.data.action === "delete" ? await svc.remove(ctx.db, uid(c), r.data.ids) : await svc.filed(ctx.db, uid(c), r.data.ids);
    return c.json({ count });
  });

  app.patch("/items/:id", async (c) => {
    const id = idOf(c);
    const r = capturePatch.safeParse(await body(c));
    if (!r.success) return bad(c, r.error);
    const item = id ? await svc.patch(ctx.db, uid(c), id, r.data.text) : null;
    return item ? c.json({ item }) : c.json({ error: MISSING }, 404);
  });

  app.delete("/items/:id", async (c) => {
    const id = idOf(c);
    if (!id || !(await svc.remove(ctx.db, uid(c), [id]))) return c.json({ error: MISSING }, 404);
    return c.body(null, 204);
  });

  app.post("/items/:id/filed", async (c) => {
    const id = idOf(c);
    if (!id || !(await svc.filed(ctx.db, uid(c), [id]))) return c.json({ error: MISSING }, 404);
    return c.body(null, 204);
  });

  /* ---- backup (Settings → Backup) ---- */

  app.get("/backup", async (c) => c.json({ items: await svc.list(ctx.db, uid(c)) }));

  app.post("/backup", async (c) => {
    const b = await body(c);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || typeof b.data !== "object" || !b.data) return c.json({ error: "Expected { mode, data }" }, 400);
    const rows: unknown[] = Array.isArray(b.data.items) ? b.data.items : [];
    let count = 0;
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid(c));
      if (b.mode === "replace") await u.deleteFrom(T.items).execute();
      for (const row of rows as any[]) {
        if (!row || !ID.safeParse(row.id).success || typeof row.text !== "string" || !row.text.trim() || row.text.length > MAX_TEXT) continue;
        const t = new Date().toISOString();
        const created = typeof row.createdAt === "string" ? row.createdAt : t;
        await u.deleteFrom(T.items).where("id", "=", row.id).execute();
        await u.insertInto(T.items, { id: row.id, text: row.text, source: row.source === "api" ? "api" : "app", created_at: created, updated_at: typeof row.updatedAt === "string" ? row.updatedAt : created }).execute();
        count++;
      }
    });
    return c.json({ ok: true, counts: { items: count } });
  });

  return app;
}

/** Global search: captures whose text matches; they open the inbox. */
async function search(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const rows = (await forUser(ctx.db, userId).selectFrom(T.items).select(["id", "text"]).where(textMatch("text", q)).orderBy("created_at", "desc").limit(limit).execute()) as { id: string; text: string }[];
  return rows.map((r) => ({ source: "capture", id: r.id, title: svc.firstLine(r.text), snippet: snippetOf(r.text, q), href: "/capture", icon: "inbox" }));
}

export const captureServer: CortexServerModule = { id: "capture", migrations, routes, search, api: captureApi };
