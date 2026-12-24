import type { ApiOperation, CortexServerModule } from "@cortex/core/server";
import type { TokenRow } from "./tokens";

/*
 * Every operation tokens can reach: each module's `api` plus core's. Built
 * once at boot; a duplicate id, a duplicate route or a bad tool name stops
 * the server, so a mistake can't quietly shadow another operation.
 */

export const toolName = (op: ApiOperation) => op.id.replace(/\./g, "_");

/** Apps that aren't permission keys of their own. */
const META_APPS = new Set(["search"]);

export interface Registry {
  all: ApiOperation[];
  byId(id: string): ApiOperation | undefined;
  byTool(name: string): ApiOperation | undefined;
  /** App ids that have operations (the permission grid's rows). */
  apps: string[];
  /** Modules' `apiNote`s by app id. */
  notes: Record<string, string>;
}

export function buildRegistry(modules: CortexServerModule[], core: ApiOperation[]): Registry {
  const all = [...core, ...modules.flatMap((m) => m.api ?? [])];
  const ids = new Map<string, ApiOperation>();
  const tools = new Map<string, ApiOperation>();
  const routes = new Set<string>();
  for (const op of all) {
    if (ids.has(op.id)) throw new Error(`[api] duplicate operation ${op.id}`);
    const name = toolName(op);
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(name)) throw new Error(`[api] bad tool name ${name}`);
    const route = `${op.method} ${op.path.replace(/\{[^}]+\}/g, "{}")}`;
    if (routes.has(route)) throw new Error(`[api] duplicate route ${route} (${op.id})`);
    ids.set(op.id, op);
    tools.set(name, op);
    routes.add(route);
  }
  return {
    all,
    byId: (id) => ids.get(id),
    byTool: (name) => tools.get(name),
    apps: [...new Set(all.map((o) => o.app))].filter((a) => !META_APPS.has(a)),
    notes: Object.fromEntries(modules.filter((m) => m.apiNote).map((m) => [m.id, m.apiNote!])),
  };
}

/** Whether a token's permissions cover an operation. */
export function allowed(token: TokenRow, op: ApiOperation): boolean {
  if (op.app === "search") return Object.keys(token.scopes).length > 0;
  const scope = token.scopes[op.app];
  if (op.access === "read") return scope === "read" || scope === "write";
  if (op.access === "write") return scope === "write";
  return scope === "write" && token.allowDelete;
}

/** App ids a token can read. */
export const readableApps = (token: TokenRow) => Object.entries(token.scopes).filter(([, a]) => a === "read" || a === "write").map(([k]) => k);
