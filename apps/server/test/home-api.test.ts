import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

/* Home through API tokens: read only, without widget settings. */

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let cookie: string;
let full: string;
let other: string;

before(async () => {
  s = await startServer();
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { home: "write" }, allow_delete: 1 }).token;
  other = insertToken(s.dataDir, B, { scopes: { home: "write" }, allow_delete: 1 }).token;
  const r = await req(s.base, "POST", "/api/home/sync", {
    cookie,
    body: {
      dashboards: {
        upserts: [
          { kind: "folder", id: "f1", name: "Work", order: 0, createdAt: 1 },
          {
            id: "d1",
            name: "Main",
            folderId: "f1",
            order: 0,
            columns: 12,
            rows: 8,
            rowHeight: 80,
            sizing: "fit",
            createdAt: 1,
            updatedAt: 1,
            widgets: [
              { id: "w1", type: "clock", x: 0, y: 0, w: 2, h: 2, config: {} },
              { id: "w2", type: "api-panel", x: 2, y: 0, w: 4, h: 3, config: { url: "http://10.0.0.5/secret-panel" }, frame: { title: "Server" } },
            ],
          },
        ],
        deletes: [],
      },
    },
  });
  assert.ok(r.status < 300, r.text);
});
after(() => s.stop());

const call = (method: string, path: string, token = full) => req(s.base, method, `/api/v1${path}`, { token });

test("list and read dashboards without widget settings", async () => {
  const l = await call("GET", "/home/dashboards");
  assert.equal(l.status, 200, l.text);
  assert.deepEqual(l.json.items.map((d: any) => [d.name, d.folder, d.widgets]), [["Main", "Work", 2]]);
  const d = await call("GET", "/home/dashboards/d1");
  assert.equal(d.json.widgets[1].title, "Server");
  assert.equal(d.json.widgets[1].type, "api-panel");
  assert.doesNotMatch(d.text, /secret-panel|10\.0\.0\.5/);
  assert.equal((await call("GET", "/home/dashboards/f1")).status, 404, "a folder isn't a dashboard");
});

test("read only and isolated", async () => {
  const idx = await call("GET", "/");
  assert.deepEqual((idx.json.operations as any[]).filter((o) => o.id.startsWith("home.") && o.access !== "read"), []);
  assert.equal((await call("GET", "/home/dashboards", other)).json.items.length, 0);
  assert.equal((await call("GET", "/home/dashboards/d1", other)).status, 404);
});
