import { test } from "node:test";
import assert from "node:assert/strict";
import { quickAdd, sectionHint } from "../../../packages/core/src/quickadd";

const T = "2026-12-30";
const S = ["Dairy", "Dairy and eggs", "Fruit & veg", "Today", "C++ (work)"];
const q = (text: string, ignore = new Set<string>()) => quickAdd(text, T, ignore, { sections: S });

test("/section files an item and leaves the title", () => {
  const r = q("Milk /dairy");
  assert.equal(r.title, "Milk");
  assert.equal(r.section, "Dairy");
});

test("section names may have spaces and symbols; the longest match wins", () => {
  assert.deepEqual([q("Eggs /dairy and eggs").section, q("Eggs /dairy and eggs").title], ["Dairy and eggs", "Eggs"]);
  assert.equal(q("Pears /fruit & veg tomorrow").section, "Fruit & veg");
  assert.equal(q("Pears /fruit & veg tomorrow").dueDate, "2026-12-31");
  assert.equal(q("Fix it /c++ (work)").section, "C++ (work)");
});

test("a section called Today isn't read as a date", () => {
  const r = q("Post parcel /today");
  assert.deepEqual([r.section, r.dueDate, r.title], ["Today", null, "Post parcel"]);
});

test("slashes that aren't a section stay as typed", () => {
  for (const t of ["TV and/or radio", "1/2 cup dairy", "Read /etc/hosts", "Milk /dairyfree", "Milk / dairy"]) {
    const r = quickAdd(t, "2026-12-30", new Set(["date:1/2"]), { sections: S });
    assert.deepEqual([r.section, r.title], [null, t]);
  }
});

test("without sections, or when kept as text, nothing changes", () => {
  assert.equal(quickAdd("Milk /dairy", T).title, "Milk /dairy");
  assert.equal(q("Milk /dairy", new Set(["section:/dairy"])).title, "Milk /dairy");
});

test("hints list sections for the word being typed", () => {
  assert.deepEqual(sectionHint("Milk /", 6, S)?.names, S);
  assert.deepEqual(sectionHint("Milk /da", 8, S)?.names, ["Dairy", "Dairy and eggs", "Today"]);
  assert.deepEqual(sectionHint("Milk /veg", 9, S)?.names, ["Fruit & veg"]);
  assert.deepEqual([sectionHint("Milk /da", 8, S)?.start, sectionHint("Milk /da", 8, S)?.end], [5, 8]);
  assert.equal(sectionHint("Milk 1/2", 8, S), null);
  assert.equal(sectionHint("Milk /zzz", 9, S), null);
  assert.equal(sectionHint("Milk", 4, S), null);
});
