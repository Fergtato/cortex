import type { Kysely } from "kysely";
import type { z } from "zod";
import { forUser, newId, rowsWhere, textMatch, trash, type AgendaItem, type AgendaRange } from "@cortex/core/server";
import type { SearchHit } from "@cortex/core/server";
import {
  describeRepeat,
  nextDue,
  type Label,
  type ListCounts,
  type ListItem,
  type Priority,
  type Repeat,
  type Section,
  type SmartView,
} from "../shared/types";
import { z as zod } from "zod";
import { ID, ICON, COLOR, itemCreate as itemCreateSchema, listEntity, type itemBulk, type itemCreate, type itemMove, type itemPatch, type labelCreate, type labelPatch, type sectionCreate, type sectionPatch } from "../shared/schema";

/*
 * Every read and write of Lists data goes through here. The app's routes
 * call these; a future REST API (token auth, /api/v1/lists) calls the same
 * functions, so rules such as repeat-on-complete and "an item's list must be
 * a simple list you own" live in one place.
 */

export const T = {
  lists: "lists_lists",
  sections: "lists_sections",
  items: "lists_items",
  labels: "lists_labels",
  itemLabels: "lists_item_labels",
} as const;

const now = () => new Date().toISOString();
const num = (v: unknown) => Number(v ?? 0);
const json = <V>(s: unknown, fallback: V): V => {
  if (typeof s !== "string" || !s) return fallback;
  try {
    return JSON.parse(s) as V;
  } catch {
    return fallback;
  }
};

export class ListsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

export type ItemFilter =
  | { listId: string }
  | { view: SmartView; today: string; offset?: number }
  | { labelId: string };

type Entity = Record<string, unknown> & { id: string; kind?: string };

const toSection = (r: any): Section => ({
  id: r.id,
  listId: r.list_id,
  name: r.name,
  icon: r.icon ?? null,
  iconColor: r.icon_color ?? null,
  position: num(r.position),
  collapsed: !!num(r.collapsed),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toLabel = (r: any): Label => ({
  id: r.id,
  name: r.name,
  color: r.color,
  position: num(r.position),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toItem = (r: any, labels: string[]): ListItem => ({
  id: r.id,
  listId: r.list_id,
  sectionId: r.section_id ?? null,
  parentId: r.parent_id ?? null,
  title: r.title,
  description: r.description,
  done: !!num(r.done),
  doneAt: r.done_at ?? null,
  dueDate: r.due_date ?? null,
  dueTime: r.due_time ?? null,
  repeat: json<Repeat | null>(r.repeat, null),
  priority: num(r.priority) as Priority,
  location: r.location,
  labels,
  position: num(r.position),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Columns for a lists-collection entity; `data` keeps the whole entity. */
function listRow(e: Entity, at: string) {
  const kind = e.kind === "folder" ? "folder" : e.kind === "simple" ? "simple" : "advanced";
  return {
    kind,
    folder_id: typeof e.folderId === "string" ? e.folderId : null,
    name: typeof e.name === "string" ? e.name : "",
    icon: typeof e.icon === "string" ? e.icon : null,
    icon_color: typeof e.iconColor === "string" ? e.iconColor : null,
    position: typeof e.order === "number" ? e.order : 0,
    data: JSON.stringify(e),
    updated_at: at,
  };
}

const chunks = <V>(a: V[], n = 400): V[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/**
 * `onItem` hears items added and ticked off, after the write (Flows
 * triggers; see `automation.ts`). Inside a transaction, buffer the calls
 * and replay them after it commits.
 */
export function listsService(db: Kysely<any>, userId: string, onItem?: (event: "item_added" | "item_done", item: ListItem) => void) {
  const q = forUser(db, userId);

  async function labelsOf(ids: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const part of chunks(ids)) {
      if (!part.length) continue;
      const rows = await q.selectFrom(T.itemLabels).select(["item_id", "label_id"]).where("item_id", "in", part).execute();
      for (const r of rows) out.set(r.item_id, [...(out.get(r.item_id) ?? []), r.label_id]);
    }
    return out;
  }

  async function withLabels(rows: any[]): Promise<ListItem[]> {
    const map = await labelsOf(rows.map((r) => r.id));
    return rows.map((r) => toItem(r, map.get(r.id) ?? []));
  }

  async function setLabels(itemId: string, labels: string[]) {
    await q.deleteFrom(T.itemLabels).where("item_id", "=", itemId).execute();
    const known = labels.length
      ? new Set((await q.selectFrom(T.labels).select("id").where("id", "in", labels).execute()).map((r) => r.id))
      : new Set<string>();
    const keep = [...new Set(labels)].filter((l) => known.has(l));
    if (keep.length) await q.insertInto(T.itemLabels, keep.map((label_id) => ({ item_id: itemId, label_id }))).execute();
  }

  async function simpleList(id: string) {
    const r = await q.selectFrom(T.lists).select(["id", "kind"]).where("id", "=", id).executeTakeFirst();
    if (!r || r.kind !== "simple") throw new ListsError("That list doesn't exist.", 404);
    return r;
  }

  async function getItemRow(id: string) {
    return q.selectFrom(T.items).selectAll().where("id", "=", id).executeTakeFirst();
  }

  async function getItem(id: string): Promise<ListItem | null> {
    const r = await getItemRow(id);
    return r ? (await withLabels([r]))[0] : null;
  }

  async function nextPosition(table: string, where: Record<string, string | null>) {
    let sel = q.selectFrom(table).select((eb: any) => eb.fn.max("position").as("m"));
    for (const [k, v] of Object.entries(where)) sel = v === null ? sel.where(k, "is", null) : sel.where(k, "=", v);
    const r: any = await sel.executeTakeFirst();
    return r?.m == null ? 0 : num(r.m) + 1;
  }

  /* ------------------------------ lists ------------------------------ */

  async function allLists(): Promise<Record<string, Entity>> {
    const rows = await q.selectFrom(T.lists).select(["id", "data"]).execute();
    const out: Record<string, Entity> = {};
    for (const r of rows) {
      const e = json<Entity | null>(r.data, null);
      if (e) out[r.id] = { ...e, id: r.id };
    }
    return out;
  }

  async function getList(id: string): Promise<Entity | null> {
    const r = await q.selectFrom(T.lists).select(["id", "data"]).where("id", "=", id).executeTakeFirst();
    return r ? { ...json<Entity>(r.data, { id }), id: r.id } : null;
  }

  async function putList(e: Entity, at = now()) {
    const row = listRow(e, at);
    await q
      .insertInto(T.lists, { id: e.id, ...row, created_at: at })
      .onConflict((oc: any) => oc.columns(["user_id", "id"]).doUpdateSet(row))
      .execute();
  }

  /** Deletes a list (or folder) and, for a simple list, its sections and items. */
  /** Rows of items (with their label links) for the trash. */
  async function itemRows(ids: string[]) {
    return { [T.items]: await rowsWhere(db, userId, T.items, "id", ids), [T.itemLabels]: await rowsWhere(db, userId, T.itemLabels, "item_id", ids) };
  }

  async function deleteList(id: string) {
    const items = await q.selectFrom(T.items).select("id").where("list_id", "=", id).execute();
    const listRows = await rowsWhere(db, userId, T.lists, "id", [id]);
    if (listRows.length) {
      let name = "Untitled";
      try {
        name = JSON.parse(String(listRows[0].data)).name || name;
      } catch {
        /* keep */
      }
      trash({ module: "lists", kind: "list", title: name, rows: { [T.lists]: listRows, [T.sections]: await rowsWhere(db, userId, T.sections, "list_id", [id]), ...(await itemRows(items.map((r) => r.id))) } });
    }
    for (const part of chunks(items.map((r) => r.id))) await q.deleteFrom(T.itemLabels).where("item_id", "in", part).execute();
    await q.deleteFrom(T.items).where("list_id", "=", id).execute();
    await q.deleteFrom(T.sections).where("list_id", "=", id).execute();
    await q.deleteFrom(T.lists).where("id", "=", id).execute();
  }

  /** The app's diff-save for the lists collection: validated upserts, then deletes. */
  async function syncLists(delta: { upserts?: Record<string, unknown>; deletes?: unknown[] }) {
    const at = now();
    for (const [id, raw] of Object.entries(delta.upserts ?? {})) {
      const r = listEntity.safeParse(raw);
      if (!r.success || r.data.id !== id) throw new ListsError(`List ${id.slice(0, 64)} is not valid: ${r.success ? "id mismatch" : r.error.issues[0]?.message}`);
      await putList(r.data as Entity, at);
    }
    for (const id of delta.deletes ?? []) if (typeof id === "string" && id.length <= 64) await deleteList(id);
  }

  /* ------------------------------ items ------------------------------ */

  async function listItems(f: ItemFilter): Promise<ListItem[]> {
    let sel = q.selectFrom(T.items).selectAll();
    if ("listId" in f) {
      sel = sel.where("list_id", "=", f.listId).orderBy("position").orderBy("created_at");
    } else if ("labelId" in f) {
      const ids = (await q.selectFrom(T.itemLabels).select("item_id").where("label_id", "=", f.labelId).execute()).map((r) => r.item_id);
      if (!ids.length) return [];
      const rows: any[] = [];
      for (const part of chunks(ids)) rows.push(...(await q.selectFrom(T.items).selectAll().where("id", "in", part).where("done", "=", 0).execute()));
      rows.sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || num(b.priority) - num(a.priority) || num(a.position) - num(b.position));
      return withLabels(rows);
    } else {
      switch (f.view) {
        case "today":
          sel = sel.where("done", "=", 0).where("due_date", "<=", f.today).orderBy("due_date").orderBy("due_time").orderBy("priority", "desc");
          break;
        case "upcoming":
          sel = sel.where("done", "=", 0).where("due_date", ">", f.today).orderBy("due_date").orderBy("due_time").orderBy("priority", "desc").limit(1000);
          break;
        case "priority":
          sel = sel.where("done", "=", 0).where("priority", ">", 0).orderBy("priority", "desc").orderBy("due_date").limit(1000);
          break;
        case "completed":
          sel = sel.where("done", "=", 1).orderBy("done_at", "desc").limit(100).offset(Math.max(0, f.offset ?? 0));
          break;
      }
    }
    return withLabels(await sel.execute());
  }

  async function createItem(input: z.infer<typeof itemCreate>): Promise<ListItem> {
    await simpleList(input.listId);
    const id = input.id ?? newId();
    if (await getItemRow(id)) throw new ListsError("An item with that id already exists.");
    let parentId = input.parentId ?? null;
    let sectionId = input.sectionId ?? null;
    if (parentId) {
      // One level of subtasks: a subtask's subtask hangs off the top item.
      const parent = await getItemRow(parentId);
      if (!parent || parent.list_id !== input.listId) throw new ListsError("The parent item isn't in that list.");
      const top: string = parent.parent_id ?? parent.id;
      parentId = top;
      sectionId = (await getItemRow(top))?.section_id ?? null;
    }
    const at = now();
    const position = input.position ?? (await nextPosition(T.items, { list_id: input.listId, section_id: sectionId, parent_id: parentId }));
    const done = input.done ?? false;
    await q
      .insertInto(T.items, {
        id,
        list_id: input.listId,
        section_id: sectionId,
        parent_id: parentId,
        title: input.title ?? "",
        description: input.description ?? "",
        done: done ? 1 : 0,
        done_at: done ? at : null,
        due_date: input.dueDate ?? null,
        due_time: input.dueDate ? (input.dueTime ?? null) : null,
        repeat: input.repeat ? JSON.stringify(input.repeat) : null,
        priority: input.priority ?? 0,
        location: input.location ?? "",
        position,
        created_at: at,
        updated_at: at,
      })
      .execute();
    if (input.labels?.length) await setLabels(id, input.labels);
    const item = (await getItem(id))!;
    onItem?.("item_added", item);
    if (done) onItem?.("item_done", item);
    return item;
  }

  async function updateItem(id: string, p: z.infer<typeof itemPatch>): Promise<ListItem> {
    const cur = await getItemRow(id);
    if (!cur) throw new ListsError("That item doesn't exist.", 404);
    const at = now();
    const set: Record<string, unknown> = { updated_at: at };
    if (p.listId !== undefined && p.listId !== cur.list_id) {
      await simpleList(p.listId);
      set.list_id = p.listId;
      // Moving lists drops the section (it belongs to the old list) and
      // carries the subtasks along.
      if (p.sectionId === undefined) set.section_id = null;
      await q.updateTable(T.items).set({ list_id: p.listId, section_id: p.sectionId ?? null, updated_at: at }).where("parent_id", "=", id).execute();
    }
    if (p.sectionId !== undefined) {
      if (p.sectionId) {
        const s = await q.selectFrom(T.sections).select("list_id").where("id", "=", p.sectionId).executeTakeFirst();
        if (!s || s.list_id !== (p.listId ?? cur.list_id)) throw new ListsError("That section isn't in the item's list.");
      }
      set.section_id = p.sectionId;
      await q.updateTable(T.items).set({ section_id: p.sectionId, updated_at: at }).where("parent_id", "=", id).execute();
    }
    if (p.parentId !== undefined) {
      if (p.parentId) {
        const parent = await getItemRow(p.parentId);
        if (!parent || parent.id === id || parent.parent_id) throw new ListsError("That item can't hold subtasks.");
        const hasChildren = await q.selectFrom(T.items).select("id").where("parent_id", "=", id).executeTakeFirst();
        if (hasChildren) throw new ListsError("An item with subtasks can't become a subtask.");
        set.section_id = parent.section_id ?? null;
        set.list_id = parent.list_id;
      }
      set.parent_id = p.parentId;
    }
    if (p.title !== undefined) set.title = p.title;
    if (p.description !== undefined) set.description = p.description;
    if (p.dueDate !== undefined) {
      set.due_date = p.dueDate;
      if (!p.dueDate) set.due_time = null;
    }
    if (p.dueTime !== undefined) set.due_time = (p.dueDate ?? cur.due_date) ? p.dueTime : null;
    if (p.repeat !== undefined) set.repeat = p.repeat ? JSON.stringify(p.repeat) : null;
    if (p.priority !== undefined) set.priority = p.priority;
    if (p.location !== undefined) set.location = p.location;
    if (p.position !== undefined) set.position = p.position;
    if (p.done !== undefined) {
      set.done = p.done ? 1 : 0;
      set.done_at = p.done ? (cur.done_at ?? at) : null;
    }
    await q.updateTable(T.items).set(set).where("id", "=", id).execute();
    if (p.labels !== undefined) await setLabels(id, p.labels);
    const item = (await getItem(id))!;
    if (p.done && !num(cur.done)) onItem?.("item_done", item);
    return item;
  }

  /**
   * Ticks or unticks an item. Ticking a repeating item moves it to its next
   * date and leaves it open; ticking a parent also ticks its subtasks.
   */
  async function completeItem(id: string, done: boolean, today: string): Promise<{ item: ListItem; repeated: boolean }> {
    const cur = await getItemRow(id);
    if (!cur) throw new ListsError("That item doesn't exist.", 404);
    const at = now();
    const repeat = json<Repeat | null>(cur.repeat, null);
    if (done && repeat) {
      const due = nextDue(cur.due_date ?? today, repeat, today);
      await q.updateTable(T.items).set({ due_date: due, done: 0, done_at: null, updated_at: at }).where("id", "=", id).execute();
      await q.updateTable(T.items).set({ done: 0, done_at: null, updated_at: at }).where("parent_id", "=", id).execute();
      const item = (await getItem(id))!;
      onItem?.("item_done", item);
      return { item, repeated: true };
    }
    await q
      .updateTable(T.items)
      .set({ done: done ? 1 : 0, done_at: done ? at : null, updated_at: at })
      .where("id", "=", id)
      .execute();
    if (done) await q.updateTable(T.items).set({ done: 1, done_at: at, updated_at: at }).where("parent_id", "=", id).where("done", "=", 0).execute();
    const item = (await getItem(id))!;
    if (done && !num(cur.done)) onItem?.("item_done", item);
    return { item, repeated: false };
  }

  async function deleteItem(id: string) {
    const ids = [id, ...(await q.selectFrom(T.items).select("id").where("parent_id", "=", id).execute()).map((r) => r.id)];
    const rows = await itemRows(ids);
    const self = rows[T.items].find((r) => r.id === id);
    if (self) trash({ module: "lists", kind: "item", title: String(self.title || "Untitled"), rows });
    await q.deleteFrom(T.itemLabels).where("item_id", "in", ids).execute();
    await q.deleteFrom(T.items).where("id", "in", ids).execute();
  }

  /** Multi-select: one action over many items. Items already gone (a deleted parent's subtasks) are skipped. */
  async function bulkItems(b: z.infer<typeof itemBulk>): Promise<{ count: number }> {
    let count = 0;
    for (const id of [...new Set(b.ids)]) {
      const cur = await getItemRow(id);
      if (!cur) continue;
      if (b.action === "delete") await deleteItem(id);
      else if (b.action === "complete" || b.action === "reopen") await completeItem(id, b.action === "complete", b.today);
      else {
        const patch: z.infer<typeof itemPatch> = { ...b.patch };
        // A subtask moved to another list or section leaves its parent.
        if (cur.parent_id && (patch.listId !== undefined || patch.sectionId !== undefined)) patch.parentId = null;
        if (b.addLabels?.length) {
          const have = (await q.selectFrom(T.itemLabels).select("label_id").where("item_id", "=", id).execute()).map((r) => r.label_id);
          patch.labels = [...new Set([...have, ...b.addLabels])];
        }
        await updateItem(id, patch);
      }
      count++;
    }
    return { count };
  }

  async function moveItems(moves: z.infer<typeof itemMove>["moves"]) {
    for (const m of moves) {
      const patch: z.infer<typeof itemPatch> = { position: m.position };
      if (m.listId !== undefined) patch.listId = m.listId;
      if (m.sectionId !== undefined) patch.sectionId = m.sectionId;
      if (m.parentId !== undefined) patch.parentId = m.parentId;
      await updateItem(m.id, patch);
    }
  }

  async function clearCompleted(listId: string) {
    const ids = (await q.selectFrom(T.items).select("id").where("list_id", "=", listId).where("done", "=", 1).execute()).map((r) => r.id);
    if (ids.length) trash({ module: "lists", kind: "items", title: `${ids.length} completed item${ids.length === 1 ? "" : "s"}`, rows: await itemRows(ids) });
    for (const part of chunks(ids)) {
      await q.deleteFrom(T.itemLabels).where("item_id", "in", part).execute();
      await q.deleteFrom(T.items).where("id", "in", part).execute();
    }
    // Subtasks whose parent went with them.
    const orphans = await q.selectFrom(T.items).select(["id", "parent_id"]).where("list_id", "=", listId).where("parent_id", "is not", null).execute();
    const gone = new Set(ids);
    for (const o of orphans) if (gone.has(o.parent_id)) await deleteItem(o.id);
    return ids.length;
  }

  /** Unticks every item in a list (packing lists are reused). */
  async function resetList(listId: string) {
    await q.updateTable(T.items).set({ done: 0, done_at: null, updated_at: now() }).where("list_id", "=", listId).where("done", "=", 1).execute();
  }

  async function counts(today: string): Promise<ListCounts> {
    const open = await q.selectFrom(T.items).select(["id", "list_id", "due_date", "priority"]).where("done", "=", 0).execute();
    const c: ListCounts = { today: 0, overdue: 0, upcoming: 0, priority: 0, lists: {}, labels: {} };
    const openIds = new Set<string>();
    for (const r of open) {
      openIds.add(r.id);
      c.lists[r.list_id] = (c.lists[r.list_id] ?? 0) + 1;
      if (r.due_date) {
        if (r.due_date <= today) c.today++;
        if (r.due_date < today) c.overdue++;
        if (r.due_date > today) c.upcoming++;
      }
      if (num(r.priority) > 0) c.priority++;
    }
    for (const r of await q.selectFrom(T.itemLabels).select(["item_id", "label_id"]).execute()) {
      if (openIds.has(r.item_id)) c.labels[r.label_id] = (c.labels[r.label_id] ?? 0) + 1;
    }
    return c;
  }

  /* ----------------------------- sections ---------------------------- */

  async function listSections(listId?: string): Promise<Section[]> {
    let sel = q.selectFrom(T.sections).selectAll();
    if (listId) sel = sel.where("list_id", "=", listId);
    return (await sel.orderBy("position").execute()).map(toSection);
  }

  async function createSection(input: z.infer<typeof sectionCreate>): Promise<Section> {
    await simpleList(input.listId);
    const id = input.id ?? newId();
    const at = now();
    const position = input.position ?? (await nextPosition(T.sections, { list_id: input.listId }));
    await q
      .insertInto(T.sections, {
        id,
        list_id: input.listId,
        name: input.name ?? "",
        icon: input.icon ?? null,
        icon_color: input.iconColor ?? null,
        position,
        collapsed: input.collapsed ? 1 : 0,
        created_at: at,
        updated_at: at,
      })
      .execute();
    return toSection(await q.selectFrom(T.sections).selectAll().where("id", "=", id).executeTakeFirst());
  }

  async function updateSection(id: string, p: z.infer<typeof sectionPatch>): Promise<Section> {
    const set: Record<string, unknown> = { updated_at: now() };
    if (p.name !== undefined) set.name = p.name;
    if (p.icon !== undefined) set.icon = p.icon;
    if (p.iconColor !== undefined) set.icon_color = p.iconColor;
    if (p.position !== undefined) set.position = p.position;
    if (p.collapsed !== undefined) set.collapsed = p.collapsed ? 1 : 0;
    const r = await q.updateTable(T.sections).set(set).where("id", "=", id).executeTakeFirst();
    if (!num(r.numUpdatedRows)) throw new ListsError("That section doesn't exist.", 404);
    return toSection(await q.selectFrom(T.sections).selectAll().where("id", "=", id).executeTakeFirst());
  }

  /** Deletes a section; its items are deleted too, or kept (moved above the first section). */
  async function deleteSection(id: string, keepItems: boolean) {
    const items = (await q.selectFrom(T.items).select("id").where("section_id", "=", id).execute()).map((r) => r.id);
    const sec = await rowsWhere(db, userId, T.sections, "id", [id]);
    if (sec.length) trash({ module: "lists", kind: "section", title: String(sec[0].name || "Section"), rows: { [T.sections]: sec, ...(keepItems ? {} : await itemRows(items)) } });
    if (keepItems) await q.updateTable(T.items).set({ section_id: null, updated_at: now() }).where("section_id", "=", id).execute();
    else
      for (const part of chunks(items)) {
        await q.deleteFrom(T.itemLabels).where("item_id", "in", part).execute();
        await q.deleteFrom(T.items).where("id", "in", part).execute();
      }
    await q.deleteFrom(T.sections).where("id", "=", id).execute();
  }

  /* ------------------------------ labels ----------------------------- */

  async function listLabels(): Promise<Label[]> {
    return (await q.selectFrom(T.labels).selectAll().orderBy("position").orderBy("name").execute()).map(toLabel);
  }

  async function createLabel(input: z.infer<typeof labelCreate>): Promise<Label> {
    const existing = (await listLabels()).find((l) => l.name.toLowerCase() === input.name.toLowerCase());
    if (existing) return existing;
    const id = input.id ?? newId();
    const at = now();
    const position = input.position ?? (await nextPosition(T.labels, {}));
    await q.insertInto(T.labels, { id, name: input.name, color: input.color ?? "gray", position, created_at: at, updated_at: at }).execute();
    return toLabel(await q.selectFrom(T.labels).selectAll().where("id", "=", id).executeTakeFirst());
  }

  async function updateLabel(id: string, p: z.infer<typeof labelPatch>): Promise<Label> {
    const set: Record<string, unknown> = { updated_at: now() };
    if (p.name !== undefined) set.name = p.name;
    if (p.color !== undefined) set.color = p.color;
    if (p.position !== undefined) set.position = p.position;
    const r = await q.updateTable(T.labels).set(set).where("id", "=", id).executeTakeFirst();
    if (!num(r.numUpdatedRows)) throw new ListsError("That label doesn't exist.", 404);
    return toLabel(await q.selectFrom(T.labels).selectAll().where("id", "=", id).executeTakeFirst());
  }

  async function deleteLabel(id: string) {
    const lab = await rowsWhere(db, userId, T.labels, "id", [id]);
    if (lab.length) trash({ module: "lists", kind: "label", title: `#${lab[0].name}`, rows: { [T.labels]: lab, [T.itemLabels]: await rowsWhere(db, userId, T.itemLabels, "label_id", [id]) } });
    await q.deleteFrom(T.itemLabels).where("label_id", "=", id).execute();
    await q.deleteFrom(T.labels).where("id", "=", id).execute();
  }

  /* ---------------------------- conversion --------------------------- */

  /**
   * Turns a simple list into an advanced (table) list, in place: same id,
   * name, icon and folder. Every field becomes a column; subtasks become rows
   * with a Parent column. One way only.
   */
  async function convertToAdvanced(listId: string): Promise<Entity> {
    const list = await getList(listId);
    if (!list || list.kind !== "simple") throw new ListsError("Only a simple list can be converted.", 404);
    const items = await listItems({ listId });
    const sections = await listSections(listId);
    const labels = await listLabels();
    const usedLabels = labels.filter((l) => items.some((i) => i.labels.includes(l.id)));
    const id = () => newId();

    const P = {
      name: { id: id(), name: "Name", type: "text" },
      done: { id: id(), name: "Done", type: "checkbox" },
      date: { id: id(), name: "Date", type: "date" },
      time: { id: id(), name: "Time", type: "text" },
      priority: {
        id: id(),
        name: "Priority",
        type: "select",
        options: [
          { id: id(), name: "High", color: "red" },
          { id: id(), name: "Medium", color: "orange" },
          { id: id(), name: "Low", color: "blue" },
        ],
      },
      labels: { id: id(), name: "Labels", type: "multiselect", options: usedLabels.map((l) => ({ id: l.id, name: l.name, color: l.color })) },
      section: { id: id(), name: "Section", type: "select", options: sections.map((s) => ({ id: s.id, name: s.name || "Untitled", color: "gray" })) },
      location: { id: id(), name: "Location", type: "text" },
      repeat: { id: id(), name: "Repeat", type: "text" },
      parent: { id: id(), name: "Parent", type: "text" },
      description: { id: id(), name: "Description", type: "text", wrap: true },
    };
    const has = {
      time: items.some((i) => i.dueTime),
      priority: items.some((i) => i.priority > 0),
      labels: usedLabels.length > 0,
      section: sections.length > 0,
      location: items.some((i) => i.location),
      repeat: items.some((i) => i.repeat),
      parent: items.some((i) => i.parentId),
      description: items.some((i) => i.description),
    };
    const props = [
      P.name,
      ...(list.layout === "plain" ? [] : [P.done]),
      P.date,
      ...(Object.entries(has) as [keyof typeof has, boolean][]).filter(([, v]) => v).map(([k]) => P[k]),
    ];

    // Sections in order, each section's items with their subtasks after them.
    const sectionRank = new Map(sections.map((s, i) => [s.id, i]));
    const tops = items.filter((i) => !i.parentId);
    const ordered: ListItem[] = [];
    for (const t of [...tops].sort((a, b) => (sectionRank.get(a.sectionId ?? "") ?? -1) - (sectionRank.get(b.sectionId ?? "") ?? -1) || a.position - b.position)) {
      ordered.push(t, ...items.filter((i) => i.parentId === t.id).sort((a, b) => a.position - b.position));
    }
    const title = new Map(items.map((i) => [i.id, i.title]));
    const prio = { 3: P.priority.options[0].id, 2: P.priority.options[1].id, 1: P.priority.options[2].id } as Record<number, string>;
    const ms = (s: string) => Date.parse(s) || Date.now();
    const rows = ordered.map((it, i) => ({
      id: it.id,
      seq: i + 1,
      createdAt: ms(it.createdAt),
      updatedAt: ms(it.updatedAt),
      cells: {
        [P.name.id]: it.title,
        [P.done.id]: it.done,
        [P.date.id]: it.dueDate,
        [P.time.id]: it.dueTime ?? "",
        [P.priority.id]: prio[it.priority] ?? null,
        [P.labels.id]: it.labels.filter((l) => usedLabels.some((u) => u.id === l)),
        [P.section.id]: it.sectionId,
        [P.location.id]: it.location,
        [P.repeat.id]: it.repeat ? describeRepeat(it.repeat) : "",
        [P.parent.id]: it.parentId ? (title.get(it.parentId) ?? "") : "",
        [P.description.id]: it.description,
      },
    }));
    const viewId = id();
    const entity: Entity = {
      id: listId,
      name: list.name,
      ...(list.icon ? { icon: list.icon } : {}),
      ...(list.iconColor ? { iconColor: list.iconColor } : {}),
      folderId: list.folderId ?? null,
      order: list.order,
      createdAt: list.createdAt,
      updatedAt: Date.now(),
      properties: props,
      rows: rows.map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([k]) => props.some((p) => p.id === k))) })),
      views: [{ id: viewId, name: "Table", type: "table", ...(has.section ? { groupByPropId: P.section.id } : {}) }],
      activeViewId: viewId,
      nextSeq: rows.length + 1,
    };
    await db.transaction().execute(async (trx) => {
      const s = listsService(trx, userId);
      await s.putList(entity);
      const t = forUser(trx, userId);
      for (const part of chunks(items.map((i) => i.id))) {
        await t.deleteFrom(T.itemLabels).where("item_id", "in", part).execute();
      }
      await t.deleteFrom(T.items).where("list_id", "=", listId).execute();
      await t.deleteFrom(T.sections).where("list_id", "=", listId).execute();
    });
    return entity;
  }

  /* ------------------------------ agenda ----------------------------- */

  /** Dated simple-list items for Calendar (ticked ones too, shown struck through). */
  async function agenda(range: AgendaRange): Promise<AgendaItem[]> {
    const rows = await q.selectFrom(T.items).selectAll().where("due_date", ">=", range.from).where("due_date", "<=", range.to).limit(2000).execute();
    // Overdue: open items from before the range, newest first.
    if (range.overdue)
      rows.push(...(await q.selectFrom(T.items).selectAll().where("due_date", "<", range.from).where("done", "=", 0).orderBy("due_date", "desc").limit(200).execute()));
    if (!rows.length) return [];
    const names = new Map((await q.selectFrom(T.lists).select(["id", "name"]).execute()).map((r) => [r.id, r.name as string]));
    return rows.map((r) => ({
      source: "lists",
      id: r.id,
      title: r.title || "Untitled",
      date: r.due_date,
      time: r.due_time ?? null,
      meta: names.get(r.list_id) || "Untitled",
      done: !!num(r.done),
      href: `/lists/l/${r.list_id}`,
      complete: `/lists/items/${r.id}/complete`,
      move: `/lists/items/${r.id}`,
    }));
  }

  /** Global search: list names, then open items (done ones after). */
  async function search(text: string, limit: number): Promise<SearchHit[]> {
    const ql = text.toLowerCase();
    const lists = await q.selectFrom(T.lists).select(["id", "kind", "name"]).where("kind", "!=", "folder").where(textMatch("name", text)).limit(limit).execute();
    const items = await q.selectFrom(T.items).select(["id", "list_id", "title", "done"]).where(textMatch("title", text)).orderBy("done").limit(limit).execute();
    const names = new Map((await q.selectFrom(T.lists).select(["id", "name"]).execute()).map((r) => [r.id, (r.name as string) || "Untitled list"]));
    return [
      ...lists.map((l) => ({ source: "lists", id: l.id, title: l.name || "Untitled list", snippet: l.kind === "simple" ? "List" : "Table", href: `/lists/l/${l.id}`, icon: "list", score: String(l.name).toLowerCase().startsWith(ql) ? 3 : 2 })),
      ...items.map((i) => ({ source: "lists", id: i.id, title: i.title || "Untitled", snippet: `${num(i.done) ? "Done · " : ""}${names.get(i.list_id) ?? "List"}`, href: `/lists/l/${i.list_id}`, icon: "checklist", score: num(i.done) ? 0.5 : 1 })),
    ].slice(0, limit);
  }

  /* ------------------------------ backup ----------------------------- */

  async function exportAll() {
    const items = await withLabels(await q.selectFrom(T.items).selectAll().orderBy("position").execute());
    return { lists: await allLists(), sections: await listSections(), items, labels: await listLabels() };
  }

  /** Restores a backup. Replace wipes first; merge upserts by id. Invalid rows are skipped. */
  async function importAll(raw: { lists?: Record<string, unknown>; sections?: unknown[]; items?: unknown[]; labels?: unknown[] }, mode: "merge" | "replace") {
    const pick = <S extends zod.ZodType>(schema: S, rows: unknown[] | undefined) =>
      (Array.isArray(rows) ? rows : []).flatMap((r) => {
        const p = schema.safeParse(r);
        return p.success ? [p.data as zod.infer<S>] : [];
      });
    const stamp = { createdAt: zod.string().max(40).optional() };
    const data = {
      lists: raw.lists && typeof raw.lists === "object" ? raw.lists : {},
      labels: pick(zod.object({ id: ID, name: zod.string().min(1).max(60), color: COLOR, position: zod.number().finite().default(0), ...stamp }), raw.labels),
      sections: pick(
        zod.object({ id: ID, listId: ID, name: zod.string().max(200), icon: ICON.nullable().default(null), iconColor: COLOR.nullable().default(null), position: zod.number().finite().default(0), collapsed: zod.boolean().default(false), ...stamp }),
        raw.sections,
      ),
      items: pick(itemCreateSchema.extend({ id: ID, doneAt: zod.string().max(40).nullable().optional(), ...stamp }), raw.items),
    };
    await db.transaction().execute(async (trx) => {
      const s = listsService(trx, userId);
      const t = forUser(trx, userId);
      if (mode === "replace") for (const table of Object.values(T)) await t.deleteFrom(table).execute();
      const at = now();
      for (const [id, raw] of Object.entries(data.lists ?? {})) {
        const r = listEntity.safeParse({ ...(raw as object), id });
        if (r.success) await s.putList(r.data as Entity, at);
      }
      for (const l of data.labels ?? []) {
        await t.deleteFrom(T.labels).where("id", "=", l.id).execute();
        await t.insertInto(T.labels, { id: l.id, name: l.name, color: l.color, position: l.position, created_at: l.createdAt ?? at, updated_at: at }).execute();
      }
      for (const x of data.sections ?? []) {
        await t.deleteFrom(T.sections).where("id", "=", x.id).execute();
        await t
          .insertInto(T.sections, { id: x.id, list_id: x.listId, name: x.name, icon: x.icon, icon_color: x.iconColor, position: x.position, collapsed: x.collapsed ? 1 : 0, created_at: x.createdAt ?? at, updated_at: at })
          .execute();
      }
      for (const i of data.items ?? []) {
        await t.deleteFrom(T.itemLabels).where("item_id", "=", i.id).execute();
        await t.deleteFrom(T.items).where("id", "=", i.id).execute();
        await t
          .insertInto(T.items, {
            id: i.id,
            list_id: i.listId,
            section_id: i.sectionId ?? null,
            parent_id: i.parentId ?? null,
            title: i.title ?? "",
            description: i.description ?? "",
            done: i.done ? 1 : 0,
            done_at: i.done ? (i.doneAt ?? at) : null,
            due_date: i.dueDate ?? null,
            due_time: i.dueTime ?? null,
            repeat: i.repeat ? JSON.stringify(i.repeat) : null,
            priority: i.priority ?? 0,
            location: i.location ?? "",
            position: i.position ?? 0,
            created_at: i.createdAt ?? at,
            updated_at: at,
          })
          .execute();
        if (i.labels?.length) await t.insertInto(T.itemLabels, [...new Set(i.labels)].map((label_id) => ({ item_id: i.id, label_id }))).execute();
      }
    });
  }

  return {
    allLists,
    getList,
    putList,
    deleteList,
    syncLists,
    listItems,
    getItem,
    createItem,
    updateItem,
    completeItem,
    deleteItem,
    bulkItems,
    moveItems,
    clearCompleted,
    resetList,
    counts,
    listSections,
    createSection,
    updateSection,
    deleteSection,
    listLabels,
    createLabel,
    updateLabel,
    deleteLabel,
    convertToAdvanced,
    agenda,
    search,
    exportAll,
    importAll,
  };
}

export type ListsService = ReturnType<typeof listsService>;
