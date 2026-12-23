import { createHash, randomBytes } from "node:crypto";
import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/*
 * API access tokens: `cortex_` + 32 random bytes (base64url). Only the sha256
 * of the whole token is stored (a fast hash is right for random secrets), plus
 * four characters to tell tokens apart in Settings → API.
 */

export const TOKEN_PREFIX = "cortex_";

export function newSecret(): { token: string; hash: string; hint: string } {
  const token = TOKEN_PREFIX + randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token), hint: token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + 4) };
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type Scopes = Record<string, "read" | "write">;

export interface TokenRow {
  id: string;
  userId: string;
  name: string;
  hint: string;
  scopes: Scopes;
  allowDelete: boolean;
  ratePerMin: number;
  expiresAt: string | null;
  disabled: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  requestCount: number;
  clientName: string | null;
  lastIp: string | null;
}

function parseScopes(text: string): Scopes {
  try {
    const v = JSON.parse(text);
    const out: Scopes = {};
    if (v && typeof v === "object") for (const [k, a] of Object.entries(v)) if (a === "read" || a === "write") out[k] = a;
    return out;
  } catch {
    return {};
  }
}

export function toTokenRow(r: any): TokenRow {
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    hint: r.hint,
    scopes: parseScopes(r.scopes),
    allowDelete: !!Number(r.allow_delete),
    ratePerMin: Number(r.rate_per_min),
    expiresAt: r.expires_at ?? null,
    disabled: !!Number(r.disabled),
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at ?? null,
    requestCount: Number(r.request_count ?? 0),
    clientName: r.client_name ?? null,
    lastIp: r.last_ip ?? null,
  };
}

export async function findByToken(db: Kysely<any>, token: string): Promise<TokenRow | null> {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 100) return null;
  const r = await db.selectFrom("api_tokens").selectAll().where("hash", "=", hashToken(token)).executeTakeFirst();
  return r ? toTokenRow(r) : null;
}

/** The name an MCP client reports when it connects ("seen as Muse"). */
export async function recordClient(db: Kysely<any>, tokenId: string, name: string): Promise<void> {
  await db.updateTable("api_tokens").set({ client_name: name.slice(0, 80) }).where("id", "=", tokenId).execute();
}

/** Counts a request; the last-used time and address are written at most once a minute. */
export async function touch(db: Kysely<any>, row: TokenRow, ip: string): Promise<void> {
  const now = new Date();
  const set: Record<string, unknown> = {};
  const stale = !row.lastUsedAt || now.getTime() - Date.parse(row.lastUsedAt) > 60_000 || row.lastIp !== ip;
  if (stale) {
    set.last_used_at = now.toISOString();
    set.last_ip = ip.slice(0, 64);
  }
  await db
    .updateTable("api_tokens")
    .set((eb: any) => ({ ...set, request_count: eb("request_count", "+", 1) }))
    .where("id", "=", row.id)
    .execute();
}

export const apiMigration: Migration = {
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("api_tokens")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("name", "text", (c) => c.notNull())
      .addColumn("hash", "text", (c) => c.notNull().unique())
      .addColumn("hint", "text", (c) => c.notNull())
      .addColumn("scopes", "text", (c) => c.notNull())
      .addColumn("allow_delete", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("rate_per_min", "integer", (c) => c.notNull().defaultTo(60))
      .addColumn("expires_at", "text")
      .addColumn("disabled", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("created_at", "text", (c) => c.notNull())
      .addColumn("last_used_at", "text")
      .addColumn("request_count", "bigint", (c) => c.notNull().defaultTo(0))
      .addColumn("client_name", "text")
      .addColumn("last_ip", "text")
      .execute();
    await db.schema.createIndex("api_tokens_user_idx").on("api_tokens").column("user_id").execute();
    await db.schema
      .createTable("api_activity")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("token_id", "text", (c) => c.notNull())
      .addColumn("at", "text", (c) => c.notNull())
      .addColumn("via", "text", (c) => c.notNull())
      .addColumn("op", "text", (c) => c.notNull())
      .addColumn("summary", "text", (c) => c.notNull())
      .addColumn("status", "integer", (c) => c.notNull())
      .addColumn("code", "text")
      .addColumn("ip", "text", (c) => c.notNull())
      .addColumn("ms", "integer", (c) => c.notNull())
      .execute();
    await db.schema.createIndex("api_activity_token_at_idx").on("api_activity").columns(["token_id", "at"]).execute();
  },
};
