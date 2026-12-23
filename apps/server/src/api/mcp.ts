import { Hono, type Context } from "hono";
import { zonedToday, type CortexServerModule, type ServerContext } from "@cortex/core/server";
import { config } from "../config";
import type { ApiEnv } from "./gate";
import { inputSchema } from "./openapi";
import { allowed, toolName, type Registry } from "./registry";
import { personZone, runOperation } from "./run";
import { recordClient } from "./tokens";

/*
 * MCP over streamable HTTP, stateless: each POST is one JSON-RPC message and
 * gets one JSON answer (no SSE stream, so GET is 405). Tools are the token's
 * allowed operations, run through the same path as REST. The token is
 * checked on every message, so a revoked token stops an open session.
 */

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SERVER_VERSION = "1.0.0";

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };

const ok = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

function ownOrigin(c: Context): string {
  return config.publicUrl ? new URL(config.publicUrl).origin : new URL(c.req.url).origin;
}

export function mcpRouter(ctx: ServerContext, registry: Registry, modules: CortexServerModule[]) {
  const app = new Hono<ApiEnv>();

  app.on(["GET", "DELETE"], "/", (c) => {
    c.header("allow", "POST");
    return c.json(fail(null, -32000, "Use POST"), 405);
  });

  app.post("/", async (c) => {
    const origin = c.req.header("origin");
    if (origin && origin !== ownOrigin(c)) return c.json(fail(null, -32000, "Origin not allowed"), 403);
    let msg: unknown;
    try {
      msg = JSON.parse(await c.req.text());
    } catch {
      return c.json(fail(null, -32700, "Parse error"), 400);
    }
    if (Array.isArray(msg)) return c.json(fail(null, -32600, "Batches aren't supported"), 400);
    if (!msg || typeof msg !== "object") return c.json(fail(null, -32600, "Invalid request"), 400);
    const m = msg as Rpc;
    if (typeof m.method !== "string") {
      // A response from the client (we never ask it anything): accept and ignore.
      return c.body(null, 202);
    }
    if (m.id === undefined || m.id === null) return c.body(null, 202); // notification
    const token = c.get("token");

    switch (m.method) {
      case "initialize": {
        const asked = typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "";
        const name = typeof m.params?.clientInfo?.name === "string" ? m.params.clientInfo.name.trim() : "";
        if (name) await recordClient(ctx.db, token.id, name).catch(() => {});
        const zone = await personZone(ctx, token.userId);
        const owner = (await ctx.db.selectFrom("user").select("name").where("id", "=", token.userId).executeTakeFirst()) as { name?: string } | undefined;
        return c.json(
          ok(m.id, {
            protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "cortex", title: "Cortex", version: SERVER_VERSION },
            instructions:
              `Cortex is ${owner?.name || "the owner"}'s personal apps (lists, calendar, notes, watchlist and more). ` +
              `Dates are local YYYY-MM-DD in ${zone}; today is ${zonedToday(zone)}. ` +
              "Search before creating something that may already exist. Deletes go to Trash and can be restored; replacing content keeps the earlier version in Trash. " +
              "Only the tools listed are allowed for this token.",
          }),
        );
      }
      case "ping":
        return c.json(ok(m.id, {}));
      case "tools/list": {
        const tools = registry.all
          .filter((op) => allowed(token, op))
          .map((op) => ({
            name: toolName(op),
            title: op.title,
            description: op.description,
            inputSchema: inputSchema(op),
            annotations: { title: op.title, readOnlyHint: op.access === "read", destructiveHint: op.access === "delete", idempotentHint: op.method === "GET" || op.method === "PUT", openWorldHint: false },
          }));
        return c.json(ok(m.id, { tools }));
      }
      case "tools/call": {
        const name = typeof m.params?.name === "string" ? m.params.name : "";
        const op = registry.byTool(name);
        if (!op) return c.json(ok(m.id, { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true }));
        const args = m.params?.arguments ?? {};
        if (typeof args !== "object" || Array.isArray(args)) return c.json(ok(m.id, { content: [{ type: "text", text: "Arguments must be an object" }], isError: true }));
        const r = await runOperation({ ctx, registry, modules, token, via: "mcp", ip: c.get("clientIp") }, op, args);
        const isError = r.status >= 400;
        const text = isError ? `${r.body?.error?.message ?? "Failed"}${r.body?.error?.issues ? `\n${JSON.stringify(r.body.error.issues)}` : ""}` : JSON.stringify(r.body);
        return c.json(ok(m.id, { content: [{ type: "text", text }], ...(isError ? {} : { structuredContent: r.body }), isError }));
      }
      default:
        return c.json(fail(m.id, -32601, `Method not found: ${m.method}`));
    }
  });
  return app;
}
