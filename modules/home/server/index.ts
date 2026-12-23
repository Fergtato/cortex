import { entityRoutes, entityTable, type CortexServerModule } from "@cortex/core/server";
import { homeApi } from "./api";
import { feed, places, weather } from "./outside";

/**
 * Home storage: one row per dashboard (or dashboard folder), see entityRoutes;
 * plus the outside data its widgets show (weather, places, feeds).
 */
export const homeServer: CortexServerModule = {
  id: "home",
  api: homeApi,
  migrations: { "0001_dashboards": entityTable("home_dashboards") },
  routes: (ctx) => {
    const app = entityRoutes(ctx, { dashboards: "home_dashboards" }, { module: "home", kinds: { dashboards: { kind: "dashboard", title: (d) => d.name || "Dashboard" } } });
    app.get("/weather", (c) => weather(ctx, c));
    app.get("/places", (c) => places(ctx, c));
    app.get("/feed", (c) => feed(ctx, c));
    return app;
  },
};
