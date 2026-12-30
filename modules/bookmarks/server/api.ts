import { z } from "zod";
import { ApiError, defineOp, flag, htmlToMarkdown, page, paged, rowsWhere, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { ID, TAGS, URL_SCHEMA } from "../shared/schema";
import { STATUSES, type Bookmark, type Category } from "../shared/types";
import * as svc from "./service";

/*
 * Bookmarks for API tokens, through the Bookmarks service. Adding reads the
 * link under the token's network rules (public addresses only). Local
 * copies aren't offered here.
 */

const link = (id: string) => `/bookmarks?open=${id}`;

async function guard<R>(fn: () => Promise<R>): Promise<R> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof svc.NotFound) throw new ApiError("not_found", e.message.replace(/\.$/, ""));
    if (e instanceof svc.Invalid) throw new ApiError("invalid", e.message.replace(/\.$/, ""));
    throw e;
  }
}

function bookmarkOut(b: Bookmark, cats: Category[]) {
  const names = new Map(cats.map((c) => [c.id, c.name]));
  return {
    id: b.id,
    url: b.url,
    title: b.title,
    description: b.description,
    kind: b.kind,
    site: b.site,
    author: b.author,
    note: b.note,
    favourite: b.favourite,
    status: b.status,
    tags: b.tags,
    collections: b.categoryIds.map((id) => ({ id, name: names.get(id) ?? id })),
    hasSavedPage: b.copy?.status === "done" && b.copy.mode === "page",
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
    link: link(b.id),
  };
}

const catOut = (c: Category) => ({ id: c.id, name: c.name, parentId: c.parentId });
const cats = (call: ApiCall) => svc.listCategories(call.ctx.db, call.userId);
const one = (call: ApiCall, id: string) => guard(() => svc.getItem(call.ctx.db, call.userId, id));

export const bookmarksApi: ApiOperation[] = [
  defineOp({
    id: "bookmarks.list_bookmarks",
    app: "bookmarks",
    access: "read",
    method: "GET",
    path: "/bookmarks",
    title: "List bookmarks",
    description: "Saved links, newest first. q searches titles, descriptions, notes and addresses; collectionId and tag narrow it; status is inbox (waiting to be sorted), saved, later or archived.",
    input: page.extend({ q: z.string().trim().max(200).optional(), collectionId: ID.optional(), tag: z.string().max(80).optional(), status: z.enum(STATUSES).optional(), favourite: flag.optional() }),
    async run(i, call) {
      const [items, categories] = await Promise.all([svc.listItems(call.ctx.db, call.userId), cats(call)]);
      const q = i.q?.toLowerCase();
      const inCol = i.collectionId ? new Set([i.collectionId, ...categories.filter((c) => c.parentId === i.collectionId).map((c) => c.id)]) : null;
      const tag = i.tag?.toLowerCase();
      const out = items
        .filter(
          (b) =>
            (!q || [b.title, b.description, b.note, b.url, b.site].some((x) => x.toLowerCase().includes(q))) &&
            (!inCol || b.categoryIds.some((id) => inCol.has(id))) &&
            (!tag || b.tags.includes(tag)) &&
            (!i.status || b.status === i.status) &&
            (i.favourite === undefined || b.favourite === i.favourite),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return paged(out.map((b) => bookmarkOut(b, categories)), i);
    },
  }),
  defineOp({
    id: "bookmarks.get_bookmark",
    app: "bookmarks",
    access: "read",
    method: "GET",
    path: "/bookmarks/{id}",
    title: "Read a bookmark",
    description: "One bookmark. withText: true adds its saved copy of the page as Markdown, when there is one.",
    input: z.object({ id: ID, withText: flag.optional() }),
    async run(i, call) {
      const b = await one(call, i.id);
      const out = bookmarkOut(b, await cats(call));
      if (!i.withText) return out;
      const content = await svc.getContent(call.ctx.db, call.userId, i.id);
      return { ...out, text: content ? htmlToMarkdown(content.html).slice(0, 200_000) : null };
    },
  }),
  defineOp({
    id: "bookmarks.add_bookmark",
    app: "bookmarks",
    access: "write",
    method: "POST",
    path: "/bookmarks",
    title: "Save a bookmark",
    description: "Saves a link (http or https, public addresses only); its title, picture and site are read from the page unless given. A link already saved isn't saved twice: it gains the new tags and collections (existing: true). status inbox leaves it for the person to sort.",
    input: z.object({ url: URL_SCHEMA, title: z.string().trim().max(500).optional(), note: z.string().max(20_000).optional(), tags: TAGS.optional(), collectionIds: z.array(ID).max(100).optional(), status: z.enum(STATUSES).optional() }),
    async run(i, call) {
      const known = await cats(call);
      for (const id of i.collectionIds ?? []) if (!known.some((c) => c.id === id)) throw new ApiError("not_found", "That collection doesn't exist");
      let r: { item: Bookmark; existing: boolean };
      try {
        r = await call.module("POST", "/items", { url: i.url, ...(i.title ? { title: i.title } : {}), note: i.note, tags: i.tags, categoryIds: i.collectionIds, status: i.status });
      } catch (e) {
        if (e instanceof ApiError && /isn't allowed/.test(e.message)) throw new ApiError("forbidden", "That address isn't allowed");
        throw e;
      }
      return { ...bookmarkOut(r.item, known), existing: r.existing };
    },
    summary: (_i, o) => `Saved "${o.title || o.url}"`,
  }),
  defineOp({
    id: "bookmarks.update_bookmark",
    app: "bookmarks",
    access: "write",
    method: "PATCH",
    path: "/bookmarks/{id}",
    title: "Update a bookmark",
    description: "Change a bookmark's title, note, status, favourite, tags or collections (lists replace the old ones). Changing the note keeps the earlier version in Trash.",
    input: z.object({ id: ID, title: z.string().trim().max(500).optional(), note: z.string().max(20_000).optional(), status: z.enum(STATUSES).optional(), favourite: z.boolean().optional(), tags: TAGS.optional(), collectionIds: z.array(ID).max(100).optional() }),
    async versions(i, call) {
      if (i.note === undefined) return null;
      const b = await one(call, i.id);
      if (b.note === i.note) return null;
      return { title: b.title || b.url || "Bookmark", rows: { [svc.T.items]: await rowsWhere(call.ctx.db, call.userId, svc.T.items, "id", [i.id]) } };
    },
    async run(i, call) {
      const known = await cats(call);
      for (const id of i.collectionIds ?? []) if (!known.some((c) => c.id === id)) throw new ApiError("not_found", "That collection doesn't exist");
      const { id, collectionIds, ...rest } = i;
      const b = await guard(() => svc.patchItem(call.ctx.db, call.userId, id, { ...rest, ...(collectionIds ? { categoryIds: collectionIds } : {}) }));
      return bookmarkOut(b, known);
    },
    summary: (_i, o) => `Updated "${o.title || o.url}"`,
  }),
  defineOp({
    id: "bookmarks.delete_bookmark",
    app: "bookmarks",
    access: "delete",
    method: "DELETE",
    path: "/bookmarks/{id}",
    title: "Delete a bookmark",
    description: "Moves a bookmark, with its saved page, to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const b = await one(call, i.id);
      await svc.deleteItems(call.ctx.db, call.userId, [i.id]);
      return { deleted: true, title: b.title || b.url };
    },
    summary: (_i, o) => `Deleted "${o.title}"`,
  }),
  defineOp({
    id: "bookmarks.list_collections",
    app: "bookmarks",
    access: "read",
    method: "GET",
    path: "/bookmarks/collections",
    title: "List bookmark collections",
    description: "Collections (one level of sub-collections, via parentId).",
    input: z.object({}),
    async run(_i, call) {
      return { items: (await cats(call)).map(catOut) };
    },
  }),
  defineOp({
    id: "bookmarks.create_collection",
    app: "bookmarks",
    access: "write",
    method: "POST",
    path: "/bookmarks/collections",
    title: "Create a bookmark collection",
    description: "A new collection, optionally inside another (parentId).",
    input: z.object({ name: z.string().trim().min(1).max(80), parentId: ID.nullable().optional() }),
    async run(i, call) {
      return catOut(await guard(() => svc.createCategory(call.ctx.db, call.userId, i)));
    },
    summary: (i) => `Created collection "${i.name}"`,
  }),
  defineOp({
    id: "bookmarks.rename_collection",
    app: "bookmarks",
    access: "write",
    method: "PATCH",
    path: "/bookmarks/collections/{id}",
    title: "Rename a bookmark collection",
    description: "Renames a collection or moves it (parentId; null for top level).",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(80).optional(), parentId: ID.nullable().optional() }),
    async run(i, call) {
      const { id, ...patch } = i;
      return catOut(await guard(() => svc.patchCategory(call.ctx.db, call.userId, id, patch)));
    },
  }),
  defineOp({
    id: "bookmarks.delete_collection",
    app: "bookmarks",
    access: "delete",
    method: "DELETE",
    path: "/bookmarks/collections/{id}",
    title: "Delete a bookmark collection",
    description: "Moves a collection and its sub-collections to Trash. The bookmarks stay.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const c = (await cats(call)).find((x) => x.id === i.id);
      await guard(() => svc.deleteCategory(call.ctx.db, call.userId, i.id));
      return { deleted: true, name: c?.name ?? "" };
    },
  }),
  defineOp({
    id: "bookmarks.list_tags",
    app: "bookmarks",
    access: "read",
    method: "GET",
    path: "/bookmarks/tags",
    title: "List bookmark tags",
    description: "Every tag with how many bookmarks have it, most used first.",
    input: z.object({}),
    async run(_i, call) {
      const counts = new Map<string, number>();
      for (const b of await svc.listItems(call.ctx.db, call.userId)) for (const t of b.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
      return { items: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, count]) => ({ tag, count })) };
    },
  }),
  defineOp({
    id: "bookmarks.rename_tag",
    app: "bookmarks",
    access: "write",
    method: "POST",
    path: "/bookmarks/tags/rename",
    title: "Rename a bookmark tag",
    description: "Renames a tag on every bookmark, merging into the new name if it exists.",
    input: z.object({ from: z.string().trim().min(1).max(80), to: z.string().trim().min(1).max(80) }),
    async run(i, call) {
      await guard(() => svc.renameTag(call.ctx.db, call.userId, i.from, i.to));
      return { renamed: true };
    },
  }),
];
