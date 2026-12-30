import { z } from "zod";
import type { ServerContext } from "./index";

/*
 * The Cortex API contract (spec: docs/superpowers/specs/2026-12-23-api-design.md).
 * Each module declares `api: ApiOperation[]`; the server publishes the list as
 * REST (/api/v1), MCP tools (/api/mcp) and OpenAPI, and enforces tokens,
 * permissions, limits and the activity log in one place. Nothing is reachable
 * by a token unless an operation was written for it.
 */

export type ApiAccess = "read" | "write" | "delete";

export type ApiErrorCode = "unauthorized" | "forbidden" | "not_found" | "invalid" | "rate_limited" | "error";

const STATUS: Record<ApiErrorCode, number> = { unauthorized: 401, forbidden: 403, not_found: 404, invalid: 400, rate_limited: 429, error: 500 };

export class ApiError extends Error {
  status: number;
  constructor(
    public code: ApiErrorCode,
    message: string,
    status?: number,
    public issues?: { path: (string | number)[]; message: string }[],
  ) {
    super(message);
    this.status = status ?? STATUS[code];
  }
}

/** What an operation's handler gets. */
export interface ApiCall {
  ctx: ServerContext;
  userId: string;
  /** Today as YYYY-MM-DD in the person's time zone. */
  today: string;
  zone: string;
  /** App ids this token can read (search uses it). */
  allowedApps: string[];
  /** Ids the owner hides from AI. Answers are cut for you; check it before deleting or moving a group that may hold one. */
  hidden: ReadonlySet<string>;
  /** Calls this module's own routes in-process as the token's owner (role "user"). Throws ApiError on 4xx/5xx. */
  module<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T>;
}

export interface ApiOperation<I = any, O = any> {
  /** `<app>.<verb>_<thing>`; the MCP tool name swaps dots for underscores. */
  id: string;
  /** The permission key: normally the module id. */
  app: string;
  access: ApiAccess;
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Under /api/v1, with `{param}` path parameters. */
  path: string;
  title: string;
  /** What an agent needs to know to use it well. */
  description: string;
  /** Path parameters, query and body merged. */
  input: z.ZodType<I>;
  run(input: I, call: ApiCall): Promise<O>;
  /** One line for the activity log. */
  summary?(input: I, output: O): string;
  /** Rows to keep as "Earlier version of <title>" before an overwrite (null when nothing is replaced). */
  versions?(input: I, call: ApiCall): Promise<{ title: string; rows: Record<string, Record<string, unknown>[]> } | null>;
}

export function defineOp<I, O>(op: ApiOperation<I, O>): ApiOperation<I, O> {
  return op;
}

/** limit (1–200, default 50) and offset for list operations. */
export const page = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** Today's date (YYYY-MM-DD) in an IANA time zone. */
export function zonedToday(zone: string, at = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Slices a list for `page` and works out the next offset. */
export function paged<T>(all: T[], p: { limit: number; offset: number }): { items: T[]; nextOffset: number | null } {
  const items = all.slice(p.offset, p.offset + p.limit);
  return { items, nextOffset: p.offset + p.limit < all.length ? p.offset + p.limit : null };
}

/** A query-string list: "a,b" or repeated keys, as an array. */
export const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : v), z.array(item));

/** A boolean that also reads "true"/"false"/"1"/"0" from a query string. */
export const flag = z.preprocess((v) => (v === "true" || v === "1" ? true : v === "false" || v === "0" ? false : v), z.boolean());
