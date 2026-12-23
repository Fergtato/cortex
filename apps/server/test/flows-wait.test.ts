import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { insertToken, sql } from "./db";
import { req, signUp, startServer, type TestServer } from "./harness";

/*
 * A flow run started by a token keeps the token's network rules after a
 * Wait, when the minute job picks it up again. The owner is an admin with
 * private networks allowed, so their own runs reach the fake.
 */

let s: TestServer;
let fake: Server;
let fakeBase: string;
let cookie: string;
let token: string;
let flowId: string;
let hits = 0;

before(async () => {
  fake = createServer((_rq, rs) => {
    hits++;
    rs.end("{}");
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  s = await startServer({ PROXY_PRIVATE_NETWORKS: "allow", TEST_JOB_INTERVAL_MS: "300" });
  cookie = await signUp(s.base, "owner@example.test", "owner-pass-123456");
  token = insertToken(s.dataDir, "owner@example.test", { scopes: { flows: "write" } }).token;
  const graph = {
    nodes: [
      { id: "t", kind: "trigger", type: "flows.webhook", params: {}, x: 0, y: 0 },
      { id: "w", kind: "delay", type: "flows.delay", params: { amount: 1, unit: "minutes" }, x: 0, y: 100 },
      { id: "h", kind: "action", type: "flows.http", params: { method: "GET", url: `${fakeBase}/after?x={{trigger.body}}` }, x: 0, y: 200 },
    ],
    edges: [
      { id: "e1", from: "t", port: "next", to: "w" },
      { id: "e2", from: "w", port: "next", to: "h" },
    ],
  };
  const f = await req(s.base, "POST", "/api/flows", { cookie, body: { name: "Later", kind: "advanced", enabled: true, graph, tz: "UTC" } });
  flowId = f.json.id;
  assert.ok(flowId, f.text);
});
after(async () => {
  await s.stop();
  fake.close();
});

async function resumeNow(runId: string) {
  sql(s.dataDir, "update flows_pending set due_at = ? where run_id = ?", "2000-01-01T00:00:00.000Z", runId);
  for (let i = 0; i < 50; i++) {
    const r = await req(s.base, "GET", `/api/flows/runs/${runId}`, { cookie });
    if (r.json.status !== "waiting" && r.json.status !== "running") return r.json;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error("the run never resumed");
}

test("a token's run can't reach private addresses after a wait", async () => {
  const run = await req(s.base, "POST", `/api/v1/flows/${flowId}/run`, { token, body: { input: { body: "a" } } });
  assert.equal(run.status, 200, run.text);
  assert.equal(run.json.status, "waiting");
  const done = await resumeNow(run.json.id);
  assert.equal(done.status, "error", JSON.stringify(done));
  assert.equal(hits, 0);
});

test("the owner's own run still reaches them after a wait", async () => {
  const run = await req(s.base, "POST", `/api/flows/${flowId}/run`, { cookie, body: { triggerData: { body: "b" } } });
  const done = await resumeNow(run.json.id);
  assert.equal(done.status, "ok", JSON.stringify(done));
  assert.equal(hits, 1);
});
