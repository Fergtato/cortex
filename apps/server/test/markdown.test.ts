import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToMarkdown, markdownToHtml } from "@cortex/core/server";

test("headings, lists and inline marks", () => {
  assert.ok(markdownToHtml("# Hi").includes("<h1>Hi</h1>"));
  const h = markdownToHtml("Some **bold** and *it* and `code`");
  assert.ok(h.includes("<strong>bold</strong>") && h.includes("<em>it</em>") && h.includes("<code>code</code>"));
  assert.ok(markdownToHtml("- a\n- b").includes("<ul><li><p>a</p></li><li><p>b</p></li></ul>"));
  assert.ok(markdownToHtml("1. a\n2. b").includes("<ol>"));
});

test("task items use Notes' markup", () => {
  const h = markdownToHtml("- [x] done\n- [ ] todo");
  assert.ok(h.includes('<ul data-type="taskList">'));
  assert.ok(h.includes('data-checked="true"'));
  assert.ok(h.includes('data-checked="false"'));
});

test("HTML is escaped, never passed through", () => {
  const h = markdownToHtml("<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>");
  assert.ok(!h.includes("<script"));
  assert.ok(!h.includes("<img"));
  assert.ok(h.includes("&lt;script&gt;"));
});

test("only web links become links", () => {
  assert.ok(!markdownToHtml("[x](javascript:alert(1))").includes("href"));
  assert.ok(!markdownToHtml("[x](data:text/html,hi)").includes("href"));
  assert.ok(markdownToHtml("[x](https://example.com/a?b=1)").includes('<a href="https://example.com/a?b=1">x</a>'));
  assert.ok(!markdownToHtml('[x](https://e.com/"onmouseover=alert(1))').includes('"onmouseover'));
});

test("images become text", () => {
  assert.ok(!markdownToHtml("![alt](https://example.com/a.png)").includes("<img"));
});

test("round trip", () => {
  const md = "# Plan\n\nIntro with **bold** and a [link](https://example.com).\n\n- one\n- two\n\n- [ ] buy felt\n- [x] measure\n\n1. first\n2. second\n\n> a quote\n\n```\ncode block\n```";
  assert.equal(htmlToMarkdown(markdownToHtml(md)), md);
});

test("other HTML reads as text", () => {
  assert.equal(htmlToMarkdown('<p>Hi <span style="color:red">there</span></p><img data-src="cortex-file:x">'), "Hi there\n\n[image]");
  assert.equal(htmlToMarkdown("<p>a &amp; b &lt;c&gt;</p>"), "a & b <c>");
});
