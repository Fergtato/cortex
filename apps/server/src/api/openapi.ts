import { z } from "zod";
import type { ApiOperation } from "@cortex/core/server";
import { toolName, type Registry } from "./registry";

/** JSON Schema for an operation's input (zod 4), as an object schema. */
export function inputSchema(op: ApiOperation): { type: "object"; properties?: Record<string, any>; required?: string[]; [k: string]: unknown } {
  try {
    const s = z.toJSONSchema(op.input, { io: "input", unrepresentable: "any" }) as any;
    delete s.$schema;
    if (s.type !== "object") return { type: "object" };
    return s;
  } catch {
    return { type: "object" };
  }
}

export const pathParams = (op: ApiOperation) => [...op.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]);

/** OpenAPI 3.1 for every operation (tokens see only what they're allowed at run time). */
export function openapiDoc(registry: Registry, serverUrl: string): object {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of registry.all) {
    const schema = inputSchema(op);
    const props = schema.properties ?? {};
    const required = new Set(schema.required ?? []);
    const inPath = pathParams(op);
    const inQuery = op.method === "GET" || op.method === "DELETE";
    const parameters = Object.entries(props)
      .filter(([k]) => inPath.includes(k) || inQuery)
      .map(([k, v]) => ({ name: k, in: inPath.includes(k) ? "path" : "query", required: inPath.includes(k) || required.has(k), schema: v }));
    const bodyProps = Object.fromEntries(Object.entries(props).filter(([k]) => !inPath.includes(k)));
    const entry: Record<string, unknown> = {
      operationId: toolName(op),
      summary: op.title,
      description: op.description,
      tags: [op.app],
      "x-cortex-access": op.access,
      parameters,
      responses: {
        "200": { description: "OK" },
        "400": { description: "Invalid input" },
        "401": { description: "Missing, unknown, turned-off or expired token" },
        "403": { description: "The token's permissions don't cover this" },
        "404": { description: "Not found" },
        "429": { description: "Too many requests" },
      },
    };
    if (!inQuery && Object.keys(bodyProps).length) {
      entry.requestBody = {
        required: true,
        content: { "application/json": { schema: { type: "object", properties: bodyProps, required: [...required].filter((k) => k in bodyProps) } } },
      };
    }
    (paths[op.path] ??= {})[op.method.toLowerCase()] = entry;
  }
  return {
    openapi: "3.1.0",
    info: { title: "Cortex API", version: "1", description: "Personal access tokens: send `Authorization: Bearer cortex_…`. Each token only reaches the apps it was given." },
    servers: [{ url: `${serverUrl.replace(/\/$/, "")}/api/v1` }],
    components: { securitySchemes: { token: { type: "http", scheme: "bearer" } } },
    security: [{ token: [] }],
    paths,
  };
}
