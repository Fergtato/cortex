import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { insertToken, sql } from "./db";
import { req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
let s: TestServer;

before(async () => {
  s = await startServer();
  await signUp(s.base, A, "owner-pass-123456");
});
after(() => s.stop());

let nextId = 1;
const rpc = (token: string, method: string, params?: unknown, headers?: Record<string, string>) =>
  req(s.base, "POST", "/api/mcp", { token, body: { jsonrpc: "2.0", id: nextId++, method, ...(params === undefined ? {} : { params }) }, headers });

const init = (token: string, protocolVersion = "2025-06-18", name = "Muse") =>
  rpc(token, "initialize", { protocolVersion, capabilities: {}, clientInfo: { name, version: "1.0" } });

test("initialize negotiates the protocol version and records the client", async () => {
  const { token, id } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  const r = await init(token);
  assert.equal(r.status, 200);
  assert.equal(r.json.result.protocolVersion, "2025-06-18");
  assert.ok(r.json.result.capabilities.tools);
  assert.equal(r.json.result.serverInfo.name, "cortex");
  assert.match(r.json.result.instructions, /Trash/);
  const old = await init(token, "1999-01-01");
  assert.equal(old.json.result.protocolVersion, "2025-11-25");
  const row = sql(s.dataDir, "SELECT client_name, request_count FROM api_tokens WHERE id = ?", id) as any[];
  assert.equal(row[0].client_name, "Muse");
  assert.equal(Number(row[0].request_count), 2, "each message counted once");
});

test("tools/list shows only what the token may use", async () => {
  const read = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  const r = await rpc(read.token, "tools/list");
  const tools = r.json.result.tools;
  const echo = tools.find((t: any) => t.name === "test_echo");
  assert.ok(echo);
  assert.equal(echo.annotations.readOnlyHint, true);
  assert.equal(echo.inputSchema.type, "object");
  assert.ok(echo.inputSchema.properties.text);
  assert.ok(!tools.some((t: any) => t.name === "test_boom"));
  const none = insertToken(s.dataDir, A, { scopes: { lists: "read" } });
  const r2 = await rpc(none.token, "tools/list");
  assert.ok(!r2.json.result.tools.some((t: any) => t.name.startsWith("test_")));
});

test("tools/call runs the operation", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  const r = await rpc(token, "tools/call", { name: "test_echo", arguments: { text: "x" } });
  assert.equal(r.json.result.isError, false);
  assert.deepEqual(r.json.result.structuredContent, { text: "x" });
  assert.equal(r.json.result.content[0].type, "text");
  const bad = await rpc(token, "tools/call", { name: "test_echo", arguments: {} });
  assert.equal(bad.json.result.isError, true);
  const unknown = await rpc(token, "tools/call", { name: "nope", arguments: {} });
  assert.equal(unknown.json.result.isError, true);
  const rows = sql(s.dataDir, "SELECT via FROM api_activity WHERE op = 'test.echo' AND via = 'mcp'") as any[];
  assert.ok(rows.length >= 2);
});

test("a token revoked mid-session is refused on the next call", async () => {
  const { token, id } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  assert.equal((await init(token)).status, 200);
  sql(s.dataDir, "DELETE FROM api_tokens WHERE id = ?", id);
  const r = await rpc(token, "tools/call", { name: "test_echo", arguments: { text: "x" } });
  assert.equal(r.status, 401);
});

test("protocol edges", async () => {
  const { token } = insertToken(s.dataDir, A, { scopes: { test: "read" } });
  const batch = await req(s.base, "POST", "/api/mcp", { token, body: [{ jsonrpc: "2.0", id: 1, method: "ping" }] });
  assert.equal(batch.json.error.code, -32600);
  const foreign = await rpc(token, "ping", undefined, { origin: "https://evil.test" });
  assert.equal(foreign.status, 403);
  const get = await req(s.base, "GET", "/api/mcp", { token });
  assert.equal(get.status, 405);
  const note = await req(s.base, "POST", "/api/mcp", { token, body: { jsonrpc: "2.0", method: "notifications/initialized" } });
  assert.equal(note.status, 202);
  assert.deepEqual((await rpc(token, "ping")).json.result, {});
  assert.equal((await rpc(token, "resources/list")).json.error.code, -32601);
  const junk = await req(s.base, "POST", "/api/mcp", { token, body: undefined, headers: { "content-type": "application/json" } });
  assert.equal(junk.json?.error?.code, -32700);
});
