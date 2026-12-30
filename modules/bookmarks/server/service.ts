import type { Kysely } from "kysely";
import { forUser, newId, rowsWhere, trash, type ServerContext } from "@cortex/core/server";
import type { z } from "zod";
import { copyModes, hostOf, normTag, STATUSES, urlKey, type Bookmark, type Category, type CopyMode, type GalleryPhoto, type Kind, type LocalCopy, type Status, type Unfurled } from "../shared/types";
import type { bulkPatch, categoryCreate, categoryPatch, inboxImport, itemCreate, itemPatch } from "../shared/schema";
import { EXT } from "./images";
import { fetchImage, siteName, unfurl, type UnfurlResult } from "./unfurl";

/*
 * Every Bookmarks read and write goes through here (routes, Flows actions,
 * backup), so the rules live in one place: per-user queries via forUser,
 * tags and collections kept in their link tables, and trash() before any
 * delete.
 */

export const T = {
  items: "bookmarks_items",
  categories: "bookmarks_categories",
  itemCategories: "bookmarks_item_categories",
  itemTags: "bookmarks_item_tags",
  content: "bookmarks_content",
  downloads: "bookmarks_downloads",
  pinterest: "bookmarks_pinterest",
  pinBoards: "bookmarks_pinterest_boards",
  pins: "bookmarks_pinterest_pins",
} as const;

const now = () => new Date().toISOString();
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** A stored gallery (JSON text), keeping only stored or https pictures. */
export function readGallery(v: unknown): GalleryPhoto[] {
  let list: unknown;
  try {
    list = typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list
    .filter((p): p is { image: string; ratio?: unknown } => !!p && typeof p.image === "string" && (/^cortex-file:[\w-]{1,64}$/.test(p.image) || /^https:\/\/[^\s"'<>]+$/.test(p.image)))
    .slice(0, 20)
    .map((p) => ({ image: p.image, ratio: typeof p.ratio === "number" && Number.isFinite(p.ratio) && p.ratio > 0 ? p.ratio : null }));
}

export class NotFound extends Error {}
export class Invalid extends Error {}

/* -------------------------------------------------------------- rows */

function toCopy(r: any): LocalCopy | null {
  if (!r.copy_mode || !r.copy_status) return null;
  return { mode: r.copy_mode, status: r.copy_status, file: r.copy_file ?? null, error: r.copy_error ?? null, progress: num(r.copy_progress), size: num(r.copy_size), at: r.copy_at ?? null };
}

function toItem(r: any, tags: string[], categoryIds: string[]): Bookmark {
  return {
    id: r.id,
    url: r.url ?? "",
    originUrl: r.origin_url ?? null,
    title: r.title ?? "",
    description: r.description ?? "",
    kind: r.kind,
    site: r.site ?? "",
    host: r.host ?? "",
    image: r.image ?? null,
    imageRatio: num(r.image_ratio),
    gallery: readGallery(r.gallery),
    favicon: r.favicon ?? null,
    author: r.author ?? "",
    publishedAt: r.published_at ?? null,
    note: r.note ?? "",
    favourite: !!Number(r.favourite),
    status: r.status,
    tags,
    categoryIds,
    copy: toCopy(r),
    reading: r.read_state === "waiting",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toCategory(r: any): Category {
  return { id: r.id, name: r.name, parentId: r.parent_id ?? null, icon: r.icon ?? "", color: r.color ?? "", position: Number(r.position ?? 0), download: !!Number(r.download ?? 0), createdAt: r.created_at };
}

async function linksFor(db: Kysely<any>, uid: string, ids: string[] | null) {
  const u = forUser(db, uid);
  let tq = u.selectFrom(T.itemTags).select(["item_id", "tag"]);
  let cq = u.selectFrom(T.itemCategories).select(["item_id", "category_id"]);
  if (ids) {
    if (!ids.length) return { tags: new Map<string, string[]>(), cats: new Map<string, string[]>() };
    tq = tq.where("item_id", "in", ids);
    cq = cq.where("item_id", "in", ids);
  }
  const [tagRows, catRows] = await Promise.all([tq.orderBy("tag").execute(), cq.execute()]);
  const tags = new Map<string, string[]>();
  const cats = new Map<string, string[]>();
  for (const r of tagRows as any[]) (tags.get(r.item_id) ?? tags.set(r.item_id, []).get(r.item_id)!).push(r.tag);
  for (const r of catRows as any[]) (cats.get(r.item_id) ?? cats.set(r.item_id, []).get(r.item_id)!).push(r.category_id);
  return { tags, cats };
}

/** The whole library, newest first. */
export async function listItems(db: Kysely<any>, uid: string): Promise<Bookmark[]> {
  const rows = (await forUser(db, uid).selectFrom(T.items).selectAll().orderBy("created_at", "desc").execute()) as any[];
  const { tags, cats } = await linksFor(db, uid, null);
  return rows.map((r) => toItem(r, tags.get(r.id) ?? [], cats.get(r.id) ?? []));
}

export async function getItem(db: Kysely<any>, uid: string, id: string): Promise<Bookmark> {
  const r = await forUser(db, uid).selectFrom(T.items).selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new NotFound("That bookmark isn't in your library.");
  const { tags, cats } = await linksFor(db, uid, [id]);
  return toItem(r, tags.get(id) ?? [], cats.get(id) ?? []);
}

/** Raw row (internal fields such as source_image). */
export async function itemRow(db: Kysely<any>, uid: string, id: string): Promise<any | null> {
  return (await forUser(db, uid).selectFrom(T.items).selectAll().where("id", "=", id).executeTakeFirst()) ?? null;
}

export async function findByUrl(db: Kysely<any>, uid: string, url: string): Promise<string | null> {
  const r: any = await forUser(db, uid).selectFrom(T.items).select("id").where("url_key", "=", urlKey(url)).executeTakeFirst();
  return r?.id ?? null;
}

/** Keeps only collection ids that exist for this person. */
async function ownCategories(db: Kysely<any>, uid: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = (await forUser(db, uid).selectFrom(T.categories).select("id").where("id", "in", [...new Set(ids)]).execute()) as any[];
  return rows.map((r) => r.id);
}

async function setTags(db: Kysely<any>, uid: string, id: string, tags: string[]) {
  const u = forUser(db, uid);
  await u.deleteFrom(T.itemTags).where("item_id", "=", id).execute();
  const clean = [...new Set(tags.map(normTag).filter(Boolean))].slice(0, 50);
  if (clean.length) await u.insertInto(T.itemTags, clean.map((tag) => ({ item_id: id, tag }))).execute();
}

async function setCategories(db: Kysely<any>, uid: string, id: string, ids: string[]) {
  const u = forUser(db, uid);
  await u.deleteFrom(T.itemCategories).where("item_id", "=", id).execute();
  const own = await ownCategories(db, uid, ids);
  if (own.length) await u.insertInto(T.itemCategories, own.map((category_id) => ({ item_id: id, category_id }))).execute();
}

/* ------------------------------------------------------------ unfurl */

const cache = new Map<string, { at: number; value: UnfurlResult }>();
const CACHE_MS = 10 * 60_000;

/** Reads a link (cached ten minutes per person, so the add dialog's preview and the save share one fetch). */
export async function preview(ctx: ServerContext, uid: string, url: string): Promise<Unfurled> {
  const key = `${uid}|${urlKey(url)}`;
  const hit = cache.get(key);
  let value: UnfurlResult;
  if (hit && Date.now() - hit.at < CACHE_MS) value = hit.value;
  else {
    value = await unfurl(ctx, url);
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    // keep bytes out of the cache; a picture link is fetched again on save
    const { imageBytes: _b, imageInfo: _i, ...rest } = value;
    cache.set(key, { at: Date.now(), value: rest });
  }
  const { imageBytes: _b, imageInfo: _i, ...out } = value;
  return { ...out, existingId: await findByUrl(ctx.db, uid, url) };
}

/** Stores the preview picture; returns its ref and shape, or nulls. Tiny pictures (tracking pixels, logos) don't count. */
async function storePicture(ctx: ServerContext, uid: string, imageUrl: string | null, referer: string): Promise<{ image: string | null; ratio: number | null }> {
  if (!imageUrl) return { image: null, ratio: null };
  const got = await fetchImage(ctx, imageUrl, referer);
  if (!got) return { image: null, ratio: null };
  const { width, height, type } = got.info;
  if (width && height && width < 80 && height < 80) return { image: null, ratio: null };
  try {
    const id = await ctx.files.save(uid, got.bytes, `preview.${EXT[type]}`, type);
    return { image: `cortex-file:${id}`, ratio: width && height ? Math.round((width / height) * 1000) / 1000 : null };
  } catch {
    return { image: null, ratio: null };
  }
}

/** Stores a link's picture: its bytes when the link is a picture, else its picture, else the fallback. `source` is the address that worked. */
async function storeLinkPicture(ctx: ServerContext, uid: string, p: UnfurlResult, referer: string): Promise<{ image: string | null; ratio: number | null; source: string | null }> {
  if (p.isImage && p.imageBytes && p.imageInfo) return { ...(await storeBytes(ctx, uid, p.imageBytes, p.imageInfo)), source: p.imageUrl };
  for (const u of [p.imageUrl, p.imageFallback]) {
    if (!u) continue;
    const pic = await storePicture(ctx, uid, u, referer);
    if (pic.image) return { ...pic, source: u };
  }
  return { image: null, ratio: null, source: p.imageUrl };
}

/** Stores a post's other pictures, in order; a picture that can't be read is left out. */
async function storeGallery(ctx: ServerContext, uid: string, urls: string[], referer: string): Promise<string | null> {
  const out: GalleryPhoto[] = [];
  for (const u of urls.slice(0, 20)) {
    const pic = await storePicture(ctx, uid, u, referer);
    if (pic.image) out.push({ image: pic.image, ratio: pic.ratio });
  }
  return out.length ? JSON.stringify(out) : null;
}

/** The site's icon: reuse one already stored for the same host, else fetch it. */
export async function storeIcon(ctx: ServerContext, uid: string, host: string, iconUrl: string | null, referer: string): Promise<string | null> {
  if (!host) return null;
  const known: any = await forUser(ctx.db, uid).selectFrom(T.items).select("favicon").where("host", "=", host).where("favicon", "is not", null).executeTakeFirst();
  if (known?.favicon) return known.favicon;
  const tries = [iconUrl, `https://${host}/apple-touch-icon.png`].filter((u, i, a): u is string => !!u && a.indexOf(u) === i);
  for (const u of tries) {
    const got = await fetchImage(ctx, u, referer);
    if (!got || (got.info.width && got.info.width < 16)) continue;
    try {
      return `cortex-file:${await ctx.files.save(uid, got.bytes, `icon.${EXT[got.info.type]}`, got.info.type)}`;
    } catch {
      return null;
    }
  }
  return null;
}

/* ----------------------------------------------------------- writes */

type CreateInput = z.output<typeof itemCreate>;

export interface Created {
  item: Bookmark;
  existing: boolean;
}

/**
 * Saves a link (reading it first) or an uploaded picture. A link already in
 * the library isn't saved twice: its tags, collections and note gain the new ones.
 */
export async function createItem(ctx: ServerContext, uid: string, input: CreateInput): Promise<Created> {
  const db = ctx.db;
  const u = forUser(db, uid);
  const t = now();
  if (input.url) {
    const existing = await findByUrl(db, uid, input.url);
    if (existing) {
      const cur = await getItem(db, uid, existing);
      if (input.tags?.length) await setTags(db, uid, existing, [...cur.tags, ...input.tags]);
      if (input.categoryIds?.length) await setCategories(db, uid, existing, [...cur.categoryIds, ...input.categoryIds]);
      // A new note joins the old one (Capture sends the words around a link), unless it's already there.
      const note = input.note?.trim();
      const merged = note && !cur.note.includes(note) ? (cur.note ? `${cur.note}\n${note}` : note).slice(0, 20_000) : null;
      if (input.tags?.length || input.categoryIds?.length || merged !== null)
        await u.updateTable(T.items).set({ updated_at: t, ...(merged !== null ? { note: merged } : {}) }).where("id", "=", existing).execute();
      return { item: await getItem(db, uid, existing), existing: true };
    }
  }

  const id = newId();
  let row: Record<string, unknown>;
  if (input.url) {
    const p = await unfurlForSave(ctx, uid, input.url);
    const pic = await storeLinkPicture(ctx, uid, p, input.url);
    const favicon = await storeIcon(ctx, uid, p.host, p.faviconUrl, input.url).catch(() => null);
    row = {
      id,
      url: input.url,
      url_key: urlKey(input.url),
      title: (input.title || p.title).slice(0, 500),
      description: (input.description ?? p.description).slice(0, 5000),
      kind: input.kind ?? p.kind,
      site: p.site.slice(0, 120),
      host: p.host,
      image: pic.image,
      image_ratio: pic.ratio,
      gallery: p.gallery?.length ? await storeGallery(ctx, uid, p.gallery, input.url) : null,
      source_image: pic.source,
      favicon,
      author: p.author.slice(0, 200),
      published_at: p.publishedAt,
    };
  } else {
    row = { id, url: "", url_key: `upload:${id}`, title: (input.title ?? "").slice(0, 500), description: (input.description ?? "").slice(0, 5000), kind: input.kind ?? "image", site: "", host: "", image: input.image, image_ratio: null, source_image: null, favicon: null, author: "", published_at: null };
  }
  await u
    .insertInto(T.items, {
      ...row,
      note: input.note ?? "",
      favourite: input.favourite ? 1 : 0,
      status: input.status ?? "saved",
      copy_mode: null,
      copy_status: null,
      copy_file: null,
      copy_error: null,
      copy_progress: null,
      copy_size: null,
      copy_at: null,
      created_at: t,
      updated_at: t,
    })
    .execute();
  if (input.tags?.length) await setTags(db, uid, id, input.tags);
  if (input.categoryIds?.length) await setCategories(db, uid, id, input.categoryIds);
  return { item: await getItem(db, uid, id), existing: false };
}

/**
 * Puts many links in the inbox without reading them (reader.ts does that
 * after). Ones already in the library are left exactly as they are.
 */
export async function importLinks(db: Kysely<any>, uid: string, links: z.output<typeof inboxImport>["links"]): Promise<{ added: number; existing: number }> {
  const byKey = new Map<string, (typeof links)[number]>();
  for (const l of links) if (!byKey.has(urlKey(l.url))) byKey.set(urlKey(l.url), l);
  const keys = [...byKey.keys()];
  const start = Date.now();
  let added = 0;
  await db.transaction().execute(async (trx) => {
    const u = forUser(trx, uid);
    const have = new Set<string>();
    for (let i = 0; i < keys.length; i += 400) for (const r of (await u.selectFrom(T.items).select("url_key").where("url_key", "in", keys.slice(i, i + 400)).execute()) as any[]) have.add(r.url_key);
    const tags: { item_id: string; tag: string }[] = [];
    const rows = keys
      .filter((k) => !have.has(k))
      .map((url_key, i) => {
        const l = byKey.get(url_key)!;
        const id = newId();
        const host = hostOf(l.url);
        // a millisecond apart, so the inbox keeps the order they came in
        const at = new Date(start + i).toISOString();
        for (const tag of l.tags ?? []) tags.push({ item_id: id, tag });
        return { id, url: l.url, url_key, title: l.title ?? "", description: "", kind: "website", site: siteName(host).slice(0, 120), host, author: "", note: "", favourite: 0, status: "inbox", read_state: "waiting", created_at: at, updated_at: at };
      });
    for (let i = 0; i < rows.length; i += 50) await u.insertInto(T.items, rows.slice(i, i + 50)).execute();
    for (let i = 0; i < tags.length; i += 400) await u.insertInto(T.itemTags, tags.slice(i, i + 400)).execute();
    added = rows.length;
  });
  return { added, existing: links.length - added };
}

async function unfurlForSave(ctx: ServerContext, uid: string, url: string): Promise<UnfurlResult> {
  const hit = cache.get(`${uid}|${urlKey(url)}`);
  if (hit && Date.now() - hit.at < CACHE_MS && !hit.value.isImage) return hit.value;
  return unfurl(ctx, url);
}

async function storeBytes(ctx: ServerContext, uid: string, bytes: Uint8Array, info: { type: keyof typeof EXT; width: number; height: number }) {
  try {
    const id = await ctx.files.save(uid, bytes, `image.${EXT[info.type]}`, info.type);
    return { image: `cortex-file:${id}`, ratio: info.width && info.height ? Math.round((info.width / info.height) * 1000) / 1000 : null };
  } catch {
    return { image: null, ratio: null };
  }
}

/** Reads the link again and refreshes title, picture and kind (keeps the person's notes, tags and collections). */
export async function refreshItem(ctx: ServerContext, uid: string, id: string): Promise<Bookmark> {
  const r = await itemRow(ctx.db, uid, id);
  if (!r) throw new NotFound("That bookmark isn't in your library.");
  if (!r.url) return getItem(ctx.db, uid, id);
  cache.delete(`${uid}|${urlKey(r.url)}`);
  const p = await unfurl(ctx, r.url);
  const pic = await storeLinkPicture(ctx, uid, p, r.url);
  const favicon = r.favicon ?? (await storeIcon(ctx, uid, p.host, p.faviconUrl, r.url).catch(() => null));
  await forUser(ctx.db, uid)
    .updateTable(T.items)
    .set({
      // a page that couldn't be read only gets its site's name: keep a better title
      title: (r.title && (p.title === p.site || p.title === p.host) ? r.title : p.title.slice(0, 500)) || r.title,
      description: p.description.slice(0, 5000) || r.description,
      kind: p.kind,
      site: p.site.slice(0, 120),
      host: p.host,
      image: pic.image ?? r.image,
      image_ratio: pic.image ? pic.ratio : r.image_ratio,
      ...(p.gallery?.length ? { gallery: await storeGallery(ctx, uid, p.gallery, r.url) } : {}),
      source_image: pic.source ?? r.source_image,
      favicon,
      author: p.author.slice(0, 200) || r.author,
      published_at: p.publishedAt ?? r.published_at,
      updated_at: now(),
    })
    .where("id", "=", id)
    .execute();
  return getItem(ctx.db, uid, id);
}

export async function patchItem(db: Kysely<any>, uid: string, id: string, patch: z.output<typeof itemPatch>): Promise<Bookmark> {
  const r = await itemRow(db, uid, id);
  if (!r) throw new NotFound("That bookmark isn't in your library.");
  const set: Record<string, unknown> = {};
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.description !== undefined) set.description = patch.description;
  if (patch.kind !== undefined) set.kind = patch.kind;
  if (patch.note !== undefined) set.note = patch.note;
  if (patch.status !== undefined) set.status = patch.status;
  if (patch.favourite !== undefined) set.favourite = patch.favourite ? 1 : 0;
  if (patch.url !== undefined && patch.url !== r.url) {
    const dupe = await findByUrl(db, uid, patch.url);
    if (dupe && dupe !== id) throw new Invalid("That link is already in your library.");
    Object.assign(set, { url: patch.url, url_key: urlKey(patch.url), host: hostOf(patch.url), site: siteName(hostOf(patch.url), r.site) });
  }
  // a favourite or status toggle isn't an edit: keep "recently updated" honest
  const edits = Object.keys(set).some((k) => k !== "favourite" && k !== "status") || patch.tags !== undefined || patch.categoryIds !== undefined;
  if (edits) set.updated_at = now();
  await db.transaction().execute(async (trx) => {
    if (Object.keys(set).length) await forUser(trx, uid).updateTable(T.items).set(set).where("id", "=", id).execute();
    if (patch.tags !== undefined) await setTags(trx, uid, id, patch.tags);
    if (patch.categoryIds !== undefined) await setCategories(trx, uid, id, patch.categoryIds);
  });
  return getItem(db, uid, id);
}

/** One change to many items, in one transaction. */
export async function bulkItems(db: Kysely<any>, uid: string, b: z.output<typeof bulkPatch>): Promise<number> {
  const u = forUser(db, uid);
  const ids = ((await u.selectFrom(T.items).select("id").where("id", "in", b.ids).execute()) as any[]).map((r) => r.id as string);
  if (!ids.length) return 0;
  const addCats = await ownCategories(db, uid, b.addCategoryIds ?? []);
  await db.transaction().execute(async (trx) => {
    const tu = forUser(trx, uid);
    const set: Record<string, unknown> = {};
    if (b.status) set.status = b.status;
    if (b.favourite !== undefined) set.favourite = b.favourite ? 1 : 0;
    if (b.addTags?.length || b.removeTags?.length || addCats.length || b.removeCategoryIds?.length) set.updated_at = now();
    if (Object.keys(set).length) await tu.updateTable(T.items).set(set).where("id", "in", ids).execute();
    if (b.removeTags?.length) await tu.deleteFrom(T.itemTags).where("item_id", "in", ids).where("tag", "in", b.removeTags).execute();
    if (b.removeCategoryIds?.length) await tu.deleteFrom(T.itemCategories).where("item_id", "in", ids).where("category_id", "in", b.removeCategoryIds).execute();
    if (b.addTags?.length) {
      const have = new Set(((await tu.selectFrom(T.itemTags).select(["item_id", "tag"]).where("item_id", "in", ids).where("tag", "in", b.addTags).execute()) as any[]).map((r) => `${r.item_id}|${r.tag}`));
      const rows = ids.flatMap((item_id) => b.addTags!.filter((tag) => !have.has(`${item_id}|${tag}`)).map((tag) => ({ item_id, tag })));
      for (let i = 0; i < rows.length; i += 400) await tu.insertInto(T.itemTags, rows.slice(i, i + 400)).execute();
    }
    if (addCats.length) {
      const have = new Set(((await tu.selectFrom(T.itemCategories).select(["item_id", "category_id"]).where("item_id", "in", ids).where("category_id", "in", addCats).execute()) as any[]).map((r) => `${r.item_id}|${r.category_id}`));
      const rows = ids.flatMap((item_id) => addCats.filter((c) => !have.has(`${item_id}|${c}`)).map((category_id) => ({ item_id, category_id })));
      for (let i = 0; i < rows.length; i += 400) await tu.insertInto(T.itemCategories, rows.slice(i, i + 400)).execute();
    }
  });
  return ids.length;
}

/** Deletes items into the trash (with their tags, collection links and saved page text). Files stay, so Undo brings everything back. */
export async function deleteItems(db: Kysely<any>, uid: string, ids: string[]): Promise<number> {
  const items = await rowsWhere(db, uid, T.items, "id", ids);
  if (!items.length) return 0;
  const found = items.map((r) => r.id as string);
  const [tags, cats, content] = await Promise.all([rowsWhere(db, uid, T.itemTags, "item_id", found), rowsWhere(db, uid, T.itemCategories, "item_id", found), rowsWhere(db, uid, T.content, "item_id", found)]);
  trash({ module: "bookmarks", kind: items.length === 1 ? "bookmark" : "bookmarks", title: items.length === 1 ? String(items[0].title || items[0].url || "Bookmark") : `${items.length} bookmarks`, rows: { [T.items]: items, [T.itemTags]: tags, [T.itemCategories]: cats, [T.content]: content } });
  await db.transaction().execute(async (trx) => {
    const u = forUser(trx, uid);
    for (let i = 0; i < found.length; i += 400) {
      const part = found.slice(i, i + 400);
      await u.deleteFrom(T.itemTags).where("item_id", "in", part).execute();
      await u.deleteFrom(T.itemCategories).where("item_id", "in", part).execute();
      await u.deleteFrom(T.content).where("item_id", "in", part).execute();
      await u.deleteFrom(T.items).where("id", "in", part).execute();
    }
  });
  return found.length;
}

/* ------------------------------------------------------------- copies */

export async function setCopy(db: Kysely<any>, uid: string, id: string, fields: Partial<{ mode: CopyMode | null; status: string | null; file: string | null; error: string | null; progress: number | null; size: number | null; at: string | null }>) {
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) set[`copy_${k}`] = v;
  await forUser(db, uid).updateTable(T.items).set(set).where("id", "=", id).execute();
}

/** Asks for a copy: refused while one is already on its way. */
export async function requestCopy(db: Kysely<any>, uid: string, id: string, mode: CopyMode, video: boolean): Promise<Bookmark> {
  const item = await getItem(db, uid, id);
  if (item.copy && (item.copy.status === "queued" || item.copy.status === "saving")) throw new Invalid("A copy is already being saved.");
  if (!copyModes(item, video).includes(mode)) throw new Invalid(mode === "video" ? "This link can't be saved as a video." : "That kind of copy doesn't fit this bookmark.");
  await setCopy(db, uid, id, { mode, status: "queued", file: null, error: null, progress: null, size: null, at: now() });
  return getItem(db, uid, id);
}

/** The best copy for an item straight after saving it, or null. */
export function autoCopyMode(item: Bookmark, video: boolean): CopyMode | null {
  return copyModes(item, video)[0] ?? null;
}

export async function clearCopy(ctx: ServerContext, uid: string, id: string): Promise<Bookmark> {
  const item = await getItem(ctx.db, uid, id);
  if (item.copy?.status === "queued" || item.copy?.status === "saving") throw new Invalid("Wait for the copy to finish first.");
  await forUser(ctx.db, uid).deleteFrom(T.content).where("item_id", "=", id).execute();
  await setCopy(ctx.db, uid, id, { mode: null, status: null, file: null, error: null, progress: null, size: null, at: null });
  return getItem(ctx.db, uid, id);
}

export async function getContent(db: Kysely<any>, uid: string, id: string): Promise<{ html: string; words: number; createdAt: string } | null> {
  const r: any = await forUser(db, uid).selectFrom(T.content).select(["html", "words", "created_at"]).where("item_id", "=", id).executeTakeFirst();
  return r ? { html: r.html, words: Number(r.words ?? 0), createdAt: r.created_at } : null;
}

export async function putContent(db: Kysely<any>, uid: string, id: string, html: string, text: string, words: number) {
  await db.transaction().execute(async (trx) => {
    const tu = forUser(trx, uid);
    await tu.deleteFrom(T.content).where("item_id", "=", id).execute();
    await tu.insertInto(T.content, { item_id: id, html, text: text.slice(0, 500_000), words, created_at: now() }).execute();
  });
}

/* --------------------------------------------------------- categories */

export async function listCategories(db: Kysely<any>, uid: string): Promise<Category[]> {
  const rows = (await forUser(db, uid).selectFrom(T.categories).selectAll().orderBy("position").orderBy("name").execute()) as any[];
  return rows.map(toCategory);
}

async function validParent(db: Kysely<any>, uid: string, parentId: string | null | undefined, self?: string): Promise<string | null> {
  if (!parentId) return null;
  if (parentId === self) throw new Invalid("A collection can't sit inside itself.");
  const p: any = await forUser(db, uid).selectFrom(T.categories).select(["id", "parent_id"]).where("id", "=", parentId).executeTakeFirst();
  if (!p) throw new Invalid("That parent collection doesn't exist.");
  if (p.parent_id) throw new Invalid("Collections nest one level deep.");
  if (self) {
    const kids: any = await forUser(db, uid).selectFrom(T.categories).select("id").where("parent_id", "=", self).executeTakeFirst();
    if (kids) throw new Invalid("A collection with its own sub-collections can't move inside another.");
  }
  return p.id;
}

export async function createCategory(db: Kysely<any>, uid: string, b: z.output<typeof categoryCreate>): Promise<Category> {
  const parent = await validParent(db, uid, b.parentId);
  const u = forUser(db, uid);
  const last: any = await u.selectFrom(T.categories).select((eb) => eb.fn.max("position").as("p")).executeTakeFirst();
  const id = newId();
  const t = now();
  await u.insertInto(T.categories, { id, name: b.name, parent_id: parent, icon: b.icon ?? "", color: b.color ?? "", position: Number(last?.p ?? 0) + 1, created_at: t, updated_at: t }).execute();
  return toCategory(await u.selectFrom(T.categories).selectAll().where("id", "=", id).executeTakeFirst());
}

export async function patchCategory(db: Kysely<any>, uid: string, id: string, b: z.output<typeof categoryPatch>): Promise<Category> {
  const u = forUser(db, uid);
  const cur = await u.selectFrom(T.categories).selectAll().where("id", "=", id).executeTakeFirst();
  if (!cur) throw new NotFound("That collection doesn't exist.");
  const set: Record<string, unknown> = { updated_at: now() };
  if (b.name !== undefined) set.name = b.name;
  if (b.icon !== undefined) set.icon = b.icon;
  if (b.color !== undefined) set.color = b.color;
  if (b.position !== undefined) set.position = b.position;
  if (b.download !== undefined) set.download = b.download ? 1 : 0;
  if (b.parentId !== undefined) set.parent_id = await validParent(db, uid, b.parentId, id);
  await u.updateTable(T.categories).set(set).where("id", "=", id).execute();
  return toCategory(await u.selectFrom(T.categories).selectAll().where("id", "=", id).executeTakeFirst());
}

/** Deletes a collection and its sub-collections into the trash. Bookmarks stay in the library. */
export async function deleteCategory(db: Kysely<any>, uid: string, id: string): Promise<void> {
  const own = await rowsWhere(db, uid, T.categories, "id", [id]);
  if (!own.length) throw new NotFound("That collection doesn't exist.");
  const kids = await rowsWhere(db, uid, T.categories, "parent_id", [id]);
  const ids = [id, ...kids.map((k) => k.id as string)];
  const links = await rowsWhere(db, uid, T.itemCategories, "category_id", ids);
  trash({ module: "bookmarks", kind: "collection", title: String(own[0].name), rows: { [T.categories]: [...own, ...kids], [T.itemCategories]: links } });
  await db.transaction().execute(async (trx) => {
    const tu = forUser(trx, uid);
    await tu.deleteFrom(T.itemCategories).where("category_id", "in", ids).execute();
    await tu.deleteFrom(T.categories).where("id", "in", ids).execute();
  });
}

export async function reorderCategories(db: Kysely<any>, uid: string, ids: string[]) {
  await db.transaction().execute(async (trx) => {
    const u = forUser(trx, uid);
    for (let i = 0; i < ids.length; i++) await u.updateTable(T.categories).set({ position: i + 1 }).where("id", "=", ids[i]).execute();
  });
}

/** A collection by name (case-insensitive), made if missing. For Flows. */
export async function categoryByName(db: Kysely<any>, uid: string, name: string): Promise<string | null> {
  const n = name.trim().slice(0, 80);
  if (!n) return null;
  const all = await listCategories(db, uid);
  const hit = all.find((c) => c.name.toLowerCase() === n.toLowerCase());
  return hit ? hit.id : (await createCategory(db, uid, { name: n })).id;
}

/* -------------------------------------------------------------- tags */

/** Renames a tag everywhere (merging into the new name if it already exists). */
export async function renameTag(db: Kysely<any>, uid: string, from: string, to: string): Promise<void> {
  const a = normTag(from);
  const b = normTag(to);
  if (!a || !b) throw new Invalid("Name the tag.");
  if (a === b) return;
  await db.transaction().execute(async (trx) => {
    const u = forUser(trx, uid);
    const items = ((await u.selectFrom(T.itemTags).select("item_id").where("tag", "=", a).execute()) as any[]).map((r) => r.item_id as string);
    if (!items.length) return;
    const already = new Set(((await u.selectFrom(T.itemTags).select("item_id").where("tag", "=", b).where("item_id", "in", items).execute()) as any[]).map((r) => r.item_id));
    await u.deleteFrom(T.itemTags).where("tag", "=", a).execute();
    const rows = items.filter((i) => !already.has(i)).map((item_id) => ({ item_id, tag: b }));
    for (let i = 0; i < rows.length; i += 400) await u.insertInto(T.itemTags, rows.slice(i, i + 400)).execute();
  });
}

/** Removes a tag from every item (into the trash, so Undo restores it). */
export async function deleteTag(db: Kysely<any>, uid: string, tag: string): Promise<void> {
  const t = normTag(tag);
  const rows = await rowsWhere(db, uid, T.itemTags, "tag", [t]);
  if (!rows.length) return;
  trash({ module: "bookmarks", kind: "tag", title: `#${t}`, rows: { [T.itemTags]: rows } });
  await forUser(db, uid).deleteFrom(T.itemTags).where("tag", "=", t).execute();
}

/* ------------------------------------------------------------ backup */

const strip = (rows: any[]) => rows.map(({ user_id: _u, ...rest }) => rest);

export async function exportAll(db: Kysely<any>, uid: string) {
  const u = forUser(db, uid);
  const [items, categories, itemTags, itemCategories, content] = await Promise.all([
    u.selectFrom(T.items).selectAll().execute(),
    u.selectFrom(T.categories).selectAll().execute(),
    u.selectFrom(T.itemTags).selectAll().execute(),
    u.selectFrom(T.itemCategories).selectAll().execute(),
    u.selectFrom(T.content).select(["item_id", "html", "text", "words", "created_at"]).execute(),
  ]);
  return { items: strip(items), categories: strip(categories), itemTags: strip(itemTags), itemCategories: strip(itemCategories), content: strip(content) };
}

const ITEM_COLS = ["id", "url", "url_key", "title", "description", "kind", "site", "host", "image", "image_ratio", "gallery", "source_image", "favicon", "author", "published_at", "origin_url", "note", "favourite", "status", "copy_mode", "copy_status", "copy_file", "copy_error", "copy_progress", "copy_size", "copy_at", "created_at", "updated_at"];
const CAT_COLS = ["id", "name", "parent_id", "icon", "color", "position", "download", "created_at", "updated_at"];
const pick = (r: any, cols: string[]) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]));
const ID_RE = /^[\w-]{1,64}$/;

/** Restores a backup. Merge replaces rows with the same id; replace empties the library first. */
export async function importAll(db: Kysely<any>, uid: string, data: any, mode: "merge" | "replace") {
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const items = arr(data?.items).filter((r: any) => r && ID_RE.test(String(r.id)) && typeof r.kind === "string");
  const cats = arr(data?.categories).filter((r: any) => r && ID_RE.test(String(r.id)) && typeof r.name === "string");
  const itemIds = new Set(items.map((r: any) => r.id));
  const catIds = new Set(cats.map((r: any) => r.id));
  await db.transaction().execute(async (trx) => {
    const u = forUser(trx, uid);
    if (mode === "replace") for (const t of [T.itemTags, T.itemCategories, T.content, T.items, T.categories]) await u.deleteFrom(t).execute();
    for (const r of cats) {
      await u.deleteFrom(T.categories).where("id", "=", r.id).execute();
      await u.insertInto(T.categories, { ...pick(r, CAT_COLS), icon: r.icon ?? "", color: r.color ?? "", position: Number(r.position ?? 0), download: Number(r.download) ? 1 : 0, updated_at: r.updated_at ?? r.created_at ?? now(), created_at: r.created_at ?? now() }).execute();
    }
    for (const r of items) {
      const row = pick(r, ITEM_COLS);
      // a copy in flight when the backup was made never finished
      if (row.copy_status === "queued" || row.copy_status === "saving") Object.assign(row, { copy_status: "failed", copy_error: "Interrupted. Try again." });
      row.status = isStatus(String(row.status)) ? row.status : "saved";
      row.favourite = Number(row.favourite) ? 1 : 0;
      const gallery = readGallery(row.gallery);
      row.gallery = gallery.length ? JSON.stringify(gallery) : null;
      row.url_key = row.url ? urlKey(String(row.url)) : (row.url_key ?? `upload:${r.id}`);
      row.created_at ??= now();
      row.updated_at ??= row.created_at;
      await u.deleteFrom(T.itemTags).where("item_id", "=", r.id).execute();
      await u.deleteFrom(T.itemCategories).where("item_id", "=", r.id).execute();
      await u.deleteFrom(T.content).where("item_id", "=", r.id).execute();
      await u.deleteFrom(T.items).where("id", "=", r.id).execute();
      await u.insertInto(T.items, row).execute();
    }
    const tags = arr(data?.itemTags).filter((r: any) => itemIds.has(r?.item_id) && typeof r.tag === "string" && normTag(r.tag));
    const seenTag = new Set<string>();
    const tagRows = tags.map((r: any) => ({ item_id: r.item_id, tag: normTag(r.tag) })).filter((r) => !seenTag.has(`${r.item_id}|${r.tag}`) && seenTag.add(`${r.item_id}|${r.tag}`));
    for (let i = 0; i < tagRows.length; i += 400) await u.insertInto(T.itemTags, tagRows.slice(i, i + 400)).execute();
    const existingCats = new Set(((await u.selectFrom(T.categories).select("id").execute()) as any[]).map((r) => r.id));
    const seenCat = new Set<string>();
    const catRows = arr(data?.itemCategories)
      .filter((r: any) => itemIds.has(r?.item_id) && (catIds.has(r.category_id) || existingCats.has(r.category_id)))
      .map((r: any) => ({ item_id: r.item_id, category_id: r.category_id }))
      .filter((r) => !seenCat.has(`${r.item_id}|${r.category_id}`) && seenCat.add(`${r.item_id}|${r.category_id}`));
    for (let i = 0; i < catRows.length; i += 400) await u.insertInto(T.itemCategories, catRows.slice(i, i + 400)).execute();
    for (const r of arr(data?.content).filter((r: any) => itemIds.has(r?.item_id) && typeof r.html === "string")) {
      await u.insertInto(T.content, { item_id: r.item_id, html: String(r.html).slice(0, 4_000_000), text: String(r.text ?? "").slice(0, 500_000), words: Number(r.words ?? 0), created_at: r.created_at ?? now() }).execute();
    }
  });
  return { items: items.length, categories: cats.length };
}

/* -------------------------------------------------------------- misc */

export const isKind = (k: string): k is Kind => ["website", "article", "video", "image", "pin", "tiktok", "reel", "post", "product"].includes(k);
export const isStatus = (s: string): s is Status => (STATUSES as readonly string[]).includes(s);
