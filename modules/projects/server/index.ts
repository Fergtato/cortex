import { projectsApi } from "./api";
import { Hono } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { forUser, newId, rowsWhere, snippetOf, textMatch, trash, type AgendaItem, type AgendaRange, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import { blankProject, COLOURS, readData, REF_KINDS, STAGE_IDS, stageLabel, type Category, type Project, type ProjectData } from "../shared/types";

/*
 * Projects. A project keeps name, stage, category, deadline and board order
 * as columns and the rest in one JSON `data` column, validated whole here; a
 * PATCH merges, then validates. Everything loads at once and the browser
 * sorts and filters. Lists, pages and boards belong to their own apps: a
 * project only stores their ids. Portable SQL only (SQLite + Postgres).
 */

const T = { projects: "projects_projects", categories: "projects_categories" } as const;

const now = () => new Date().toISOString();
const num = (v: unknown) => Number(v ?? 0);
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates look like 2026-12-31").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "That date doesn't exist");
const ID = z.string().max(64);
const LINK = z.string().trim().max(2000).regex(/^(https?:\/\/\S+)?$/i, "Links start with http:// or https://");
const PICTURE = z.string().trim().max(2000).regex(/^((cortex-file:[\w-]+)|(https:\/\/\S+))?$/i, "Pictures are an upload or an https link");
const NAME = z.string().trim().min(1, "Give it a name").max(200);

const refSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(REF_KINDS),
  url: LINK.default(""),
  title: z.string().trim().max(300).default(""),
  image: PICTURE.default(""),
  bookmarkId: ID.default(""),
});

const dataSchema = z.object({
  description: z.string().max(20_000),
  hero: PICTURE,
  tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(40, "Up to 40 tags"),
  listIds: z.array(z.string().min(1).max(64)).max(100, "Up to 100 lists"),
  boardId: ID,
  pageIds: z.array(z.string().min(1).max(64)).max(100, "Up to 100 pages"),
  refs: z.array(refSchema).max(200, "Up to 200 references"),
});

const columnsSchema = z.object({
  name: NAME,
  stage: z.enum(STAGE_IDS, { error: "Pick a stage: idea, planning, development or deployed" }),
  categoryId: ID.nullable(),
  deadline: DATE.nullable(),
  position: z.number().finite(),
});

const categorySchema = z.object({ name: z.string().trim().min(1, "Give the category a name").max(80), colour: z.enum(COLOURS), position: z.number().finite() });

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.projects)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("stage", "text", (c) => c.notNull())
        .addColumn("category_id", "text")
        .addColumn("deadline", "text")
        .addColumn("position", "real", (c) => c.notNull().defaultTo(0))
        .addColumn("data", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.projects}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.projects}_deadline_idx`).on(T.projects).columns(["user_id", "deadline"]).execute();
      await db.schema
        .createTable(T.categories)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("colour", "text", (c) => c.notNull())
        .addColumn("position", "real", (c) => c.notNull().defaultTo(0))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.categories}_pk`, ["user_id", "id"])
        .execute();
    },
  },
};

const parse = <V>(text: unknown, fallback: V): V => {
  try {
    return JSON.parse(String(text)) as V;
  } catch {
    return fallback;
  }
};

const toProject = (r: any): Project => ({
  ...readData(parse<Partial<ProjectData>>(r.data, {})),
  id: r.id,
  name: r.name,
  stage: r.stage,
  categoryId: r.category_id ?? null,
  deadline: r.deadline ?? null,
  position: num(r.position),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toCategory = (r: any): Category => ({ id: r.id, name: r.name, colour: r.colour, position: num(r.position) });

const firstIssue = (e: z.ZodError, fallback: string) => e.issues[0]?.message ?? fallback;
const DATA_KEYS = Object.keys(blankProject()) as (keyof ProjectData)[];
const COLUMN_KEYS = ["name", "stage", "categoryId", "deadline", "position"] as const;

function clean(d: ProjectData): ProjectData {
  return { ...d, tags: [...new Set(d.tags)], listIds: [...new Set(d.listIds)], pageIds: [...new Set(d.pageIds)] };
}

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const uid = (c: { get: (k: "userId") => string }) => c.get("userId");
  const q = (c: { get: (k: "userId") => string }) => forUser(ctx.db, uid(c));
  const bad = (c: any, msg: string) => c.json({ error: msg }, 400);
  const gone = (c: any) => c.json({ error: "Not found" }, 404);
  const body = (c: any) => c.req.json().catch(() => null);
  const one = async (c: any, id: string) => {
    const row = await q(c).selectFrom(T.projects).selectAll().where("id", "=", id).executeTakeFirst();
    return row ? toProject(row) : null;
  };
  /** A category id must be one of the person's, or null. */
  const ownCategory = async (c: any, id: string | null) => !id || !!(await q(c).selectFrom(T.categories).select("id").where("id", "=", id).executeTakeFirst());

  app.get("/all", async (c) => {
    const [projects, categories] = await Promise.all([q(c).selectFrom(T.projects).selectAll().execute(), q(c).selectFrom(T.categories).selectAll().orderBy("position").execute()]);
    return c.json({ projects: projects.map(toProject), categories: categories.map(toCategory) });
  });

  app.post("/projects", async (c) => {
    const b = await body(c);
    if (!b || typeof b !== "object") return bad(c, "Expected an object");
    // New projects go to the top of their column.
    const top = await q(c).selectFrom(T.projects).select((eb) => eb.fn.min("position").as("p")).executeTakeFirst();
    const cols = columnsSchema.safeParse({ name: b.name, stage: b.stage ?? "idea", categoryId: b.categoryId ?? null, deadline: b.deadline ?? null, position: num(top?.p) - 1 });
    if (!cols.success) return bad(c, firstIssue(cols.error, "Invalid project"));
    const data = dataSchema.safeParse({ ...blankProject(), ...(b.data && typeof b.data === "object" ? b.data : {}) });
    if (!data.success) return bad(c, firstIssue(data.error, "Invalid project"));
    if (!(await ownCategory(c, cols.data.categoryId))) return bad(c, "That category doesn't exist");
    const id = newId();
    const t = now();
    const v = cols.data;
    await q(c)
      .insertInto(T.projects, { id, name: v.name, stage: v.stage, category_id: v.categoryId, deadline: v.deadline, position: v.position, data: JSON.stringify(clean(data.data)), created_at: t, updated_at: t })
      .execute();
    return c.json(await one(c, id), 201);
  });

  // Any of the columns and data fields. Moving on the board (stage/position only) isn't an edit.
  app.patch("/projects/:id", async (c) => {
    const id = c.req.param("id");
    const b = await body(c);
    if (!b || typeof b !== "object" || Array.isArray(b)) return bad(c, "Expected an object");
    const cur = await one(c, id);
    if (!cur) return gone(c);
    const pick = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, k in b ? b[k] : (cur as any)[k]]));
    const cols = columnsSchema.safeParse(pick(COLUMN_KEYS));
    if (!cols.success) return bad(c, firstIssue(cols.error, "Invalid project"));
    const data = dataSchema.safeParse(pick(DATA_KEYS));
    if (!data.success) return bad(c, firstIssue(data.error, "Invalid project"));
    if ("categoryId" in b && !(await ownCategory(c, cols.data.categoryId))) return bad(c, "That category doesn't exist");
    const edit = Object.keys(b).some((k) => k !== "position" && k !== "stage");
    const v = cols.data;
    await q(c)
      .updateTable(T.projects)
      .set({ name: v.name, stage: v.stage, category_id: v.categoryId, deadline: v.deadline, position: v.position, data: JSON.stringify(clean(data.data)), ...(edit || "stage" in b ? { updated_at: now() } : {}) })
      .where("id", "=", id)
      .execute();
    return c.json(await one(c, id));
  });

  // Calendar drags a deadline to another day.
  app.patch("/projects/:id/move", async (c) => {
    const r = z.object({ dueDate: DATE }).safeParse(await body(c));
    if (!r.success) return bad(c, "Expected { dueDate }");
    const res = await q(c).updateTable(T.projects).set({ deadline: r.data.dueDate, updated_at: now() }).where("id", "=", c.req.param("id")).executeTakeFirst();
    if (!num(res.numUpdatedRows)) return gone(c);
    return c.json({ ok: true });
  });

  // Puts a list in a project at a place, or in none. A list is in one project at most.
  app.post("/place-list", async (c) => {
    const r = z.object({ listId: z.string().min(1).max(64), projectId: ID.nullable(), index: z.number().int().min(0).max(100).optional() }).safeParse(await body(c));
    if (!r.success) return bad(c, "Expected { listId, projectId, index }");
    const { listId, projectId, index } = r.data;
    const changed = await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid(c));
      const all = (await u.selectFrom(T.projects).selectAll().execute()).map(toProject);
      const target = projectId ? all.find((p) => p.id === projectId) : undefined;
      if (projectId && !target) return null;
      if (target && !target.listIds.includes(listId) && target.listIds.length >= 100) return "full" as const;
      const out: string[] = [];
      for (const p of all) {
        const next = p.listIds.filter((x) => x !== listId);
        if (p === target) next.splice(index ?? next.length, 0, listId);
        if (next.join() === p.listIds.join()) continue;
        const data = Object.fromEntries(DATA_KEYS.map((k) => [k, k === "listIds" ? next : p[k]]));
        await u.updateTable(T.projects).set({ data: JSON.stringify(data), updated_at: now() }).where("id", "=", p.id).execute();
        out.push(p.id);
      }
      return out;
    });
    if (!changed) return gone(c);
    if (changed === "full") return bad(c, "Up to 100 lists");
    const rows = changed.length ? await q(c).selectFrom(T.projects).selectAll().where("id", "in", changed).execute() : [];
    return c.json({ projects: rows.map(toProject) });
  });

  app.delete("/projects/:id", async (c) => {
    const id = c.req.param("id");
    const rows = await rowsWhere(ctx.db, uid(c), T.projects, "id", [id]);
    if (!rows.length) return gone(c);
    trash({ module: "projects", kind: "project", title: String(rows[0].name || "Project"), rows: { [T.projects]: rows } });
    await q(c).deleteFrom(T.projects).where("id", "=", id).execute();
    return c.body(null, 204);
  });

  /* ---- categories ---- */

  app.post("/categories", async (c) => {
    const b = await body(c);
    const last = await q(c).selectFrom(T.categories).select((eb) => eb.fn.max("position").as("p")).executeTakeFirst();
    const r = categorySchema.safeParse({ colour: "blue", position: num(last?.p) + 1, ...(b ?? {}) });
    if (!r.success) return bad(c, firstIssue(r.error, "Invalid category"));
    const cat = { id: newId(), ...r.data };
    await q(c).insertInto(T.categories, { ...cat, created_at: now() }).execute();
    return c.json(cat, 201);
  });

  app.patch("/categories/:id", async (c) => {
    const id = c.req.param("id");
    const row = await q(c).selectFrom(T.categories).selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) return gone(c);
    const { id: _i, ...cur } = toCategory(row);
    const r = categorySchema.safeParse({ ...cur, ...((await body(c)) ?? {}) });
    if (!r.success) return bad(c, firstIssue(r.error, "Invalid category"));
    await q(c).updateTable(T.categories).set(r.data).where("id", "=", id).execute();
    return c.json({ id, ...r.data });
  });

  // Its projects stay, uncategorised; Undo puts the category and their links back.
  app.delete("/categories/:id", async (c) => {
    const id = c.req.param("id");
    const rows = await rowsWhere(ctx.db, uid(c), T.categories, "id", [id]);
    if (!rows.length) return gone(c);
    const projects = await rowsWhere(ctx.db, uid(c), T.projects, "category_id", [id]);
    trash({ module: "projects", kind: "category", title: String(rows[0].name || "Category"), rows: { [T.categories]: rows, ...(projects.length ? { [T.projects]: projects } : {}) } });
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid(c));
      await u.updateTable(T.projects).set({ category_id: null }).where("category_id", "=", id).execute();
      await u.deleteFrom(T.categories).where("id", "=", id).execute();
    });
    return c.body(null, 204);
  });

  /* ---- backup (Settings → Backup) ---- */

  const COLS: Record<keyof typeof T, string[]> = {
    projects: ["id", "name", "stage", "category_id", "deadline", "position", "data", "created_at", "updated_at"],
    categories: ["id", "name", "colour", "position", "created_at"],
  };
  const REQUIRED: Record<keyof typeof T, string[]> = { projects: ["name", "stage", "data"], categories: ["name", "colour"] };

  app.get("/backup", async (c) => {
    const out: Record<string, unknown> = {};
    for (const [key, table] of Object.entries(T)) out[key] = (await q(c).selectFrom(table).selectAll().execute()).map(({ user_id: _u, ...rest }) => rest);
    return c.json(out);
  });

  app.post("/backup", async (c) => {
    const b = await body(c);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || typeof b.data !== "object" || !b.data) return bad(c, "Expected { mode, data }");
    const counts: Record<string, number> = {};
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid(c));
      if (b.mode === "replace") for (const table of Object.values(T)) await u.deleteFrom(table).execute();
      for (const key of Object.keys(T) as (keyof typeof T)[]) {
        const rows = Array.isArray(b.data[key]) ? b.data[key] : [];
        counts[key] = 0;
        for (const row of rows) {
          if (!row || typeof row !== "object" || typeof row.id !== "string" || row.id.length > 64) continue;
          if (REQUIRED[key].some((k) => typeof row[k] !== "string")) continue;
          if (key === "projects" && !STAGE_IDS.includes(row.stage)) continue;
          const values: Record<string, unknown> = Object.fromEntries(COLS[key].map((k) => [k, row[k] ?? null]));
          values.created_at ??= now();
          if ("updated_at" in values) values.updated_at ??= values.created_at;
          values.position = num(values.position);
          await u.deleteFrom(T[key]).where("id", "=", row.id).execute();
          await u.insertInto(T[key], values).execute();
          counts[key]++;
        }
      }
    });
    return c.json({ ok: true, counts });
  });

  return app;
}

/** Deadlines for Calendar (movable: drag a deadline to another day). */
async function agenda(ctx: ServerContext, userId: string, range: AgendaRange): Promise<AgendaItem[]> {
  const rows = await forUser(ctx.db, userId).selectFrom(T.projects).select(["id", "name", "stage", "deadline"]).where("deadline", ">=", range.from).where("deadline", "<=", range.to).execute();
  return rows.map((r: any) => ({
    source: "projects",
    id: r.id,
    title: `${r.name} due`,
    date: r.deadline,
    meta: stageLabel(r.stage),
    done: r.stage === "deployed",
    href: `/projects/p/${r.id}`,
    move: `/projects/projects/${r.id}/move`,
  }));
}

/** Global search: names first, then descriptions and tags. */
async function search(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const ql = q.toLowerCase();
  const rows = (await forUser(ctx.db, userId)
    .selectFrom(T.projects)
    .select(["id", "name", "stage", "data"])
    .where((eb) => eb.or([textMatch("name", q), textMatch("data", q)]))
    .limit(60)
    .execute()) as { id: string; name: string; stage: string; data: string }[];
  const hits: SearchHit[] = [];
  for (const r of rows) {
    const d = parse<Partial<ProjectData>>(r.data, {});
    const named = r.name.toLowerCase().includes(ql);
    const tag = d.tags?.find((t) => t.includes(ql));
    const inDesc = d.description?.toLowerCase().includes(ql);
    if (!named && !tag && !inDesc) continue;
    const snippet = named ? stageLabel(r.stage) : tag ? `Tag: ${tag}` : snippetOf(d.description ?? "", q);
    hits.push({ source: "projects", id: r.id, title: r.name, snippet, href: `/projects/p/${r.id}`, icon: "package", score: named ? (r.name.toLowerCase().startsWith(ql) ? 3 : 2) : 1 });
  }
  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
}

export const projectsServer: CortexServerModule = {
  id: "projects",
  migrations,
  routes,
  agenda,
  search,
  api: projectsApi,
  // A project keeps its lists, pages and board private with it.
  hiddenWith: async (ctx, userId, hidden) => {
    const rows = await forUser(ctx.db, userId).selectFrom(T.projects).selectAll().execute();
    return rows.map(toProject).filter((p) => hidden.has(p.id)).flatMap((p) => [...p.listIds, ...p.pageIds, ...(p.boardId ? [p.boardId] : [])]);
  },
};
