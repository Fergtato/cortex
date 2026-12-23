import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { insertToken } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

/* Flows through API tokens: read and run only, and nothing secret comes out. */

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let fake: Server;
let fakeBase: string;
let cookie: string;
let full: string;
let other: string;
let flowId: string;
const hits: { headers: Record<string, unknown> }[] = [];

before(async () => {
  fake = createServer((rq, rs) => {
    hits.push({ headers: rq.headers });
    rs.writeHead(200, { "content-type": "application/json" });
    rs.end("{}");
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  s = await startServer({ PROXY_PRIVATE_NETWORKS: "allow" });
  cookie = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, cookie, B, "other-pass-123456");
  full = insertToken(s.dataDir, A, { scopes: { flows: "write" }, allow_delete: 1 }).token;
  other = insertToken(s.dataDir, B, { scopes: { flows: "write" }, allow_delete: 1 }).token;
  const graph = {
    nodes: [
      { id: "t", kind: "trigger", type: "flows.webhook", params: {}, x: 0, y: 0 },
      { id: "n", kind: "action", type: "flows.notify", params: { title: "Got {{trigger.body}}" }, x: 0, y: 100 },
      { id: "h", kind: "action", type: "flows.http", params: { method: "POST", url: `${fakeBase}/hook?api_key=flow-key-456`, body: '{"token":"flow-body-789"}', headers: "Authorization: Bearer flow-secret-123" }, x: 0, y: 200 },
    ],
    edges: [
      { id: "e1", from: "t", port: "next", to: "n" },
      { id: "e2", from: "n", port: "next", to: "h" },
    ],
  };
  const f = await req(s.base, "POST", "/api/flows", { cookie, body: { name: "Ping", kind: "advanced", enabled: true, graph, tz: "UTC" } });
  assert.ok(f.status < 300, f.text);
  flowId = f.json.id ?? f.json.flow?.id;
  assert.ok(flowId, f.text);
});
after(async () => {
  await s.stop();
  fake.close();
});

const call = (method: string, path: string, body?: unknown, token = full) => req(s.base, method, `/api/v1${path}`, { token, body });
async function settled(id: string) {
  for (let i = 0; i < 50; i++) {
    const r = await call("GET", `/flows/runs/${id}`);
    if (r.json.status !== "running") return r;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error("run never finished");
}

test("tokens can read and run flows but never write them", async () => {
  const idx = await call("GET", "/");
  const flowOps = (idx.json.operations as any[]).filter((o) => o.id.startsWith("flows."));
  assert.deepEqual(flowOps.filter((o) => o.access !== "read").map((o) => o.id), ["flows.run_flow"]);
  assert.equal((await call("POST", "/flows", { name: "x" })).status, 404);
  assert.equal((await call("DELETE", `/flows/${flowId}`)).status, 404);
});

test("list, read, run; no secrets, and the run keeps the token's network rules", async () => {
  const list = await call("GET", "/flows");
  assert.equal(list.json.items[0].name, "Ping");
  assert.equal(list.json.items[0].hasWebhook, true);
  const f = await call("GET", `/flows/${flowId}`);
  assert.equal(f.status, 200, f.text);
  assert.deepEqual(f.json.nodes.map((n: any) => n.label), ["Webhook", "Send a notification", "HTTP request"]);
  assert.doesNotMatch(f.text, /flow-secret-123|hook\//, "no step settings or webhook address");

  const run = await call("POST", `/flows/${flowId}/run`, { input: { body: "hello" } });
  assert.equal(run.status, 200, run.text);
  const done = await settled(run.json.id);
  assert.equal(done.json.status, "error", "the private address is refused for a token's run");
  assert.equal(hits.length, 0);
  assert.doesNotMatch(done.text, /flow-secret-123|flow-key-456|flow-body-789/);
  const http = done.json.steps.find((x: any) => x.type === "flows.http");
  assert.deepEqual(http.input, { method: "POST", host: new URL(fakeBase).host });
  const notes = await call("GET", "/flows/notifications");
  assert.equal(notes.json.items[0].title, "Got hello");

  const runs = await call("GET", `/flows/runs?flow=${flowId}`);
  assert.equal(runs.json.items.length, 1);

  // The owner's own Run button keeps their admin rules.
  const mine = await req(s.base, "POST", `/api/flows/${flowId}/run`, { cookie, body: { triggerData: { body: "x" } } });
  await settled(mine.json.id);
  assert.equal(hits.length, 1);
  // ...and its logged headers, which the app itself shows, don't come out through the API.
  assert.match((await req(s.base, "GET", `/api/flows/runs/${mine.json.id}`, { cookie })).text, /flow-secret-123/);
  assert.doesNotMatch((await call("GET", `/flows/runs/${mine.json.id}`)).text, /flow-secret-123|flow-key-456|flow-body-789/);
});

test("input limits and isolation", async () => {
  assert.equal((await call("POST", `/flows/${flowId}/run`, { input: { body: "x".repeat(6000) } })).status, 400);
  assert.equal((await call("POST", `/flows/${flowId}/run`, { input: { n: 1 } })).status, 400);
  assert.equal((await call("GET", `/flows/${flowId}`, undefined, other)).status, 404);
  assert.equal((await call("POST", `/flows/${flowId}/run`, {}, other)).status, 404);
  assert.equal((await call("GET", "/flows/runs", undefined, other)).json.items.length, 0);
});
