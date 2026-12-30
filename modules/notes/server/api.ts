import { z } from "zod";
import { ApiError, defineOp, flag, forUser, htmlToMarkdown, markdownToHtml, newId, page, paged, rowsWhere, trash, type ApiOperation } from "@cortex/core/server";
import { allPages, createPage, onePage, savePage, type PageEntity } from "./pages";

/*
 * Notes for API tokens. Pages are read as markdown (or plain text) and
 * written from markdown. Appending reads the page fresh; replacing the text
 * keeps the earlier version in Trash. A page open in a browser can still
 * save over an agent's change (the browser holds the whole page).
 */

const MAX_MD = 100_000;
const url = (id: string) => `/notes/id/${id}`;
const iso = (n: unknown) => (typeof n === "number" ? new Date(n).toISOString() : typeof n === "string" ? n : null);

const summary = (p: PageEntity) => ({
  id: p.id,
  title: p.title || "Untitled",
  icon: p.icon ?? null,
  parentId: p.parentId ?? null,
  folderId: p.parentId ? null : (p.folderId ?? null),
  favourite: !!p.favourite,
  template: !!p.template,
  updatedAt: iso(p.updatedAt),
  url: url(p.id),
});

async function mustPage(call: { ctx: any; userId: string }, id: string): Promise<PageEntity> {
  const p = await onePage(call.ctx.db, call.userId, id);
  if (!p) throw new ApiError("not_found", "That page doesn't exist");
  return p;
}

async function mustFolder(call: { ctx: any; userId: string }, id: string) {
  const r = (await forUser(call.ctx.db, call.userId).selectFrom("notes_folders").select(["id", "data"]).where("id", "=", id).executeTakeFirst()) as { id: string; data: string } | undefined;
  if (!r) throw new ApiError("not_found", "That folder doesn't exist");
  return { ...JSON.parse(r.data), id: r.id } as { id: string; name: string; order: number; createdAt: number };
}

const ID = z.string().min(1).max(100);
const markdown = z.string().max(MAX_MD);

export const notesApi: ApiOperation[] = [
  defineOp({
    id: "notes.list_pages",
    app: "notes",
    access: "read",
    method: "GET",
    path: "/notes/pages",
    title: "List note pages",
    description: "Pages, newest change first. Filter by words in the title (q), a parent page or a folder. Templates are left out unless includeTemplates.",
    input: page.extend({ q: z.string().max(100).optional(), parentId: ID.optional(), folderId: ID.optional(), includeTemplates: flag.optional() }),
    async run(i, call) {
      let pages = await allPages(call.ctx.db, call.userId);
      if (!i.includeTemplates) pages = pages.filter((p) => !p.template);
      if (i.q) pages = pages.filter((p) => (p.title ?? "").toLowerCase().includes(i.q!.toLowerCase()));
      if (i.parentId) pages = pages.filter((p) => p.parentId === i.parentId);
      if (i.folderId) pages = pages.filter((p) => !p.parentId && p.folderId === i.folderId);
      pages.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
      return paged(pages.map(summary), i);
    },
  }),
  defineOp({
    id: "notes.get_page",
    app: "notes",
    access: "read",
    method: "GET",
    path: "/notes/pages/{id}",
    title: "Read a note page",
    description: "A page's title and text, as markdown (default) or plain text. Embeds and pictures show as [embed] / [image].",
    input: z.object({ id: ID, format: z.enum(["markdown", "text"]).default("markdown") }),
    async run(i, call) {
      const p = await mustPage(call, i.id);
      return { ...summary(p), content: htmlToMarkdown(p.content ?? "", { plain: i.format === "text" }) };
    },
    summary: (_i, o) => `Read "${o.title}"`,
  }),
  defineOp({
    id: "notes.create_page",
    app: "notes",
    access: "write",
    method: "POST",
    path: "/notes/pages",
    title: "Create a note page",
    description: "A new page from markdown (headings, lists, - [ ] checklists, quotes, code, bold, italic, links). Put it inside another page with parentId, or in a folder with folderId.",
    input: z.object({ title: z.string().trim().min(1).max(300), markdown: markdown.optional(), parentId: ID.optional(), folderId: ID.optional() }),
    async run(i, call) {
      if (i.parentId) await mustPage(call, i.parentId);
      if (i.folderId && !i.parentId) await mustFolder(call, i.folderId);
      const p = await createPage(call.ctx.db, call.userId, { title: i.title, html: markdownToHtml(i.markdown ?? ""), parentId: i.parentId ?? null, folderId: i.folderId ?? null });
      return summary(p);
    },
    summary: (i) => `Created page "${i.title}"`,
  }),
  defineOp({
    id: "notes.append_to_page",
    app: "notes",
    access: "write",
    method: "POST",
    path: "/notes/pages/{id}/append",
    title: "Add to a note page",
    description: "Adds markdown to the end of a page, keeping everything already there.",
    input: z.object({ id: ID, markdown: markdown.min(1) }),
    async run(i, call) {
      const p = await mustPage(call, i.id);
      const saved = await savePage(call.ctx.db, call.userId, { ...p, content: (p.content ?? "") + markdownToHtml(i.markdown) });
      return summary(saved);
    },
    summary: (_i, o) => `Added to "${o.title}"`,
  }),
  defineOp({
    id: "notes.replace_page_text",
    app: "notes",
    access: "write",
    method: "PUT",
    path: "/notes/pages/{id}/content",
    title: "Replace a note page's text",
    description: "Replaces the whole page body with markdown. Anything markdown can't hold (embeds, pictures, colours, page links) is lost from the page, so prefer append_to_page. The earlier version goes to Trash.",
    input: z.object({ id: ID, markdown }),
    async versions(i, call) {
      const p = await mustPage(call, i.id);
      return { title: p.title || "Untitled", rows: { notes_pages: await rowsWhere(call.ctx.db, call.userId, "notes_pages", "id", [i.id]) } };
    },
    async run(i, call) {
      const p = await mustPage(call, i.id);
      return summary(await savePage(call.ctx.db, call.userId, { ...p, content: markdownToHtml(i.markdown) }));
    },
    summary: (_i, o) => `Replaced the text of "${o.title}"`,
  }),
  defineOp({
    id: "notes.update_page",
    app: "notes",
    access: "write",
    method: "PATCH",
    path: "/notes/pages/{id}",
    title: "Update a note page",
    description: "Rename, set the icon or favourite, or move a page (parentId; null for top level) or a top-level page into a folder (folderId; null for none).",
    input: z.object({ id: ID, title: z.string().trim().min(1).max(300).optional(), icon: z.string().max(60).nullable().optional(), favourite: z.boolean().optional(), parentId: ID.nullable().optional(), folderId: ID.nullable().optional() }),
    async run(i, call) {
      const p = await mustPage(call, i.id);
      const next: PageEntity = { ...p };
      if (i.title !== undefined) next.title = i.title;
      if (i.icon !== undefined) {
        if (i.icon === null) delete next.icon;
        else next.icon = i.icon;
      }
      if (i.favourite !== undefined) next.favourite = i.favourite;
      if (i.parentId !== undefined) {
        if (i.parentId) {
          const pages = await allPages(call.ctx.db, call.userId);
          const byId = new Map(pages.map((x) => [x.id, x]));
          if (!byId.has(i.parentId)) throw new ApiError("not_found", "That parent page doesn't exist");
          for (let cur: string | null = i.parentId; cur; cur = byId.get(cur)?.parentId ?? null) if (cur === p.id) throw new ApiError("invalid", "A page can't go inside itself");
          next.folderId = null;
        }
        next.parentId = i.parentId;
      }
      if (i.folderId !== undefined && !next.parentId) {
        if (i.folderId) await mustFolder(call, i.folderId);
        next.folderId = i.folderId;
      }
      return summary(await savePage(call.ctx.db, call.userId, next));
    },
    summary: (_i, o) => `Updated "${o.title}"`,
  }),
  defineOp({
    id: "notes.delete_page",
    app: "notes",
    access: "delete",
    method: "DELETE",
    path: "/notes/pages/{id}",
    title: "Delete a note page",
    description: "Moves a page and the pages inside it to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const p = await mustPage(call, i.id);
      const pages = await allPages(call.ctx.db, call.userId);
      const ids: string[] = [];
      const walk = (id: string) => {
        ids.push(id);
        for (const c of pages) if (c.parentId === id) walk(c.id);
      };
      walk(p.id);
      if (ids.some((id) => call.hidden.has(id))) throw new ApiError("forbidden", "This page holds something hidden from AI, so only its owner can delete it");
      const rows = await rowsWhere(call.ctx.db, call.userId, "notes_pages", "id", ids);
      trash({ module: "notes", kind: "page", title: p.title || "Untitled", rows: { notes_pages: rows } });
      await forUser(call.ctx.db, call.userId).deleteFrom("notes_pages").where("id", "in", ids).execute();
      return { deleted: ids.length, title: p.title || "Untitled" };
    },
    summary: (_i, o) => `Deleted "${o.title}" (${o.deleted} page${o.deleted === 1 ? "" : "s"})`,
  }),
  defineOp({
    id: "notes.list_folders",
    app: "notes",
    access: "read",
    method: "GET",
    path: "/notes/folders",
    title: "List note folders",
    description: "Sidebar folders for top-level pages.",
    input: z.object({}),
    async run(_i, call) {
      const rows = (await forUser(call.ctx.db, call.userId).selectFrom("notes_folders").select(["id", "data"]).execute()) as { id: string; data: string }[];
      const items = rows.map((r) => ({ ...JSON.parse(r.data), id: r.id })).sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0)).map((f: any) => ({ id: f.id, name: f.name }));
      return { items };
    },
  }),
  defineOp({
    id: "notes.create_folder",
    app: "notes",
    access: "write",
    method: "POST",
    path: "/notes/folders",
    title: "Create a note folder",
    description: "A sidebar folder for top-level pages.",
    input: z.object({ name: z.string().trim().min(1).max(200) }),
    async run(i, call) {
      const u = forUser(call.ctx.db, call.userId);
      const rows = (await u.selectFrom("notes_folders").select("data").execute()) as { data: string }[];
      const order = rows.reduce((m, r) => Math.max(m, Number(JSON.parse(r.data).order ?? 0)), -1) + 1;
      const id = newId();
      const f = { id, name: i.name, order, createdAt: Date.now() };
      await u.insertInto("notes_folders", { id, data: JSON.stringify(f), updated_at: new Date().toISOString() }).execute();
      return { id, name: f.name };
    },
    summary: (i) => `Created folder "${i.name}"`,
  }),
  defineOp({
    id: "notes.rename_folder",
    app: "notes",
    access: "write",
    method: "PATCH",
    path: "/notes/folders/{id}",
    title: "Rename a note folder",
    description: "Renames a folder.",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(200) }),
    async run(i, call) {
      const f = await mustFolder(call, i.id);
      await forUser(call.ctx.db, call.userId).updateTable("notes_folders").set({ data: JSON.stringify({ ...f, name: i.name }), updated_at: new Date().toISOString() }).where("id", "=", i.id).execute();
      return { id: i.id, name: i.name };
    },
    summary: (i) => `Renamed a folder to "${i.name}"`,
  }),
  defineOp({
    id: "notes.delete_folder",
    app: "notes",
    access: "delete",
    method: "DELETE",
    path: "/notes/folders/{id}",
    title: "Delete a note folder",
    description: "Deletes a folder; its pages move to the top level (nothing else is deleted).",
    input: z.object({ id: ID }),
    async run(i, call) {
      const f = await mustFolder(call, i.id);
      const db = call.ctx.db;
      const pages = await allPages(db, call.userId);
      const inside = pages.filter((p) => !p.parentId && p.folderId === i.id);
      const pageRows = await rowsWhere(db, call.userId, "notes_pages", "id", inside.map((p) => p.id));
      trash({ module: "notes", kind: "folder", title: f.name || "Folder", rows: { notes_folders: await rowsWhere(db, call.userId, "notes_folders", "id", [i.id]), notes_pages: pageRows } });
      let top = pages.filter((p) => !p.parentId && !p.folderId).reduce((m, p) => Math.max(m, p.order ?? -1), -1);
      for (const p of inside) await savePage(db, call.userId, { ...p, folderId: null, order: ++top });
      await forUser(db, call.userId).deleteFrom("notes_folders").where("id", "=", i.id).execute();
      return { deleted: true, name: f.name, pagesMoved: inside.length };
    },
    summary: (_i, o) => `Deleted folder "${o.name}"`,
  }),
];
