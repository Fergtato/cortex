import { z } from "zod";
import { ApiError, trash, zonedToday, type ApiOperation, type CortexServerModule, type ServerContext } from "@cortex/core/server";
import { logActivity } from "./activity";
import { makeCall } from "./call";
import { allowed, readableApps, type Registry } from "./registry";
import { hiddenIds, names, scrub } from "../private";
import type { TokenRow } from "./tokens";

/*
 * Runs one operation for a token: permission, input check, the earlier
 * version kept in Trash before an overwrite, the handler, and the activity
 * log. REST and MCP both come through here.
 */

export interface RunEnv {
  ctx: ServerContext;
  registry: Registry;
  modules: CortexServerModule[];
  token: TokenRow;
  via: "rest" | "mcp";
  ip: string;
}

export interface RunResult {
  status: number;
  body: any;
}

const SERVER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The person's time zone (Settings → API), else the server's. */
export async function personZone(ctx: ServerContext, userId: string): Promise<string> {
  try {
    const row = (await ctx.db.selectFrom("user_settings").select("data").where("user_id", "=", userId).executeTakeFirst()) as { data: string } | undefined;
    const zone = row ? JSON.parse(row.data)?.timeZone : undefined;
    if (typeof zone === "string" && zone) {
      zonedToday(zone); // throws on an unknown zone
      return zone;
    }
  } catch {}
  return SERVER_ZONE;
}

const APP_NAMES: Record<string, string> = {};
export const appLabel = (id: string) => APP_NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

function errorBody(e: ApiError) {
  return { error: { code: e.code, message: e.message, ...(e.issues ? { issues: e.issues } : {}) } };
}

export async function runOperation(env: RunEnv, op: ApiOperation, raw: unknown): Promise<RunResult> {
  const started = performance.now();
  const { ctx, token } = env;
  let status = 200;
  let body: any;
  let code: string | null = null;
  let summary = op.title;
  try {
    if (!allowed(token, op)) {
      const what = op.access === "delete" ? "delete" : op.access === "write" ? "make changes" : "read";
      throw new ApiError("forbidden", `This token can't ${what} in ${appLabel(op.app)}`);
    }
    const parsed = op.input.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new ApiError(
        "invalid",
        "That input isn't valid",
        400,
        parsed.error.issues.map((i: z.core.$ZodIssue) => ({ path: i.path as (string | number)[], message: i.message })),
      );
    }
    const hidden = await hiddenIds(ctx, env.modules, token.userId);
    if (hidden.size && names(parsed.data, hidden)) throw new ApiError("not_found", "That doesn't exist");
    const zone = await personZone(ctx, token.userId);
    const mod = env.modules.find((m) => m.id === op.app);
    const call = makeCall(ctx, mod, token.userId, zone, zonedToday(zone), readableApps(token), hidden);
    if (op.versions) {
      const v = await op.versions(parsed.data, call);
      if (v && Object.values(v.rows).some((r) => r.length)) trash({ module: op.app, kind: "version", title: `Earlier version of ${v.title}`, rows: v.rows });
    }
    body = await op.run(parsed.data, call);
    if (body === undefined) body = { ok: true };
    if (hidden.size) body = scrub(body, hidden);
    if (body === undefined) throw new ApiError("not_found", "That doesn't exist");
    try {
      summary = op.summary ? op.summary(parsed.data, body) : op.title;
    } catch {}
  } catch (e) {
    if (e instanceof ApiError) {
      status = e.status;
      code = e.code;
      body = errorBody(e);
      summary = `${op.title}: ${e.message}`;
    } else {
      console.error(`[api] ${op.id} failed:`, e);
      status = 500;
      code = "error";
      body = { error: { code: "error", message: "Something went wrong" } };
      summary = `${op.title}: failed`;
    }
  }
  await logActivity(ctx.db, { userId: token.userId, tokenId: token.id, via: env.via, op: op.id, summary, status, code, ip: env.ip, ms: performance.now() - started });
  return { status, body };
}
