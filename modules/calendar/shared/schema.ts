import { z } from "zod";
import { parseRule } from "./rrule";

/* Validation for Calendar writes, shared with a future REST API. */

export const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
export const DAY = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
export const WALL = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d)?$/);
export const COLOR = z.string().max(24).regex(/^[a-z]+$/);
const RRULE = z
  .string()
  .max(500)
  .refine((v) => {
    try {
      parseRule(v);
      return true;
    } catch {
      return false;
    }
  }, "That repeat rule isn't supported");

export const calendarCreate = z.object({
  id: ID.optional(),
  name: z.string().trim().min(1).max(100),
  color: COLOR.default("blue"),
  kind: z.enum(["local", "subscription"]).default("local"),
  url: z
    .string()
    .trim()
    .max(2000)
    .transform((u) => u.replace(/^webcals?:\/\//i, "https://"))
    .refine((u) => /^https?:\/\//i.test(u), "Use an http(s) or webcal address")
    .nullable()
    .optional(),
  refreshMinutes: z.number().int().min(15).max(10_080).default(60),
});
export const calendarPatch = z
  .object({ name: z.string().trim().min(1).max(100), color: COLOR, visible: z.boolean(), position: z.number().finite(), refreshMinutes: z.number().int().min(15).max(10_080) })
  .partial();

const eventFields = {
  calendarId: ID,
  title: z.string().max(500),
  start: WALL,
  end: WALL,
  allDay: z.boolean(),
  rrule: RRULE.nullable(),
  location: z.string().max(300),
  description: z.string().max(20_000),
};
export const eventCreate = z
  .object({ id: ID.optional(), ...eventFields })
  .partial()
  .required({ calendarId: true, start: true, end: true })
  .refine((e) => e.end >= e.start, "An event can't end before it starts");
export const eventPatch = z.object(eventFields).partial();
export const scopeSchema = z.object({
  scope: z.enum(["this", "following", "all"]).default("all"),
  /** Which occurrence ("this" / "following"): its start in the series. */
  occurrence: WALL.optional(),
});
