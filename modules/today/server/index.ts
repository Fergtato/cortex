import { Hono } from "hono";
import type { AppEnv, CortexServerModule, ServerContext } from "@cortex/core/server";
import { todayApi } from "./api";
import { isDay, isZone, readDay } from "./day";

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  app.get("/day", async (c) => {
    const today = c.req.query("today");
    const tz = c.req.query("tz");
    if (!isDay(today)) return c.json({ error: "That isn't a day" }, 400);
    if (!isZone(tz)) return c.json({ error: "That isn't a time zone" }, 400);
    return c.json(await readDay(ctx, c.get("userId"), today, tz));
  });
  return app;
}

export const todayServer: CortexServerModule = { id: "today", routes, api: todayApi, apiNote: "Shows only the apps this token can read." };
