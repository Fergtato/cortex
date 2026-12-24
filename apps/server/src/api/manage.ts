import { Hono } from "hono";
import { z } from "zod";
import { forUser, newId, type AppEnv, type ServerContext } from "@cortex/core/server";
import { recent, todayCounts, usage } from "./activity";
import type { Registry } from "./registry";
import { appLabel, personZone } from "./run";
import { newSecret, toTokenRow, type TokenRow } from "./tokens";

/*
 * Settings → API: the signed-in person's own tokens. Session routes only (a
 * bearer token never reaches them) and refused for demo accounts. The secret
 * is returned once, at creation; revoking deletes the token and its activity
 * outright, so it can never come back from Trash.
 */

const MAX_TOKENS = 50;
const RATES = [10, 30, 60, 120, 300] as const;
const EXPIRY = [30, 90, 365] as const;

const ZONES = new Set(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []);
const validZone = (z: string) => {
  if (ZONES.has(z) || z === "UTC") return true;
  try {
    new Intl.DateTimeFormat("en", { timeZone: z });
    return ZONES.size === 0;
  } catch {
    return false;
  }
};

const info = (t: TokenRow, today: number) => ({
  id: t.id,
  name: t.name,
  hint: t.hint,
  scopes: t.scopes,
  allowDelete: t.allowDelete,
  ratePerMin: t.ratePerMin,
  expiresAt: t.expiresAt,
  expired: !!t.expiresAt && t.expiresAt <= new Date().toISOString(),
  disabled: t.disabled,
  createdAt: t.createdAt,
  lastUsedAt: t.lastUsedAt,
  requestCount: t.requestCount,
  clientName: t.clientName,
  lastIp: t.lastIp,
  today,
});

const expiresAt = (days: number | null) => (days === null ? null : new Date(Date.now() + days * 86_400_000).toISOString());

export function manageRouter(ctx: ServerContext, registry: Registry, publicUrl: () => string | null) {
  const app = new Hono<AppEnv>();
  const apps = registry.apps.filter((a) => a !== "test");
  const scopesSchema = z.record(z.string(), z.enum(["read", "write"])).refine((s) => Object.keys(s).every((k) => apps.includes(k)), "Unknown app in permissions");
  const fields = {
    name: z.string().trim().min(1, "Give the token a name").max(80),
    scopes: scopesSchema,
    allowDelete: z.boolean(),
    ratePerMin: z.union(RATES.map((r) => z.literal(r)) as unknown as [z.ZodLiteral<10>, z.ZodLiteral<30>]),
    expiresInDays: z.union([...EXPIRY.map((d) => z.literal(d)), z.null()] as unknown as [z.ZodLiteral<30>, z.ZodNull]),
  };
  const createSchema = z.object(fields);
  const patchSchema = z.object({ ...fields, disabled: z.boolean() }).partial();

  const q = (uid: string) => forUser(ctx.db, uid);
  const own = async (uid: string, id: string) => {
    const r = await q(uid).selectFrom("api_tokens").selectAll().where("id", "=", id).executeTakeFirst();
    return r ? toTokenRow(r) : null;
  };
  const first = (e: z.ZodError) => e.issues[0]?.message ?? "Invalid request";

  app.use("*", async (c, next) => {
    if (c.get("isDemo")) return c.json({ error: "API tokens aren't available on the demo account." }, 403);
    await next();
  });

  app.get("/", async (c) => {
    const uid = c.get("userId");
    const zone = await personZone(ctx, uid);
    const rows = ((await q(uid).selectFrom("api_tokens").selectAll().orderBy("created_at", "desc").execute()) as any[]).map(toTokenRow);
    const counts = await todayCounts(ctx.db, uid, zone);
    const set = (await ctx.db.selectFrom("user_settings").select("data").where("user_id", "=", uid).executeTakeFirst()) as { data: string } | undefined;
    let zoneSet = false;
    try {
      zoneSet = !!(set && JSON.parse(set.data)?.timeZone);
    } catch {}
    return c.json({ tokens: rows.map((t) => info(t, counts.get(t.id) ?? 0)), apps: apps.map((id) => ({ id, name: appLabel(id), ...(registry.notes[id] ? { note: registry.notes[id] } : {}) })), zone, zoneSet, publicUrl: publicUrl() });
  });

  app.post("/", async (c) => {
    const uid = c.get("userId");
    const b = createSchema.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: first(b.error) }, 400);
    const have = (await q(uid).selectFrom("api_tokens").select((eb) => eb.fn.countAll().as("n")).executeTakeFirst()) as { n: number | string } | undefined;
    if (Number(have?.n ?? 0) >= MAX_TOKENS) return c.json({ error: `You can have up to ${MAX_TOKENS} tokens. Revoke one you don't use.` }, 400);
    const { token, hash, hint } = newSecret();
    const id = newId();
    await q(uid)
      .insertInto("api_tokens", {
        id,
        name: b.data.name,
        hash,
        hint,
        scopes: JSON.stringify(b.data.scopes),
        allow_delete: b.data.allowDelete ? 1 : 0,
        rate_per_min: b.data.ratePerMin,
        expires_at: expiresAt(b.data.expiresInDays),
        disabled: 0,
        created_at: new Date().toISOString(),
        request_count: 0,
      })
      .execute();
    return c.json({ token, info: info((await own(uid, id))!, 0) });
  });

  app.put("/zone", async (c) => {
    const uid = c.get("userId");
    const b = z.object({ zone: z.string().max(64) }).safeParse(await c.req.json().catch(() => null));
    if (!b.success || !validZone(b.data.zone)) return c.json({ error: "That isn't a time zone." }, 400);
    const row = (await ctx.db.selectFrom("user_settings").select("data").where("user_id", "=", uid).executeTakeFirst()) as { data: string } | undefined;
    let data: Record<string, unknown> = {};
    try {
      data = row ? JSON.parse(row.data) : {};
    } catch {}
    const next = JSON.stringify({ ...data, timeZone: b.data.zone });
    const at = new Date().toISOString();
    await ctx.db
      .insertInto("user_settings")
      .values({ user_id: uid, data: next, updated_at: at })
      .onConflict((oc) => oc.column("user_id").doUpdateSet({ data: next, updated_at: at }))
      .execute();
    return c.json({ zone: b.data.zone });
  });

  app.patch("/:id", async (c) => {
    const uid = c.get("userId");
    const cur = await own(uid, c.req.param("id"));
    if (!cur) return c.json({ error: "That token doesn't exist." }, 404);
    const b = patchSchema.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: first(b.error) }, 400);
    const set: Record<string, unknown> = {};
    if (b.data.name !== undefined) set.name = b.data.name;
    if (b.data.scopes !== undefined) set.scopes = JSON.stringify(b.data.scopes);
    if (b.data.allowDelete !== undefined) set.allow_delete = b.data.allowDelete ? 1 : 0;
    if (b.data.ratePerMin !== undefined) set.rate_per_min = b.data.ratePerMin;
    if (b.data.expiresInDays !== undefined) set.expires_at = expiresAt(b.data.expiresInDays);
    if (b.data.disabled !== undefined) set.disabled = b.data.disabled ? 1 : 0;
    if (Object.keys(set).length) await q(uid).updateTable("api_tokens").set(set).where("id", "=", cur.id).execute();
    const counts = await todayCounts(ctx.db, uid, await personZone(ctx, uid));
    return c.json(info((await own(uid, cur.id))!, counts.get(cur.id) ?? 0));
  });

  app.delete("/:id", async (c) => {
    const uid = c.get("userId");
    const cur = await own(uid, c.req.param("id"));
    if (!cur) return c.json({ error: "That token doesn't exist." }, 404);
    await ctx.db.transaction().execute(async (trx) => {
      await forUser(trx, uid).deleteFrom("api_activity").where("token_id", "=", cur.id).execute();
      await forUser(trx, uid).deleteFrom("api_tokens").where("id", "=", cur.id).execute();
    });
    return c.json({ revoked: true });
  });

  app.get("/:id/usage", async (c) => {
    const uid = c.get("userId");
    const cur = await own(uid, c.req.param("id"));
    if (!cur) return c.json({ error: "That token doesn't exist." }, 404);
    return c.json({ days: await usage(ctx.db, uid, cur.id, await personZone(ctx, uid)) });
  });

  app.get("/:id/activity", async (c) => {
    const uid = c.get("userId");
    const cur = await own(uid, c.req.param("id"));
    if (!cur) return c.json({ error: "That token doesn't exist." }, 404);
    const filter = z.enum(["all", "errors", "refused"]).catch("all").parse(c.req.query("filter"));
    const offset = Math.max(0, Math.min(100_000, Number(c.req.query("offset")) || 0));
    return c.json(await recent(ctx.db, uid, cur.id, filter, 50, offset));
  });

  return app;
}
