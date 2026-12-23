import { z } from "zod";
import { ApiError, defineOp, flag, newId, rowsWhere, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { COLORS, LIMITS, type Board, type BoardData, type BoardSummary, type Item } from "../shared/types";
import { boardData } from "./schema";

/*
 * Canvas for API tokens, through the module's own routes. Saves keep the
 * board's baseUpdatedAt check: add_items reads the board fresh and retries
 * once if it changed in the meantime, so an agent never overwrites someone's
 * open edit.
 */

const ID = z.string().min(1).max(64).regex(/^[\w-]+$/, "That id isn't valid");
const TITLE = z.string().trim().min(1).max(200);
const T = { boards: "canvas_boards" } as const;
const url = (id: string) => `/canvas/b/${id}`;
const COLOR = z.enum(COLORS as [string, ...string[]]);

const board = (call: ApiCall, id: string) => call.module<Board>("GET", `/boards/${id}`);

function itemSummary(i: Item) {
  const out: Record<string, unknown> = { id: i.id, kind: i.kind, x: Math.round(i.x), y: Math.round(i.y), w: Math.round(i.w), h: Math.round(i.h) };
  if ("text" in i && i.text) out.text = i.text;
  if (i.kind === "link") {
    out.url = i.url;
    if (i.title) out.title = i.title;
  }
  if (i.kind === "video") out.url = i.url;
  if (i.kind === "image" && /^https?:/i.test(i.src)) out.url = i.src;
  if (i.kind === "frame") out.title = i.title;
  if (i.kind === "mermaid") out.code = i.code;
  if (i.kind === "shape") out.shape = i.shape;
  return out;
}

const newItem = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("note"), text: z.string().max(LIMITS.text), color: COLOR.optional() }),
  z.object({ kind: z.literal("text"), text: z.string().max(LIMITS.text) }),
  z.object({ kind: z.literal("link"), url: z.string().trim().max(2000).regex(/^https?:\/\/\S+$/i, "Links start with http:// or https://"), title: z.string().max(500).optional() }),
]);

/** New items in a column to the right of everything on the board (or at the origin on an empty one). */
function place(d: BoardData, add: z.infer<typeof newItem>[]): Item[] {
  const right = d.items.length ? Math.max(...d.items.map((i) => i.x + i.w)) + 80 : 0;
  let y = d.items.length ? Math.min(...d.items.map((i) => i.y)) : 0;
  let z = d.items.length ? Math.max(...d.items.map((i) => i.z)) + 1 : 1;
  return add.map((a) => {
    const at = { id: newId(), x: right, y, z: z++ };
    let it: Item;
    if (a.kind === "note") it = { ...at, kind: "note", w: 200, h: 200, text: a.text, color: a.color ?? "sand", size: 18 } as Item;
    else if (a.kind === "text") it = { ...at, kind: "text", w: 320, h: Math.max(30, 26 * Math.ceil(a.text.length / 28)), text: a.text, color: "ink", size: 20, align: "left" } as Item;
    else it = { ...at, kind: "link", w: 320, h: 120, url: a.url, title: a.title ?? "", description: "", image: "" } as Item;
    y += it.h + 40;
    return it;
  });
}

export const canvasApi: ApiOperation[] = [
  defineOp({
    id: "canvas.list_boards",
    app: "canvas",
    access: "read",
    method: "GET",
    path: "/canvas/boards",
    title: "List boards",
    description: "Whiteboards, most recently changed first, with how many items each has.",
    input: z.object({ favourite: flag.optional() }),
    async run(i, call) {
      const rows = await call.module<BoardSummary[]>("GET", "/boards");
      return { items: rows.filter((b) => i.favourite === undefined || b.favourite === i.favourite).map((b) => ({ id: b.id, title: b.title, favourite: b.favourite, items: b.items, updatedAt: b.updatedAt, url: url(b.id) })) };
    },
  }),
  defineOp({
    id: "canvas.get_board",
    app: "canvas",
    access: "read",
    method: "GET",
    path: "/canvas/boards/{id}",
    title: "Read a board",
    description: "A board's items (id, kind, position, size and their text, link or code) and the lines between them. full: true returns the whole document instead, for replace_board.",
    input: z.object({ id: ID, full: flag.optional() }),
    async run(i, call) {
      const b = await board(call, i.id);
      if (i.full) return { id: b.id, title: b.title, updatedAt: b.updatedAt, data: b.data, url: url(b.id) };
      return {
        id: b.id,
        title: b.title,
        updatedAt: b.updatedAt,
        items: b.data.items.map(itemSummary),
        edges: b.data.edges.map((e) => ({ id: e.id, from: "item" in e.from ? e.from.item : null, to: "item" in e.to ? e.to.item : null, label: e.label || undefined })),
        url: url(b.id),
      };
    },
  }),
  defineOp({
    id: "canvas.create_board",
    app: "canvas",
    access: "write",
    method: "POST",
    path: "/canvas/boards",
    title: "Create a board",
    description: "A new, empty whiteboard. Add to it with add_items.",
    input: z.object({ title: TITLE }),
    async run(i, call) {
      const r = await call.module<{ id: string; updatedAt: string }>("POST", "/boards", { title: i.title });
      return { id: r.id, title: i.title, updatedAt: r.updatedAt, url: url(r.id) };
    },
    summary: (i) => `Created board "${i.title}"`,
  }),
  defineOp({
    id: "canvas.rename_board",
    app: "canvas",
    access: "write",
    method: "PATCH",
    path: "/canvas/boards/{id}",
    title: "Rename a board",
    description: "Renames a board or marks it a favourite.",
    input: z.object({ id: ID, title: TITLE.optional(), favourite: z.boolean().optional() }),
    async run(i, call) {
      const before = await board(call, i.id);
      await call.module("PATCH", `/boards/${i.id}`, { ...(i.title !== undefined ? { title: i.title } : {}), ...(i.favourite !== undefined ? { favourite: i.favourite } : {}) });
      return { id: i.id, title: i.title ?? before.title, favourite: i.favourite ?? before.favourite, url: url(i.id) };
    },
    summary: (_i, o) => `Renamed board to "${o.title}"`,
  }),
  defineOp({
    id: "canvas.add_items",
    app: "canvas",
    access: "write",
    method: "POST",
    path: "/canvas/boards/{id}/items",
    title: "Add notes, text or links to a board",
    description: `Adds sticky notes (colour one of ${COLORS.join(", ")}), text and links in a column to the right of the board's content. connect: true draws a line from each new item to the next.`,
    input: z.object({ id: ID, items: z.array(newItem).min(1).max(50), connect: z.boolean().default(false) }),
    async run(i, call) {
      for (let attempt = 0; ; attempt++) {
        const b = await board(call, i.id);
        if (b.data.items.length + i.items.length > LIMITS.items) throw new ApiError("invalid", "That board is full");
        const added = place(b.data, i.items);
        const edges = i.connect
          ? added.slice(1).map((it, k) => ({ id: newId(), from: { item: added[k].id }, to: { item: it.id }, route: "curve" as const, startArrow: false, endArrow: true, label: "", color: "muted", dash: false, width: 2 }))
          : [];
        try {
          const r = await call.module<{ updatedAt: string }>("PUT", `/boards/${i.id}`, { data: { ...b.data, items: [...b.data.items, ...added], edges: [...b.data.edges, ...edges] }, baseUpdatedAt: b.updatedAt });
          return { id: b.id, title: b.title, updatedAt: r.updatedAt, added: added.map(itemSummary), url: url(b.id) };
        } catch (e) {
          if (attempt === 0 && e instanceof ApiError && e.status === 409) continue;
          throw e;
        }
      }
    },
    summary: (i, o) => `Added ${i.items.length} item${i.items.length === 1 ? "" : "s"} to "${o.title}"`,
  }),
  defineOp({
    id: "canvas.replace_board",
    app: "canvas",
    access: "write",
    method: "PUT",
    path: "/canvas/boards/{id}",
    title: "Replace a board's content",
    description:
      "Saves a whole board document (read it with get_board full: true, change it, send it back with the updatedAt you read as baseUpdatedAt). Refused with 409 if the board changed since. The earlier version goes to Trash.",
    input: z.object({ id: ID, data: boardData, baseUpdatedAt: z.string().max(40) }),
    async versions(i, call) {
      const b = await board(call, i.id);
      return { title: b.title, rows: { [T.boards]: await rowsWhere(call.ctx.db, call.userId, T.boards, "id", [i.id]) } };
    },
    async run(i, call) {
      const r = await call.module<{ updatedAt: string }>("PUT", `/boards/${i.id}`, { data: i.data, baseUpdatedAt: i.baseUpdatedAt });
      const b = await board(call, i.id);
      return { id: b.id, title: b.title, updatedAt: r.updatedAt, items: b.data.items.length, url: url(b.id) };
    },
    summary: (_i, o) => `Replaced the content of "${o.title}"`,
  }),
  defineOp({
    id: "canvas.delete_board",
    app: "canvas",
    access: "delete",
    method: "DELETE",
    path: "/canvas/boards/{id}",
    title: "Delete a board",
    description: "Moves a board to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const b = await board(call, i.id);
      await call.module("DELETE", `/boards/${i.id}`);
      return { deleted: true, title: b.title };
    },
    summary: (_i, o) => `Deleted board "${o.title}"`,
  }),
];
