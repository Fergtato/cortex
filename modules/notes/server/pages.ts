import type { Kysely } from "kysely";
import { forUser, newId } from "@cortex/core/server";

/* Page rows (entity JSON in notes_pages), shared by Flows' action and the API. */

export interface PageEntity {
  id: string;
  title: string;
  content: string;
  parentId: string | null;
  folderId?: string | null;
  icon?: string;
  favourite?: boolean;
  template?: boolean;
  order?: number;
  createdAt: number;
  updatedAt: number;
  [k: string]: unknown;
}

export async function allPages(db: Kysely<any>, userId: string): Promise<PageEntity[]> {
  const rows = (await forUser(db, userId).selectFrom("notes_pages").select(["id", "data"]).execute()) as { id: string; data: string }[];
  const out: PageEntity[] = [];
  for (const r of rows) {
    try {
      out.push({ ...JSON.parse(r.data), id: r.id });
    } catch {
      /* skip a broken row */
    }
  }
  return out;
}

export async function onePage(db: Kysely<any>, userId: string, id: string): Promise<PageEntity | null> {
  const r = (await forUser(db, userId).selectFrom("notes_pages").select(["id", "data"]).where("id", "=", id).executeTakeFirst()) as { id: string; data: string } | undefined;
  if (!r) return null;
  try {
    return { ...JSON.parse(r.data), id: r.id };
  } catch {
    return null;
  }
}

export async function savePage(db: Kysely<any>, userId: string, page: PageEntity): Promise<PageEntity> {
  const t = Date.now();
  const next = { ...page, updatedAt: t };
  await forUser(db, userId).updateTable("notes_pages").set({ data: JSON.stringify(next), updated_at: new Date(t).toISOString() }).where("id", "=", page.id).execute();
  return next;
}

/** A new page at the end of its siblings. */
export async function createPage(db: Kysely<any>, userId: string, input: { title: string; html: string; parentId: string | null; folderId?: string | null }): Promise<PageEntity> {
  const pages = await allPages(db, userId);
  if (input.parentId && !pages.some((p) => p.id === input.parentId)) throw new Error("That page doesn't exist.");
  const folderId = input.parentId ? null : (input.folderId ?? null);
  let maxOrder = 0;
  for (const p of pages) if ((p.parentId ?? null) === input.parentId && typeof p.order === "number") maxOrder = Math.max(maxOrder, p.order);
  const id = newId();
  const t = Date.now();
  const page: PageEntity = { id, title: input.title, content: input.html, parentId: input.parentId, folderId, favourite: false, template: false, order: maxOrder + 1, createdAt: t, updatedAt: t };
  await forUser(db, userId).insertInto("notes_pages", { id, data: JSON.stringify(page), updated_at: new Date(t).toISOString() }).execute();
  return page;
}
