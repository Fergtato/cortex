import { listsApi } from "./api";
import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, type AppEnv, type CortexServerModule, type ServerContext } from "@cortex/core/server";
import { DAY, ID, itemBulk, itemCreate, itemMove, itemPatch, labelCreate, labelPatch, sectionCreate, sectionPatch } from "../shared/schema";
import type { ListItem, SmartView } from "../shared/types";
import { ListsError, listsService, T } from "./service";
import { itemEvents, listsActions, listsTriggers, type ItemEvent } from "./automation";

/*
 * Lists. One row per list or folder (`lists_lists`; an advanced list's
 * table lives in its `data` JSON), and simple lists as real rows: sections,
 * items, shared labels. Portable SQL only (SQLite + Postgres). All logic is
 * in service.ts; these routes only parse and call it.
 */

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      const base = (name: string) =>
        db.schema
          .createTable(name)
          .addColumn("user_id", "text", (c) => c.notNull())
          .addColumn("id", "text", (c) => c.notNull());
      await base(T.lists)
        .addColumn("kind", "text", (c) => c.notNull())
        .addColumn("folder_id", "text")
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("icon", "text")
        .addColumn("icon_color", "text")
        .addColumn("position", "real", (c) => c.notNull().defaultTo(0))
        .addColumn("data", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.lists}_pk`, ["user_id", "id"])
        .execute();
      await base(T.sections)
        .addColumn("list_id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("icon", "text")
        .addColumn("icon_color", "text")
        .addColumn("position", "real", (c) => c.notNull().defaultTo(0))
        .addColumn("collapsed", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.sections}_pk`, ["user_id", "id"])
        .execute();
      await base(T.items)
        .addColumn("list_id", "text", (c) => c.notNull())
        .addColumn("section_id", "text")
        .addColumn("parent_id", "text")
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("description", "text", (c) => c.notNull())
        .addColumn("done", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("done_at", "text")
        .addColumn("due_date", "text")
        .addColumn("due_time", "text")
        .addColumn("repeat", "text")
        .addColumn("priority", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("location", "text", (c) => c.notNull())
        .addColumn("position", "real", (c) => c.notNull().defaultTo(0))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.items}_pk`, ["user_id", "id"])
        .execute();
      await base(T.labels)
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("color", "text", (c) => c.notNull())
        .addColumn("position", "real", (c) => c.notNull().defaultTo(0))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.labels}_pk`, ["user_id", "id"])
        .execute();
      await db.schema
        .createTable(T.itemLabels)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("item_id", "text", (c) => c.notNull())
        .addColumn("label_id", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.itemLabels}_pk`, ["user_id", "item_id", "label_id"])
        .execute();
      await db.schema.createIndex(`${T.items}_list_idx`).on(T.items).columns(["user_id", "list_id"]).execute();
      await db.schema.createIndex(`${T.items}_due_idx`).on(T.items).columns(["user_id", "done", "due_date"]).execute();
      await db.schema.createIndex(`${T.sections}_list_idx`).on(T.sections).columns(["user_id", "list_id"]).execute();
      await db.schema.createIndex(`${T.itemLabels}_label_idx`).on(T.itemLabels).columns(["user_id", "label_id"]).execute();
    },
  },
  /**
   * Lists used to live in Notes (`notes_databases`, one JSON entity per list
   * or folder). Copy them over with the same ids, so page embeds and Home
   * widgets still find them. Module migrations sort by name, so this runs
   * before Notes' own on a fresh database: there, the table doesn't exist
   * yet and there is nothing to copy. The old table is left as it was.
   */
  "0002_from_notes": {
    async up(db: Kysely<any>) {
      const tables = await db.introspection.getTables();
      if (!tables.some((t) => t.name === "notes_databases")) return;
      const rows = await db.selectFrom("notes_databases").select(["user_id", "id", "data", "updated_at"]).execute();
      for (const r of rows) {
        let e: Record<string, unknown>;
        try {
          e = JSON.parse(r.data);
        } catch {
          continue;
        }
        const kind = e.kind === "folder" ? "folder" : "advanced";
        await db
          .insertInto(T.lists)
          .values({
            user_id: r.user_id,
            id: r.id,
            kind,
            folder_id: typeof e.folderId === "string" ? e.folderId : null,
            name: typeof e.name === "string" ? e.name : "",
            icon: null,
            icon_color: null,
            position: typeof e.order === "number" ? e.order : 0,
            data: JSON.stringify({ ...e, id: r.id }),
            created_at: r.updated_at,
            updated_at: r.updated_at,
          })
          .onConflict((oc) => oc.columns(["user_id", "id"]).doNothing())
          .execute();
      }
    },
  },
};

const TODAY = z.object({ today: DAY });

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const svc = (c: Context<AppEnv>) => listsService(ctx.db, c.get("userId"), itemEvents(ctx, c.get("userId")));

  // Every route parses its body with the shared schemas, then calls the service.
  const body = async <S extends z.ZodType>(c: Context<AppEnv>, schema: S): Promise<z.infer<S>> => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      throw new ListsError("Invalid JSON");
    }
    const r = schema.safeParse(raw);
    if (!r.success) throw new ListsError(r.error.issues[0]?.message ?? "Invalid request");
    return r.data;
  };
  const param = (c: Context<AppEnv>) => {
    const r = ID.safeParse(c.req.param("id"));
    if (!r.success) throw new ListsError("Not found", 404);
    return r.data;
  };

  app.onError((err, c) => {
    if (err instanceof ListsError) return c.json({ error: err.message }, err.status);
    if (err instanceof z.ZodError) return c.json({ error: "Invalid request" }, 400);
    throw err;
  });

  /* lists collection (the web store's diff-save) */
  app.get("/", async (c) => c.json({ lists: await svc(c).allLists() }));
  app.post("/sync", async (c) => {
    const delta = await body(c, z.object({ upserts: z.record(z.string(), z.unknown()).optional(), deletes: z.array(z.string()).max(10_000).optional() }));
    await ctx.db.transaction().execute((trx) => listsService(trx, c.get("userId")).syncLists(delta));
    return c.json({ ok: true });
  });
  app.post("/convert/:id", async (c) => c.json({ list: await svc(c).convertToAdvanced(param(c)) }));
  app.post("/clear/:id", async (c) => c.json({ removed: await svc(c).clearCompleted(param(c)) }));
  app.post("/reset/:id", async (c) => {
    await svc(c).resetList(param(c));
    return c.json({ ok: true });
  });

  /* items */
  app.get("/items", async (c) => {
    const { list, view, label, today, offset } = c.req.query();
    if (list) return c.json({ items: await svc(c).listItems({ listId: ID.parse(list) }) });
    if (label) return c.json({ items: await svc(c).listItems({ labelId: ID.parse(label) }) });
    const v = z.enum(["today", "upcoming", "priority", "completed"]).safeParse(view);
    const d = DAY.safeParse(today);
    if (!v.success || !d.success) throw new ListsError("Give a list, a label, or a view with today's date.");
    return c.json({ items: await svc(c).listItems({ view: v.data as SmartView, today: d.data, offset: Number(offset) || 0 }) });
  });
  app.get("/counts", async (c) => {
    const d = DAY.safeParse(c.req.query("today"));
    if (!d.success) throw new ListsError("Give today's date.");
    return c.json(await svc(c).counts(d.data));
  });
  app.post("/items", async (c) => c.json({ item: await svc(c).createItem(await body(c, itemCreate)) }));
  app.get("/items/:id", async (c) => {
    const item = await svc(c).getItem(param(c));
    if (!item) throw new ListsError("That item doesn't exist.", 404);
    return c.json({ item });
  });
  app.patch("/items/:id", async (c) => c.json({ item: await svc(c).updateItem(param(c), await body(c, itemPatch)) }));
  app.delete("/items/:id", async (c) => {
    await svc(c).deleteItem(param(c));
    return c.json({ ok: true });
  });
  app.post("/items/:id/complete", async (c) => {
    const { done, today } = await body(c, TODAY.extend({ done: z.boolean() }));
    return c.json(await svc(c).completeItem(param(c), done, today));
  });
  app.post("/items/bulk", async (c) => {
    const b = await body(c, itemBulk);
    const heard: [ItemEvent, ListItem][] = [];
    const r = await ctx.db.transaction().execute((trx) => listsService(trx, c.get("userId"), (e, it) => heard.push([e, it])).bulkItems(b));
    const emit = itemEvents(ctx, c.get("userId"));
    for (const [e, it] of heard) emit(e, it);
    return c.json(r);
  });
  app.post("/items/move", async (c) => {
    const { moves } = await body(c, itemMove);
    await ctx.db.transaction().execute((trx) => listsService(trx, c.get("userId")).moveItems(moves));
    return c.json({ ok: true });
  });

  /* sections */
  app.get("/sections", async (c) => {
    const list = c.req.query("list");
    return c.json({ sections: await svc(c).listSections(list ? ID.parse(list) : undefined) });
  });
  app.post("/sections", async (c) => c.json({ section: await svc(c).createSection(await body(c, sectionCreate)) }));
  app.patch("/sections/:id", async (c) => c.json({ section: await svc(c).updateSection(param(c), await body(c, sectionPatch)) }));
  app.delete("/sections/:id", async (c) => {
    await svc(c).deleteSection(param(c), c.req.query("items") === "keep");
    return c.json({ ok: true });
  });

  /* labels */
  app.get("/labels", async (c) => c.json({ labels: await svc(c).listLabels() }));
  app.post("/labels", async (c) => c.json({ label: await svc(c).createLabel(await body(c, labelCreate)) }));
  app.patch("/labels/:id", async (c) => c.json({ label: await svc(c).updateLabel(param(c), await body(c, labelPatch)) }));
  app.delete("/labels/:id", async (c) => {
    await svc(c).deleteLabel(param(c));
    return c.json({ ok: true });
  });

  /* pictures for image columns and covers (link, search) */

  /* backup */
  app.get("/backup", async (c) => c.json(await svc(c).exportAll()));
  app.post("/backup", async (c) => {
    const { data, mode } = await body(c, z.object({ data: z.record(z.string(), z.unknown()), mode: z.enum(["merge", "replace"]) }));
    await svc(c).importAll(data as Parameters<ReturnType<typeof listsService>["importAll"]>[0], mode);
    return c.json({ ok: true });
  });

  return app;
}

export const listsServer: CortexServerModule = {
  id: "lists",
  api: listsApi,
  migrations,
  routes,
  hiddenWith: async (ctx, userId, hidden) => {
    const ids: string[] = [];
    for (const table of [T.items, T.sections]) {
      const rows = (await forUser(ctx.db, userId).selectFrom(table).select(["id", "list_id"]).execute()) as { id: string; list_id: string }[];
      for (const r of rows) if (hidden.has(r.list_id)) ids.push(r.id);
    }
    return ids;
  },
  agenda: (ctx, userId, range) => listsService(ctx.db, userId).agenda(range),
  search: (ctx, userId, q, limit) => listsService(ctx.db, userId).search(q, limit),
  triggers: listsTriggers,
  automationActions: listsActions,
};
