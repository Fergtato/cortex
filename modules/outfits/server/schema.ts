import { z } from "zod";
import { ARCHIVE_REASONS, CATEGORY_IDS, COLOUR_IDS, LAUNDRY, SEASON_IDS, STATUSES } from "../shared/types";

/* Validation for Outfits' routes and its API operations. */

export const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const OPT_DATE = z.union([DATE, z.literal("")]);
export const ID = z.string().min(1).max(64);
export const IDS = z.array(ID).max(500);
const PHOTO = z.string().max(300).regex(/^(cortex-file:[\w-]+)?$/);
const TAGS = z.array(z.string().trim().toLowerCase().min(1).max(40)).max(40);
const SHORT = z.string().trim().max(200);
const LONG = z.string().max(10_000);

export const itemData = z.object({
  name: z.string().trim().min(1, "Give it a name").max(200),
  category: z.enum(CATEGORY_IDS),
  kind: SHORT,
  brand: SHORT,
  size: z.string().trim().max(40),
  colours: z.array(z.enum(COLOUR_IDS)).max(6),
  materials: SHORT,
  photo: PHOTO,
  purchaseDate: OPT_DATE,
  price: z.number().int().min(0).max(1e10).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  store: SHORT,
  link: z.string().trim().max(2000).regex(/^(https?:\/\/\S+)?$/i, "The link should start with http:// or https://"),
  seasons: z.array(z.enum(SEASON_IDS)).max(4),
  tags: TAGS,
  care: z.string().max(2000),
  notes: LONG,
  status: z.enum(STATUSES),
  archivedReason: z.union([z.enum(ARCHIVE_REASONS.map((r) => r.id) as [string, ...string[]]), z.literal("")]),
  archivedAt: OPT_DATE,
  laundry: z.enum(LAUNDRY.map((l) => l.id) as [string, ...string[]]),
});

export const outfitData = z.object({
  name: z.string().trim().min(1, "Give the outfit a name").max(200),
  itemIds: IDS,
  photo: PHOTO,
  tags: TAGS,
  seasons: z.array(z.enum(SEASON_IDS)).max(4),
  notes: LONG,
});

export const wearInput = z.object({ date: DATE, outfitId: ID.nullable().default(null), itemIds: IDS.default([]), note: z.string().max(500).default("") });
export const planInput = z.object({ date: DATE, outfitId: ID.nullable().default(null), note: z.string().max(500).default("") });
export const tripInput = z
  .object({ name: z.string().trim().min(1, "Give the trip a name").max(200), start: DATE, end: DATE, outfitIds: IDS.default([]), itemIds: IDS.default([]), packed: IDS.default([]), notes: LONG.default("") })
  .refine((t) => t.end >= t.start, { message: "The trip ends before it starts" });
