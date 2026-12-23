import { Hono, type Context } from "hono";
import type { ApiOperation, CortexServerModule, ServerContext } from "@cortex/core/server";
import type { ApiEnv } from "./gate";
import { openapiDoc, pathParams } from "./openapi";
import { allowed, type Registry } from "./registry";
import { runOperation } from "./run";

/** Static segments first, so `/lists/items` wins over `/lists/{id}`. */
const specificity = (op: ApiOperation) => {
  const parts = op.path.split("/").filter(Boolean);
  return [parts.filter((p) => p.startsWith("{")).length, -parts.length] as const;
};

async function inputOf(c: Context, op: ApiOperation): Promise<{ ok: true; input: Record<string, unknown> } | { ok: false }> {
  const params: Record<string, unknown> = {};
  for (const k of pathParams(op)) params[k] = c.req.param(k);
  if (op.method === "GET" || op.method === "DELETE") {
    const out: Record<string, unknown> = {};
    for (const [k, vs] of Object.entries(c.req.queries())) out[k] = vs.length > 1 ? vs : vs[0];
    return { ok: true, input: { ...out, ...params } };
  }
  const text = await c.req.text();
  if (!text.trim()) return { ok: true, input: params };
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false };
    return { ok: true, input: { ...body, ...params } };
  } catch {
    return { ok: false };
  }
}

/** `GET /api/v1/`: the operations this token can use. */
export const indexHandler = (registry: Registry) => (c: Context<ApiEnv>) =>
  c.json({
    operations: registry.all.filter((op) => allowed(c.get("token"), op)).map((op) => ({ id: op.id, title: op.title, method: op.method, path: op.path, access: op.access })),
  });

export function restRouter(ctx: ServerContext, registry: Registry, modules: CortexServerModule[], serverUrl: () => string) {
  const app = new Hono<ApiEnv>();
  const index = indexHandler(registry);
  app.get("/", index);
  app.get("", index);
  app.get("/openapi.json", (c) => c.json(openapiDoc(registry, serverUrl())));
  const ordered = [...registry.all].sort((a, b) => {
    const [pa, la] = specificity(a);
    const [pb, lb] = specificity(b);
    return pa - pb || la - lb;
  });
  for (const op of ordered) {
    const path = op.path.replace(/\{([^}]+)\}/g, ":$1");
    app.on(op.method, path, async (c) => {
      const input = await inputOf(c, op);
      if (!input.ok) return c.json({ error: { code: "invalid", message: "Send a JSON object" } }, 400);
      const r = await runOperation({ ctx, registry, modules, token: c.get("token"), via: "rest", ip: c.get("clientIp") }, op, input.input);
      return c.json(r.body, r.status as any);
    });
  }
  app.all("*", (c) => c.json({ error: { code: "not_found", message: "No such operation" } }, 404));
  return app;
}
