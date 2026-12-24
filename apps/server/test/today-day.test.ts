import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDay, shownSources } from "../../../modules/today/shared/day";

// Today's pure parts: which apps show, and how a day is split and ordered.

test("shownSources: defaults, hidden and turned-off apps", () => {
  assert.deepEqual(shownSources(undefined, []), ["calendar", "lists", "health", "recipes", "outfits", "projects"]);
  const all = shownSources({ hidden: [] }, ["health"]);
  assert.equal(all.length, 7);
  assert.ok(!all.includes("health"));
  assert.ok(all.includes("finance") && all.includes("watchlist"));
});

const it = (id: string, source: string, date: string, extra: Record<string, unknown> = {}) => ({ id, source, date, title: id, ...extra });

test("buildDay: overdue first, then timed, then untimed by app", () => {
  const day = buildDay(
    [
      it("o22", "lists", "2026-12-22"),
      it("o20", "lists", "2026-12-20"),
      it("o22done", "lists", "2026-12-22", { done: true }),
      it("meal", "recipes", "2026-12-24"),
      it("dentist", "calendar", "2026-12-24", { time: "09:30" }),
      it("dose", "health", "2026-12-24", { time: "08:00" }),
      it("B", "lists", "2026-12-24"),
      it("A", "lists", "2026-12-24", { done: true }),
    ],
    "2026-12-24",
  );
  assert.equal(day.date, "2026-12-24");
  assert.deepEqual(day.overdue.map((x) => x.id), ["o22", "o20"]);
  assert.deepEqual(day.items.map((x) => x.id), ["dose", "dentist", "B", "A", "meal"]);
});
