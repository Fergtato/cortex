import { entityRoutes, entityTable, type CortexServerModule } from "@cortex/core/server";
import { addAiRoutes } from "./ai";

/**
 * Notes storage: one row per page (see entityRoutes). Lists moved to the
 * Lists module, which copied `notes_databases` (left in place, unread).
 */
export const notesServer: CortexServerModule = {
  id: "notes",
  migrations: {
    "0001_pages": entityTable("notes_pages"),
    "0002_databases": entityTable("notes_databases"),
    "0003_folders": entityTable("notes_folders"),
  },
  routes: (ctx) => {
    const app = entityRoutes(ctx, { pages: "notes_pages", folders: "notes_folders" });
    addAiRoutes(app, ctx);
    return app;
  },
};
