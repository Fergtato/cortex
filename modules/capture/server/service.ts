import type { Kysely } from "kysely";
import { forUser, newId, rowsWhere, trash } from "@cortex/core/server";
import type { CaptureCreate } from "../shared/schema";
import type { Capture } from "../shared/types";

/*
 * Every read and write of the inbox. Ids may come from the device: adding
 * an id the person already has returns that capture unchanged, so an
 * outbox retry after a lost response never saves twice.
 */

export const T = { items: "capture_items" } as const;

const now = () => new Date().toISOString();

export const toCapture = (r: any): Capture => ({ id: r.id, text: r.text, source: r.source === "api" ? "api" : "app", createdAt: r.created_at, updatedAt: r.updated_at });

/** The first line, for Trash and search titles. */
export function firstLine(text: string, max = 60): string {
  const line = text.trim().split("\n")[0].trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line || "Capture";
}

export async function list(db: Kysely<any>, userId: string): Promise<Capture[]> {
  const rows = await forUser(db, userId).selectFrom(T.items).selectAll().orderBy("created_at", "desc").orderBy("id", "desc").execute();
  return rows.map(toCapture);
}

export async function get(db: Kysely<any>, userId: string, id: string): Promise<Capture | null> {
  const r = await forUser(db, userId).selectFrom(T.items).selectAll().where("id", "=", id).executeTakeFirst();
  return r ? toCapture(r) : null;
}

export async function add(db: Kysely<any>, userId: string, input: CaptureCreate, source: Capture["source"]): Promise<{ item: Capture; existing: boolean }> {
  const id = input.id ?? newId();
  const found = await get(db, userId, id);
  if (found) return { item: found, existing: true };
  const t = now();
  try {
    await forUser(db, userId)
      .insertInto(T.items, { id, text: input.text, source, created_at: input.createdAt ?? t, updated_at: t })
      .execute();
  } catch (e) {
    // Two copies of the same retry raced: the other one won.
    const again = await get(db, userId, id);
    if (again) return { item: again, existing: true };
    throw e;
  }
  return { item: (await get(db, userId, id))!, existing: false };
}

export async function patch(db: Kysely<any>, userId: string, id: string, text: string): Promise<Capture | null> {
  const res = await forUser(db, userId).updateTable(T.items).set({ text, updated_at: now() }).where("id", "=", id).executeTakeFirst();
  if (!Number(res.numUpdatedRows)) return null;
  return get(db, userId, id);
}

/** Deletes to Trash: one entry however many there are. Returns how many went. */
export async function remove(db: Kysely<any>, userId: string, ids: string[]): Promise<number> {
  const rows = await rowsWhere(db, userId, T.items, "id", ids);
  if (!rows.length) return 0;
  trash({ module: "capture", kind: "capture", title: rows.length === 1 ? firstLine(String(rows[0].text)) : `${rows.length} captures`, rows: { [T.items]: rows } });
  await forUser(db, userId).deleteFrom(T.items).where("id", "in", rows.map((r) => r.id as string)).execute();
  return rows.length;
}

/** Filed: the text now lives in another app, so the row just goes (no Trash). */
export async function filed(db: Kysely<any>, userId: string, ids: string[]): Promise<number> {
  const res = await forUser(db, userId).deleteFrom(T.items).where("id", "in", ids).executeTakeFirst();
  return Number(res.numDeletedRows);
}
