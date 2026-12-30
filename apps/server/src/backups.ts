import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { Hono } from "hono";
import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import { z } from "zod";
import { newId, zonedToday, type AppEnv, type ServerContext } from "@cortex/core/server";
import { personZone } from "./api/run";
import { config } from "./config";

/*
 * Saved backups (Settings → Backup): copies of one person's rows, made on a
 * schedule or by hand, kept in DATA_DIR/backups/<user>/<id>. Generic, like
 * the demo reset: every table with a `user_id`, except EXCLUDED. A restore
 * first saves how things are now.
 *
 * A file is a signature line, then gzipped JSON. Rows skip the modules' own
 * checks when they go back in, so only a file this server made for this
 * person is accepted. Moving to another server uses the page's own export.
 */

export const backupsMigration: Migration = {
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("backups")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("size", "bigint", (c) => c.notNull())
      .addColumn("items", "integer", (c) => c.notNull())
      .addColumn("created_at", "text", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("backups_user_idx").on("backups").columns(["user_id", "created_at"]).execute();
    await db.schema
      .createTable("backup_schedules")
      .addColumn("user_id", "text", (c) => c.primaryKey())
      .addColumn("every", "text", (c) => c.notNull())
      .addColumn("keep", "integer", (c) => c.notNull())
      .addColumn("last_day", "text")
      .addColumn("last_error", "text")
      .execute();
  },
};

/** Never copied, and never touched by a restore: secrets, what's happening right now, and the backups themselves. */
export const EXCLUDED = new Set([
  "ai_connections", "connections", "connection_secrets", "music_lidarr", "watchlist_connections", "bookmarks_pinterest", "api_tokens", "api_activity",
  "files", "trash", "automation_fired", "flows_runs", "flows_pending", "flows_notifications", "bookmarks_downloads",
  "backups", "backup_schedules",
]);

type Kind = "auto" | "manual" | "before" | "uploaded";
type Row = Record<string, unknown>;
interface Snapshot {
  version: 1;
  takenAt: string;
  /** Every table that was looked at, empty ones too: a restore leaves newer tables alone. */
  tables: Record<string, Row[]>;
}
interface BackupRow {
  id: string;
  user_id: string;
  kind: Kind;
  size: number | string;
  items: number;
  created_at: string;
}

const MAGIC = "cortex-saved-backup 1 ";
const HEAD = MAGIC.length + 64 + 1;
const MAX_UNPACKED = 400 * 1024 * 1024;
/** Copies kept that no schedule clears away. */
const LIMITS = { manual: 20, uploaded: 5, before: 3 };
const DAYS = { daily: 1, weekly: 7, monthly: 30 } as const;
const zip = promisify(gzip);
const unzip = promisify(gunzip);
const now = () => new Date().toISOString();
const fileOf = (uid: string, id: string) => join(config.dataDir, "backups", uid, id);
const sign = (uid: string, body: Uint8Array) => createHmac("sha256", config.secret).update(`cortex-backup\0${uid}\0`).update(body).digest("hex");

export class BackupError extends Error {}

async function tablesOf(db: Kysely<any>) {
  return (await db.introspection.getTables()).filter((t) => !EXCLUDED.has(t.name) && t.columns.some((c) => c.name === "user_id"));
}

export function backupStore(ctx: ServerContext) {
  const db = ctx.db as Kysely<any>;
  const drop = async (uid: string, ids: string[]) => {
    if (!ids.length) return;
    await db.deleteFrom("backups").where("user_id", "=", uid).where("id", "in", ids).execute();
    await Promise.all(ids.map((id) => rm(fileOf(uid, id), { force: true })));
  };
  const list = async (uid: string) => (await db.selectFrom("backups").selectAll().where("user_id", "=", uid).orderBy("created_at", "desc").execute()) as BackupRow[];
  const prune = async (uid: string, kind: Kind, keep: number) => drop(uid, (await list(uid)).filter((b) => b.kind === kind).slice(keep).map((b) => b.id));

  const store = async (uid: string, kind: Kind, file: Uint8Array, items: number, createdAt = now()) => {
    const row: BackupRow = { id: newId(), user_id: uid, kind, size: file.byteLength, items, created_at: createdAt };
    await mkdir(join(config.dataDir, "backups", uid), { recursive: true, mode: 0o700 });
    await writeFile(fileOf(uid, row.id), file, { mode: 0o600 });
    await db.insertInto("backups").values(row).execute();
    return row;
  };

  const take = async (uid: string, kind: Kind) => {
    const snap: Snapshot = { version: 1, takenAt: now(), tables: {} };
    const tables = await tablesOf(db);
    // One transaction, so a list and its items are from the same moment.
    await db.transaction().setIsolationLevel(ctx.dialect === "postgres" ? "repeatable read" : "serializable").execute(async (trx) => {
      for (const t of tables) snap.tables[t.name] = ((await trx.selectFrom(t.name).selectAll().where("user_id", "=", uid).execute()) as Row[]).map(({ user_id: _u, ...r }) => r);
    });
    const body = await zip(JSON.stringify(snap));
    return store(uid, kind, Buffer.concat([Buffer.from(`${MAGIC}${sign(uid, body)}\n`), body]), Object.values(snap.tables).reduce((n, r) => n + r.length, 0), snap.takenAt);
  };

  /** Checks a file is ours and this person's before unpacking it. */
  const open = async (uid: string, file: Buffer): Promise<Snapshot> => {
    const head = file.subarray(0, HEAD).toString("latin1");
    const body = file.subarray(HEAD);
    if (!head.startsWith(MAGIC) || head.at(-1) !== "\n") throw new BackupError("That isn't a saved backup from Cortex.");
    const given = Buffer.from(head.slice(MAGIC.length, -1));
    if (!timingSafeEqual(given, Buffer.from(sign(uid, body)))) throw new BackupError("That backup was changed, or came from another server or account. To move between servers, use Download everything.");
    return JSON.parse((await unzip(body, { maxOutputLength: MAX_UNPACKED })).toString("utf8")) as Snapshot;
  };

  const read = async (uid: string, id: string) => {
    const row = (await db.selectFrom("backups").selectAll().where("user_id", "=", uid).where("id", "=", id).executeTakeFirst()) as BackupRow | undefined;
    if (!row) return null;
    const file = await readFile(fileOf(uid, row.id)).catch(() => null);
    return file ? { row, file } : null;
  };

  const restore = async (uid: string, file: Buffer) => {
    const snap = await open(uid, file);
    const tables = (await tablesOf(db)).filter((t) => t.name in snap.tables);
    await take(uid, "before");
    await prune(uid, "before", LIMITS.before);
    await db.transaction().execute(async (trx) => {
      for (const t of tables) {
        // What was hidden from AI since then stays hidden.
        const keep = t.name === "private_items";
        if (!keep) await trx.deleteFrom(t.name).where("user_id", "=", uid).execute();
        const columns = new Set(t.columns.map((c) => c.name));
        const rows = snap.tables[t.name].map((r) => ({ ...Object.fromEntries(Object.entries(r).filter(([k]) => columns.has(k))), user_id: uid }));
        for (let i = 0; i < rows.length; i += 50) {
          const insert = trx.insertInto(t.name).values(rows.slice(i, i + 50));
          await (keep ? insert.onConflict((oc) => oc.doNothing()) : insert).execute();
        }
      }
    });
    return snap.takenAt;
  };

  return { list, drop, prune, store, take, open, read, restore };
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Makes the scheduled backups that are due (one a day at most, by the person's own calendar). */
export async function runSchedules(ctx: ServerContext) {
  const s = backupStore(ctx);
  const rows = (await ctx.db.selectFrom("backup_schedules").selectAll().where("every", "!=", "off").execute()) as { user_id: string; every: keyof typeof DAYS; keep: number; last_day: string | null }[];
  for (const r of rows) {
    const today = zonedToday(await personZone(ctx, r.user_id));
    if (r.last_day && daysBetween(r.last_day, today) < DAYS[r.every]) continue;
    let error: string | null = null;
    try {
      await s.take(r.user_id, "auto");
      await s.prune(r.user_id, "auto", r.keep);
    } catch (e) {
      console.error("[backups] scheduled backup failed:", e);
      error = "The last scheduled backup failed. It tries again tomorrow.";
    }
    await ctx.db.updateTable("backup_schedules").set({ last_day: today, last_error: error }).where("user_id", "=", r.user_id).execute();
  }
}

export function startBackups(ctx: ServerContext) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    await runSchedules(ctx).catch((e) => console.error("[backups]", e));
    busy = false;
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 15 * 60_000).unref();
}

export function backupsRouter(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const s = backupStore(ctx);
  const out = (b: BackupRow) => ({ id: b.id, kind: b.kind, size: Number(b.size), items: b.items, createdAt: b.created_at });
  // One at a time each: two restores at once would mix.
  const working = new Set<string>();
  const alone = async (uid: string, fn: () => Promise<Response>, c: any): Promise<Response> => {
    if (working.has(uid)) return c.json({ error: "A backup is already running. Try again in a moment." }, 409);
    working.add(uid);
    try {
      return await fn();
    } catch (e) {
      if (e instanceof BackupError) return c.json({ error: e.message }, 400);
      throw e;
    } finally {
      working.delete(uid);
    }
  };

  // A shared login could fill the disk, or read what the last visitor saved.
  app.use("*", async (c, next) => (c.get("isDemo") ? c.json({ error: "Not on the demo account" }, 403) : next()));

  const state = async (uid: string) => {
    const r = (await ctx.db.selectFrom("backup_schedules").selectAll().where("user_id", "=", uid).executeTakeFirst()) as { every: string; keep: number; last_error: string | null } | undefined;
    return { schedule: { every: r?.every ?? "off", keep: r?.keep ?? 7, lastError: r?.last_error ?? null }, items: (await s.list(uid)).map(out) };
  };
  app.get("/", async (c) => c.json(await state(c.get("userId"))));

  app.put("/schedule", async (c) => {
    const r = z.object({ every: z.enum(["off", "daily", "weekly", "monthly"]), keep: z.number().int().min(1).max(60) }).safeParse(await c.req.json().catch(() => null));
    if (!r.success) return c.json({ error: "Expected { every, keep }" }, 400);
    const uid = c.get("userId");
    await ctx.db.insertInto("backup_schedules").values({ user_id: uid, ...r.data, last_day: null, last_error: null }).onConflict((oc) => oc.column("user_id").doUpdateSet(r.data)).execute();
    if (r.data.every !== "off") await s.prune(uid, "auto", r.data.keep);
    return c.json(await state(uid));
  });

  app.post("/", (c) => {
    const uid = c.get("userId");
    return alone(uid, async () => {
      if ((await s.list(uid)).filter((b) => b.kind === "manual").length >= LIMITS.manual) throw new BackupError(`You have ${LIMITS.manual} backups made by hand. Delete one first.`);
      return c.json(out(await s.take(uid, "manual")), 201);
    }, c);
  });

  app.post("/upload", (c) => {
    const uid = c.get("userId");
    return alone(uid, async () => {
      const file = Buffer.from(await c.req.arrayBuffer());
      const snap = await s.open(uid, file);
      const row = await s.store(uid, "uploaded", file, Object.values(snap.tables).reduce((n, r) => n + r.length, 0), snap.takenAt);
      const extra = (await s.list(uid)).filter((b) => b.kind === "uploaded" && b.id !== row.id).slice(LIMITS.uploaded - 1);
      await s.drop(uid, extra.map((b) => b.id));
      return c.json(out(row), 201);
    }, c);
  });

  app.get("/:id/file", async (c) => {
    const b = await s.read(c.get("userId"), c.req.param("id"));
    if (!b) return c.json({ error: "That backup isn't there any more." }, 404);
    const name = `cortex-${b.row.created_at.slice(0, 16).replace(/[T:]/g, "-")}.cortexbackup`;
    return c.body(new Uint8Array(b.file), 200, { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" });
  });

  app.post("/:id/restore", (c) => {
    const uid = c.get("userId");
    return alone(uid, async () => {
      const b = await s.read(uid, c.req.param("id") ?? "");
      if (!b) return c.json({ error: "That backup isn't there any more." }, 404);
      return c.json({ takenAt: await s.restore(uid, b.file) });
    }, c);
  });

  app.delete("/:id", async (c) => {
    await s.drop(c.get("userId"), [c.req.param("id")]);
    return c.body(null, 204);
  });
  return app;
}
