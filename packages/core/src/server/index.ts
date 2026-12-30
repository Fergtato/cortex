import type { Hono } from "hono";
import { sql, type Kysely } from "kysely";
import type { Migration } from "kysely/migration";

export * from "../shared";
export * from "./api";
export * from "./markdown";
import type { ApiOperation } from "./api";
import type { AgendaItem, AgendaRange, SearchHit } from "../shared";
import type { AutomationActionDef, AutomationCatalog, EventBus, TriggerDef } from "./automation";

/** Hono env for module routers: auth middleware has already set `userId`. */
export type AppEnv = {
  Variables: {
    userId: string;
    userRole: string;
    /** A shared demo account (DEMO_EMAILS): keep it away from anything shared or costly. */
    isDemo: boolean;
  };
};

export interface ServerContext {
  db: Kysely<any>;
  dialect: "sqlite" | "postgres";
  /** Persistent data directory (the Docker volume). */
  dataDir: string;
  /** AES-GCM with a key derived from CORTEX_SECRET, for secrets modules store (API keys). */
  secrets: { encrypt: (plain: string) => string; decrypt: (stored: string) => string };
  /**
   * GET a URL the person supplied (a Plex server) or a public API, under the
   * same private-network policy as /api/proxy (enforced in the socket's DNS
   * lookup, so no rebinding window). Never use fetch() for user-given URLs.
   */
  outbound: (url: string, headers?: Record<string, string>, init?: OutboundInit) => Promise<OutboundResponse>;
  /** Like `outbound`, but resolves when headers arrive and yields the body as it streams (AI replies). */
  outboundStream: (url: string, headers?: Record<string, string>, init?: OutboundInit) => Promise<OutboundStream>;
  /**
   * A loopback http(s) proxy URL for programs Cortex runs (yt-dlp): it reaches
   * public addresses on ports 80 and 443 only, whoever is asking.
   */
  publicProxy: () => Promise<string>;
  /** The person's connected AI (Settings → AI). Prompts live in module servers; never call a provider directly. */
  ai: AiService;
  /** Stores a file for a user (same storage as uploads) and returns its id, for a `cortex-file:<id>` ref. */
  files: { save: (userId: string, data: Uint8Array, name: string, type: string) => Promise<string> };
  /** Every module's dated things for a person and a range (see `CortexServerModule.agenda`). */
  agenda: (userId: string, range: AgendaRange) => Promise<AgendaItem[]>;
  /**
   * Runs work outside a request (jobs) with that person's limits: their
   * private-network policy and demo restrictions. Requests get this
   * automatically; a job that fetches a URL someone gave must use it.
   */
  asUser: <T>(userId: string, fn: () => Promise<T>) => Promise<T>;
  /**
   * Runs work under the current person's own network policy. Only for clients
   * whose address the caller can't choose: one from that person's saved row
   * (Seerr, Lidarr) or a catalogue base the operator set (Open Library), so
   * an API token's stricter policy doesn't block them.
   */
  savedConnection: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Runs work that may fetch public addresses only, whoever the person is (Bookmarks' local copies). */
  publicOnly: <T>(fn: () => Promise<T>) => Promise<T>;
  /** True when the current work runs with private addresses denied (an API token, or someone who isn't an admin). Work resumed later should keep it. */
  privateDenied: () => boolean;
  /** Things that happened, for Flows (see `automation.ts`). Emit after the write succeeds. */
  events: EventBus;
  /** Every module's triggers and actions (Flows reads this; other modules rarely need it). */
  automation: AutomationCatalog;
  /** Whether a person is a shared demo account (DEMO_EMAILS), for work outside a request. */
  isDemo: (userId: string) => Promise<boolean>;
}

export interface OutboundInit {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface OutboundStream {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  chunks: AsyncIterable<Uint8Array>;
}

export interface AiMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiRequest {
  system?: string;
  messages: AiMessage[];
  maxTokens?: number;
  /** Ask the provider for a JSON reply where it supports it. */
  json?: boolean;
  temperature?: number;
}

export interface AiService {
  /** Whole reply as text. Throws AiError. */
  complete: (userId: string, req: AiRequest, signal?: AbortSignal) => Promise<string>;
  /** Reply text as it's generated. Throws AiError. */
  stream: (userId: string, req: AiRequest, signal?: AbortSignal) => AsyncIterable<string>;
  /** JSON reply validated by `parse` (e.g. a zod schema's parse); retries once with the error. */
  json: <T>(userId: string, req: AiRequest, parse: (v: unknown) => T, signal?: AbortSignal) => Promise<T>;
}

/** A provider failure with a message fit to show the person. */
export class AiError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

export interface OutboundResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: () => string;
  json: <T = unknown>() => T;
  bytes: () => Uint8Array;
}

/** A recurring background job (connector syncs, reminders, cleanups). */
export interface JobDef {
  /** Unique within the module; the scheduler namespaces it as `<module>.<id>`. */
  id: string;
  everyMinutes: number;
  run: (ctx: ServerContext) => Promise<void>;
}

/**
 * The server half of a Cortex module.
 *
 * - `migrations`: Kysely migrations keyed `0001_name`, `0002_name`…; the server
 *   prefixes them with the module id, so modules never collide. Use only SQL
 *   that runs on BOTH SQLite and Postgres (see `docs/v2-architecture.md`).
 * - `routes`: mounted at `/api/<id>`, behind the auth middleware.
 */
export interface CortexServerModule {
  id: string;
  migrations?: Record<string, Migration>;
  routes?: (ctx: ServerContext) => Hono<AppEnv>;
  jobs?: JobDef[];
  /** Dated things this module shows in Calendar. Must be quick: Calendar asks on every view. */
  agenda?: (ctx: ServerContext, userId: string, range: AgendaRange) => Promise<AgendaItem[]>;
  /**
   * Global search (Ctrl+K). `q` is trimmed and at least 2 characters. Return at
   * most `limit` hits; match with `textMatch()` so it works on both databases.
   */
  search?: (ctx: ServerContext, userId: string, q: string, limit: number) => Promise<SearchHit[]>;
  /**
   * Global search's second half: things the person doesn't have yet, from a
   * public catalogue (films, artists, books). Asked for after `search`, only
   * when the person leaves catalogue results on. Leave out what `search` finds.
   */
  searchCatalogue?: (ctx: ServerContext, userId: string, q: string, limit: number) => Promise<SearchHit[]>;
  /** Events this module emits with `ctx.events.emit` that a flow can start from. */
  triggers?: TriggerDef[];
  /** Things a flow can make this module do. */
  automationActions?: AutomationActionDef[];
  /** People with an enabled automation starting from a trigger type (Flows answers; see `AutomationCatalog.watchers`). */
  automationWatchers?: (ctx: ServerContext, type: string) => Promise<string[]>;
  /**
   * Public routes, mounted at `/api/<id>/hook` before the session check and
   * the Origin check (webhooks from other services). The module must
   * authenticate every request itself (a long random secret in the path);
   * bodies are capped at 64 KB and each address is rate-limited.
   */
  hooks?: (ctx: ServerContext) => Hono;
  /** Operations published to API tokens (REST, MCP, OpenAPI). */
  api?: ApiOperation[];
  /**
   * Ids hidden from API tokens along with `hidden` (Hide from AI): this
   * module's things that belong to a hidden one, such as a list's items. Asked
   * again until nothing new comes back, so direct children are enough.
   */
  hiddenWith?: (ctx: ServerContext, userId: string, hidden: ReadonlySet<string>) => Promise<string[]>;
  /** One line under the app's name in Settings → API, when its permission needs explaining. */
  apiNote?: string;
  /** Called once at boot after migrations (subscriptions to `ctx.events`). Returns an optional stop function. */
  start?: (ctx: ServerContext) => void | (() => void);
}

/**
 * Case-insensitive "column contains q", on SQLite and Postgres alike
 * (Postgres LIKE is case-sensitive, and both need the escape spelled out).
 */
export function textMatch(column: string, q: string) {
  const pattern = `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return sql<boolean>`lower(${sql.ref(column)}) like ${pattern} escape '\\'`;
}

/** Plain text around the first match of `q` in `text` (tags stripped), for a result's snippet. */
export function snippetOf(text: string, q: string, width = 80): string {
  const plain = text.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
  const i = plain.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return plain.slice(0, width);
  const from = Math.max(0, i - Math.floor((width - q.length) / 2));
  return `${from > 0 ? "…" : ""}${plain.slice(from, from + width).trim()}${from + width < plain.length ? "…" : ""}`;
}

/**
 * Per-user query helpers: the stand-in for Postgres RLS. Every table holding
 * user data has a `user_id` column, and module code reaches it only through
 * these so a missing `where user_id = ?` can't leak another person's rows.
 */
export function forUser(db: Kysely<any>, userId: string) {
  return {
    selectFrom: (table: string) => db.selectFrom(table).where(`${table}.user_id` as any, "=", userId),
    insertInto: (table: string, values: Record<string, unknown> | Record<string, unknown>[]) =>
      db
        .insertInto(table)
        .values((Array.isArray(values) ? values : [values]).map((v) => ({ ...v, user_id: userId }))),
    updateTable: (table: string) => db.updateTable(table).where("user_id" as any, "=", userId),
    deleteFrom: (table: string) => db.deleteFrom(table).where("user_id" as any, "=", userId),
  };
}
export * from "./entities";
export * from "./trash";
export * from "./automation";
