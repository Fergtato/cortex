import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import type { Kysely } from "kysely";
import type { AppEnv, ServerContext } from "@cortex/core/server";
import { config } from "./config";

/*
 * Demo accounts (DEMO_EMAILS). An admin saves a snapshot of the demo
 * account's data once it looks right; every night at 04:00 (server time)
 * the account is put back to that snapshot, so whatever visitors changed or
 * left behind is gone. The snapshot is generic: every row with the demo
 * account's user_id, from every table that has that column. Auth tables
 * (Better Auth's camelCase userId) are never touched, so the account itself
 * and its sign-ins stay.
 */

interface Snapshot {
  version: 1;
  email: string;
  takenAt: string;
  tables: Record<string, Record<string, unknown>[]>;
}

const RESET_HOUR = 4;
const dir = () => join(config.dataDir, "demo");
const fileFor = (email: string) => join(dir(), `${encodeURIComponent(email)}.json`);
const lastReset = new Map<string, string>();
/** The day the scheduler last tried each account (separate from real resets). */
const triedOn = new Map<string, string>();

async function userTables(db: Kysely<any>): Promise<string[]> {
  const tables = await db.introspection.getTables();
  return tables.filter((t) => t.columns.some((c) => c.name === "user_id")).map((t) => t.name);
}

async function demoUser(db: Kysely<any>, email: string): Promise<string | null> {
  const row = (await db.selectFrom("user").select("id").where("email", "=", email).executeTakeFirst()) as { id: string } | undefined;
  return row?.id ?? null;
}

export async function takeSnapshot(db: Kysely<any>, email: string): Promise<Snapshot> {
  const uid = await demoUser(db, email);
  if (!uid) throw new Error(`No account for ${email}`);
  const tables: Snapshot["tables"] = {};
  for (const t of await userTables(db)) {
    if (t === "trash") continue;
    const rows = (await db.selectFrom(t).selectAll().where("user_id", "=", uid).execute()) as Record<string, unknown>[];
    if (rows.length) tables[t] = rows.map(({ user_id: _u, ...r }) => r);
  }
  const snap: Snapshot = { version: 1, email, takenAt: new Date().toISOString(), tables };
  await mkdir(dir(), { recursive: true });
  await writeFile(fileFor(email), JSON.stringify(snap), { mode: 0o600 });
  return snap;
}

async function readSnapshot(email: string): Promise<Snapshot | null> {
  try {
    const s = JSON.parse(await readFile(fileFor(email), "utf8")) as Snapshot;
    return s.version === 1 && s.tables ? s : null;
  } catch {
    return null;
  }
}

/** Puts a demo account back to its snapshot: wipes its rows everywhere, re-inserts the snapshot, removes files added since. */
export async function resetDemo(db: Kysely<any>, email: string): Promise<boolean> {
  const snap = await readSnapshot(email);
  const uid = await demoUser(db, email);
  if (!snap || !uid) return false;
  const tables = await userTables(db);
  await db.transaction().execute(async (trx) => {
    for (const t of tables) await trx.deleteFrom(t).where("user_id", "=", uid).execute();
    for (const [t, rows] of Object.entries(snap.tables)) {
      if (!tables.includes(t)) continue; // a table that no longer exists
      for (let i = 0; i < rows.length; i += 100) {
        await trx.insertInto(t).values(rows.slice(i, i + 100).map((r) => ({ ...r, user_id: uid }))).execute();
      }
    }
  });
  // Uploaded files that weren't in the snapshot.
  const keep = new Set((snap.tables.files ?? []).map((f) => String(f.id)));
  const folder = join(config.dataDir, "files", uid);
  if (existsSync(folder)) {
    for (const name of await readdir(folder)) if (!keep.has(name)) await rm(join(folder, name), { force: true });
  }
  lastReset.set(email, new Date().toISOString());
  console.log(`[demo] reset ${email}`);
  return true;
}

/** Every 10 minutes: once a day after RESET_HOUR, reset each demo account that has a snapshot. */
export function startDemoReset(ctx: ServerContext) {
  if (!config.demoEmails.size) return;
  const tick = async () => {
    const now = new Date();
    if (now.getHours() < RESET_HOUR) return;
    const day = now.toDateString();
    for (const email of config.demoEmails) {
      if (triedOn.get(email) === day) continue;
      triedOn.set(email, day); // one attempt a day, even if it fails
      await resetDemo(ctx.db, email).catch((e) => console.error(`[demo] reset ${email} failed:`, e));
    }
  };
  // Not straight away on boot: a restart in the afternoon shouldn't wipe what a visitor is doing.
  const today = new Date();
  if (today.getHours() >= RESET_HOUR) for (const email of config.demoEmails) triedOn.set(email, today.toDateString());
  setInterval(() => void tick(), 10 * 60_000).unref();
}

/** Settings → Users: demo accounts, their snapshot and reset. Admins only. */
export function demoRouter(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => (c.get("userRole") === "admin" ? next() : c.json({ error: "Admins only" }, 403)));

  app.get("/", async (c) => {
    const accounts = await Promise.all(
      [...config.demoEmails].map(async (email) => {
        const f = fileFor(email);
        const snapshotAt = existsSync(f) ? (await stat(f)).mtime.toISOString() : null;
        return { email, exists: !!(await demoUser(ctx.db, email)), snapshotAt, lastReset: lastReset.get(email) ?? null };
      }),
    );
    return c.json({ accounts, resetHour: RESET_HOUR });
  });

  const emailOf = async (c: any) => {
    const b = await c.req.json().catch(() => null);
    const email = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
    return config.demoEmails.has(email) ? email : null;
  };

  app.post("/snapshot", async (c) => {
    const email = await emailOf(c);
    if (!email) return c.json({ error: "Not a demo account" }, 400);
    try {
      const snap = await takeSnapshot(ctx.db, email);
      return c.json({ ok: true, takenAt: snap.takenAt, rows: Object.values(snap.tables).reduce((n, r) => n + r.length, 0) });
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : "Couldn't save the snapshot" }, 400);
    }
  });

  app.post("/reset", async (c) => {
    const email = await emailOf(c);
    if (!email) return c.json({ error: "Not a demo account" }, 400);
    const ok = await resetDemo(ctx.db, email);
    return ok ? c.json({ ok: true }) : c.json({ error: "Save a snapshot first" }, 400);
  });

  return app;
}
