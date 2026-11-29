import { AsyncLocalStorage } from "node:async_hooks";
import type { Kysely } from "kysely";
import { forUser } from "./index";

/*
 * Trash: deletes copy the rows they remove into one `trash` row (Settings →
 * Trash keeps them 30 days) so they can be put back. Module code calls
 * `trash()` with the rows it is about to delete (`rowsWhere` reads them).
 * Everything trashed during one request becomes one entry, written only if
 * the request succeeds; its id goes back in the `x-cortex-trash` header and
 * the web app offers Undo. Restoring re-inserts the rows as they were.
 */

export interface TrashPart {
  /** Module id; restored rows must be in this module's tables. */
  module: string;
  /** "page", "item", "event"… shown in Settings → Trash. */
  kind: string;
  title: string;
  /** table → rows, in restore order (parents before children). */
  rows: Record<string, Record<string, unknown>[]>;
}

interface Scope {
  parts: TrashPart[];
}

export const trashScope = new AsyncLocalStorage<Scope>();

/** Remembers rows about to be deleted. Outside a request (jobs) it does nothing. */
export function trash(part: TrashPart): void {
  const rows = Object.fromEntries(Object.entries(part.rows).filter(([, r]) => r.length));
  if (!Object.keys(rows).length) return;
  trashScope.getStore()?.parts.push({ ...part, rows });
}

/** A person's rows in `table` where `col` is one of `values` (read before deleting them). */
export async function rowsWhere(db: Kysely<any>, userId: string, table: string, col: string, values: unknown[]): Promise<Record<string, unknown>[]> {
  if (!values.length) return [];
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < values.length; i += 500) out.push(...((await forUser(db, userId).selectFrom(table).selectAll().where(col as any, "in", values.slice(i, i + 500)).execute()) as Record<string, unknown>[]));
  return out;
}

/** Folds one request's parts into a single entry's title, kind and rows. */
export function mergeParts(parts: TrashPart[]): { module: string; kind: string; title: string; rows: Record<string, Record<string, unknown>[]> } {
  const rows: Record<string, Record<string, unknown>[]> = {};
  for (const p of parts) for (const [t, r] of Object.entries(p.rows)) (rows[t] ??= []).push(...r);
  const first = parts[0];
  const same = parts.every((p) => p.kind === first.kind);
  const title = parts.length === 1 ? first.title : `${first.title} and ${parts.length - 1} more`;
  return { module: first.module, kind: same ? first.kind : "items", title, rows };
}
