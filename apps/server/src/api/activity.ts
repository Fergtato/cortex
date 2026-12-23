import type { Kysely } from "kysely";
import { forUser, newId } from "@cortex/core/server";

/*
 * One row per authenticated API request: what ran, a one-line summary, the
 * result and timing. Never request bodies or results. Kept 30 days, and at
 * most 20,000 rows per token.
 */

export interface ActivityEntry {
  userId: string;
  tokenId: string;
  via: "rest" | "mcp";
  op: string;
  summary: string;
  status: number;
  code: string | null;
  ip: string;
  ms: number;
}

const KEEP_DAYS = 30;
const MAX_PER_TOKEN = 20_000;

export async function logActivity(db: Kysely<any>, e: ActivityEntry): Promise<void> {
  try {
    await db
      .insertInto("api_activity")
      .values({ id: newId(), user_id: e.userId, token_id: e.tokenId, at: new Date().toISOString(), via: e.via, op: e.op.slice(0, 80), summary: e.summary.slice(0, 300), status: e.status, code: e.code, ip: e.ip.slice(0, 64), ms: Math.round(e.ms) })
      .execute();
  } catch (err) {
    console.error("[api] couldn't log activity:", err);
  }
}

const lastRateLog = new Map<string, number>();
/** Rate-limit refusals: logged at most once a minute per token. */
export async function logRateLimited(db: Kysely<any>, e: Omit<ActivityEntry, "status" | "code" | "ms" | "summary">): Promise<void> {
  const now = Date.now();
  if (now - (lastRateLog.get(e.tokenId) ?? 0) < 60_000) return;
  lastRateLog.set(e.tokenId, now);
  await logActivity(db, { ...e, summary: "Too many requests", status: 429, code: "rate_limited", ms: 0 });
}

/** YYYY-MM-DD of an ISO time in a zone. */
const dayIn = (iso: string, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** Requests per day for the last `days` days in the person's zone (oldest first, zero days included). */
export async function usage(db: Kysely<any>, userId: string, tokenId: string, zone: string, days = 30): Promise<{ day: string; count: number }[]> {
  const since = new Date(Date.now() - (days + 1) * 86_400_000).toISOString();
  const rows = (await forUser(db, userId).selectFrom("api_activity").select("at").where("token_id", "=", tokenId).where("at", ">=", since).execute()) as { at: string }[];
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(dayIn(r.at, zone), (counts.get(dayIn(r.at, zone)) ?? 0) + 1);
  const out: { day: string; count: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = dayIn(new Date(Date.now() - i * 86_400_000).toISOString(), zone);
    if (!out.some((o) => o.day === day)) out.push({ day, count: counts.get(day) ?? 0 });
  }
  return out;
}

/** Requests today (in the zone) per token, for the token list. */
export async function todayCounts(db: Kysely<any>, userId: string, zone: string): Promise<Map<string, number>> {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const today = dayIn(new Date().toISOString(), zone);
  const rows = (await forUser(db, userId).selectFrom("api_activity").select(["token_id", "at"]).where("at", ">=", since).execute()) as { token_id: string; at: string }[];
  const out = new Map<string, number>();
  for (const r of rows) if (dayIn(r.at, zone) === today) out.set(r.token_id, (out.get(r.token_id) ?? 0) + 1);
  return out;
}

export async function recent(db: Kysely<any>, userId: string, tokenId: string, filter: "all" | "errors" | "refused", limit: number, offset: number) {
  let q = forUser(db, userId).selectFrom("api_activity").select(["id", "at", "via", "op", "summary", "status", "code", "ip", "ms"]).where("token_id", "=", tokenId);
  if (filter === "errors") q = q.where("status", ">=", 400);
  if (filter === "refused") q = q.where("code", "in", ["forbidden", "rate_limited", "unauthorized"]);
  const rows = (await q.orderBy("at", "desc").limit(limit + 1).offset(offset).execute()) as any[];
  return { items: rows.slice(0, limit).map((r) => ({ ...r, status: Number(r.status), ms: Number(r.ms) })), nextOffset: rows.length > limit ? offset + limit : null };
}

export async function pruneActivity(db: Kysely<any>): Promise<void> {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  await db.deleteFrom("api_activity").where("at", "<", cutoff).execute();
  const counts = (await db.selectFrom("api_activity").select((eb) => ["token_id", eb.fn.countAll().as("n")]).groupBy("token_id").execute()) as { token_id: string; n: number | string }[];
  const heavy = counts.filter((r) => Number(r.n) > MAX_PER_TOKEN);
  for (const { token_id } of heavy) {
    const edge = (await db.selectFrom("api_activity").select("at").where("token_id", "=", token_id).orderBy("at", "desc").offset(MAX_PER_TOKEN).limit(1).executeTakeFirst()) as { at: string } | undefined;
    if (edge) await db.deleteFrom("api_activity").where("token_id", "=", token_id).where("at", "<=", edge.at).execute();
  }
}
