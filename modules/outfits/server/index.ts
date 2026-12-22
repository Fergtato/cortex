import { Hono } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, newId, rowsWhere, textMatch, trash, type AgendaItem, type AgendaRange, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import {
  ARCHIVE_REASONS,
  blankItem,
  blankOutfit,
  CATEGORY_IDS,
  COLOUR_IDS,
  LAUNDRY,
  SEASON_IDS,
  STATUSES,
  type Item,
  type ItemData,
  type Outfit,
  type OutfitData,
  type Plan,
  type Trip,
  type Wear,
} from "../shared/types";

/*
 * Outfits. Items and outfits keep their name and favourite as columns and
 * everything else in one JSON `data` column, validated here; the whole
 * wardrobe loads at once and the browser filters it. Wears, plans and trips
 * are rows. Portable SQL only (SQLite + Postgres).
 */

const T = { items: "outfits_items", outfits: "outfits_outfits", wears: "outfits_wears", plans: "outfits_plans", trips: "outfits_trips" } as const;

const now = () => new Date().toISOString();
const num = (v: unknown) => Number(v ?? 0);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const OPT_DATE = z.union([DATE, z.literal("")]);
const ID = z.string().min(1).max(64);
const IDS = z.array(ID).max(500);
const PHOTO = z.string().max(300).regex(/^(cortex-file:[\w-]+)?$/);
const TAGS = z.array(z.string().trim().toLowerCase().min(1).max(40)).max(40);
const SHORT = z.string().trim().max(200);
const LONG = z.string().max(10_000);

const itemData = z.object({
  name: z.string().trim().min(1, "Give it a name").max(200),
  category: z.enum(CATEGORY_IDS),
  kind: SHORT,
  brand: SHORT,
  size: z.string().trim().max(40),
  colours: z.array(z.enum(COLOUR_IDS)).max(6),
  materials: SHORT,
  photo: PHOTO,
  purchaseDate: OPT_DATE,
  price: z.number().int().min(0).max(1e10).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  store: SHORT,
  link: z.string().trim().max(2000).regex(/^(https?:\/\/\S+)?$/i, "The link should start with http:// or https://"),
  seasons: z.array(z.enum(SEASON_IDS)).max(4),
  tags: TAGS,
  care: z.string().max(2000),
  notes: LONG,
  status: z.enum(STATUSES),
  archivedReason: z.union([z.enum(ARCHIVE_REASONS.map((r) => r.id) as [string, ...string[]]), z.literal("")]),
  archivedAt: OPT_DATE,
  laundry: z.enum(LAUNDRY.map((l) => l.id) as [string, ...string[]]),
});

const outfitData = z.object({
  name: z.string().trim().min(1, "Give the outfit a name").max(200),
  itemIds: IDS,
  photo: PHOTO,
  tags: TAGS,
  seasons: z.array(z.enum(SEASON_IDS)).max(4),
  notes: LONG,
});

const wearInput = z.object({ date: DATE, outfitId: ID.nullable().default(null), itemIds: IDS.default([]), note: z.string().max(500).default("") });
const planInput = z.object({ date: DATE, outfitId: ID.nullable().default(null), note: z.string().max(500).default("") });
const tripInput = z
  .object({ name: z.string().trim().min(1, "Give the trip a name").max(200), start: DATE, end: DATE, outfitIds: IDS.default([]), itemIds: IDS.default([]), packed: IDS.default([]), notes: LONG.default("") })
  .refine((t) => t.end >= t.start, { message: "The trip ends before it starts" });

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      for (const table of [T.items, T.outfits]) {
        await db.schema
          .createTable(table)
          .addColumn("user_id", "text", (c) => c.notNull())
          .addColumn("id", "text", (c) => c.notNull())
          .addColumn("name", "text", (c) => c.notNull())
          .addColumn("data", "text", (c) => c.notNull())
          .addColumn("favourite", "integer", (c) => c.notNull().defaultTo(0))
          .addColumn("created_at", "text", (c) => c.notNull())
          .addColumn("updated_at", "text", (c) => c.notNull())
          .addPrimaryKeyConstraint(`${table}_pk`, ["user_id", "id"])
          .execute();
      }
      await db.schema
        .createTable(T.wears)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("date", "text", (c) => c.notNull())
        .addColumn("outfit_id", "text")
        .addColumn("item_ids", "text", (c) => c.notNull())
        .addColumn("note", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.wears}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.wears}_date_idx`).on(T.wears).columns(["user_id", "date"]).execute();
      await db.schema
        .createTable(T.plans)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("date", "text", (c) => c.notNull())
        .addColumn("outfit_id", "text")
        .addColumn("note", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.plans}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.plans}_date_idx`).on(T.plans).columns(["user_id", "date"]).execute();
      await db.schema
        .createTable(T.trips)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("start_date", "text", (c) => c.notNull())
        .addColumn("end_date", "text", (c) => c.notNull())
        .addColumn("data", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.trips}_pk`, ["user_id", "id"])
        .execute();
    },
  },
};

const parse = <V>(text: unknown, fallback: V): V => {
  try {
    return JSON.parse(String(text)) as V;
  } catch {
    return fallback;
  }
};

const toItem = (r: any): Item => ({ ...blankItem(), ...parse<Partial<ItemData>>(r.data, {}), name: r.name, id: r.id, favourite: !!num(r.favourite), createdAt: r.created_at, updatedAt: r.updated_at });
const toOutfit = (r: any): Outfit => ({ ...blankOutfit(), ...parse<Partial<OutfitData>>(r.data, {}), name: r.name, id: r.id, favourite: !!num(r.favourite), createdAt: r.created_at, updatedAt: r.updated_at });
const toWear = (r: any): Wear => ({ id: r.id, date: r.date, outfitId: r.outfit_id ?? null, itemIds: parse<string[]>(r.item_ids, []), note: r.note });
const toPlan = (r: any): Plan => ({ id: r.id, date: r.date, outfitId: r.outfit_id ?? null, note: r.note });
const toTrip = (r: any): Trip => {
  const d = parse<Partial<Trip>>(r.data, {});
  return { id: r.id, name: r.name, start: r.start_date, end: r.end_date, outfitIds: d.outfitIds ?? [], itemIds: d.itemIds ?? [], packed: d.packed ?? [], notes: d.notes ?? "" };
};

const dedupe = (tags: string[]) => [...new Set(tags)];
const firstIssue = (e: z.ZodError, fallback: string) => e.issues[0]?.message ?? fallback;

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const uid = (c: { get: (k: "userId") => string }) => c.get("userId");
  const q = (c: { get: (k: "userId") => string }) => forUser(ctx.db, uid(c));
  const bad = (c: any, msg: string) => c.json({ error: msg }, 400);
  const gone = (c: any) => c.json({ error: "Not found" }, 404);
  const body = (c: any) => c.req.json().catch(() => null);

  app.get("/wardrobe", async (c) => {
    const u = q(c);
    const [items, outfits, wears, plans, trips] = await Promise.all([
      u.selectFrom(T.items).selectAll().execute(),
      u.selectFrom(T.outfits).selectAll().execute(),
      u.selectFrom(T.wears).selectAll().orderBy("date", "desc").execute(),
      u.selectFrom(T.plans).selectAll().orderBy("date").execute(),
      u.selectFrom(T.trips).selectAll().orderBy("start_date").execute(),
    ]);
    return c.json({ items: items.map(toItem), outfits: outfits.map(toOutfit), wears: wears.map(toWear), plans: plans.map(toPlan), trips: trips.map(toTrip) });
  });

  /* ---- items and outfits share one shape: name + favourite + JSON data ---- */

  const entity = <D extends { name: string }>(path: string, table: string, schema: z.ZodType<D>, blank: () => D, toEntity: (r: any) => D & { id: string }, kind: string, onDelete?: (c: any, id: string) => Promise<Record<string, Record<string, unknown>[]>>) => {
    const clean = (d: any) => ("tags" in d ? { ...d, tags: dedupe(d.tags) } : d);
    app.post(`/${path}`, async (c) => {
      const b = await body(c);
      const r = schema.safeParse({ ...blank(), ...(b?.data ?? b ?? {}) });
      if (!r.success) return bad(c, firstIssue(r.error, `Invalid ${kind}`));
      const id = newId();
      const t = now();
      const { name, ...data } = clean(r.data);
      await q(c).insertInto(table, { id, name, data: JSON.stringify(data), favourite: b?.favourite ? 1 : 0, created_at: t, updated_at: t }).execute();
      const row = await q(c).selectFrom(table).selectAll().where("id", "=", id).executeTakeFirst();
      return c.json(toEntity(row), 201);
    });
    // A partial change: fields of data, and/or favourite. Merged, then validated whole.
    app.patch(`/${path}/:id`, async (c) => {
      const id = c.req.param("id");
      const b = await body(c);
      if (!b || typeof b !== "object") return bad(c, "Expected an object");
      const row = await q(c).selectFrom(table).selectAll().where("id", "=", id).executeTakeFirst();
      if (!row) return gone(c);
      const { id: _i, favourite, createdAt: _c, updatedAt: _u, ...rest } = b;
      const current = toEntity(row) as any;
      const merged: Record<string, unknown> = {};
      for (const k of Object.keys(blank())) merged[k] = k in rest ? rest[k] : current[k];
      const r = schema.safeParse(merged);
      if (!r.success) return bad(c, firstIssue(r.error, `Invalid ${kind}`));
      const { name, ...data } = clean(r.data);
      const set: Record<string, unknown> = { name, data: JSON.stringify(data) };
      if (typeof favourite === "boolean") set.favourite = favourite ? 1 : 0;
      // Only a real edit counts as an update; a favourite toggle doesn't.
      if (Object.keys(rest).length) set.updated_at = now();
      await q(c).updateTable(table).set(set).where("id", "=", id).execute();
      return c.json(toEntity(await q(c).selectFrom(table).selectAll().where("id", "=", id).executeTakeFirst()));
    });
    app.delete(`/${path}/:id`, async (c) => {
      const id = c.req.param("id");
      const rows = await rowsWhere(ctx.db, uid(c), table, "id", [id]);
      if (!rows.length) return gone(c);
      trash({ module: "outfits", kind, title: String(rows[0].name || kind), rows: { [table]: rows, ...(onDelete ? await onDelete(c, id) : {}) } });
      await q(c).deleteFrom(table).where("id", "=", id).execute();
      return c.body(null, 204);
    });
  };

  entity("items", T.items, itemData as unknown as z.ZodType<ItemData>, blankItem, toItem, "item");
  // Deleting an outfit takes its plans with it; wears stay (they keep their items).
  entity("outfits", T.outfits, outfitData as unknown as z.ZodType<OutfitData>, blankOutfit, toOutfit, "outfit", async (c, id) => {
    const plans = await rowsWhere(ctx.db, uid(c), T.plans, "outfit_id", [id]);
    if (plans.length) await q(c).deleteFrom(T.plans).where("outfit_id", "=", id).execute();
    return { [T.plans]: plans };
  });

  // Laundry for many at once ("Everything's clean", "Put these in the wash").
  app.post("/items/laundry", async (c) => {
    const r = z.object({ ids: IDS.min(1), laundry: z.enum(LAUNDRY.map((l) => l.id) as [string, ...string[]]) }).safeParse(await body(c));
    if (!r.success) return bad(c, "Expected { ids, laundry }");
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid(c));
      const rows = await u.selectFrom(T.items).selectAll().where("id", "in", r.data.ids).execute();
      for (const row of rows) {
        const data = { ...parse<Record<string, unknown>>(row.data, {}), laundry: r.data.laundry };
        await u.updateTable(T.items).set({ data: JSON.stringify(data) }).where("id", "=", row.id).execute();
      }
    });
    return c.json({ ok: true });
  });

  /* ---- wears ---- */

  /** An outfit's wear keeps the items the outfit has now. */
  const itemsOf = async (c: any, outfitId: string | null, given: string[]) => {
    if (!outfitId || given.length) return given;
    const row = await q(c).selectFrom(T.outfits).select(["data"]).where("id", "=", outfitId).executeTakeFirst();
    return row ? (parse<Partial<OutfitData>>(row.data, {}).itemIds ?? []) : [];
  };

  app.post("/wears", async (c) => {
    const r = wearInput.safeParse(await body(c));
    if (!r.success) return bad(c, firstIssue(r.error, "Invalid wear"));
    const itemIds = await itemsOf(c, r.data.outfitId, r.data.itemIds);
    if (!r.data.outfitId && !itemIds.length) return bad(c, "Pick an outfit or some items");
    const w = { id: newId(), date: r.data.date, outfit_id: r.data.outfitId, item_ids: JSON.stringify(itemIds), note: r.data.note, created_at: now() };
    await q(c).insertInto(T.wears, w).execute();
    return c.json(toWear(w), 201);
  });

  app.delete("/wears/:id", async (c) => {
    const id = c.req.param("id");
    const rows = await rowsWhere(ctx.db, uid(c), T.wears, "id", [id]);
    if (!rows.length) return gone(c);
    trash({ module: "outfits", kind: "wear", title: `Worn ${rows[0].date}`, rows: { [T.wears]: rows } });
    await q(c).deleteFrom(T.wears).where("id", "=", id).execute();
    return c.body(null, 204);
  });

  /* ---- plans ---- */

  app.post("/plans", async (c) => {
    const r = planInput.safeParse(await body(c));
    if (!r.success) return bad(c, firstIssue(r.error, "Invalid plan"));
    if (!r.data.outfitId && !r.data.note.trim()) return bad(c, "Pick an outfit or write a note");
    const p = { id: newId(), date: r.data.date, outfit_id: r.data.outfitId, note: r.data.note.trim(), created_at: now() };
    await q(c).insertInto(T.plans, p).execute();
    return c.json(toPlan(p), 201);
  });

  app.patch("/plans/:id", async (c) => {
    const id = c.req.param("id");
    const row = await q(c).selectFrom(T.plans).selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) return gone(c);
    const cur = toPlan(row);
    const r = planInput.safeParse({ ...cur, ...((await body(c)) ?? {}) });
    if (!r.success) return bad(c, firstIssue(r.error, "Invalid plan"));
    await q(c).updateTable(T.plans).set({ date: r.data.date, outfit_id: r.data.outfitId, note: r.data.note.trim() }).where("id", "=", id).execute();
    return c.json(toPlan(await q(c).selectFrom(T.plans).selectAll().where("id", "=", id).executeTakeFirst()));
  });

  app.delete("/plans/:id", async (c) => {
    const id = c.req.param("id");
    const rows = await rowsWhere(ctx.db, uid(c), T.plans, "id", [id]);
    if (!rows.length) return gone(c);
    trash({ module: "outfits", kind: "plan", title: `Plan for ${rows[0].date}`, rows: { [T.plans]: rows } });
    await q(c).deleteFrom(T.plans).where("id", "=", id).execute();
    return c.body(null, 204);
  });

  // "Wore it": the plan becomes a wear on its day.
  app.post("/plans/:id/wear", async (c) => {
    const id = c.req.param("id");
    const row = await q(c).selectFrom(T.plans).selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) return gone(c);
    const p = toPlan(row);
    const itemIds = await itemsOf(c, p.outfitId, []);
    if (!itemIds.length && !p.outfitId) return bad(c, "This plan has no outfit to log");
    const w = { id: newId(), date: p.date, outfit_id: p.outfitId, item_ids: JSON.stringify(itemIds), note: p.note, created_at: now() };
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid(c));
      await u.insertInto(T.wears, w).execute();
      await u.deleteFrom(T.plans).where("id", "=", id).execute();
    });
    return c.json(toWear(w), 201);
  });

  /* ---- trips ---- */

  const tripRow = (t: z.infer<typeof tripInput>) => ({ name: t.name, start_date: t.start, end_date: t.end, data: JSON.stringify({ outfitIds: [...new Set(t.outfitIds)], itemIds: [...new Set(t.itemIds)], packed: [...new Set(t.packed)], notes: t.notes }) });

  app.post("/trips", async (c) => {
    const r = tripInput.safeParse(await body(c));
    if (!r.success) return bad(c, firstIssue(r.error, "Invalid trip"));
    const id = newId();
    const t = now();
    await q(c).insertInto(T.trips, { id, ...tripRow(r.data), created_at: t, updated_at: t }).execute();
    return c.json(toTrip(await q(c).selectFrom(T.trips).selectAll().where("id", "=", id).executeTakeFirst()), 201);
  });

  app.patch("/trips/:id", async (c) => {
    const id = c.req.param("id");
    const row = await q(c).selectFrom(T.trips).selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) return gone(c);
    const { id: _i, ...cur } = toTrip(row);
    const r = tripInput.safeParse({ ...cur, ...((await body(c)) ?? {}) });
    if (!r.success) return bad(c, firstIssue(r.error, "Invalid trip"));
    await q(c).updateTable(T.trips).set({ ...tripRow(r.data), updated_at: now() }).where("id", "=", id).execute();
    return c.json(toTrip(await q(c).selectFrom(T.trips).selectAll().where("id", "=", id).executeTakeFirst()));
  });

  app.delete("/trips/:id", async (c) => {
    const id = c.req.param("id");
    const rows = await rowsWhere(ctx.db, uid(c), T.trips, "id", [id]);
    if (!rows.length) return gone(c);
    trash({ module: "outfits", kind: "trip", title: String(rows[0].name || "Trip"), rows: { [T.trips]: rows } });
    await q(c).deleteFrom(T.trips).where("id", "=", id).execute();
    return c.body(null, 204);
  });

  /* ---- backup (Settings → Backup) ---- */

  const COLS: Record<keyof typeof T, string[]> = {
    items: ["id", "name", "data", "favourite", "created_at", "updated_at"],
    outfits: ["id", "name", "data", "favourite", "created_at", "updated_at"],
    wears: ["id", "date", "outfit_id", "item_ids", "note", "created_at"],
    plans: ["id", "date", "outfit_id", "note", "created_at"],
    trips: ["id", "name", "start_date", "end_date", "data", "created_at", "updated_at"],
  };
  const REQUIRED: Record<keyof typeof T, string[]> = { items: ["name", "data"], outfits: ["name", "data"], wears: ["date", "item_ids"], plans: ["date"], trips: ["name", "start_date", "end_date", "data"] };

  app.get("/backup", async (c) => {
    const u = q(c);
    const strip = (rows: any[]) => rows.map(({ user_id: _u, ...rest }) => rest);
    const out: Record<string, unknown> = {};
    for (const [key, table] of Object.entries(T)) out[key] = strip(await u.selectFrom(table).selectAll().execute());
    return c.json(out);
  });

  app.post("/backup", async (c) => {
    const b = await body(c);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || typeof b.data !== "object" || !b.data) return bad(c, "Expected { mode, data }");
    const counts: Record<string, number> = {};
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid(c));
      if (b.mode === "replace") for (const table of Object.values(T)) await u.deleteFrom(table).execute();
      for (const key of Object.keys(T) as (keyof typeof T)[]) {
        const rows = Array.isArray(b.data[key]) ? b.data[key] : [];
        counts[key] = 0;
        for (const row of rows) {
          if (!row || typeof row !== "object" || typeof row.id !== "string" || row.id.length > 64) continue;
          if (REQUIRED[key].some((k) => typeof row[k] !== "string")) continue;
          const values: Record<string, unknown> = Object.fromEntries(COLS[key].map((k) => [k, row[k] ?? null]));
          values.created_at ??= now();
          if ("updated_at" in values) values.updated_at ??= values.created_at;
          if ("favourite" in values) values.favourite = num(values.favourite) ? 1 : 0;
          if ("note" in values) values.note ??= "";
          await u.deleteFrom(T[key]).where("id", "=", row.id).execute();
          await u.insertInto(T[key], values).execute();
          counts[key]++;
        }
      }
    });
    return c.json({ ok: true, counts });
  });

  return app;
}

/** Planned outfits for Calendar. */
async function agenda(ctx: ServerContext, userId: string, range: AgendaRange): Promise<AgendaItem[]> {
  const u = forUser(ctx.db, userId);
  const plans = (await u.selectFrom(T.plans).selectAll().where("date", ">=", range.from).where("date", "<=", range.to).execute()).map(toPlan);
  if (!plans.length) return [];
  const ids = [...new Set(plans.map((p) => p.outfitId).filter(Boolean))] as string[];
  const names = new Map(ids.length ? (await u.selectFrom(T.outfits).select(["id", "name"]).where("id", "in", ids).execute()).map((r) => [r.id as string, r.name as string]) : []);
  return plans.map((p) => ({
    source: "outfits",
    id: p.id,
    title: (p.outfitId && names.get(p.outfitId)) || p.note || "Outfit",
    date: p.date,
    meta: p.outfitId && p.note ? p.note : undefined,
    href: p.outfitId ? `/outfits/o/${p.outfitId}` : "/outfits/plan",
  }));
}

/** Global search: item and outfit names, then brands, kinds and tags. */
async function search(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const ql = q.toLowerCase();
  const u = forUser(ctx.db, userId);
  const hits: SearchHit[] = [];
  const items = (await u.selectFrom(T.items).select(["id", "name", "data"]).where((eb) => eb.or([textMatch("name", q), textMatch("data", q)])).limit(60).execute()) as { id: string; name: string; data: string }[];
  for (const r of items) {
    const d = parse<Partial<ItemData>>(r.data, {});
    const named = r.name.toLowerCase().includes(ql);
    const why = named ? [d.brand, d.kind].filter(Boolean).join(", ") : d.brand?.toLowerCase().includes(ql) ? d.brand : d.kind?.toLowerCase().includes(ql) ? d.kind : d.tags?.find((t) => t.includes(ql)) ? `Tag: ${d.tags.find((t) => t.includes(ql))}` : null;
    if (!named && !why) continue;
    hits.push({ source: "outfits", id: r.id, title: r.name, snippet: why || undefined, href: `/outfits/i/${r.id}`, icon: "shirt", score: named ? (r.name.toLowerCase().startsWith(ql) ? 3 : 2) : 1 });
  }
  const outfits = (await u.selectFrom(T.outfits).select(["id", "name", "data"]).where((eb) => eb.or([textMatch("name", q), textMatch("data", q)])).limit(40).execute()) as { id: string; name: string; data: string }[];
  for (const r of outfits) {
    const d = parse<Partial<OutfitData>>(r.data, {});
    const named = r.name.toLowerCase().includes(ql);
    const tag = d.tags?.find((t) => t.includes(ql));
    if (!named && !tag) continue;
    hits.push({ source: "outfits", id: r.id, title: r.name, snippet: tag ? `Outfit · ${tag}` : "Outfit", href: `/outfits/o/${r.id}`, icon: "star", score: named ? (r.name.toLowerCase().startsWith(ql) ? 3 : 2) : 1 });
  }
  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
}

export const outfitsServer: CortexServerModule = { id: "outfits", migrations, routes, agenda, search };
