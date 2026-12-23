import { test } from "node:test";
import assert from "node:assert/strict";
import { defineOp, page, zonedToday, ymd } from "@cortex/core/server";
import { z } from "zod";
import { startServer } from "./harness";

test("zonedToday uses the person's zone", () => {
  const at = new Date("2026-12-23T16:30:00Z");
  assert.equal(zonedToday("Asia/Tokyo", at), "2026-12-24");
  assert.equal(zonedToday("UTC", at), "2026-12-23");
});

test("page defaults and caps", () => {
  assert.deepEqual(page.parse({}), { limit: 50, offset: 0 });
  assert.equal(page.safeParse({ limit: 500 }).success, false);
  assert.equal(ymd.safeParse("2026-12-23").success, true);
  assert.equal(ymd.safeParse("23/12/2026").success, false);
});

test("defineOp returns the operation as given", () => {
  const op = { id: "x.y", app: "x", access: "read" as const, method: "GET" as const, path: "/x", title: "X", description: "X", input: z.object({}), run: async () => ({}) };
  assert.equal(defineOp(op), op);
});

test("harness starts a server", async () => {
  const s = await startServer();
  try {
    assert.equal((await fetch(s.base + "/api/health")).status, 200);
  } finally {
    await s.stop();
  }
});
