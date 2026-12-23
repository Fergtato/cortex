import { z } from "zod";
import { ApiError, defineOp, flag, page, paged, rowsWhere, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { CATEGORY_IDS, LAUNDRY, STATUSES, type Item, type Outfit, type Plan, type Trip, type Wear } from "../shared/types";
import { DATE, ID as DATA_ID, IDS, itemData, outfitData } from "./schema";

/** Ids in API input go into module paths: word characters only. */
const ID = DATA_ID.regex(/^[\w-]+$/, "That id isn't valid");

/*
 * Outfits for API tokens, through the module's own routes: the wardrobe
 * (pieces and outfits), laundry, wears, plans and trips. Photos are left out
 * (uploads aren't part of the API). Prices are integer minor units (cents).
 */

const T = { items: "outfits_items", outfits: "outfits_outfits" } as const;
const LAUNDRY_IDS = LAUNDRY.map((l) => l.id) as [string, ...string[]];

interface Wardrobe {
  items: Item[];
  outfits: Outfit[];
  wears: Wear[];
  plans: Plan[];
  trips: Trip[];
}

const wardrobe = (call: ApiCall) => call.module<Wardrobe>("GET", "/wardrobe");
const strip = <O extends Record<string, unknown>>(o: O) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<O>;
const { photo: _ip, ...itemShape } = itemData.shape;
const { photo: _op, ...outfitShape } = outfitData.shape;
const itemFields = z.object(itemShape).partial();
const outfitFields = z.object(outfitShape).partial();

const itemOut = ({ photo: _p, ...i }: Item) => ({ ...i, hasPhoto: !!_p, url: `/outfits/i/${i.id}` });
const outfitOut = ({ photo: _p, ...o }: Outfit) => ({ ...o, hasPhoto: !!_p, url: `/outfits/o/${o.id}` });
const tripOut = (t: Trip) => ({ ...t, url: "/outfits/plan" });

async function find<K extends keyof Wardrobe>(call: ApiCall, key: K, id: string, what: string): Promise<Wardrobe[K][number]> {
  const x = ((await wardrobe(call))[key] as { id: string }[]).find((e) => e.id === id);
  if (!x) throw new ApiError("not_found", `That ${what} doesn't exist`);
  return x as Wardrobe[K][number];
}

const ITEM_HELP = `category is one of ${CATEGORY_IDS.join(", ")}; status owned, wishlist or archived; laundry ${LAUNDRY_IDS.join(", ")}; price in minor units (cents) with a 3-letter currency; dates YYYY-MM-DD.`;

export const outfitsApi: ApiOperation[] = [
  defineOp({
    id: "outfits.get_wardrobe",
    app: "outfits",
    access: "read",
    method: "GET",
    path: "/outfits/wardrobe",
    title: "Read the wardrobe",
    description: "Every piece of clothing and every outfit, with laundry state. status narrows the pieces (owned, wishlist, archived); category narrows them too.",
    input: z.object({ status: z.enum(STATUSES).optional(), category: z.enum(CATEGORY_IDS).optional(), favourite: flag.optional() }),
    async run(i, call) {
      const w = await wardrobe(call);
      const items = w.items.filter((x) => (!i.status || x.status === i.status) && (!i.category || x.category === i.category) && (i.favourite === undefined || x.favourite === i.favourite));
      return { items: items.map(itemOut), outfits: w.outfits.filter((o) => i.favourite === undefined || o.favourite === i.favourite).map(outfitOut) };
    },
  }),

  /* ---- pieces */
  defineOp({
    id: "outfits.create_item",
    app: "outfits",
    access: "write",
    method: "POST",
    path: "/outfits/items",
    title: "Add a piece of clothing",
    description: `Adds a piece to the wardrobe (or wishlist). ${ITEM_HELP}`,
    input: itemFields.required({ name: true, category: true }).extend({ favourite: z.boolean().optional() }),
    async run(i, call) {
      return itemOut(await call.module<Item>("POST", "/items", strip(i)));
    },
    summary: (_i, o) => `Added "${o.name}"`,
  }),
  defineOp({
    id: "outfits.update_item",
    app: "outfits",
    access: "write",
    method: "PATCH",
    path: "/outfits/items/{id}",
    title: "Update a piece of clothing",
    description: `Changes the fields given (lists replace the old ones). Changing notes or care keeps the earlier version in Trash. ${ITEM_HELP}`,
    input: itemFields.extend({ id: ID, favourite: z.boolean().optional() }),
    async versions(i, call) {
      const cur = (await find(call, "items", i.id, "piece")) as Item;
      if (!((i.notes !== undefined && i.notes !== cur.notes) || (i.care !== undefined && i.care !== cur.care))) return null;
      return { title: cur.name, rows: { [T.items]: await rowsWhere(call.ctx.db, call.userId, T.items, "id", [i.id]) } };
    },
    async run(i, call) {
      const { id, ...patch } = i;
      return itemOut(await call.module<Item>("PATCH", `/items/${id}`, strip(patch)));
    },
    summary: (_i, o) => `Updated "${o.name}"`,
  }),
  defineOp({
    id: "outfits.delete_item",
    app: "outfits",
    access: "delete",
    method: "DELETE",
    path: "/outfits/items/{id}",
    title: "Delete a piece of clothing",
    description: "Moves a piece to Trash. To keep its history, archive it instead (status archived).",
    input: z.object({ id: ID }),
    async run(i, call) {
      const cur = (await find(call, "items", i.id, "piece")) as Item;
      await call.module("DELETE", `/items/${i.id}`);
      return { deleted: true, name: cur.name };
    },
    summary: (_i, o) => `Deleted "${o.name}"`,
  }),
  defineOp({
    id: "outfits.set_laundry",
    app: "outfits",
    access: "write",
    method: "POST",
    path: "/outfits/items/laundry",
    title: "Set laundry state",
    description: `Marks pieces ${LAUNDRY_IDS.join(", ")}.`,
    input: z.object({ ids: IDS.min(1), laundry: z.enum(LAUNDRY_IDS) }),
    async run(i, call) {
      await call.module("POST", "/items/laundry", i);
      return { updated: i.ids.length, laundry: i.laundry };
    },
    summary: (i) => `Marked ${i.ids.length} piece${i.ids.length === 1 ? "" : "s"} ${i.laundry}`,
  }),

  /* ---- outfits */
  defineOp({
    id: "outfits.create_outfit",
    app: "outfits",
    access: "write",
    method: "POST",
    path: "/outfits/outfits",
    title: "Create an outfit",
    description: "An outfit from pieces (itemIds from get_wardrobe), with tags, seasons (spring, summer, autumn, winter) and notes.",
    input: outfitFields.required({ name: true }).extend({ favourite: z.boolean().optional() }),
    async run(i, call) {
      return outfitOut(await call.module<Outfit>("POST", "/outfits", strip(i)));
    },
    summary: (_i, o) => `Created outfit "${o.name}"`,
  }),
  defineOp({
    id: "outfits.update_outfit",
    app: "outfits",
    access: "write",
    method: "PATCH",
    path: "/outfits/outfits/{id}",
    title: "Update an outfit",
    description: "Changes the fields given (itemIds replace the old ones). Changing its pieces or notes keeps the earlier version in Trash. Past wears keep the pieces they had.",
    input: outfitFields.extend({ id: ID, favourite: z.boolean().optional() }),
    async versions(i, call) {
      const cur = (await find(call, "outfits", i.id, "outfit")) as Outfit;
      const changed = (i.notes !== undefined && i.notes !== cur.notes) || (i.itemIds !== undefined && JSON.stringify(i.itemIds) !== JSON.stringify(cur.itemIds));
      if (!changed) return null;
      return { title: cur.name, rows: { [T.outfits]: await rowsWhere(call.ctx.db, call.userId, T.outfits, "id", [i.id]) } };
    },
    async run(i, call) {
      const { id, ...patch } = i;
      return outfitOut(await call.module<Outfit>("PATCH", `/outfits/${id}`, strip(patch)));
    },
    summary: (_i, o) => `Updated outfit "${o.name}"`,
  }),
  defineOp({
    id: "outfits.delete_outfit",
    app: "outfits",
    access: "delete",
    method: "DELETE",
    path: "/outfits/outfits/{id}",
    title: "Delete an outfit",
    description: "Moves an outfit and its plans to Trash. Its pieces and past wears stay.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const cur = (await find(call, "outfits", i.id, "outfit")) as Outfit;
      await call.module("DELETE", `/outfits/${i.id}`);
      return { deleted: true, name: cur.name };
    },
    summary: (_i, o) => `Deleted outfit "${o.name}"`,
  }),

  /* ---- wears */
  defineOp({
    id: "outfits.list_wears",
    app: "outfits",
    access: "read",
    method: "GET",
    path: "/outfits/wears",
    title: "List what was worn",
    description: "Wears, newest first, optionally between from and to (YYYY-MM-DD).",
    input: page.extend({ from: DATE.optional(), to: DATE.optional() }),
    async run(i, call) {
      return paged((await wardrobe(call)).wears.filter((w) => (!i.from || w.date >= i.from) && (!i.to || w.date <= i.to)), i);
    },
  }),
  defineOp({
    id: "outfits.log_wear",
    app: "outfits",
    access: "write",
    method: "POST",
    path: "/outfits/wears",
    title: "Log what was worn",
    description: "Logs an outfit (outfitId) or some pieces (itemIds) as worn on a date (default today).",
    input: z.object({ date: DATE.optional(), outfitId: ID.nullable().optional(), itemIds: IDS.optional(), note: z.string().max(500).optional() }),
    async run(i, call) {
      return call.module<Wear>("POST", "/wears", strip({ ...i, date: i.date ?? call.today }));
    },
    summary: (_i, o) => `Logged a wear on ${o.date}`,
  }),
  defineOp({
    id: "outfits.delete_wear",
    app: "outfits",
    access: "delete",
    method: "DELETE",
    path: "/outfits/wears/{id}",
    title: "Delete a wear",
    description: "Moves a logged wear to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      await call.module("DELETE", `/wears/${i.id}`);
      return { deleted: true };
    },
  }),

  /* ---- plans */
  defineOp({
    id: "outfits.list_plans",
    app: "outfits",
    access: "read",
    method: "GET",
    path: "/outfits/plans",
    title: "List outfit plans",
    description: "Planned outfits by date, optionally between from and to (default from today).",
    input: z.object({ from: DATE.optional(), to: DATE.optional() }),
    async run(i, call) {
      const from = i.from ?? call.today;
      return { items: (await wardrobe(call)).plans.filter((p) => p.date >= from && (!i.to || p.date <= i.to)) };
    },
  }),
  defineOp({
    id: "outfits.create_plan",
    app: "outfits",
    access: "write",
    method: "POST",
    path: "/outfits/plans",
    title: "Plan an outfit",
    description: "Plans an outfit (outfitId) or a note for a date.",
    input: z.object({ date: DATE, outfitId: ID.nullable().optional(), note: z.string().max(500).optional() }),
    async run(i, call) {
      return call.module<Plan>("POST", "/plans", strip(i));
    },
    summary: (i) => `Planned an outfit for ${i.date}`,
  }),
  defineOp({
    id: "outfits.update_plan",
    app: "outfits",
    access: "write",
    method: "PATCH",
    path: "/outfits/plans/{id}",
    title: "Update an outfit plan",
    description: "Changes a plan's date, outfit or note.",
    input: z.object({ id: ID, date: DATE.optional(), outfitId: ID.nullable().optional(), note: z.string().max(500).optional() }),
    async run(i, call) {
      const { id, ...patch } = i;
      return call.module<Plan>("PATCH", `/plans/${id}`, strip(patch));
    },
  }),
  defineOp({
    id: "outfits.delete_plan",
    app: "outfits",
    access: "delete",
    method: "DELETE",
    path: "/outfits/plans/{id}",
    title: "Delete an outfit plan",
    description: "Moves a plan to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      await call.module("DELETE", `/plans/${i.id}`);
      return { deleted: true };
    },
  }),
  defineOp({
    id: "outfits.wear_plan",
    app: "outfits",
    access: "write",
    method: "POST",
    path: "/outfits/plans/{id}/wear",
    title: "Mark a plan worn",
    description: "Turns a plan into a wear on its date.",
    input: z.object({ id: ID }),
    async run(i, call) {
      return call.module<Wear>("POST", `/plans/${i.id}/wear`);
    },
    summary: (_i, o) => `Logged a wear on ${o.date}`,
  }),

  /* ---- trips */
  defineOp({
    id: "outfits.list_trips",
    app: "outfits",
    access: "read",
    method: "GET",
    path: "/outfits/trips",
    title: "List trips",
    description: "Trips with their outfits, extra pieces and what's packed.",
    input: z.object({}),
    async run(_i, call) {
      return { items: (await wardrobe(call)).trips.map(tripOut) };
    },
  }),
  defineOp({
    id: "outfits.create_trip",
    app: "outfits",
    access: "write",
    method: "POST",
    path: "/outfits/trips",
    title: "Create a trip",
    description: "A trip from start to end (YYYY-MM-DD) with outfits, extra pieces and packed pieces (ids).",
    input: z.object({ name: z.string().trim().min(1).max(200), start: DATE, end: DATE, outfitIds: IDS.optional(), itemIds: IDS.optional(), packed: IDS.optional(), notes: z.string().max(10_000).optional() }),
    async run(i, call) {
      return tripOut(await call.module<Trip>("POST", "/trips", strip(i)));
    },
    summary: (_i, o) => `Created trip "${o.name}"`,
  }),
  defineOp({
    id: "outfits.update_trip",
    app: "outfits",
    access: "write",
    method: "PATCH",
    path: "/outfits/trips/{id}",
    title: "Update a trip",
    description: "Changes the fields given (lists replace the old ones).",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(200).optional(), start: DATE.optional(), end: DATE.optional(), outfitIds: IDS.optional(), itemIds: IDS.optional(), packed: IDS.optional(), notes: z.string().max(10_000).optional() }),
    async run(i, call) {
      const { id, ...patch } = i;
      return tripOut(await call.module<Trip>("PATCH", `/trips/${id}`, strip(patch)));
    },
    summary: (_i, o) => `Updated trip "${o.name}"`,
  }),
  defineOp({
    id: "outfits.delete_trip",
    app: "outfits",
    access: "delete",
    method: "DELETE",
    path: "/outfits/trips/{id}",
    title: "Delete a trip",
    description: "Moves a trip to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const cur = (await find(call, "trips", i.id, "trip")) as Trip;
      await call.module("DELETE", `/trips/${i.id}`);
      return { deleted: true, name: cur.name };
    },
    summary: (_i, o) => `Deleted trip "${o.name}"`,
  }),
];
