import { z } from "zod";
import { ApiError, defineOp, flag, newId, page, paged, rowsWhere, ymd, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { COLOURS, STAGE_IDS, stageLabel, type Category, type Project, type ProjectsState, type Ref } from "../shared/types";

/*
 * Projects for API tokens, through the module's own routes. A project's
 * lists, pages and board belong to Lists, Notes and Canvas: they're shown
 * here as ids and links, and deleting a project never touches them.
 */

const T = { projects: "projects_projects" } as const;
const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
const STAGE = z.enum(STAGE_IDS);
const COLOUR = z.enum(COLOURS);
const TAGS = z.array(z.string().trim().min(1).max(40)).max(40);
const HTTPS = z.string().trim().max(2000).regex(/^https:\/\/\S+$/i, "Use an https:// link");

const url = (id: string) => `/projects/p/${id}`;
const state = (call: ApiCall) => call.module<ProjectsState>("GET", "/all");

const refOut = (r: Ref) => ({ id: r.id, kind: r.kind, url: r.url, title: r.title, bookmarkId: r.bookmarkId || null });

function projectOut(p: Project, cats: Category[], full = false) {
  const cat = cats.find((c) => c.id === p.categoryId);
  const base = {
    id: p.id,
    name: p.name,
    stage: p.stage,
    stageLabel: stageLabel(p.stage),
    categoryId: p.categoryId,
    category: cat ? { id: cat.id, name: cat.name } : null,
    deadline: p.deadline,
    tags: p.tags,
    updatedAt: p.updatedAt,
    url: url(p.id),
  };
  if (!full) return base;
  return {
    ...base,
    description: p.description,
    references: p.refs.map(refOut),
    todoList: p.todoListId ? { id: p.todoListId, url: `/lists/l/${p.todoListId}` } : null,
    shoppingList: p.shoppingListId ? { id: p.shoppingListId, url: `/lists/l/${p.shoppingListId}` } : null,
    pages: p.pageIds.map((id) => ({ id, url: `/notes/id/${id}` })),
    board: p.boardId ? { id: p.boardId, url: `/canvas/b/${p.boardId}` } : null,
    createdAt: p.createdAt,
  };
}

async function mustProject(call: ApiCall, id: string) {
  const s = await state(call);
  const p = s.projects.find((x) => x.id === id);
  if (!p) throw new ApiError("not_found", "That project doesn't exist");
  return { p, cats: s.categories };
}

async function mustCategory(call: ApiCall, id: string) {
  const c = (await state(call)).categories.find((x) => x.id === id);
  if (!c) throw new ApiError("not_found", "That category doesn't exist");
  return c;
}

const catOut = (c: Category) => ({ id: c.id, name: c.name, colour: c.colour });

const projectVersion = async (call: ApiCall, id: string) => {
  const rows = await rowsWhere(call.ctx.db, call.userId, T.projects, "id", [id]);
  return rows.length ? { title: String(rows[0].name || "Project"), rows: { [T.projects]: rows } } : null;
};

export const projectsApi: ApiOperation[] = [
  defineOp({
    id: "projects.list_projects",
    app: "projects",
    access: "read",
    method: "GET",
    path: "/projects",
    title: "List projects",
    description: "Projects, most recently changed first. stage: idea, planning, development or deployed. overdue: a deadline before today and not deployed.",
    input: page.extend({ stage: STAGE.optional(), categoryId: ID.optional(), tag: z.string().max(40).optional(), overdue: flag.optional(), q: z.string().trim().max(200).optional() }),
    async run(i, call) {
      const s = await state(call);
      const q = i.q?.toLowerCase();
      const items = s.projects
        .filter(
          (p) =>
            (!i.stage || p.stage === i.stage) &&
            (!i.categoryId || p.categoryId === i.categoryId) &&
            (!i.tag || p.tags.includes(i.tag.toLowerCase())) &&
            (i.overdue === undefined || (!!p.deadline && p.deadline < call.today && p.stage !== "deployed") === i.overdue) &&
            (!q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || p.tags.some((t) => t.includes(q))),
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return paged(items.map((p) => projectOut(p, s.categories)), i);
    },
  }),
  defineOp({
    id: "projects.get_project",
    app: "projects",
    access: "read",
    method: "GET",
    path: "/projects/{id}",
    title: "Read a project",
    description: "A project with its description, references, and links to its to-do and shopping lists, pages and board.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const { p, cats } = await mustProject(call, i.id);
      return projectOut(p, cats, true);
    },
  }),
  defineOp({
    id: "projects.create_project",
    app: "projects",
    access: "write",
    method: "POST",
    path: "/projects",
    title: "Create a project",
    description: "A new project (stage idea unless given). deadline is YYYY-MM-DD; tags are lowercased.",
    input: z.object({ name: z.string().trim().min(1).max(200), stage: STAGE.optional(), categoryId: ID.nullable().optional(), deadline: ymd.nullable().optional(), tags: TAGS.optional(), description: z.string().max(20_000).optional() }),
    async run(i, call) {
      const p = await call.module<Project>("POST", "/projects", { name: i.name, stage: i.stage, categoryId: i.categoryId ?? null, deadline: i.deadline ?? null, data: { tags: i.tags ?? [], description: i.description ?? "" } });
      return projectOut(p, (await state(call)).categories, true);
    },
    summary: (i) => `Created project "${i.name}"`,
  }),
  defineOp({
    id: "projects.update_project",
    app: "projects",
    access: "write",
    method: "PATCH",
    path: "/projects/{id}",
    title: "Update a project",
    description: "Change a project's name, stage, category, deadline, tags (replaces them) or description. Changing the description keeps the earlier version in Trash.",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(200).optional(), stage: STAGE.optional(), categoryId: ID.nullable().optional(), deadline: ymd.nullable().optional(), tags: TAGS.optional(), description: z.string().max(20_000).optional() }),
    async versions(i, call) {
      if (i.description === undefined) return null;
      const { p } = await mustProject(call, i.id);
      return p.description === i.description ? null : projectVersion(call, i.id);
    },
    async run(i, call) {
      await mustProject(call, i.id);
      const { id, ...patch } = i;
      const body = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      const p = await call.module<Project>("PATCH", `/projects/${id}`, body);
      return projectOut(p, (await state(call)).categories, true);
    },
    summary: (_i, o) => `Updated project "${o.name}"`,
  }),
  defineOp({
    id: "projects.move_project",
    app: "projects",
    access: "write",
    method: "POST",
    path: "/projects/{id}/move",
    title: "Move a project to a stage",
    description: "Moves a project to idea, planning, development or deployed.",
    input: z.object({ id: ID, stage: STAGE }),
    async run(i, call) {
      await mustProject(call, i.id);
      const p = await call.module<Project>("PATCH", `/projects/${i.id}`, { stage: i.stage });
      return projectOut(p, (await state(call)).categories);
    },
    summary: (i, o) => `Moved "${o.name}" to ${stageLabel(i.stage)}`,
  }),
  defineOp({
    id: "projects.add_reference",
    app: "projects",
    access: "write",
    method: "POST",
    path: "/projects/{id}/references",
    title: "Add a reference to a project",
    description: "Adds a link, picture or video (an https address) to a project's references. Nothing is fetched.",
    input: z.object({ id: ID, kind: z.enum(["link", "image", "video"]), url: HTTPS, title: z.string().trim().max(300).optional() }),
    async versions(i, call) {
      return projectVersion(call, i.id);
    },
    async run(i, call) {
      const { p } = await mustProject(call, i.id);
      if (p.refs.length >= 200) throw new ApiError("invalid", "A project holds up to 200 references");
      const ref: Ref = { id: newId(), kind: i.kind, url: i.url, title: i.title ?? "", image: "", bookmarkId: "" };
      const next = await call.module<Project>("PATCH", `/projects/${i.id}`, { refs: [...p.refs, ref] });
      return projectOut(next, (await state(call)).categories, true);
    },
    summary: (_i, o) => `Added a reference to "${o.name}"`,
  }),
  defineOp({
    id: "projects.delete_project",
    app: "projects",
    access: "delete",
    method: "DELETE",
    path: "/projects/{id}",
    title: "Delete a project",
    description: "Moves a project to Trash. Its lists, pages and board stay in their apps.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const { p } = await mustProject(call, i.id);
      await call.module("DELETE", `/projects/${i.id}`);
      return { deleted: true, name: p.name };
    },
    summary: (_i, o) => `Deleted project "${o.name}"`,
  }),
  defineOp({
    id: "projects.list_categories",
    app: "projects",
    access: "read",
    method: "GET",
    path: "/projects/categories",
    title: "List project categories",
    description: "Categories for grouping projects.",
    input: z.object({}),
    async run(_i, call) {
      return { items: (await state(call)).categories.map(catOut) };
    },
  }),
  defineOp({
    id: "projects.create_category",
    app: "projects",
    access: "write",
    method: "POST",
    path: "/projects/categories",
    title: "Create a project category",
    description: "colour: gray, red, orange, yellow, green, cyan, blue, purple or pink.",
    input: z.object({ name: z.string().trim().min(1).max(80), colour: COLOUR.default("blue") }),
    async run(i, call) {
      return catOut(await call.module<Category>("POST", "/categories", i));
    },
    summary: (i) => `Created category "${i.name}"`,
  }),
  defineOp({
    id: "projects.update_category",
    app: "projects",
    access: "write",
    method: "PATCH",
    path: "/projects/categories/{id}",
    title: "Update a project category",
    description: "Renames a category or changes its colour.",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(80).optional(), colour: COLOUR.optional() }),
    async run(i, call) {
      await mustCategory(call, i.id);
      const { id, ...patch } = i;
      return catOut(await call.module<Category>("PATCH", `/categories/${id}`, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))));
    },
  }),
  defineOp({
    id: "projects.delete_category",
    app: "projects",
    access: "delete",
    method: "DELETE",
    path: "/projects/categories/{id}",
    title: "Delete a project category",
    description: "Moves a category to Trash. Its projects stay, uncategorised.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const c = await mustCategory(call, i.id);
      await call.module("DELETE", `/categories/${i.id}`);
      return { deleted: true, name: c.name };
    },
  }),
];
