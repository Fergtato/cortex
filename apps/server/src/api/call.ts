import { AsyncLocalStorage } from "node:async_hooks";
import { Hono } from "hono";
import { ApiError, type ApiCall, type AppEnv, type CortexServerModule, type ServerContext } from "@cortex/core/server";

/*
 * `call.module()`: an operation calls its own module's routes in-process, as
 * the token's owner with role "user" (admin-only routes refuse) and never as
 * a demo account. The module's router is wrapped once; the caller travels in
 * AsyncLocalStorage, so concurrent requests can't see each other's id.
 */

const caller = new AsyncLocalStorage<string>();
const wrappers = new Map<string, Hono<AppEnv>>();

function wrapperFor(ctx: ServerContext, mod: CortexServerModule): Hono<AppEnv> {
  let w = wrappers.get(mod.id);
  if (w) return w;
  w = new Hono<AppEnv>();
  w.use("*", async (c, next) => {
    const uid = caller.getStore();
    if (!uid) return c.json({ error: "No caller" }, 500);
    c.set("userId", uid);
    c.set("userRole", "user");
    c.set("isDemo", false);
    await next();
  });
  if (mod.routes) w.route("/", mod.routes(ctx));
  w.onError((err) => {
    throw err;
  });
  wrappers.set(mod.id, w);
  return w;
}

function errorFor(status: number, body: any): ApiError {
  const msg = (typeof body?.error === "string" ? body.error : body?.error?.message) || (typeof body?.message === "string" ? body.message : "") || "";
  if (status === 400 || status === 422) return new ApiError("invalid", msg || "That input isn't valid");
  if (status === 403) return new ApiError("forbidden", msg || "Not allowed");
  if (status === 404) return new ApiError("not_found", msg || "Not found");
  if (status === 409) return new ApiError("invalid", msg || "That changed in the meantime; try again", 409);
  return new ApiError("error", msg || "Something went wrong");
}

/**
 * Module paths are built by operations from their input. Refuse anything that
 * would leave the route the operation meant: dot segments (raw or encoded),
 * encoded slashes, backslashes and fragments. Query strings stay allowed.
 */
export function safeModulePath(path: string): boolean {
  if (!path.startsWith("/") || path.includes("#") || path.includes("\\")) return false;
  const q = path.indexOf("?");
  const pathname = q === -1 ? path : path.slice(0, q);
  for (const seg of pathname.split("/")) {
    let d: string;
    try {
      d = decodeURIComponent(seg);
    } catch {
      return false;
    }
    if (d === "." || d === ".." || d.includes("/") || d.includes("\\") || d.includes("?") || d.includes("#")) return false;
  }
  return true;
}

export function makeCall(ctx: ServerContext, mod: CortexServerModule | undefined, userId: string, zone: string, today: string, allowedApps: string[], hidden: ReadonlySet<string>): ApiCall {
  return {
    ctx,
    userId,
    zone,
    today,
    allowedApps,
    hidden,
    async module<T>(method: string, path: string, body?: unknown): Promise<T> {
      if (!mod?.routes) throw new ApiError("error", "This app has no routes");
      if (!safeModulePath(path)) throw new ApiError("invalid", "That id isn't valid");
      const w = wrapperFor(ctx, mod);
      const res = await caller.run(userId, () =>
        w.request(path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }),
      );
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      if (!res.ok) throw errorFor(res.status, json);
      return json as T;
    },
  };
}
