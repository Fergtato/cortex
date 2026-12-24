import { test } from "node:test";
import assert from "node:assert/strict";
import { createOutbox, outboxKey, type KeyValue } from "../../../modules/capture/web/outbox";

function memory(): KeyValue & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}
let n = 0;
const ids = () => `d${++n}`;
const clock = () => "2026-12-24T10:00:00.000Z";

test("add then flush sends and empties", async () => {
  const box = createOutbox(memory(), "u1", ids, clock);
  box.add("  a ");
  box.add("b");
  const sent: string[] = [];
  assert.equal(await box.flush(async (d) => void sent.push(d.text)), 2);
  assert.deepEqual(sent, ["a", "b"]);
  assert.deepEqual(box.list(), []);
});

test("add refuses empty text", () => {
  const box = createOutbox(memory(), "u1", ids, clock);
  assert.throws(() => box.add("   "));
});

test("stops at the first failure and keeps the rest", async () => {
  const box = createOutbox(memory(), "u1", ids, clock);
  for (const t of ["a", "b", "c"]) box.add(t);
  const sent = await box.flush(async (d) => {
    if (d.text === "b") throw new Error("offline");
  });
  assert.equal(sent, 1);
  assert.deepEqual(box.list().map((d) => d.text), ["b", "c"]);
});

test("retry after a lost response", async () => {
  const box = createOutbox(memory(), "u1", ids, clock);
  box.add("once");
  const seen: string[] = [];
  await box.flush(async (d) => {
    seen.push(d.id);
    throw new Error("response lost");
  });
  await box.flush(async (d) => void seen.push(d.id));
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1], "the same id is sent again, so the server keeps one");
  assert.deepEqual(box.list(), []);
});

test("per person", () => {
  const kv = memory();
  createOutbox(kv, "A", ids, clock).add("for A");
  assert.deepEqual(createOutbox(kv, "B", ids, clock).list(), []);
  assert.equal(createOutbox(kv, "A", ids, clock).list().length, 1);
  assert.equal(outboxKey("A"), "cortex.capture.outbox.A");
});

test("corrupt storage reads as empty", () => {
  const kv = memory();
  kv.setItem(outboxKey("u1"), "{nope");
  assert.deepEqual(createOutbox(kv, "u1", ids, clock).list(), []);
  kv.setItem(outboxKey("u1"), JSON.stringify([{ id: 1 }, { id: "ok", text: "fine", createdAt: "x" }]));
  assert.deepEqual(createOutbox(kv, "u1", ids, clock).list().map((d) => d.id), ["ok"]);
});

test("concurrent flushes share one run", async () => {
  const box = createOutbox(memory(), "u1", ids, clock);
  box.add("a");
  box.add("b");
  let calls = 0;
  const send = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 5));
  };
  const [x, y] = await Promise.all([box.flush(send), box.flush(send)]);
  assert.equal(calls, 2);
  assert.equal(x, 2);
  assert.equal(y, 2);
});

test("a draft added during a flush is sent next time, not lost", async () => {
  const box = createOutbox(memory(), "u1", ids, clock);
  box.add("a");
  await box.flush(async () => {
    box.add("late");
  });
  assert.deepEqual(box.list().map((d) => d.text), ["late"]);
});

test("remove and clear", () => {
  const box = createOutbox(memory(), "u1", ids, clock);
  const d = box.add("x");
  box.add("y");
  box.remove(d.id);
  assert.deepEqual(box.list().map((v) => v.text), ["y"]);
  box.clear();
  assert.deepEqual(box.list(), []);
});
