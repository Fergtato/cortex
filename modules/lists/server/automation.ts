import { forUser, type AutomationActionDef, type AutomationField, type AutomationOption, type ServerContext, type TriggerDef } from "@cortex/core/server";
import type { ListItem } from "../shared/types";
import { itemCreate } from "../shared/schema";
import { listsService, T } from "./service";

/*
 * Lists in Flows: "a list item was added / done" triggers (emitted by the
 * service through `itemEvents`) and the "add a list item" action, which
 * goes through the same service as the app.
 */

export type ItemEvent = "item_added" | "item_done";

/** The person's simple lists, for list pickers. */
async function simpleLists(ctx: ServerContext, userId: string): Promise<AutomationOption[]> {
  const rows = (await forUser(ctx.db, userId).selectFrom(T.lists).select(["id", "name"]).where("kind", "=", "simple").orderBy("position").execute()) as { id: string; name: string }[];
  return rows.map((r) => ({ value: r.id, label: r.name || "Untitled list" }));
}

const LIST_PARAM: AutomationField = { key: "listId", label: "List", type: "select", choices: simpleLists, hint: "Leave empty for any list." };

const ITEM_OUTPUTS: AutomationField[] = [
  { key: "title", label: "Item", type: "text" },
  { key: "list", label: "List name", type: "text" },
  { key: "dueDate", label: "Due date", type: "date" },
  { key: "dueTime", label: "Due time", type: "time" },
  { key: "notes", label: "Notes", type: "longtext" },
  { key: "priority", label: "Priority", type: "number" },
  { key: "url", label: "Link", type: "text" },
  { key: "id", label: "Item id", type: "text" },
];

export const listsTriggers: TriggerDef[] = [
  { type: "lists.item_done", label: "List item done", phrase: "a list item is done", description: "You tick off an item (a repeating item counts each time).", outputs: ITEM_OUTPUTS, params: [LIST_PARAM] },
  { type: "lists.item_added", label: "List item added", phrase: "a list item is added", outputs: ITEM_OUTPUTS, params: [LIST_PARAM] },
];

/** Turns the service's item callbacks into events (looks up the list's name). */
export function itemEvents(ctx: ServerContext, userId: string) {
  return (event: ItemEvent, item: ListItem) => {
    void (async () => {
      const list = (await forUser(ctx.db, userId).selectFrom(T.lists).select("name").where("id", "=", item.listId).executeTakeFirst()) as { name?: string } | undefined;
      ctx.events.emit(userId, `lists.${event}`, {
        id: item.id,
        title: item.title,
        listId: item.listId,
        list: list?.name ?? "",
        dueDate: item.dueDate,
        dueTime: item.dueTime,
        notes: item.description,
        priority: item.priority,
        url: `/lists/l/${item.listId}`,
      });
    })().catch((err) => console.error("[lists] event:", err));
  };
}

export const listsActions: AutomationActionDef[] = [
  {
    id: "lists.add_item",
    label: "Add list item",
    phrase: "add a list item",
    params: [
      { key: "listId", label: "List", type: "select", choices: simpleLists, required: true },
      { key: "title", label: "Item", type: "text", required: true, placeholder: "Buy milk" },
      { key: "dueDate", label: "Due date", type: "date", hint: "A date, a token, today, tomorrow or +3d." },
      { key: "dueTime", label: "Due time", type: "time" },
      { key: "notes", label: "Notes", type: "longtext" },
      {
        key: "priority",
        label: "Priority",
        type: "select",
        options: [
          { value: "0", label: "None" },
          { value: "1", label: "Low" },
          { value: "2", label: "Medium" },
          { value: "3", label: "High" },
        ],
        default: "0",
      },
    ],
    outputs: [
      { key: "id", label: "Item id", type: "text" },
      { key: "title", label: "Item", type: "text" },
      { key: "url", label: "Link", type: "text" },
    ],
    async run(ctx, userId, input) {
      const r = itemCreate.safeParse({
        listId: input.listId,
        title: String(input.title ?? "").trim(),
        dueDate: input.dueDate || null,
        dueTime: input.dueDate && input.dueTime ? input.dueTime : null,
        description: String(input.notes ?? ""),
        priority: Math.max(0, Math.min(3, Number(input.priority) || 0)),
      });
      if (!r.success) throw new Error(r.error.issues[0]?.message ?? "That item isn't valid.");
      const item = await listsService(ctx.db, userId, itemEvents(ctx, userId)).createItem(r.data);
      return { id: item.id, title: item.title, url: `/lists/l/${item.listId}` };
    },
  },
];
