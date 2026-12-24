import { test } from "node:test";
import assert from "node:assert/strict";
import { firstLine, firstLink, lines, listLines, newPageFrom, paragraphsHtml } from "../../../modules/capture/web/text";
import { fileCapture } from "../../../modules/capture/web/file";

test("lines: trimmed, no blanks", () => {
  assert.deepEqual(lines("  a\n\n b \n"), ["a", "b"]);
  assert.deepEqual(lines("one\r\ntwo"), ["one", "two"]);
});

test("firstLink", () => {
  assert.deepEqual(firstLink("look https://x.test/p?q=1 later"), { url: "https://x.test/p?q=1", rest: "look later" });
  assert.equal(firstLink("no link"), null);
  assert.equal(firstLink("ftp://x"), null);
  assert.deepEqual(firstLink("http://a.test/b."), { url: "http://a.test/b", rest: "." });
  assert.deepEqual(firstLink("https://only.test"), { url: "https://only.test", rest: "" });
});

test("firstLine", () => {
  assert.equal(firstLine("Hello\nworld"), "Hello");
  assert.equal(firstLine("x".repeat(70)).length, 60);
});

test("newPageFrom", () => {
  assert.deepEqual(newPageFrom("Title\nline 1\nline 2"), { title: "Title", body: ["line 1", "line 2"] });
  assert.equal(newPageFrom("y".repeat(300)).title.length, 200);
});

test("paragraphsHtml escapes", () => {
  assert.equal(paragraphsHtml(["a < b & c"]), "<p>a &lt; b &amp; c</p>");
  assert.equal(paragraphsHtml(['"x"', "y"]), "<p>&quot;x&quot;</p><p>y</p>");
});

test("file keeps the capture when sending fails or is cancelled", async () => {
  let marked = 0;
  const mark = async () => void marked++;
  const failed = await fileCapture(async () => {
    throw new Error("Lists hasn't loaded yet.");
  }, mark);
  assert.deepEqual(failed, { ok: false, error: "Lists hasn't loaded yet." });
  const blank = await fileCapture(async () => {
    throw new Error("");
  }, mark);
  assert.deepEqual(blank, { ok: false, error: "That didn't go through. It's still in your inbox." });
  assert.deepEqual(await fileCapture(async () => null, mark), { ok: false, cancelled: true });
  assert.equal(marked, 0);
  const ok = await fileCapture(async () => ({ label: "Groceries" }), mark);
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.label, "Groceries");
  assert.equal(marked, 1);
});

test("file reports a failure to mark it filed", async () => {
  const r = await fileCapture(async () => ({ label: "Ideas" }), async () => {
    throw new Error("offline");
  });
  assert.deepEqual(r, { ok: false, error: "Added to Ideas, but it's still in your inbox." });
});

import { quickItem } from "../../../modules/lists/web/quickItem";

test("quickItem: Lists' quick-add words for a line from another app", () => {
  const today = "2026-12-24"; // a Thursday
  const friday = quickItem("Call mum friday", today, []);
  assert.equal(friday.title, "Call mum");
  assert.equal(friday.dueDate, "2026-12-25");
  assert.equal(quickItem("Call mum fri", today, []).dueDate, null, "short day names need 'on', as in Lists");
  const lab = quickItem("Pay rent #home", today, [{ id: "l1", name: "Home" }]);
  assert.deepEqual(lab.labels, ["l1"]);
  assert.equal(lab.title, "Pay rent");
  const unknown = quickItem("Ask #nobody", today, []);
  assert.equal(unknown.title, "Ask #nobody");
  assert.deepEqual(unknown.labels, []);
  const cream = quickItem("sun cream", today, []);
  assert.equal(cream.title, "sun cream");
  assert.equal(cream.dueDate, null);
  assert.equal(quickItem("Ring the bank p1", today, []).priority, 3);
});

test("listLines refuses what a list can't take whole", () => {
  assert.deepEqual(listLines("milk\n\neggs"), { ok: true, items: ["milk", "eggs"] });
  const many = Array.from({ length: 301 }, (_, i) => `item ${i}`).join("\n");
  assert.deepEqual(listLines(many), { ok: false, error: "A list takes up to 300 items at once, and this has 301. Send it to a page instead." });
  assert.deepEqual(listLines("short\n" + "x".repeat(501)), { ok: false, error: "A list item can be up to 500 characters. Send it to a page instead." });
});
