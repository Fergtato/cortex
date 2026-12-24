import { test } from "node:test";
import assert from "node:assert/strict";
import { barSlots, filterApps } from "../../web/src/phone/apps.ts";

// The phone's floating bar and app drawer.

const apps = [{ id: "lists", label: "Lists" }, { id: "notes", label: "Notes" }, { id: "music", label: "Music" }];
test("empty search keeps every app in order", () => assert.deepEqual(filterApps(apps, "").map((a) => a.id), ["lists", "notes", "music"]));
test("search is case-insensitive", () => assert.deepEqual(filterApps(apps, "MU").map((a) => a.id), ["music"]));
test("search keeps the user's order", () => assert.deepEqual(filterApps(apps, "t").map((a) => a.id), ["lists", "notes"]));
test("no match", () => assert.deepEqual(filterApps(apps, "zz"), []));
test("Today needs Lists", () => {
  assert.equal(barSlots(["lists"]).today, "/lists/today");
  assert.equal(barSlots(["notes"]).today, null);
});
test("Capture appears only with the Capture app", () => {
  assert.equal(barSlots(["lists"]).capture, false);
  assert.equal(barSlots(["lists", "capture"]).capture, true);
});
test("the sidebar button appears only when the app has a sidebar", () => {
  assert.equal(barSlots(["lists"], true).sidebar, true);
  assert.equal(barSlots(["lists"], false).sidebar, false);
});
