import type { CortexServerModule } from "@cortex/core/server";
import { bookmarksServer } from "@cortex/module-bookmarks/server";
import { booksServer } from "@cortex/module-books/server";
import { calendarServer } from "@cortex/module-calendar/server";
import { canvasServer } from "@cortex/module-canvas/server";
import { financeServer } from "@cortex/module-finance/server";
import { flowsServer } from "@cortex/module-flows/server";
import { healthServer } from "@cortex/module-health/server";
import { homeServer } from "@cortex/module-home/server";
import { listsServer } from "@cortex/module-lists/server";
import { notesServer } from "@cortex/module-notes/server";
import { outfitsServer } from "@cortex/module-outfits/server";
import { projectsServer } from "@cortex/module-projects/server";
import { captureServer } from "@cortex/module-capture/server";
import { todayServer } from "@cortex/module-today/server";
import { musicServer } from "@cortex/module-music/server";
import { recipesServer } from "@cortex/module-recipes/server";
import { watchlistServer } from "@cortex/module-watchlist/server";

/**
 * Server halves of the installed modules. Adding a module with a backend =
 * one import + one entry here (its web half goes in apps/web/src/modules.ts).
 * Order matters only for migrations: a module's tables exist before later ones'.
 */
export const SERVER_MODULES: CortexServerModule[] = [notesServer, listsServer, homeServer, financeServer, watchlistServer, recipesServer, canvasServer, calendarServer, booksServer, healthServer, bookmarksServer, flowsServer, outfitsServer, musicServer, projectsServer, captureServer, todayServer];
