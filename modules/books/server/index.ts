import { booksApi } from "./api";
import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, newId, rowsWhere, textMatch, trash, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import { STATUSES, WORK_KEY, type BookCollection, type BookDetails, type BookStatus, type BookSummary, type LibraryBook } from "../shared/types";

/*
 * Books server: the library (one row per work you track) and an Open Library
 * client. Open Library is public and keyless; requests go through
 * ctx.outbound (the guarded fetch) and are cached in memory, so pages never
 * fan out to it. OPEN_LIBRARY_BASE points tests at a fake.
 */

const T = { library: "books_library", collections: "books_collections", collectionBooks: "books_collection_books" } as const;
const OL = (process.env.OPEN_LIBRARY_BASE ?? "https://openlibrary.org").replace(/\/+$/, "");
const DAY_MS = 86_400_000;
const num = (v: unknown) => Number(v ?? 0);
const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.library)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("work_key", "text", (c) => c.notNull())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("authors", "text", (c) => c.notNull())
        .addColumn("cover_id", "integer")
        .addColumn("year", "integer")
        .addColumn("pages", "integer")
        .addColumn("status", "text", (c) => c.notNull())
        .addColumn("rating", "integer")
        .addColumn("progress", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("started_at", "text")
        .addColumn("finished_at", "text")
        .addColumn("added_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.library}_pk`, ["user_id", "work_key"])
        .execute();
    },
  },
  "0002_collections": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.collections)
        .addColumn("id", "text", (c) => c.primaryKey())
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("description", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .execute();
      await db.schema.createIndex("books_collections_user").on(T.collections).column("user_id").execute();
      // The book's own details too: it needn't be in the library.
      await db.schema
        .createTable(T.collectionBooks)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("collection_id", "text", (c) => c.notNull())
        .addColumn("work_key", "text", (c) => c.notNull())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("authors", "text", (c) => c.notNull())
        .addColumn("cover_id", "integer")
        .addColumn("year", "integer")
        .addColumn("pages", "integer")
        .addColumn("added_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.collectionBooks}_pk`, ["user_id", "collection_id", "work_key"])
        .execute();
    },
  },
};

/* ------------------------------------------------------- Open Library */

const cache = new Map<string, { at: number; value: unknown }>();
const MAX_CACHE = 2000;

async function ol<T>(ctx: ServerContext, path: string, ttl: number): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  const res = await ctx.outbound(`${OL}${path}`, { accept: "application/json" }, { timeoutMs: 12_000 });
  if (res.status === 404) throw new NotFound();
  if (res.status !== 200) throw new Error(`Open Library answered ${res.status}`);
  const value = res.json<T>();
  if (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(path, { at: Date.now(), value });
  return value;
}

class NotFound extends Error {}

const FIELDS = "key,title,author_name,cover_i,first_publish_year,number_of_pages_median";
const workId = (key: string) => String(key).replace(/^\/works\//, "");

function toSummary(d: any): BookSummary | null {
  const key = workId(d.key ?? "");
  if (!WORK_KEY.test(key) || !d.title) return null;
  return {
    key,
    title: String(d.title),
    authors: Array.isArray(d.author_name) ? d.author_name.slice(0, 4).map(String) : [],
    coverId: Number.isInteger(d.cover_i) ? d.cover_i : null,
    year: Number.isInteger(d.first_publish_year) ? d.first_publish_year : null,
    pages: Number.isInteger(d.number_of_pages_median) ? d.number_of_pages_median : null,
  };
}

async function searchBooks(ctx: ServerContext, q: string, page = 1): Promise<{ results: BookSummary[]; total: number }> {
  const r = await ol<{ docs: any[]; numFound: number }>(ctx, `/search.json?q=${encodeURIComponent(q)}&fields=${FIELDS}&limit=24&page=${page}`, DAY_MS);
  return { results: (r.docs ?? []).map(toSummary).filter((x): x is BookSummary => !!x), total: num(r.numFound) };
}

async function details(ctx: ServerContext, key: string): Promise<BookDetails> {
  const [work, found] = await Promise.all([
    ol<any>(ctx, `/works/${key}.json`, DAY_MS),
    ol<{ docs: any[] }>(ctx, `/search.json?q=${encodeURIComponent(`key:/works/${key}`)}&fields=${FIELDS}&limit=1`, DAY_MS).catch(() => ({ docs: [] })),
  ]);
  const s = toSummary(found.docs?.[0] ?? {}) ?? { key, title: String(work.title ?? "Untitled"), authors: [], coverId: null, year: null, pages: null };
  const desc = typeof work.description === "string" ? work.description : (work.description?.value ?? "");
  return {
    ...s,
    title: String(work.title ?? s.title),
    coverId: s.coverId ?? (Array.isArray(work.covers) && work.covers[0] > 0 ? work.covers[0] : null),
    // Open Library descriptions often end in a source list or markdown links; keep the prose.
    description: String(desc).split(/\r?\n-{3,}|\r?\n\(\[source\]/i)[0].replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim().slice(0, 4000),
    subjects: Array.isArray(work.subjects) ? work.subjects.slice(0, 12).map(String) : [],
  };
}

/* ------------------------------------------------------------- library */

const toBook = (r: any): LibraryBook => ({
  key: r.work_key,
  title: r.title,
  authors: JSON.parse(r.authors || "[]"),
  coverId: r.cover_id === null || r.cover_id === undefined ? null : num(r.cover_id),
  year: r.year === null || r.year === undefined ? null : num(r.year),
  pages: r.pages === null || r.pages === undefined ? null : num(r.pages),
  status: r.status,
  rating: r.rating === null || r.rating === undefined ? null : num(r.rating),
  progress: num(r.progress),
  startedAt: r.started_at ?? null,
  finishedAt: r.finished_at ?? null,
  addedAt: r.added_at,
  updatedAt: r.updated_at,
});

const nullable = (v: unknown) => (v === null || v === undefined ? null : num(v));
const toSaved = (r: any): BookSummary => ({ key: r.work_key, title: r.title, authors: JSON.parse(r.authors || "[]"), coverId: nullable(r.cover_id), year: nullable(r.year), pages: nullable(r.pages) });

async function readCollections(db: Kysely<any>, userId: string): Promise<BookCollection[]> {
  const u = forUser(db, userId);
  const [rows, books] = await Promise.all([
    u.selectFrom(T.collections).selectAll().orderBy("created_at").execute() as Promise<any[]>,
    u.selectFrom(T.collectionBooks).selectAll().orderBy("added_at").execute() as Promise<any[]>,
  ]);
  return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, createdAt: r.created_at, books: books.filter((b) => b.collection_id === r.id).map(toSaved) }));
}

const collectionBody = z.object({ name: z.string().trim().min(1, "Give it a name").max(120), description: z.string().trim().max(500) });

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const q = (c: Context<AppEnv>) => forUser(ctx.db, c.get("userId"));
  const bad = (c: Context, msg: string) => c.json({ error: msg }, 400);
  const keyOf = (c: Context) => {
    const k = c.req.param("key") ?? "";
    if (!WORK_KEY.test(k)) throw new BadKey();
    return k;
  };
  class BadKey extends Error {}
  app.onError((err, c) => {
    if (err instanceof BadKey) return c.json({ error: "That isn't a book id." }, 400);
    if (err instanceof NotFound) return c.json({ error: "Open Library doesn't know that book." }, 404);
    console.error("[books]", err);
    return c.json({ error: `Couldn't reach Open Library: ${(err as Error).message}` }, 502);
  });

  app.get("/search", async (c) => {
    const text = (c.req.query("q") ?? "").trim().slice(0, 200);
    if (!text) return c.json({ results: [], total: 0 });
    return c.json(await searchBooks(ctx, text, Math.max(1, Math.min(20, Number(c.req.query("page")) || 1))));
  });

  app.get("/trending", async (c) => {
    const r = await ol<{ works: any[] }>(ctx, `/trending/weekly.json?limit=30`, 6 * 3600_000);
    return c.json({ results: (r.works ?? []).map(toSummary).filter(Boolean) });
  });

  app.get("/works/:key", async (c) => c.json(await details(ctx, keyOf(c))));

  app.get("/library", async (c) => {
    const rows = (await q(c).selectFrom(T.library).selectAll().orderBy("updated_at", "desc").execute()) as any[];
    return c.json({ books: rows.map(toBook) });
  });

  /** Files a book (fetching its details the first time) or changes its status. */
  app.put("/library/:key", async (c) => {
    const key = keyOf(c);
    const b = z.object({ status: z.enum(STATUSES as [BookStatus, ...BookStatus[]]), today: DATE.optional() }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return bad(c, "Expected { status }");
    const day = b.data.today ?? today();
    const u = q(c);
    const cur: any = await u.selectFrom(T.library).selectAll().where("work_key", "=", key).executeTakeFirst();
    const t = now();
    const status = b.data.status;
    if (cur) {
      const set: Record<string, unknown> = { status, updated_at: t };
      if (status === "reading" && !cur.started_at) set.started_at = day;
      if (status === "read") {
        if (!cur.finished_at) set.finished_at = day;
        if (cur.pages) set.progress = num(cur.pages);
      }
      await u.updateTable(T.library).set(set).where("work_key", "=", key).execute();
    } else {
      const d = await details(ctx, key);
      await u
        .insertInto(T.library, {
          work_key: key,
          title: d.title,
          authors: JSON.stringify(d.authors),
          cover_id: d.coverId,
          year: d.year,
          pages: d.pages,
          status,
          rating: null,
          progress: status === "read" && d.pages ? d.pages : 0,
          started_at: status === "reading" ? day : null,
          finished_at: status === "read" ? day : null,
          added_at: t,
          updated_at: t,
        })
        .execute();
    }
    return c.json(toBook(await u.selectFrom(T.library).selectAll().where("work_key", "=", key).executeTakeFirst()));
  });

  app.patch("/library/:key", async (c) => {
    const key = keyOf(c);
    const b = z
      .object({
        rating: z.number().int().min(1).max(5).nullable(),
        progress: z.number().int().min(0).max(100_000),
        pages: z.number().int().min(1).max(100_000).nullable(),
        startedAt: DATE.nullable(),
        finishedAt: DATE.nullable(),
      })
      .partial()
      .safeParse(await c.req.json().catch(() => null));
    if (!b.success) return bad(c, "Expected rating, progress, pages or dates");
    const set: Record<string, unknown> = { updated_at: now() };
    if (b.data.rating !== undefined) set.rating = b.data.rating;
    if (b.data.progress !== undefined) set.progress = b.data.progress;
    if (b.data.pages !== undefined) set.pages = b.data.pages;
    if (b.data.startedAt !== undefined) set.started_at = b.data.startedAt;
    if (b.data.finishedAt !== undefined) set.finished_at = b.data.finishedAt;
    const u = q(c);
    await u.updateTable(T.library).set(set).where("work_key", "=", key).execute();
    const row = await u.selectFrom(T.library).selectAll().where("work_key", "=", key).executeTakeFirst();
    return row ? c.json(toBook(row)) : c.json({ error: "That book isn't in your library." }, 404);
  });

  app.delete("/library/:key", async (c) => {
    const key = keyOf(c);
    const rows = await rowsWhere(ctx.db, c.get("userId"), T.library, "work_key", [key]);
    if (rows.length) trash({ module: "books", kind: "book", title: String(rows[0].title || "Book"), rows: { [T.library]: rows } });
    await q(c).deleteFrom(T.library).where("work_key", "=", key).execute();
    return c.body(null, 204);
  });

  // ---- collections
  const own = async (c: Context<AppEnv>) => (await q(c).selectFrom(T.collections).selectAll().where("id", "=", c.req.param("id") ?? "").executeTakeFirst()) as any;
  const missing = (c: Context) => c.json({ error: "That collection doesn't exist." }, 404);
  app.get("/collections", async (c) => c.json({ collections: await readCollections(ctx.db, c.get("userId")) }));
  app.post("/collections", async (c) => {
    const b = collectionBody.partial({ description: true }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return bad(c, b.error.issues[0]?.message ?? "Expected { name }");
    const row = { id: newId(), name: b.data.name, description: b.data.description ?? "", created_at: now(), updated_at: now() };
    await q(c).insertInto(T.collections, row).execute();
    return c.json({ id: row.id, name: row.name, description: row.description, createdAt: row.created_at, books: [] } satisfies BookCollection, 201);
  });
  app.patch("/collections/:id", async (c) => {
    const b = collectionBody.partial().safeParse(await c.req.json().catch(() => null));
    if (!b.success) return bad(c, b.error.issues[0]?.message ?? "Expected a name or description");
    if (!(await own(c))) return missing(c);
    await q(c).updateTable(T.collections).set({ ...b.data, updated_at: now() }).where("id", "=", c.req.param("id")).execute();
    return c.json({ ok: true });
  });
  app.delete("/collections/:id", async (c) => {
    const row = await own(c);
    if (!row) return missing(c);
    const [rows, books] = await Promise.all([rowsWhere(ctx.db, c.get("userId"), T.collections, "id", [row.id]), rowsWhere(ctx.db, c.get("userId"), T.collectionBooks, "collection_id", [row.id])]);
    trash({ module: "books", kind: "collection", title: String(row.name), rows: { [T.collections]: rows, [T.collectionBooks]: books } });
    await q(c).deleteFrom(T.collectionBooks).where("collection_id", "=", row.id).execute();
    await q(c).deleteFrom(T.collections).where("id", "=", row.id).execute();
    return c.body(null, 204);
  });
  app.put("/collections/:id/books/:key", async (c) => {
    const key = keyOf(c);
    const row = await own(c);
    if (!row) return missing(c);
    const saved: any = await q(c).selectFrom(T.library).selectAll().where("work_key", "=", key).executeTakeFirst();
    const d = saved ? toSaved(saved) : await details(ctx, key);
    await q(c)
      .insertInto(T.collectionBooks, { collection_id: row.id, work_key: key, title: d.title, authors: JSON.stringify(d.authors), cover_id: d.coverId, year: d.year, pages: d.pages, added_at: now() })
      .onConflict((oc) => oc.columns(["user_id", "collection_id", "work_key"]).doNothing())
      .execute();
    return c.json({ ok: true, title: d.title });
  });
  app.delete("/collections/:id/books/:key", async (c) => {
    const key = keyOf(c);
    const row = await own(c);
    if (!row) return missing(c);
    const rows = (await rowsWhere(ctx.db, c.get("userId"), T.collectionBooks, "collection_id", [row.id])).filter((r: any) => r.work_key === key);
    if (rows.length) trash({ module: "books", kind: "book", title: `${rows[0].title} (from ${row.name})`, rows: { [T.collectionBooks]: rows } });
    await q(c).deleteFrom(T.collectionBooks).where("collection_id", "=", row.id).where("work_key", "=", key).execute();
    return c.body(null, 204);
  });

  // ---- backup (Settings → Backup)
  app.get("/backup", async (c) => {
    const all = async (t: string) => (await q(c).selectFrom(t).selectAll().execute()).map(({ user_id: _u, ...rest }: any) => rest);
    return c.json({ library: await all(T.library), collections: await all(T.collections), collectionBooks: await all(T.collectionBooks) });
  });
  app.post("/backup", async (c) => {
    const b = await c.req.json().catch(() => null);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || typeof b.data !== "object") return bad(c, "Expected { mode, data }");
    const rows = Array.isArray(b.data.library) ? b.data.library : [];
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, c.get("userId"));
      if (b.mode === "replace") for (const t of Object.values(T)) await u.deleteFrom(t).execute();
      for (const r of rows) {
        if (!r || typeof r !== "object" || !WORK_KEY.test(String(r.work_key))) continue;
        const { user_id: _u, ...values } = r;
        await u.deleteFrom(T.library).where("work_key", "=", values.work_key).execute();
        await u.insertInto(T.library, values).execute();
      }
      // Ids are global, so a collection from another account's file gets a new one.
      const ids = new Map<string, string>();
      for (const r of Array.isArray(b.data.collections) ? b.data.collections : []) {
        if (!r || typeof r.id !== "string" || typeof r.name !== "string") continue;
        const mine = await u.selectFrom(T.collections).select("id").where("id", "=", r.id).executeTakeFirst();
        const taken = !mine && (await trx.selectFrom(T.collections).select("id").where("id", "=", r.id).executeTakeFirst());
        const id = taken ? newId() : r.id;
        ids.set(r.id, id);
        const values = { name: r.name.slice(0, 120), description: String(r.description ?? "").slice(0, 500), created_at: String(r.created_at ?? now()), updated_at: now() };
        if (mine) await u.updateTable(T.collections).set(values).where("id", "=", id).execute();
        else await u.insertInto(T.collections, { id, ...values }).execute();
      }
      for (const r of Array.isArray(b.data.collectionBooks) ? b.data.collectionBooks : []) {
        const id = ids.get(r?.collection_id);
        if (!id || !WORK_KEY.test(String(r.work_key))) continue;
        await u
          .insertInto(T.collectionBooks, { collection_id: id, work_key: r.work_key, title: String(r.title ?? ""), authors: String(r.authors ?? "[]"), cover_id: r.cover_id ?? null, year: r.year ?? null, pages: r.pages ?? null, added_at: String(r.added_at ?? now()) })
          .onConflict((oc) => oc.columns(["user_id", "collection_id", "work_key"]).doNothing())
          .execute();
      }
    });
    return c.json({ ok: true, counts: { library: rows.length } });
  });

  return app;
}

/** Global search: your library by title or author. */
async function search(ctx: ServerContext, userId: string, text: string, limit: number): Promise<SearchHit[]> {
  const rows = (await forUser(ctx.db, userId).selectFrom(T.library).select(["work_key", "title", "authors", "status"]).where((eb) => eb.or([textMatch("title", text), textMatch("authors", text)])).limit(limit).execute()) as any[];
  const sets = (await forUser(ctx.db, userId).selectFrom(T.collections).select(["id", "name"]).where(textMatch("name", text)).limit(3).execute()) as any[];
  const collections: SearchHit[] = sets.map((r) => ({ source: "books", id: `collection:${r.id}`, title: r.name, snippet: "Book collection", href: `/books/collections/${r.id}`, icon: "folder", score: 1 }));
  return [...collections, ...rows.map((r): SearchHit => ({ source: "books", id: r.work_key, title: r.title, snippet: (JSON.parse(r.authors || "[]") as string[]).join(", "), href: `/books/w/${r.work_key}`, icon: "book" }))].slice(0, limit);
}

/** Global search beyond the library: books on Open Library. */
async function searchCatalogue(ctx: ServerContext, userId: string, text: string, limit: number): Promise<SearchHit[]> {
  const { results } = await searchBooks(ctx, text);
  const have = new Set(((await forUser(ctx.db, userId).selectFrom(T.library).select("work_key").execute()) as any[]).map((r) => r.work_key));
  return results.filter((b) => !have.has(b.key)).slice(0, limit).map((b) => ({ source: "books", id: b.key, title: b.title, snippet: [b.authors.slice(0, 2).join(", "), b.year].filter(Boolean).join(" · "), href: `/books/w/${b.key}`, icon: "book" }));
}

export const booksServer: CortexServerModule = { id: "books", migrations, routes, search, searchCatalogue, api: booksApi };
