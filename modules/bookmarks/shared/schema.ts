import { z } from "zod";
import { COPY_MODES, KINDS, STATUSES, normTag } from "./types";

/*
 * Validation for everything the Bookmarks server stores. Shared so any
 * other entry point (Flows, a future REST API) checks exactly the same rules.
 */

export const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
/** A web link: http(s) only, no credentials in it. */
export const URL_SCHEMA = z
  .string()
  .trim()
  .max(2000)
  .refine((s) => {
    try {
      const u = new URL(s);
      return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && !!u.hostname;
    } catch {
      return false;
    }
  }, "Paste a full link, starting with https://");
export const FILE_REF = z.string().regex(/^cortex-file:[0-9a-f-]{36}$/);
/** An icon name from the shared catalogue (kebab-case). */
export const ICON = z.string().max(64).regex(/^[a-z0-9-]*$/);
/** A palette colour name (SELECT_COLORS). */
export const COLOR = z.string().max(24).regex(/^[a-z]*$/);
export const TAGS = z
  .array(z.string().max(80))
  .max(50)
  .transform((ts) => [...new Set(ts.map(normTag).filter(Boolean))]);

const itemFields = {
  title: z.string().trim().max(500),
  description: z.string().max(5000),
  kind: z.enum(KINDS),
  note: z.string().max(20_000),
  favourite: z.boolean(),
  status: z.enum(STATUSES),
  tags: TAGS,
  categoryIds: z.array(ID).max(100),
};

/** A new item: a link (unfurled on the server) or an uploaded picture. */
export const itemCreate = z
  .object({
    url: URL_SCHEMA.optional(),
    image: FILE_REF.optional(),
    ...itemFields,
    /** Start saving a local copy straight away (the best mode for the kind). */
    copy: z.boolean().optional(),
  })
  .partial()
  .refine((v) => !!v.url || !!v.image, "Paste a link or add a picture");

export const itemPatch = z.object({ ...itemFields, url: URL_SCHEMA }).partial();

/** One change applied to many items at once. */
export const bulkPatch = z.object({
  ids: z.array(ID).min(1).max(500),
  status: z.enum(STATUSES).optional(),
  favourite: z.boolean().optional(),
  addTags: TAGS.optional(),
  removeTags: TAGS.optional(),
  addCategoryIds: z.array(ID).max(100).optional(),
  removeCategoryIds: z.array(ID).max(100).optional(),
});

/** Links dumped in the inbox, saved at once and read afterwards. */
export const inboxImport = z.object({
  links: z.array(z.object({ url: URL_SCHEMA, title: z.string().trim().max(500).optional(), tags: TAGS.optional() })).min(1).max(1000),
});

export const copyRequest = z.object({ mode: z.enum(COPY_MODES) });

export const categoryCreate = z.object({
  name: z.string().trim().min(1, "Name the collection").max(80),
  parentId: ID.nullable().optional(),
  icon: ICON.optional(),
  color: COLOR.optional(),
});

export const categoryPatch = z
  .object({
    name: z.string().trim().min(1, "Name the collection").max(80),
    parentId: ID.nullable(),
    icon: ICON,
    color: COLOR,
    position: z.number().finite(),
    download: z.boolean(),
  })
  .partial();

export const tagRename = z.object({ from: z.string().max(80), to: z.string().max(80) });
