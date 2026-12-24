import { z } from "zod";
import { defineOp, page, paged, type ApiOperation } from "@cortex/core/server";
import { captureText, ID } from "../shared/schema";
import type { Capture } from "../shared/types";
import * as svc from "./service";

/*
 * Capture for API tokens: list, add (an iPhone Shortcut in the share sheet
 * posts here) and delete. Filing stays in the browser, because it goes
 * through other apps' actions.
 */

const out = (c: Capture) => ({ id: c.id, text: c.text, source: c.source, createdAt: c.createdAt, url: "/capture" });
const short = (t: string) => (t.length > 40 ? `${t.slice(0, 39)}…` : t).replace(/\s+/g, " ");

export const captureApi: ApiOperation[] = [
  defineOp({
    id: "capture.list",
    app: "capture",
    access: "read",
    method: "GET",
    path: "/capture",
    title: "List captures",
    description: "Captures waiting in the inbox, newest first.",
    input: page,
    async run(i, call) {
      return paged((await svc.list(call.ctx.db, call.userId)).map(out), i);
    },
  }),
  defineOp({
    id: "capture.add",
    app: "capture",
    access: "write",
    method: "POST",
    path: "/capture",
    title: "Add a capture",
    description: "Puts text (a thought, a note, a link) in the inbox to sort later. Pass your own id to make retries safe: adding an id that already exists returns that capture.",
    input: z.object({ text: captureText, id: ID.optional() }),
    async run(i, call) {
      const { item } = await svc.add(call.ctx.db, call.userId, { id: i.id, text: i.text }, "api");
      return out(item);
    },
    summary: (i) => `Captured "${short(i.text)}"`,
  }),
  defineOp({
    id: "capture.delete",
    app: "capture",
    access: "delete",
    method: "DELETE",
    path: "/capture/{id}",
    title: "Delete a capture",
    description: "Removes a capture from the inbox (it goes to Trash).",
    input: z.object({ id: ID }),
    async run(i, call) {
      await call.module("DELETE", `/items/${i.id}`);
      return { ok: true };
    },
    summary: (i) => `Deleted capture ${i.id}`,
  }),
];
