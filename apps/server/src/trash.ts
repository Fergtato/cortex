import type { Context, Next } from "hono";
import { Hono } from "hono";
import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import { forUser, mergeParts, newId, trashScope, type AppEnv } from "@cortex/core/server";

/*
 * Settings → Trash. Rows deleted by any module (see core `trash()`) are kept
 * here as JSON for 30 days. Restore puts them back as they were (a row with
 * an id replaces the current one); emptying deletes for good.
 */

export const TRASH_DAYS = 30;
const MAX_BYTES = 20 * 1024 * 1024;

export const trashMigration: Migration = {
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("trash")
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("id", "text", (c) => c.notNull())
      .addColumn("module", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("title", "text", (c) => c.notNull())
      .addColumn("data", "text", (c) => c.notNull())
      .addColumn("deleted_at", "text", (c) => c.notNull())
      .addPrimaryKeyConstraint("trash_pk", ["user_id", "id"])
      .execute();
  },
};

/** Wraps every signed-in request: whatever it trashed becomes one entry, and the id goes back in a header. */
export function trashMiddleware(db: Kysely<any>) {
  return async (c: Context<AppEnv>, next: Next) => {
    const scope = { parts: [] as Parameters<typeof mergeParts>[0] };
    await trashScope.run(scope, next);
    const uid = c.get("userId");
    if (!scope.parts.length || !uid || c.res.status >= 400) return;
    const m = mergeParts(scope.parts);
    const data = JSON.stringify(m.rows);
    if (data.length > MAX_BYTES) return; // too big to keep; the delete still happened
    const id = newId();
    try {
      await forUser(db, uid).insertInto("trash", { id, module: m.module, kind: m.kind, title: m.title.slice(0, 300), data, deleted_at: new Date().toISOString() }).execute();
      c.res.headers.set("x-cortex-trash", id);
      c.res.headers.set("x-cortex-trash-title", encodeURIComponent(m.title.slice(0, 120)));
    } catch (e) {
      console.error("[trash] couldn't keep deleted rows:", e);
    }
  };
}

const TABLE = /^[a-z][a-z0-9_]{0,62}$/;

export function trashRouter(db: Kysely<any>) {
  const app = new Hono<AppEnv>();

  app.get("/", async (c) => {
    const rows = (await forUser(db, c.get("userId")).selectFrom("trash").select(["id", "module", "kind", "title", "deleted_at"]).orderBy("deleted_at", "desc").limit(500).execute()) as any[];
    return c.json({ items: rows.map((r) => ({ id: r.id, module: r.module, kind: r.kind, title: r.title, deletedAt: r.deleted_at })), days: TRASH_DAYS });
  });

  app.post("/:id/restore", async (c) => {
    const uid = c.get("userId");
    const row: any = await forUser(db, uid).selectFrom("trash").selectAll().where("id", "=", c.req.param("id")).executeTakeFirst();
    if (!row) return c.json({ error: "That's no longer in the trash." }, 404);
    const tables = JSON.parse(row.data) as Record<string, Record<string, unknown>[]>;
    let restored = 0;
    await db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid);
      for (const [table, rows] of Object.entries(tables)) {
        // Only the trashing module's own tables.
        if (!TABLE.test(table) || !table.startsWith(`${row.module}_`)) continue;
        for (const r of rows) {
          const { user_id: _u, ...values } = r;
          // A row with an id replaces what's there now (undoing an edit made by
          // the delete, e.g. a repeating event's skipped dates); others are added.
          if (typeof values.id === "string") await u.deleteFrom(table).where("id", "=", values.id).execute();
          await u.insertInto(table, values).onConflict((oc: any) => oc.doNothing()).execute();
          restored++;
        }
      }
      await u.deleteFrom("trash").where("id", "=", row.id).execute();
    });
    return c.json({ ok: true, module: row.module, restored });
  });

  app.delete("/:id", async (c) => {
    await forUser(db, c.get("userId")).deleteFrom("trash").where("id", "=", c.req.param("id")).execute();
    return c.body(null, 204);
  });

  app.delete("/", async (c) => {
    await forUser(db, c.get("userId")).deleteFrom("trash").execute();
    return c.body(null, 204);
  });

  return app;
}

/** Drops entries older than 30 days (runs at start and then every few hours). */
export function startTrashPurge(db: Kysely<any>): void {
  const purge = async () => {
    try {
      const cutoff = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString();
      await db.deleteFrom("trash").where("deleted_at", "<", cutoff).execute();
    } catch (e) {
      console.error("[trash] purge failed:", e);
    }
  };
  void purge();
  setInterval(purge, 6 * 3600_000).unref();
}
