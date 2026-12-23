import type { Context, MiddlewareHandler } from "hono";
import type { ServerContext } from "@cortex/core/server";
import { config } from "../config";
import { isDemoEmail, policyScope } from "../security";
import { slidingLimiter } from "./limits";
import { findByToken, touch, type TokenRow } from "./tokens";

/*
 * The door for /api/v1 and /api/mcp: a bearer token, never a session cookie.
 * Every request re-reads the token and its owner, so turning a token off,
 * revoking it, or banning its owner takes effect on the next call. Requests
 * run with private networks denied, whoever the owner is.
 */

export type ApiEnv = {
  Variables: { token: TokenRow; userId: string; userRole: string; isDemo: boolean; clientIp: string };
};

const badTokens = slidingLimiter(20, 60_000);
const perToken = slidingLimiter(60, 60_000);

export function clientIp(c: Context): string {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return ((config.trustedIpHeader && c.req.header(config.trustedIpHeader)) || incoming?.socket?.remoteAddress || "unknown").slice(0, 64);
}

const refuse = (c: Context, status: 401 | 403 | 429, code: string, message: string) => c.json({ error: { code, message } }, status);

/** When CORTEX_URL is https, tokens only travel to that host over https. */
export function httpsRequired(c: Context): boolean {
  const pub = config.publicUrl ? new URL(config.publicUrl) : null;
  if (!pub || pub.protocol !== "https:") return false;
  const host = (c.req.header("host") ?? "").toLowerCase();
  const proto = (c.req.header("x-forwarded-proto") ?? "").toLowerCase();
  return host !== pub.host.toLowerCase() || proto !== "https";
}

export function tokenGate(ctx: ServerContext): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    if (httpsRequired(c)) return refuse(c, 403, "forbidden", "Use https");
    const ip = clientIp(c);
    const header = c.req.header("authorization") ?? "";
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    const row = m ? await findByToken(ctx.db, m[1]) : null;
    if (!row) {
      const lim = badTokens.hit(ip);
      if (!lim.ok) {
        c.header("retry-after", String(lim.retryAfter));
        return refuse(c, 429, "rate_limited", "Too many requests");
      }
      return refuse(c, 401, "unauthorized", "Missing or unknown token");
    }
    if (row.disabled) return refuse(c, 401, "unauthorized", "This token is turned off");
    if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return refuse(c, 401, "unauthorized", "This token has expired");
    const owner = (await ctx.db.selectFrom("user").select(["id", "email", "banned"]).where("id", "=", row.userId).executeTakeFirst()) as
      | { id: string; email: string; banned?: number | boolean | null }
      | undefined;
    if (!owner || owner.banned || isDemoEmail(owner.email)) return refuse(c, 401, "unauthorized", "Missing or unknown token");
    const lim = perToken.hit(row.id, row.ratePerMin);
    c.set("token", row);
    c.set("userId", row.userId);
    c.set("userRole", "user");
    c.set("isDemo", false);
    c.set("clientIp", ip);
    if (!lim.ok) {
      c.header("retry-after", String(lim.retryAfter));
      // Logged by the activity layer (at most once a minute per token).
      (c as any).set("rateLimited", true);
      await rateLimitedHook?.(c, row, ip);
      return refuse(c, 429, "rate_limited", "Too many requests");
    }
    await touch(ctx.db, row, ip);
    await policyScope.run({ uid: row.userId, denyPrivate: true, demo: false }, next);
  };
}

/** Set by the activity log (Task 3) so refusals for the rate limit are recorded. */
let rateLimitedHook: ((c: Context, row: TokenRow, ip: string) => Promise<void>) | undefined;
export function onRateLimited(fn: typeof rateLimitedHook) {
  rateLimitedHook = fn;
}
