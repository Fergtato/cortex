import { Hono } from "hono";
import type { AppEnv, CortexServerModule, ServerContext } from "@cortex/core/server";
import { buildDay, shownSources } from "../shared/day";
import type { TodayData, TodayPrefs } from "../shared/types";
import { todayApi } from "./api";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day (rejects 2026-02-30). */
export function isDay(s: unknown): s is string {
  if (typeof s !== "string" || !DAY.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** An IANA zone the runtime knows. */
export function isZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

async function readSettings(ctx: ServerContext, userId: string): Promise<{ prefs?: TodayPrefs; disabled: string[] }> {
  const row = await ctx.db.selectFrom("user_settings").select("data").where("user_id", "=", userId).executeTakeFirst();
  try {
    const data = row ? JSON.parse(row.data) : null;
    const prefs = data?.modules?.today;
    return {
      prefs: prefs && typeof prefs === "object" ? (prefs as TodayPrefs) : undefined,
      disabled: Array.isArray(data?.disabledModules) ? data.disabledModules.filter((x: unknown) => typeof x === "string") : [],
    };
  } catch {
    return { disabled: [] };
  }
}

/**
 * The person's day: every shown app's agenda for `today`, plus Lists'
 * overdue items. `allowed` (a token's readable apps) narrows the sources.
 */
export async function readDay(ctx: ServerContext, userId: string, today: string, tz: string, allowed?: string[]): Promise<TodayData> {
  const { prefs, disabled } = await readSettings(ctx, userId);
  let sources = shownSources(prefs, disabled);
  if (allowed) sources = sources.filter((s) => allowed.includes(s));
  if (!sources.length) return { date: today, overdue: [], items: [] };
  const all = await ctx.agenda(userId, { from: today, to: today, today, tz, overdue: sources.includes("lists"), sources });
  return buildDay(
    all.filter((a) => sources.includes(a.source)),
    today,
  );
}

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

export const todayServer: CortexServerModule = { id: "today", routes, api: todayApi };
