import { entityRoutes, entityTable, forUser, snippetOf, textMatch, type CortexServerModule } from "@cortex/core/server";
import { allPages } from "./pages";
import type { SearchHit } from "@cortex/core/server";
import { addAiRoutes } from "./ai";
import { notesActions } from "./automation";
import { notesApi } from "./api";

/**
 * Notes storage: one row per page (see entityRoutes). Lists moved to the
 * Lists module, which copied `notes_databases` (left in place, unread).
 */
export const notesServer: CortexServerModule = {
  // Pages inside a hidden page.
  hiddenWith: async (ctx, userId, hidden) => (await allPages(ctx.db, userId)).filter((p) => p.parentId && hidden.has(p.parentId)).map((p) => p.id),
  id: "notes",
  automationActions: notesActions,
  api: notesApi,
  migrations: {
    "0001_pages": entityTable("notes_pages"),
    "0002_databases": entityTable("notes_databases"),
    "0003_folders": entityTable("notes_folders"),
  },
  routes: (ctx) => {
    const app = entityRoutes(ctx, { pages: "notes_pages", folders: "notes_folders" }, {
      module: "notes",
      kinds: { pages: { kind: "page", title: (p) => p.title || "Untitled" }, folders: { kind: "folder", title: (f) => f.name || "Folder" } },
    });
    addAiRoutes(app, ctx);
    return app;
  },
  // Titles first, then page text. The JSON row is matched in SQL, then the
  // title and text are checked so a hit in an icon name or cover URL doesn't count.
  search: async (ctx, userId, q, limit) => {
    const rows = (await forUser(ctx.db, userId).selectFrom("notes_pages").select(["id", "data"]).where(textMatch("data", q)).limit(200).execute()) as { id: string; data: string }[];
    const ql = q.toLowerCase();
    const hits: SearchHit[] = [];
    for (const r of rows) {
      let p: { title?: string; content?: string; icon?: string };
      try {
        p = JSON.parse(r.data);
      } catch {
        continue;
      }
      const title = (p.title ?? "").trim() || "Untitled";
      const inTitle = title.toLowerCase().includes(ql);
      const snippet = snippetOf(p.content ?? "", q);
      if (!inTitle && !snippet.toLowerCase().includes(ql)) continue;
      hits.push({ source: "notes", id: r.id, title, snippet: inTitle ? undefined : snippet, href: `/notes/id/${r.id}`, icon: "note", score: inTitle ? (title.toLowerCase().startsWith(ql) ? 3 : 2) : 1 });
    }
    return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
  },
};
