import { z } from "zod";
import { ApiError, defineOp, type ApiOperation } from "@cortex/core/server";
import type { TodayData } from "../shared/types";
import { isDay, isZone, readDay } from "./day";

/*
 * Today for API tokens: the same day the page shows, narrowed to the apps
 * the token can read (like search), so Today read never reveals Health or
 * Finance to a token without them.
 */
const dayIn = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export const todayApi: ApiOperation[] = [
  defineOp({
    id: "today.get",
    app: "today",
    access: "read",
    method: "GET",
    path: "/today",
    title: "Get today",
    description:
      "Everything dated for a day across the apps this token can read: open overdue to-dos, then timed things by time (events, doses, appointments, to-dos with a time), then the rest by app. Defaults to today in the owner's time zone. Items with a `complete` or `move` path can be ticked or moved through those apps' own operations.",
    input: z.object({
      today: z.string().optional().describe("YYYY-MM-DD; defaults to the owner's today"),
      tz: z.string().optional().describe("IANA time zone; defaults to the owner's"),
    }),
    async run(i, call): Promise<TodayData> {
      const tz = i.tz ?? call.zone;
      if (!isZone(tz)) throw new ApiError("invalid", "tz must be an IANA time zone");
      // A zone without a day means today in that zone, not the owner's.
      const today = i.today ?? (i.tz ? dayIn(tz) : call.today);
      if (!isDay(today)) throw new ApiError("invalid", "today must be a day (YYYY-MM-DD)");
      return readDay(call.ctx, call.userId, today, tz, call.allowedApps);
    },
    summary: (_i, o) => `Today ${o.date}: ${o.items.length} item(s), ${o.overdue.length} overdue`,
  }),
];
