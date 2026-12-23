import { z } from "zod";
import { quickAdd } from "@cortex/core/quickadd";
import { ApiError, defineOp, flag, newId, page, paged, rowsWhere, ymd, type ApiCall, type ApiOperation } from "@cortex/core/server";
import type { ListItem } from "../shared/types";
import { COLOR, ICON, ID, TIME, repeatSchema } from "../shared/schema";
import { itemEvents } from "./automation";
import { listsService, ListsError, T } from "./service";

/*
 * Lists for API tokens, through the same service (and validation) as the
 * app's own routes. Labels are given and returned by name; a new name makes
 * the label. Advanced lists' rows are read and written by column name.
 */

const svc = (call: ApiCall) => listsService(call.ctx.db, call.userId, itemEvents(call.ctx, call.userId));

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ListsError) throw new ApiError(e.status === 404 ? "not_found" : "invalid", e.message.replace(/\.$/, ""));
    throw e;
  }
}

const listUrl = (id: string) => `/lists/l/${id}`;
type Entity = Record<string, any> & { id: string };
const typeOf = (e: Entity) => (e.kind === "folder" ? "folder" : e.kind === "simple" ? "simple" : "advanced");

async function labelMaps(call: ApiCall) {
  const labels = await svc(call).listLabels();
  return { byId: new Map(labels.map((l) => [l.id, l.name])), byName: new Map(labels.map((l) => [l.name.toLowerCase(), l.id])) };
}

/** Label names → ids, making labels that don't exist yet. */
async function labelIds(call: ApiCall, names: string[]): Promise<string[]> {
  const { byName } = await labelMaps(call);
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim().replace(/^#/, "");
    if (!name) continue;
    let id = byName.get(name.toLowerCase());
    if (!id) {
      id = (await svc(call).createLabel({ name, color: "gray" })).id;
      byName.set(name.toLowerCase(), id);
    }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function itemOut(it: ListItem, names: Map<string, string>) {
  return {
    id: it.id,
    listId: it.listId,
    sectionId: it.sectionId,
    parentId: it.parentId,
    title: it.title,
    notes: it.description,
    done: it.done,
    doneAt: it.doneAt,
    dueDate: it.dueDate,
    dueTime: it.dueTime,
    repeat: it.repeat,
    priority: it.priority,
    location: it.location,
    labels: it.labels.map((l) => names.get(l) ?? l),
    createdAt: it.createdAt,
    updatedAt: it.updatedAt,
    url: listUrl(it.listId),
  };
}

async function mustList(call: ApiCall, id: string): Promise<Entity> {
  const e = (await svc(call).getList(id)) as Entity | null;
  if (!e || typeOf(e) === "folder") throw new ApiError("not_found", "That list doesn't exist");
  return e;
}

async function mustItem(call: ApiCall, id: string): Promise<ListItem> {
  const it = await svc(call).getItem(id);
  if (!it) throw new ApiError("not_found", "That item doesn't exist");
  return it;
}

const listOut = (e: Entity, openItems?: number) => ({
  id: e.id,
  name: e.name ?? "Untitled list",
  type: typeOf(e),
  icon: e.icon ?? null,
  folderId: e.folderId ?? null,
  ...(openItems !== undefined ? { openItems } : {}),
  ...(typeOf(e) === "advanced" ? { rows: Array.isArray(e.rows) ? e.rows.length : 0 } : {}),
  url: listUrl(e.id),
});

// ---- advanced lists ----

type Prop = { id: string; name: string; type: string; options?: { id: string; name: string }[] };

function cellsOut(props: Prop[], cells: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const p of props) {
    if (!(p.id in cells)) continue;
    const v = cells[p.id];
    if (p.type === "select") out[p.name] = p.options?.find((o) => o.id === v)?.name ?? v ?? null;
    else if (p.type === "multiselect" && Array.isArray(v)) out[p.name] = v.map((id) => p.options?.find((o) => o.id === id)?.name ?? id);
    else out[p.name] = v ?? null;
  }
  return out;
}

const COMPUTED = new Set(["formula", "created_time", "last_edited_time", "auto_id"]);

function cellsIn(props: Prop[], given: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, v] of Object.entries(given)) {
    const p = props.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!p) throw new ApiError("invalid", `No column called "${name}". Columns: ${props.map((x) => x.name).join(", ")}`);
    if (COMPUTED.has(p.type)) throw new ApiError("invalid", `"${p.name}" is worked out automatically`);
    const pick = (n: unknown) => {
      const o = p.options?.find((x) => x.name.toLowerCase() === String(n).toLowerCase() || x.id === n);
      if (!o) throw new ApiError("invalid", `"${n}" isn't a choice in "${p.name}". Choices: ${(p.options ?? []).map((x) => x.name).join(", ")}`);
      return o.id;
    };
    if (v === null) out[p.id] = null;
    else if (p.type === "select") out[p.id] = pick(v);
    else if (p.type === "multiselect") out[p.id] = (Array.isArray(v) ? v : [v]).map(pick);
    else if (p.type === "number") {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new ApiError("invalid", `"${p.name}" needs a number`);
      out[p.id] = n;
    } else if (p.type === "checkbox") out[p.id] = v === true || v === "true";
    else out[p.id] = String(v).slice(0, 20_000);
  }
  return out;
}

async function mustAdvanced(call: ApiCall, id: string): Promise<Entity> {
  const e = await mustList(call, id);
  if (typeOf(e) !== "advanced") throw new ApiError("invalid", "That's a simple list; use its items instead");
  return e;
}

const versionOf = async (call: ApiCall, e: Entity) => ({ title: String(e.name ?? "Untitled list"), rows: { [T.lists]: await rowsWhere(call.ctx.db, call.userId, T.lists, "id", [e.id]) } });

const rowOut = (e: Entity, r: any) => ({ id: r.id, cells: cellsOut(e.properties ?? [], r.cells ?? {}), createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null, url: listUrl(e.id) });

// ---- inputs ----

const itemFields = {
  title: z.string().trim().min(1).max(500),
  notes: z.string().max(20_000),
  due: ymd.nullable(),
  time: TIME.nullable(),
  priority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  labels: z.array(z.string().max(60)).max(50),
  location: z.string().max(300),
  repeat: repeatSchema.nullable(),
  sectionId: ID.nullable(),
  parentId: ID.nullable(),
};

export const listsApi: ApiOperation[] = [
  defineOp({
    id: "lists.list_lists",
    app: "lists",
    access: "read",
    method: "GET",
    path: "/lists",
    title: "List lists",
    description: "Every list: simple lists (items with tick boxes, dates, labels) and advanced lists (tables). openItems counts unticked items in simple lists.",
    input: z.object({ includeFolders: flag.optional() }),
    async run(i, call) {
      const s = svc(call);
      const lists = Object.values(await s.allLists()) as Entity[];
      const items = [] as { id: string; open: number }[];
      for (const l of lists) if (typeOf(l) === "simple") items.push({ id: l.id, open: (await s.listItems({ listId: l.id })).filter((x) => !x.done).length });
      const open = new Map(items.map((x) => [x.id, x.open]));
      return {
        items: lists
          .filter((l) => i.includeFolders || typeOf(l) !== "folder")
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .map((l) => (typeOf(l) === "folder" ? { id: l.id, name: l.name, type: "folder" } : listOut(l, open.get(l.id)))),
      };
    },
  }),
  defineOp({
    id: "lists.get_list",
    app: "lists",
    access: "read",
    method: "GET",
    path: "/lists/{id}",
    title: "Read a list",
    description: "A simple list with its sections and unticked items (includeDone for ticked ones too), or an advanced list's columns and row count.",
    input: z.object({ id: ID, includeDone: flag.optional() }),
    async run(i, call) {
      const e = await mustList(call, i.id);
      if (typeOf(e) === "advanced") return { ...listOut(e), columns: (e.properties ?? []).map((p: Prop) => ({ name: p.name, type: p.type, choices: p.options?.map((o) => o.name) })) };
      const s = svc(call);
      const { byId } = await labelMaps(call);
      const items = (await s.listItems({ listId: e.id })).filter((x) => i.includeDone || !x.done);
      return { ...listOut(e), sections: (await s.listSections(e.id)).map((x) => ({ id: x.id, name: x.name })), items: items.map((x) => itemOut(x, byId)) };
    },
    summary: (_i, o) => `Read "${o.name}"`,
  }),
  defineOp({
    id: "lists.create_list",
    app: "lists",
    access: "write",
    method: "POST",
    path: "/lists",
    title: "Create a list",
    description: "A new simple list (default) or an advanced list (a table with Name, Status and Date columns).",
    input: z.object({ name: z.string().trim().min(1).max(200), type: z.enum(["simple", "advanced"]).default("simple"), folderId: ID.optional(), icon: ICON.optional() }),
    async run(i, call) {
      const s = svc(call);
      const all = Object.values(await s.allLists()) as Entity[];
      const folderId = i.folderId ?? null;
      if (folderId && !all.some((l) => l.id === folderId && typeOf(l) === "folder")) throw new ApiError("not_found", "That folder doesn't exist");
      const order = all.filter((l) => (l.folderId ?? null) === folderId).reduce((m, l) => Math.max(m, Number(l.order ?? 0)), -1) + 1;
      const id = newId();
      const now = Date.now();
      let e: Entity;
      if (i.type === "simple") {
        e = { kind: "simple", id, name: i.name, icon: i.icon ?? "list-todo", layout: "checklist", showCompleted: false, folderId, order, createdAt: now, updatedAt: now };
      } else {
        const title = { id: newId(), name: "Name", type: "text" };
        const status = { id: newId(), name: "Status", type: "select", options: [{ id: newId(), name: "To do", color: "red" }, { id: newId(), name: "Doing", color: "yellow" }, { id: newId(), name: "Done", color: "green" }] };
        const date = { id: newId(), name: "Date", type: "date" };
        const view = { id: newId(), name: "Table", type: "table" };
        e = { id, name: i.name, properties: [title, status, date], rows: [], views: [view], activeViewId: view.id, nextSeq: 1, folderId, icon: i.icon ?? "table", order, createdAt: now, updatedAt: now };
      }
      await guard(() => s.syncLists({ upserts: { [id]: e } }));
      return listOut(e, i.type === "simple" ? 0 : undefined);
    },
    summary: (i) => `Created list "${i.name}"`,
  }),
  defineOp({
    id: "lists.update_list",
    app: "lists",
    access: "write",
    method: "PATCH",
    path: "/lists/{id}",
    title: "Update a list",
    description: "Rename a list, change its icon or move it into a folder (folderId; null for none).",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(200).optional(), icon: ICON.optional(), iconColor: COLOR.optional(), folderId: ID.nullable().optional() }),
    async run(i, call) {
      const s = svc(call);
      const e = await mustList(call, i.id);
      const next: Entity = { ...e, updatedAt: Date.now() };
      if (i.name !== undefined) next.name = i.name;
      if (i.icon !== undefined) next.icon = i.icon;
      if (i.iconColor !== undefined) next.iconColor = i.iconColor;
      if (i.folderId !== undefined) {
        if (i.folderId) {
          const f = (await s.getList(i.folderId)) as Entity | null;
          if (!f || typeOf(f) !== "folder") throw new ApiError("not_found", "That folder doesn't exist");
        }
        next.folderId = i.folderId;
      }
      await guard(() => s.syncLists({ upserts: { [e.id]: next } }));
      return listOut(next);
    },
    summary: (_i, o) => `Updated list "${o.name}"`,
  }),
  defineOp({
    id: "lists.delete_list",
    app: "lists",
    access: "delete",
    method: "DELETE",
    path: "/lists/{id}",
    title: "Delete a list",
    description: "Moves a list, with its sections and items, to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const e = await mustList(call, i.id);
      await guard(() => svc(call).deleteList(e.id));
      return { deleted: true, name: e.name ?? "Untitled list" };
    },
    summary: (_i, o) => `Deleted list "${o.name}"`,
  }),
  defineOp({
    id: "lists.list_items",
    app: "lists",
    access: "read",
    method: "GET",
    path: "/lists/items",
    title: "Find list items",
    description: "Items across simple lists or in one (listId). status: open (default), done or all. due: today (includes overdue), overdue, upcoming or any. Dates are local; today comes from the owner's time zone.",
    input: page.extend({ listId: ID.optional(), status: z.enum(["open", "done", "all"]).default("open"), due: z.enum(["today", "overdue", "upcoming", "any"]).default("any") }),
    async run(i, call) {
      const s = svc(call);
      let items: ListItem[] = [];
      if (i.listId) {
        await mustList(call, i.listId);
        items = await s.listItems({ listId: i.listId });
      } else {
        for (const l of Object.values(await s.allLists()) as Entity[]) if (typeOf(l) === "simple") items.push(...(await s.listItems({ listId: l.id })));
      }
      if (i.status !== "all") items = items.filter((x) => x.done === (i.status === "done"));
      const t = call.today;
      if (i.due === "today") items = items.filter((x) => x.dueDate && x.dueDate <= t);
      if (i.due === "overdue") items = items.filter((x) => x.dueDate && x.dueDate < t);
      if (i.due === "upcoming") items = items.filter((x) => x.dueDate && x.dueDate > t);
      if (!i.listId || i.due !== "any") items.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || (a.dueTime ?? "").localeCompare(b.dueTime ?? "") || b.priority - a.priority);
      const { byId } = await labelMaps(call);
      return paged(items.map((x) => itemOut(x, byId)), i);
    },
  }),
  defineOp({
    id: "lists.get_item",
    app: "lists",
    access: "read",
    method: "GET",
    path: "/lists/items/{id}",
    title: "Read a list item",
    description: "One item with its notes, dates, labels and repeat.",
    input: z.object({ id: ID }),
    async run(i, call) {
      return itemOut(await mustItem(call, i.id), (await labelMaps(call)).byId);
    },
  }),
  defineOp({
    id: "lists.add_item",
    app: "lists",
    access: "write",
    method: "POST",
    path: "/lists/{listId}/items",
    title: "Add a list item",
    description: "Adds an item to a simple list. With parse: true the title is read like the app's quick add (\"Call Sam tomorrow 3pm #work !! every week\": ! low, !! medium, !!! high, @place). due is YYYY-MM-DD, time HH:MM, priority 0–3, labels by name.",
    input: z.object({ listId: ID, ...itemFields, notes: itemFields.notes.optional(), due: itemFields.due.optional(), time: itemFields.time.optional(), priority: itemFields.priority.optional(), labels: itemFields.labels.optional(), location: itemFields.location.optional(), repeat: itemFields.repeat.optional(), sectionId: itemFields.sectionId.optional(), parentId: itemFields.parentId.optional(), parse: z.boolean().optional() }),
    async run(i, call) {
      const s = svc(call);
      const list = await mustList(call, i.listId);
      if (typeOf(list) !== "simple") throw new ApiError("invalid", "That's an advanced list; add a row instead");
      let { title, due, time, priority, labels, location, repeat } = i;
      if (i.parse) {
        const q = quickAdd(title, call.today);
        title = q.title || title;
        due ??= q.dueDate;
        time ??= q.dueTime;
        priority ??= q.priority;
        repeat ??= q.repeat;
        location ??= q.location || undefined;
        labels = [...(labels ?? []), ...q.labels];
      }
      const it = await guard(() =>
        s.createItem({ listId: list.id, title, description: i.notes ?? "", dueDate: due ?? null, dueTime: time ?? null, priority: priority ?? 0, location: location ?? "", repeat: repeat ?? null, sectionId: i.sectionId ?? null, parentId: i.parentId ?? null, labels: [] }),
      );
      const withLabels = labels?.length ? await guard(async () => s.updateItem(it.id, { labels: await labelIds(call, labels!) })) : it;
      return itemOut(withLabels, (await labelMaps(call)).byId);
    },
    summary: (_i, o) => `Added "${o.title}"`,
  }),
  defineOp({
    id: "lists.update_item",
    app: "lists",
    access: "write",
    method: "PATCH",
    path: "/lists/items/{id}",
    title: "Update a list item",
    description: "Change an item's title, notes, date, time, priority, labels (replaces them, by name), repeat, section, or move it to another simple list (listId). Changing notes keeps the earlier version in Trash.",
    input: z.object({ id: ID, ...Object.fromEntries(Object.entries(itemFields).map(([k, v]) => [k, v.optional()])), listId: ID.optional() }) as z.ZodType<any>,
    async versions(i: any, call) {
      if (i.notes === undefined) return null;
      const it = await mustItem(call, i.id);
      if (it.description === i.notes) return null;
      return { title: it.title || "Untitled", rows: { [T.items]: await rowsWhere(call.ctx.db, call.userId, T.items, "id", [i.id]) } };
    },
    async run(i: any, call) {
      const s = svc(call);
      await mustItem(call, i.id);
      const patch: Record<string, unknown> = {};
      if (i.title !== undefined) patch.title = i.title;
      if (i.notes !== undefined) patch.description = i.notes;
      if (i.due !== undefined) patch.dueDate = i.due;
      if (i.time !== undefined) patch.dueTime = i.time;
      if (i.priority !== undefined) patch.priority = i.priority;
      if (i.location !== undefined) patch.location = i.location;
      if (i.repeat !== undefined) patch.repeat = i.repeat;
      if (i.sectionId !== undefined) patch.sectionId = i.sectionId;
      if (i.parentId !== undefined) patch.parentId = i.parentId;
      if (i.listId !== undefined) patch.listId = i.listId;
      if (i.labels !== undefined) patch.labels = await labelIds(call, i.labels);
      const it = await guard(() => s.updateItem(i.id, patch));
      return itemOut(it, (await labelMaps(call)).byId);
    },
    summary: (_i, o: any) => `Updated "${o.title}"`,
  }),
  defineOp({
    id: "lists.complete_item",
    app: "lists",
    access: "write",
    method: "POST",
    path: "/lists/items/{id}/complete",
    title: "Tick off a list item",
    description: "Ticks an item (done: false unticks it). A repeating item moves to its next date and stays open (repeated: true).",
    input: z.object({ id: ID, done: z.boolean().default(true) }),
    async run(i, call) {
      await mustItem(call, i.id);
      const r = await guard(() => svc(call).completeItem(i.id, i.done, call.today));
      return { item: itemOut(r.item, (await labelMaps(call)).byId), repeated: r.repeated };
    },
    summary: (i, o) => `${i.done ? "Ticked" : "Unticked"} "${o.item.title}"`,
  }),
  defineOp({
    id: "lists.delete_item",
    app: "lists",
    access: "delete",
    method: "DELETE",
    path: "/lists/items/{id}",
    title: "Delete a list item",
    description: "Moves an item and its subtasks to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const it = await mustItem(call, i.id);
      await guard(() => svc(call).deleteItem(i.id));
      return { deleted: true, title: it.title };
    },
    summary: (_i, o) => `Deleted "${o.title}"`,
  }),
  defineOp({
    id: "lists.add_section",
    app: "lists",
    access: "write",
    method: "POST",
    path: "/lists/{listId}/sections",
    title: "Add a section to a list",
    description: "A heading that groups items in a simple list (\"Bakery\").",
    input: z.object({ listId: ID, name: z.string().trim().min(1).max(200), icon: ICON.optional() }),
    async run(i, call) {
      await mustList(call, i.listId);
      const sec = await guard(() => svc(call).createSection({ listId: i.listId, name: i.name, icon: i.icon ?? null }));
      return { id: sec.id, listId: sec.listId, name: sec.name };
    },
    summary: (i) => `Added section "${i.name}"`,
  }),
  defineOp({
    id: "lists.update_section",
    app: "lists",
    access: "write",
    method: "PATCH",
    path: "/lists/sections/{id}",
    title: "Rename a list section",
    description: "Renames a section or changes its icon.",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(200).optional(), icon: ICON.nullable().optional() }),
    async run(i, call) {
      const sec = await guard(() => svc(call).updateSection(i.id, { ...(i.name !== undefined ? { name: i.name } : {}), ...(i.icon !== undefined ? { icon: i.icon } : {}) }));
      return { id: sec.id, listId: sec.listId, name: sec.name };
    },
  }),
  defineOp({
    id: "lists.delete_section",
    app: "lists",
    access: "delete",
    method: "DELETE",
    path: "/lists/sections/{id}",
    title: "Delete a list section",
    description: "Removes a section. Its items stay in the list (keepItems, default true) or go to Trash with it.",
    input: z.object({ id: ID, keepItems: flag.default(true) }),
    async run(i, call) {
      const secs = await svc(call).listSections();
      const sec = secs.find((x) => x.id === i.id);
      if (!sec) throw new ApiError("not_found", "That section doesn't exist");
      await guard(() => svc(call).deleteSection(i.id, i.keepItems));
      return { deleted: true, name: sec.name };
    },
  }),
  defineOp({
    id: "lists.list_labels",
    app: "lists",
    access: "read",
    method: "GET",
    path: "/lists/labels",
    title: "List labels",
    description: "Labels shared by every simple list.",
    input: z.object({}),
    async run(_i, call) {
      return { items: (await svc(call).listLabels()).map((l) => ({ id: l.id, name: l.name, color: l.color })) };
    },
  }),
  defineOp({
    id: "lists.create_label",
    app: "lists",
    access: "write",
    method: "POST",
    path: "/lists/labels",
    title: "Create a label",
    description: "A label for list items. color is a palette name (gray, red, orange, yellow, green, blue, purple, pink…).",
    input: z.object({ name: z.string().trim().min(1).max(60), color: COLOR.default("gray") }),
    async run(i, call) {
      const l = await guard(() => svc(call).createLabel({ name: i.name, color: i.color }));
      return { id: l.id, name: l.name, color: l.color };
    },
    summary: (i) => `Created label "${i.name}"`,
  }),
  defineOp({
    id: "lists.update_label",
    app: "lists",
    access: "write",
    method: "PATCH",
    path: "/lists/labels/{id}",
    title: "Update a label",
    description: "Renames a label or changes its colour.",
    input: z.object({ id: ID, name: z.string().trim().min(1).max(60).optional(), color: COLOR.optional() }),
    async run(i, call) {
      const l = await guard(() => svc(call).updateLabel(i.id, { ...(i.name ? { name: i.name } : {}), ...(i.color ? { color: i.color } : {}) }));
      return { id: l.id, name: l.name, color: l.color };
    },
  }),
  defineOp({
    id: "lists.delete_label",
    app: "lists",
    access: "delete",
    method: "DELETE",
    path: "/lists/labels/{id}",
    title: "Delete a label",
    description: "Removes a label from every item (moved to Trash).",
    input: z.object({ id: ID }),
    async run(i, call) {
      const l = (await svc(call).listLabels()).find((x) => x.id === i.id);
      if (!l) throw new ApiError("not_found", "That label doesn't exist");
      await guard(() => svc(call).deleteLabel(i.id));
      return { deleted: true, name: l.name };
    },
  }),
  defineOp({
    id: "lists.list_rows",
    app: "lists",
    access: "read",
    method: "GET",
    path: "/lists/{id}/rows",
    title: "Read an advanced list's rows",
    description: "Rows of an advanced (table) list, cells keyed by column name. Choices show by name. Computed columns (formulas, auto ids) aren't included.",
    input: page.extend({ id: ID }),
    async run(i, call) {
      const e = await mustAdvanced(call, i.id);
      return paged((e.rows ?? []).map((r: any) => rowOut(e, r)), i);
    },
  }),
  defineOp({
    id: "lists.add_row",
    app: "lists",
    access: "write",
    method: "POST",
    path: "/lists/{id}/rows",
    title: "Add a row to an advanced list",
    description: "cells keyed by column name; choices by name, dates YYYY-MM-DD.",
    input: z.object({ id: ID, cells: z.record(z.string(), z.unknown()) }),
    async run(i, call) {
      const e = await mustAdvanced(call, i.id);
      const now = Date.now();
      const seq = Number(e.nextSeq ?? (e.rows?.length ?? 0) + 1);
      const row = { id: newId(), cells: cellsIn(e.properties ?? [], i.cells), createdAt: now, updatedAt: now, seq };
      const next = { ...e, rows: [...(e.rows ?? []), row], nextSeq: seq + 1, updatedAt: now };
      await guard(() => svc(call).syncLists({ upserts: { [e.id]: next } }));
      return rowOut(next, row);
    },
    summary: (_i, o) => `Added a row${o.cells && Object.values(o.cells)[0] ? ` "${Object.values(o.cells)[0]}"` : ""}`,
  }),
  defineOp({
    id: "lists.update_row",
    app: "lists",
    access: "write",
    method: "PATCH",
    path: "/lists/{id}/rows/{rowId}",
    title: "Update an advanced list row",
    description: "Changes the cells given (by column name); other cells stay. The earlier version of the list goes to Trash.",
    input: z.object({ id: ID, rowId: ID, cells: z.record(z.string(), z.unknown()) }),
    async versions(i, call) {
      return versionOf(call, await mustAdvanced(call, i.id));
    },
    async run(i, call) {
      const e = await mustAdvanced(call, i.id);
      const cur = (e.rows ?? []).find((r: any) => r.id === i.rowId);
      if (!cur) throw new ApiError("not_found", "That row doesn't exist");
      const row = { ...cur, cells: { ...cur.cells, ...cellsIn(e.properties ?? [], i.cells) }, updatedAt: Date.now() };
      const next = { ...e, rows: e.rows.map((r: any) => (r.id === i.rowId ? row : r)), updatedAt: Date.now() };
      await guard(() => svc(call).syncLists({ upserts: { [e.id]: next } }));
      return rowOut(next, row);
    },
  }),
  defineOp({
    id: "lists.delete_row",
    app: "lists",
    access: "delete",
    method: "DELETE",
    path: "/lists/{id}/rows/{rowId}",
    title: "Delete an advanced list row",
    description: "Removes a row. The list as it was goes to Trash.",
    input: z.object({ id: ID, rowId: ID }),
    async versions(i, call) {
      return versionOf(call, await mustAdvanced(call, i.id));
    },
    async run(i, call) {
      const e = await mustAdvanced(call, i.id);
      if (!(e.rows ?? []).some((r: any) => r.id === i.rowId)) throw new ApiError("not_found", "That row doesn't exist");
      const next = { ...e, rows: e.rows.filter((r: any) => r.id !== i.rowId), updatedAt: Date.now() };
      await guard(() => svc(call).syncLists({ upserts: { [e.id]: next } }));
      return { deleted: true };
    },
  }),
];
