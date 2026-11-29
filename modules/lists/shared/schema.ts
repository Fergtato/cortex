import { z } from "zod";

/*
 * Validation for everything the Lists server stores. Shared so a future REST
 * API validates with exactly the same rules as the app's own routes.
 */

export const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
export const DAY = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
export const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** An icon name from the shared catalogue (kebab-case). */
export const ICON = z.string().max(64).regex(/^[a-z0-9-]+$/);
/** A palette colour name (SELECT_COLORS). */
export const COLOR = z.string().max(24).regex(/^[a-z]+$/);

export const repeatSchema = z.object({
  every: z.number().int().min(1).max(365),
  unit: z.enum(["day", "week", "month", "year"]),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
});

const itemFields = {
  listId: ID,
  sectionId: ID.nullable(),
  parentId: ID.nullable(),
  title: z.string().max(500),
  description: z.string().max(20_000),
  done: z.boolean(),
  dueDate: DAY.nullable(),
  dueTime: TIME.nullable(),
  repeat: repeatSchema.nullable(),
  priority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  location: z.string().max(300),
  labels: z.array(ID).max(50),
  position: z.number().finite(),
};

/** A new item: only the list is required. A client may pick the id. */
export const itemCreate = z.object({ id: ID.optional(), ...itemFields }).partial().required({ listId: true });
export const itemPatch = z.object(itemFields).partial();

/** One change applied to many items at once (multi-select). */
export const itemBulk = z.object({
  ids: z.array(ID).min(1).max(500),
  action: z.enum(["complete", "reopen", "delete", "update"]),
  /** For "update": moving (list/section), dates and priority. */
  patch: z.object(itemFields).pick({ listId: true, sectionId: true, dueDate: true, dueTime: true, priority: true }).partial().optional(),
  /** Labels to add to every item ("update"). */
  addLabels: z.array(ID).max(50).optional(),
  today: DAY,
});

const sectionFields = {
  listId: ID,
  name: z.string().max(200),
  icon: ICON.nullable(),
  iconColor: COLOR.nullable(),
  position: z.number().finite(),
  collapsed: z.boolean(),
};
export const sectionCreate = z.object({ id: ID.optional(), ...sectionFields }).partial().required({ listId: true });
export const sectionPatch = z.object(sectionFields).omit({ listId: true }).partial();

const labelFields = {
  name: z.string().trim().min(1).max(60),
  color: COLOR,
  position: z.number().finite(),
};
export const labelCreate = z.object({ id: ID.optional(), ...labelFields }).partial().required({ name: true });
export const labelPatch = z.object(labelFields).partial();

/** Reorder or move items: each gets a new position, and optionally a new list, section or parent. */
export const itemMove = z.object({
  moves: z
    .array(
      z.object({
        id: ID,
        position: z.number().finite(),
        listId: ID.optional(),
        sectionId: ID.nullable().optional(),
        parentId: ID.nullable().optional(),
      }),
    )
    .min(1)
    .max(500),
});

/* ---- the lists collection (list headers, folders, advanced lists) ---- */

const listBase = {
  id: ID,
  name: z.string().max(200),
  icon: ICON.optional(),
  iconColor: COLOR.optional(),
  folderId: ID.nullable().optional(),
  order: z.number().finite().optional(),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite().optional(),
};

export const folderEntity = z.looseObject({
  kind: z.literal("folder"),
  id: ID,
  name: z.string().max(200),
  order: z.number().finite(),
  createdAt: z.number().finite(),
});

export const simpleEntity = z.looseObject({
  ...listBase,
  kind: z.literal("simple"),
  layout: z.enum(["checklist", "plain"]),
  showCompleted: z.boolean(),
});

/**
 * Advanced lists keep the table model the web app owns; the server checks
 * only its outline, and leniently: lists from Notes and v0 imports must
 * always stay saveable.
 */
export const advancedEntity = z.looseObject({
  ...listBase,
  name: z.string().max(200).optional(),
  createdAt: z.number().finite().optional(),
  kind: z.literal("database").optional(),
  properties: z.array(z.looseObject({ id: z.string() })).max(500),
  rows: z.array(z.looseObject({ id: z.string() })).max(100_000),
  views: z.array(z.looseObject({ id: z.string() })).max(100),
});

export const listEntity = z.union([folderEntity, simpleEntity, advancedEntity]);
export type ListEntity = z.infer<typeof listEntity>;
