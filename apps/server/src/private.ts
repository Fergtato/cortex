import { Hono } from "hono";
import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import { z } from "zod";
import type { AppEnv, CortexServerModule, ServerContext } from "@cortex/core/server";

/*
 * Hide from AI: pages, lists, projects and events a person keeps away from
 * API tokens and MCP. `private_items` holds what they ticked; each module's
 * `hiddenWith` adds what goes with it (a list's items, a page's subpages, a
 * project's lists, pages and board).
 *
 * It's enforced in one place, `runOperation`: an operation given a hidden id
 * answers "doesn't exist", and anything hidden is cut out of every answer. So
 * a new operation is covered without doing anything.
 */

export const privateMigration: Migration = {
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("private_items")
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("app", "text", (c) => c.notNull())
      .addColumn("item_id", "text", (c) => c.notNull())
      .addColumn("created_at", "text", (c) => c.notNull())
      .addPrimaryKeyConstraint("private_items_pk", ["user_id", "app", "item_id"])
      .execute();
  },
};

const APPS = ["notes", "lists", "projects", "calendar"] as const;

const direct = async (db: Kysely<any>, uid: string) => (await db.selectFrom("private_items").select(["app", "item_id"]).where("user_id", "=", uid).execute()) as { app: string; item_id: string }[];

/** Every id hidden from this person's tokens: what they ticked and what goes with it. */
export async function hiddenIds(ctx: ServerContext, modules: CortexServerModule[], uid: string): Promise<ReadonlySet<string>> {
  const all = new Set((await direct(ctx.db, uid)).map((r) => r.item_id));
  // A project hides its lists, and those hide their items: ask again until nothing is added.
  for (let size = 0; all.size && size !== all.size; ) {
    size = all.size;
    for (const m of modules) for (const id of (await m.hiddenWith?.(ctx, uid, all)) ?? []) all.add(id);
  }
  return all;
}

/** Whether an operation's input names something hidden, at any depth. */
export function names(value: unknown, hidden: ReadonlySet<string>): boolean {
  if (typeof value === "string") return hidden.has(value);
  if (Array.isArray(value)) return value.some((v) => names(v, hidden));
  return !!value && typeof value === "object" && Object.values(value).some((v) => names(v, hidden));
}

// Fields that say what an object is or belongs to. Text fields never count.
const POINTER = /^(id|url|href|complete|move|\w+Id)$/;
const points = (v: string, hidden: ReadonlySet<string>) => hidden.has(v) || v.split(/[^\w-]+/).some((t) => hidden.has(t));

/** An answer without anything hidden; undefined when the answer itself is a hidden thing. */
export function scrub(value: unknown, hidden: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.filter((v) => !(typeof v === "string" && hidden.has(v))).map((v) => scrub(v, hidden)).filter((v) => v !== undefined);
  if (!value || typeof value !== "object") return value;
  const entries = Object.entries(value);
  if (entries.some(([k, v]) => typeof v === "string" && POINTER.test(k) && points(v, hidden))) return undefined;
  return Object.fromEntries(entries.map(([k, v]) => [k, v && typeof v === "object" ? (scrub(v, hidden) ?? null) : v]));
}

export function privateRouter(ctx: ServerContext, modules: CortexServerModule[]) {
  const app = new Hono<AppEnv>();
  const state = async (uid: string) => ({ items: (await direct(ctx.db, uid)).map((r) => ({ app: r.app, id: r.item_id })), all: [...(await hiddenIds(ctx, modules, uid))] });
  app.get("/", async (c) => c.json(await state(c.get("userId"))));
  app.put("/", async (c) => {
    const r = z.object({ app: z.enum(APPS), id: z.string().min(1).max(100), hidden: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!r.success) return c.json({ error: "Expected { app, id, hidden }" }, 400);
    const row = { user_id: c.get("userId"), app: r.data.app, item_id: r.data.id };
    if (r.data.hidden) await ctx.db.insertInto("private_items").values({ ...row, created_at: new Date().toISOString() }).onConflict((oc) => oc.columns(["user_id", "app", "item_id"]).doNothing()).execute();
    else await ctx.db.deleteFrom("private_items").where("user_id", "=", row.user_id).where("app", "=", row.app).where("item_id", "=", row.item_id).execute();
    return c.json(await state(row.user_id));
  });
  return app;
}
