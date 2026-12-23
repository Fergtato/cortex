import { test } from "node:test";
import assert from "node:assert/strict";
import { safeModulePath } from "../src/api/call";

/* The guard on paths operations build for call.module. */

test("ordinary paths and query strings pass", () => {
  for (const p of ["/boards", "/boards/abc-123", "/search?q=a%20b&type=all", "/library/artists/x?lidarr=1", "/runs/list?before=2026-01-01T00%3A00%3A00Z"]) assert.equal(safeModulePath(p), true, p);
});

test("paths that would leave the route are refused", () => {
  for (const p of ["/boards/../preview", "/boards/%2e%2e/backup", "/boards/%2E%2E%2Fbackup", "/boards/x%2Fy", "/boards/a#b", "/boards/a%23b", "/boards/a%3Fb", "/boards/.", "/a\\b", "boards", "/boards/%zz"]) assert.equal(safeModulePath(p), false, p);
});
